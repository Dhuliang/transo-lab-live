import { ROUTES, SCHEMA_VERSION } from '../shared/constants.ts'
import {
  BananaGenerateRequestSchema,
  LabConfigPatchSchema,
  LabControlRequestSchema,
  LabDispatchRequestSchema,
  type LabSseMessage,
} from '../shared/protocol.ts'
import type { AgentBridge } from './agent-bridge.ts'
import { isValidAssetId, type Banana3ContentService } from './banana.ts'
import type { LabLiveSimulator } from './simulator.ts'

export interface FetchRegistration {
  path: string
  methods: readonly ('GET' | 'POST')[]
  requestBody: 'buffered'
  fetch: (request: Request) => Promise<Response>
}

export interface HostConnectionLike {
  fetch: { register(route: FetchRegistration): () => unknown }
}

export interface RouteDeps {
  readonly simulator: LabLiveSimulator
  readonly banana: Banana3ContentService
  readonly agentBridge: AgentBridge
  readonly signal: AbortSignal
  readonly sseHeartbeatMs?: number
}

const DEFAULT_SSE_HEARTBEAT_MS = 15_000
const encoder = new TextEncoder()

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { 'cache-control': 'no-store' },
  })
}

async function parseJsonBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    const value: unknown = await request.json()
    return { ok: true, value }
  } catch {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: 'Request body must be valid JSON' }, 400),
    }
  }
}

