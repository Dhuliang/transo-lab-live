/**
 * HTTP + SSE API client for @transo/transo-lab-live.
 * Uses `fetch()` with credentials:'same-origin' so both Browser HTTP and
 * Transo Desktop's Electron fetch bridge work seamlessly.
 */
import { ROUTES } from '../shared/constants.ts'
import type {
  AgentDispatchReceipt,
  BananaCapture,
  BananaGenerateRequest,
  LabConfigPatch,
  LabControlRequest,
  LabDispatchRequest,
  LabRuntimeConfigView,
  LabSseMessage,
  LabWorldSnapshot,
} from '../shared/protocol.ts'

export interface ApiResult<T> {
  readonly ok: boolean
  readonly data?: T
  readonly error?: string
}

export type LabConfigUpdatePayload = LabConfigPatch & {
  /** Optional runtime Gemini API key sent over HTTPS/local IPC (never echoed back by host). */
  readonly bananaApiKey?: string
}

export function assetUrl(assetId: string): string {
  return `${ROUTES.asset}?id=${encodeURIComponent(assetId)}`
}

async function parseJsonSafe<T>(response: Response): Promise<T | undefined> {
  try {
    return (await response.json()) as T
  } catch {
    return undefined
  }
}

function extractError(body: unknown, status: number): string {
  if (body !== null && typeof body === 'object') {
    const rec = body as Record<string, unknown>
    if (typeof rec.error === 'string' && rec.error.trim() !== '') return rec.error
    if (typeof rec.message === 'string' && rec.message.trim() !== '') return rec.message
  }
  return `HTTP ${String(status)}`
}

export async function fetchLabState(signal?: AbortSignal): Promise<ApiResult<LabWorldSnapshot>> {
  try {
    const res = await fetch(ROUTES.state, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      signal: signal ?? null,
    })
    const body = await parseJsonSafe<Record<string, unknown>>(res)
    if (!res.ok || body === undefined) {
      return { ok: false, error: extractError(body, res.status) }
    }
    const snapshot = (body.snapshot ?? body) as LabWorldSnapshot
    return { ok: true, data: snapshot }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, error: 'aborted' }
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export type LabClientControlRequest = LabControlRequest | { readonly action: 'step' }

export async function postLabControl(
  req: LabClientControlRequest,
): Promise<ApiResult<{ snapshot?: LabWorldSnapshot }>> {
  try {
    const res = await fetch(ROUTES.control, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(req),
    })
    const body = await parseJsonSafe<Record<string, unknown>>(res)
    if (!res.ok) return { ok: false, error: extractError(body, res.status) }
    const snapshot = (body?.snapshot ?? (body?.runId !== undefined ? body : undefined)) as
      | LabWorldSnapshot
      | undefined
    return { ok: true, data: { snapshot } }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function postLabDispatch(
  req: Partial<LabDispatchRequest>,
): Promise<ApiResult<{ receipt?: AgentDispatchReceipt; snapshot?: LabWorldSnapshot }>> {
  try {
    const res = await fetch(ROUTES.dispatch, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        mode: req.mode ?? 'followup',
        attachLatestImage: req.attachLatestImage ?? true,
        bypassCooldown: req.bypassCooldown ?? true,
        ...(req.sessionId !== undefined ? { sessionId: req.sessionId } : {}),
        ...(req.eventId !== undefined ? { eventId: req.eventId } : {}),
        ...(req.alertId !== undefined ? { alertId: req.alertId } : {}),
        ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
      }),
    })
    const body = await parseJsonSafe<Record<string, unknown>>(res)
    if (!res.ok) return { ok: false, error: extractError(body, res.status) }
    return {
      ok: true,
      data: {
        receipt: body?.receipt as AgentDispatchReceipt | undefined,
        snapshot: body?.snapshot as LabWorldSnapshot | undefined,
      },
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function postBananaGenerate(
  req: Partial<BananaGenerateRequest>,
): Promise<ApiResult<{ capture?: BananaCapture; snapshot?: LabWorldSnapshot }>> {
  try {
    const res = await fetch(ROUTES.bananaGenerate, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        camera: req.camera ?? 'overhead',
        aspectRatio: req.aspectRatio ?? '16:9',
        forcePresetFallback: req.forcePresetFallback ?? false,
        notifyAgent: req.notifyAgent ?? false,
        ...(req.focusWell !== undefined ? { focusWell: req.focusWell } : {}),
        ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
        ...(req.caption !== undefined ? { caption: req.caption } : {}),
      }),
    })
    const body = await parseJsonSafe<Record<string, unknown>>(res)
    if (!res.ok) return { ok: false, error: extractError(body, res.status) }
    return {
      ok: true,
      data: {
        capture: body?.capture as BananaCapture | undefined,
        snapshot: body?.snapshot as LabWorldSnapshot | undefined,
      },
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function postLabConfig(
  patch: LabConfigUpdatePayload,
): Promise<ApiResult<{ config?: LabRuntimeConfigView; snapshot?: LabWorldSnapshot }>> {
  try {
    const res = await fetch(ROUTES.config, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(patch),
    })
    const body = await parseJsonSafe<Record<string, unknown>>(res)
    if (!res.ok) return { ok: false, error: extractError(body, res.status) }
    return {
      ok: true,
      data: {
        config: body?.config as LabRuntimeConfigView | undefined,
        snapshot: body?.snapshot as LabWorldSnapshot | undefined,
      },
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Consume the SSE stream over fetch() (works across browser HTTP and Electron's fetch bridge),
 * falling back to EventSource if response.body streaming isn't available.
 */
export async function consumeLabEvents(
  signal: AbortSignal,
  onMessage: (msg: LabSseMessage) => void,
  onOpen?: () => void,
): Promise<void> {
  const response = await fetch(ROUTES.events, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { accept: 'text/event-stream' },
    signal,
  })
  if (!response.ok) {
    throw new Error(`SSE HTTP ${String(response.status)}`)
  }
  if (response.body === null) {
    // Fallback to native EventSource if ReadableStream body is absent
    await new Promise<void>((resolve, reject) => {
      if (typeof EventSource === 'undefined') {
        reject(new Error('SSE stream unsupported'))
        return
      }
      const es = new EventSource(ROUTES.events, { withCredentials: true })
      const cleanup = (): void => {
        es.close()
        signal.removeEventListener('abort', onAbort)
      }
      const onAbort = (): void => {
        cleanup()
        resolve()
      }
      signal.addEventListener('abort', onAbort)
      es.onopen = () => { onOpen?.() }
      es.onmessage = (ev) => {
        if (typeof ev.data !== 'string' || ev.data === '') return
        try {
          onMessage(JSON.parse(ev.data) as LabSseMessage)
        } catch {
          // ignore malformed frame
        }
      }
      es.onerror = () => {
        cleanup()
        reject(new Error('EventSource disconnected'))
      }
    })
    return
  }

  onOpen?.()
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const lines = frame.split(/\r?\n/)
        const dataLines: string[] = []
        for (const line of lines) {
          if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trimStart())
          }
        }
        const data = dataLines.join('\n')
        if (data !== '') {
          try {
            onMessage(JSON.parse(data) as LabSseMessage)
          } catch {
            // ignore malformed JSON frame
          }
        }
        boundary = buffer.indexOf('\n\n')
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