function createSseResponse(
  requestSignal: AbortSignal,
  pluginSignal: AbortSignal,
  heartbeatMs: number,
  initialFrames: () => readonly LabSseMessage[],
  subscribe: (send: (message: LabSseMessage) => void) => () => void,
): Response {
  const combined = AbortSignal.any([requestSignal, pluginSignal])
  let closeStream: (() => void) | undefined

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      let heartbeat: NodeJS.Timeout | undefined
      let unsubscribe: (() => void) | undefined

      const close = (): void => {
        if (closed) return
        closed = true
        if (heartbeat !== undefined) {
          clearInterval(heartbeat)
          heartbeat = undefined
        }
        combined.removeEventListener('abort', close)
        unsubscribe?.()
        unsubscribe = undefined
        try {
          controller.close()
        } catch {
          // Stream may already be closed/errored.
        }
      }
      closeStream = close

      const send = (message: LabSseMessage): void => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`))
        } catch {
          close()
        }
      }

      if (combined.aborted) {
        close()
        return
      }
      combined.addEventListener('abort', close, { once: true })

      heartbeat = setInterval(() => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(': ping\n\n'))
        } catch {
          close()
        }
      }, heartbeatMs)
      heartbeat.unref()

      for (const frame of initialFrames()) {
        send(frame)
      }
      if (!closed) {
        unsubscribe = subscribe(send)
      }
    },
    cancel() {
      closeStream?.()
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}

function asPlainObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/**
 * Register all 7 exact-path HTTP & SSE routes for `@transo/transo-lab-live`
 * on the DSH Host `connection.fetch` service.
 */
export function registerRoutes(connection: HostConnectionLike, deps: RouteDeps): () => void {
  const disposers: (() => unknown)[] = []
  const subscribers = new Set<(message: LabSseMessage) => void>()
  const heartbeatMs = deps.sseHeartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS

  const broadcast = (message: LabSseMessage): void => {
    for (const send of subscribers) {
      send(message)
    }
  }

  const stopEvents = deps.simulator.onEvent((event) => {
    broadcast({
      type: 'event',
      ts: new Date().toISOString(),
      event,
    })
  })

  const stopStates = deps.simulator.onState((snapshot) => {
    broadcast({
      type: 'state',
      ts: new Date().toISOString(),
      snapshot,
    })
  })

  const stopNotified = deps.agentBridge.onAgentNotified((eventId, receipt) => {
    broadcast({
      type: 'agent_notified',
      ts: new Date().toISOString(),
      eventId,
      receipt,
    })
  })

  const stopConfig = deps.agentBridge.onConfigUpdated((config) => {
    broadcast({
      type: 'config_updated',
      ts: new Date().toISOString(),
      config,
    })
  })

  const mount = (
    path: string,
    methods: readonly ('GET' | 'POST')[],
    handler: (request: Request) => Promise<Response>,
  ): void => {
    disposers.push(
      connection.fetch.register({
        path,
        methods,
        requestBody: 'buffered',
        fetch: async (request) => {
          try {
            return await handler(request)
          } catch (error: unknown) {
            return jsonResponse(
              {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              },
              500,
            )
          }
        },
      }),
    )
  }

  // 1. GET /api/lab-live/state
  mount(ROUTES.state, ['GET'], async () => {
    return jsonResponse(deps.simulator.getSnapshot())
  })

  // 2. GET /api/lab-live/events
  mount(ROUTES.events, ['GET'], async (request) => {
    return createSseResponse(
      request.signal,
      deps.signal,
      heartbeatMs,
      () => {
        const ts = new Date().toISOString()
        const snapshot = deps.simulator.getSnapshot()
        return [
          {
            type: 'hello',
            schemaVersion: SCHEMA_VERSION,
            ts,
            snapshot,
          },
          {
            type: 'state',
            ts,
            snapshot,
          },
        ]
      },
      (send) => {
        subscribers.add(send)
        return () => {
          subscribers.delete(send)
        }
      },
    )
  })

  // 3. GET /api/lab-live/asset?id=...
  mount(ROUTES.asset, ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const id = url.searchParams.get('id')
    if (id === null || !isValidAssetId(id)) {
      return jsonResponse({ ok: false, error: 'Invalid or missing asset id' }, 400)
    }
    const asset = await deps.banana.readAssetBytes(id)
    if (!asset) {
      return jsonResponse({ ok: false, error: 'Asset not found' }, 404)
    }
    return new Response(new Uint8Array(asset.bytes), {
      status: 200,
      headers: {
        'content-type': asset.mimeType,
        'cache-control': 'public, max-age=3600',
        'content-length': String(asset.bytes.byteLength),
      },
    })
  })

  // 4. POST /api/lab-live/control
  mount(ROUTES.control, ['POST'], async (request) => {
    const body = await parseJsonBody(request)
    if (!body.ok) return body.response

    const raw = asPlainObject(body.value)
    if (raw?.action === 'step') {
      const result = deps.simulator.controlRun({ action: 'step' })
      return jsonResponse({
        ok: result.ok,
        action: result.action,
        summary: result.summary,
        event: result.event,
        snapshot: result.snapshot,
      })
    }

    if (raw?.action === 'bind_session') {
      const sessionId = raw.sessionId === null || raw.sessionId === undefined
        ? null
        : typeof raw.sessionId === 'string'
          ? raw.sessionId
          : undefined
      if (sessionId === undefined) {
        return jsonResponse({ ok: false, error: 'sessionId must be a string or null' }, 400)
      }
      deps.agentBridge.setBoundSessionId(sessionId)
      const snapshot = deps.simulator.getSnapshot()
      return jsonResponse({
        ok: true,
        action: 'bind_session',
        boundSessionId: snapshot.config.boundSessionId,
        snapshot,
      })
    }

    const parsed = LabControlRequestSchema.safeParse(body.value)
    if (!parsed.success) {
      return jsonResponse(
        {
          ok: false,
          error: 'Invalid control request',
          issues: parsed.error.issues,
        },
        400,
      )
    }

    const result = deps.simulator.controlRun(parsed.data)
    return jsonResponse({
      ok: result.ok,
      action: result.action,
      summary: result.summary,
      event: result.event,
      snapshot: result.snapshot,
    })
  })

  // 5. POST /api/lab-live/dispatch
  mount(ROUTES.dispatch, ['POST'], async (request) => {
    const body = await parseJsonBody(request)
    if (!body.ok) return body.response

    const parsed = LabDispatchRequestSchema.safeParse(body.value)
    if (!parsed.success) {
      return jsonResponse(
        {
          ok: false,
          error: 'Invalid dispatch request',
          issues: parsed.error.issues,
        },
        400,
      )
    }

    const raw = asPlainObject(body.value)
    const force = typeof raw?.force === 'boolean' ? raw.force : undefined

    const receipt = await deps.agentBridge.dispatchManual(
      { ...parsed.data, ...(force !== undefined ? { force } : {}) },
      deps.simulator.getSnapshot(),
      eventId => deps.simulator.getEventById(eventId),
    )

    return jsonResponse({
      ok: receipt.status === 'woken' || receipt.status === 'injected',
      receipt,
      snapshot: deps.simulator.getSnapshot(),
    })
  })

  // 6. POST /api/lab-live/banana/generate
  mount(ROUTES.bananaGenerate, ['POST'], async (request) => {
    const body = await parseJsonBody(request)
    if (!body.ok) return body.response

    const parsed = BananaGenerateRequestSchema.safeParse(body.value)
    if (!parsed.success) {
      return jsonResponse(
        {
          ok: false,
          error: 'Invalid Banana 3 capture request',
          issues: parsed.error.issues,
        },
        400,
      )
    }

    const raw = asPlainObject(body.value)
    const promptHint = typeof raw?.promptHint === 'string' && raw.promptHint.trim().length > 0
      ? raw.promptHint.trim()
      : undefined

    const { capture, event } = await deps.simulator.triggerCapture({
      camera: parsed.data.camera,
      focusWell: parsed.data.focusWell,
      prompt: parsed.data.prompt ?? promptHint,
      caption: parsed.data.caption,
      aspectRatio: parsed.data.aspectRatio,
      forcePresetFallback: parsed.data.forcePresetFallback,
      notifyAgent: parsed.data.notifyAgent,
      actor: 'operator',
    })

    return jsonResponse({
      ok: true,
      capture,
      event,
      snapshot: deps.simulator.getSnapshot(),
    })
  })

  // 7. POST /api/lab-live/config
  mount(ROUTES.config, ['POST'], async (request) => {
    const body = await parseJsonBody(request)
    if (!body.ok) return body.response

    const parsed = LabConfigPatchSchema.safeParse(body.value)
    if (!parsed.success) {
      return jsonResponse(
        {
          ok: false,
          error: 'Invalid config patch',
          issues: parsed.error.issues,
        },
        400,
      )
    }

    const raw = asPlainObject(body.value)
    let apiKeyPatch: { bananaApiKey?: string | null } = {}
    if (raw) {
      const candidateKey = 'bananaApiKey' in raw ? raw.bananaApiKey : 'apiKey' in raw ? raw.apiKey : undefined
      if (candidateKey === null || typeof candidateKey === 'string') {
        apiKeyPatch = { bananaApiKey: candidateKey }
      }
    }

    const config = deps.agentBridge.updateConfig({
      ...parsed.data,
      ...apiKeyPatch,
    })

    return jsonResponse({
      ok: true,
      config,
      snapshot: deps.simulator.getSnapshot(),
    })
  })

  return () => {
    stopEvents()
    stopStates()
    stopNotified()
    stopConfig()
    subscribers.clear()
    for (const dispose of disposers) {
      void Promise.resolve(dispose()).catch(() => undefined)
    }
  }
}
