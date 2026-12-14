import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ROUTES } from '../src/shared/constants.ts'
import {
  LabSseMessageSchema,
  LabWorldSnapshotSchema,
  type LabSseMessage,
} from '../src/shared/protocol.ts'
import { AgentBridge, type ImmutableUserMessage } from '../src/host/agent-bridge.ts'
import { Banana3ContentService, isValidAssetId } from '../src/host/banana.ts'
import { registerRoutes, type FetchRegistration } from '../src/host/routes.ts'
import { LabLiveSimulator } from '../src/host/simulator.ts'

// Minimal valid 1x1 PNG binary for mocked live Gemini Nano Banana 3 responses.
const SAMPLE_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII='

test('Banana3ContentService loads all 6 presets, rejects path traversal, supports live Gemini API + fallback', async () => {
  const tempDataDir = await mkdtemp(join(tmpdir(), 'lab-live-banana-test-'))
  try {
    const fetchCalls: { url: string; headers: Record<string, string>; body: unknown }[] = []
    let mockMode: 'ok' | 'http_error' | 'network_error' = 'ok'

    const banana = new Banana3ContentService({
      dataDir: tempDataDir,
      getEnvApiKey: () => undefined,
      fetchImpl: async (input, init) => {
        const url = String(input)
        const headers = (init?.headers ?? {}) as Record<string, string>
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
        fetchCalls.push({ url, headers, body })

        if (mockMode === 'network_error') {
          throw new Error('simulated network timeout')
        }
        if (mockMode === 'http_error') {
          return new Response('quota exceeded', { status: 429 })
        }
        return Response.json({
          candidates: [
            {
              content: {
                parts: [
                  { text: 'Live Nano Banana 3 QC frame of well C4' },
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: SAMPLE_1X1_PNG_BASE64,
                    },
                  },
                ],
              },
            },
          ],
        })
      },
    })

    // 1. All 6 preset JPEG assets exist and read cleanly.
    const expectedIds = [
      'workstation-overview',
      'plate-dispensing',
      'well-bubble-anomaly',
      'incubator-telemetry-view',
      'plate-fluorescence-scan',
      'arm-torque-hold',
    ]
    assert.equal(banana.listPresets().length, 6)
    for (const id of expectedIds) {
      const asset = await banana.readAssetBytes(id)
      assert.ok(asset, `Preset "${id}" must exist on disk`)
      assert.equal(asset.mimeType, 'image/jpeg')
      assert.ok(asset.bytes.byteLength > 100_000)
      assert.equal(asset.bytes[0], 0xff)
      assert.equal(asset.bytes[1], 0xd8)
    }

    // 2. Strict path traversal & invalid asset id rejection.
    for (const badId of ['', '..', '../package.json', 'a/b', 'a\\b', '..\\secret', 'foo/../bar', '.hidden']) {
      assert.equal(isValidAssetId(badId), false, `Expected "${badId}" to be rejected`)
      assert.equal(await banana.readAssetBytes(badId), null)
    }

    // 3. Without API key, capture cleanly falls back to preset.
    assert.equal(banana.isLiveConfigured(), false)
    const presetCapture = await banana.capture({
      camera: 'well_closeup',
      focusWell: 'C4',
    })
    assert.equal(presetCapture.source, 'banana-preset')
    assert.equal(presetCapture.assetId, 'well-bubble-anomaly')
    assert.equal(fetchCalls.length, 0)

    // 4. Configure runtime API key -> performs live gemini-nano-banana-3:generateContent call, saves file!
    banana.setRuntimeApiKey('secret-test-gemini-key')
    assert.equal(banana.isLiveConfigured(), true)

    const liveCapture = await banana.capture({
      camera: 'well_closeup',
      focusWell: 'C4',
      promptHint: 'Inspect meniscus in well C4',
    })
    assert.equal(liveCapture.source, 'banana-live')
    assert.equal(liveCapture.mimeType, 'image/png')
    assert.equal(liveCapture.width, 1)
    assert.equal(liveCapture.height, 1)
    assert.ok(liveCapture.url.startsWith(`${ROUTES.asset}?id=`))
    assert.ok(existsSync(liveCapture.localPath))

    assert.equal(fetchCalls.length, 1)
    assert.equal(
      fetchCalls[0]!.url,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent',
    )
    assert.equal(fetchCalls[0]!.headers['x-goog-api-key'], 'secret-test-gemini-key')
    const reqBody = fetchCalls[0]!.body as { generationConfig: { responseModalities: string[] } }
    assert.deepEqual(reqBody.generationConfig.responseModalities, ['TEXT', 'IMAGE'])

    // Live capture bytes can be served back by assetId.
    const liveBytes = await banana.readAssetBytes(liveCapture.assetId)
    assert.ok(liveBytes)
    assert.equal(liveBytes.mimeType, 'image/png')
    assert.deepEqual(liveBytes.bytes, Buffer.from(SAMPLE_1X1_PNG_BASE64, 'base64'))

    // 5. Fallback cleanly on HTTP 429 and network failure.
    mockMode = 'http_error'
    const fallbackHttp = await banana.capture({ camera: 'incubator' })
    assert.equal(fallbackHttp.source, 'banana-preset')
    assert.equal(fallbackHttp.assetId, 'incubator-telemetry-view')

    mockMode = 'network_error'
    const fallbackNet = await banana.capture({ camera: 'arm_closeup' })
    assert.equal(fallbackNet.source, 'banana-preset')
    assert.equal(fallbackNet.assetId, 'arm-torque-hold')
  } finally {
    await rm(tempDataDir, { recursive: true, force: true })
  }
})

test('HTTP and SSE routes serve state, assets, controls, config, manual dispatch, and live SSE frames', async () => {
  const tempDataDir = await mkdtemp(join(tmpdir(), 'lab-live-routes-test-'))
  const pluginAbort = new AbortController()
  const routes = new Map<string, FetchRegistration>()

  const banana = new Banana3ContentService({
    dataDir: tempDataDir,
    getEnvApiKey: () => undefined,
  })
  const receivedPrompts: ImmutableUserMessage[] = []
  let simRef: LabLiveSimulator | undefined
  const bridge = new AgentBridge({
    banana,
    autoCallAgent: true,
    wakeupCooldownMs: 0,
    agents: {
      get: id => (id === 'sess-main'
        ? {
            id: 'sess-main',
            followup: msg => { receivedPrompts.push(msg) },
            steer: msg => { receivedPrompts.push(msg) },
            inject: msg => { receivedPrompts.push(msg) },
          }
        : undefined),
      list: () => [
        {
          id: 'sess-main',
          followup: msg => { receivedPrompts.push(msg) },
          steer: msg => { receivedPrompts.push(msg) },
          inject: msg => { receivedPrompts.push(msg) },
        },
      ],
    },
    onReceiptUpdate: (eventId, receipt) => {
      simRef?.updateEventReceipt(eventId, receipt)
    },
  })
  const simulator = new LabLiveSimulator({
    banana,
    getConfigView: () => bridge.getConfigView(),
  })
  simRef = simulator

  const disposeRoutes = registerRoutes(
    {
      fetch: {
        register: (route) => {
          routes.set(route.path, route)
          return () => { routes.delete(route.path) }
        },
      },
    },
    {
      simulator,
      banana,
      agentBridge: bridge,
      signal: pluginAbort.signal,
      sseHeartbeatMs: 60_000,
    },
  )

  const callRoute = async (path: string, init?: RequestInit): Promise<Response> => {
    const basePath = path.split('?')[0]!
    const route = routes.get(basePath)
    assert.ok(route, `Route ${basePath} not registered`)
    return route.fetch(new Request(`http://localhost${path}`, init))
  }

  try {
    // 1. All 7 routes are registered.
    assert.equal(routes.size, 7)

    // 2. GET /api/lab-live/state returns valid LabWorldSnapshot.
    const stateRes = await callRoute(ROUTES.state)
    assert.equal(stateRes.status, 200)
    const stateJson = LabWorldSnapshotSchema.parse(await stateRes.json())
    assert.equal(stateJson.wells.length, 96)
    assert.equal(stateJson.config.bananaLiveConfigured, false)

    // 3. GET /api/lab-live/asset serves preset JPEG and rejects traversal / missing.
    const okAssetRes = await callRoute(`${ROUTES.asset}?id=well-bubble-anomaly`)
    assert.equal(okAssetRes.status, 200)
    assert.equal(okAssetRes.headers.get('content-type'), 'image/jpeg')
    const okBytes = new Uint8Array(await okAssetRes.arrayBuffer())
    assert.ok(okBytes.byteLength > 100_000)

    const badAssetRes = await callRoute(`${ROUTES.asset}?id=../package.json`)
    assert.equal(badAssetRes.status, 400)

    const missingAssetRes = await callRoute(`${ROUTES.asset}?id=does-not-exist`)
    assert.equal(missingAssetRes.status, 404)

    // 4. Open SSE stream and collect initial + live frames.
    const sseAbort = new AbortController()
    const sseRes = await callRoute(ROUTES.events, { signal: sseAbort.signal })
    assert.equal(sseRes.status, 200)
    assert.ok(sseRes.headers.get('content-type')?.includes('text/event-stream'))
    const reader = sseRes.body!.getReader()
    const decoder = new TextDecoder()

    const parsedFrames: LabSseMessage[] = []
    let buffer = ''
    const drainNextChunk = async (): Promise<void> => {
      const { value, done } = await reader.read()
      if (done || !value) return
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split('\n\n')
      buffer = parts.pop() ?? ''
      for (const chunk of parts) {
        if (chunk.startsWith('data: ')) {
          parsedFrames.push(LabSseMessageSchema.parse(JSON.parse(chunk.slice(6))))
        }
      }
    }

    // Initial hello + state frames arrive immediately.
    while (parsedFrames.length < 2) {
      await drainNextChunk()
    }
    assert.equal(parsedFrames[0]?.type, 'hello')
    assert.equal(parsedFrames[1]?.type, 'state')

    // 5. POST /api/lab-live/control (bind_session, step, inject_anomaly, invalid -> 400)
    const bindRes = await callRoute(ROUTES.control, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'bind_session', sessionId: 'sess-main' }),
    })
    assert.equal(bindRes.status, 200)

    const stepRes = await callRoute(ROUTES.control, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'step' }),
    })
    assert.equal(stepRes.status, 200)

    const badCtrlRes = await callRoute(ROUTES.control, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'not_a_real_action' }),
    })
    assert.equal(badCtrlRes.status, 400)

    // 6. POST /api/lab-live/config updates runtime API key without EVER echoing raw key!
    const secretKey = 'AIza-SUPER-SECRET-TEST-KEY-9999'
    const cfgRes = await callRoute(ROUTES.config, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        autoCallAgent: true,
        wakeupCooldownMs: 2500,
        bananaApiKey: secretKey,
      }),
    })
    assert.equal(cfgRes.status, 200)
    const cfgText = await cfgRes.text()
    assert.ok(!cfgText.includes(secretKey), 'Raw API key must NEVER be exposed in responses!')
    const cfgJson = JSON.parse(cfgText) as { ok: boolean; config: { bananaLiveConfigured: boolean; wakeupCooldownMs: number } }
    assert.equal(cfgJson.ok, true)
    assert.equal(cfgJson.config.bananaLiveConfigured, true)
    assert.equal(cfgJson.config.wakeupCooldownMs, 2500)

    // 7. POST /api/lab-live/banana/generate (with preset fallback)
    const genRes = await callRoute(ROUTES.bananaGenerate, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        camera: 'plate_scan',
        forcePresetFallback: true,
      }),
    })
    assert.equal(genRes.status, 200)
    const genJson = (await genRes.json()) as { ok: boolean; capture: { assetId: string; source: string } }
    assert.equal(genJson.ok, true)
    assert.equal(genJson.capture.assetId, 'plate-fluorescence-scan')
    assert.equal(genJson.capture.source, 'banana-preset')

    // 8. POST /api/lab-live/dispatch manually wakes left Main Agent & broadcasts agent_notified SSE frame!
    const dispatchRes = await callRoute(ROUTES.dispatch, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'followup',
        prompt: 'Analyze current assay telemetry',
        attachLatestImage: true,
        bypassCooldown: true,
      }),
    })
    assert.equal(dispatchRes.status, 200)
    const dispatchJson = (await dispatchRes.json()) as { ok: boolean; receipt: { status: string; sessionId: string } }
    assert.equal(dispatchJson.ok, true)
    assert.equal(dispatchJson.receipt.status, 'woken')
    assert.equal(dispatchJson.receipt.sessionId, 'sess-main')
    assert.equal(receivedPrompts.length, 1)

    // Drain SSE frames and verify event, config_updated, and agent_notified arrived!
    const seenTypes = new Set(parsedFrames.map(f => f.type))
    for (let i = 0; i < 20 && (!seenTypes.has('event') || !seenTypes.has('config_updated') || !seenTypes.has('agent_notified')); i++) {
      await drainNextChunk()
      for (const f of parsedFrames) seenTypes.add(f.type)
    }
    assert.ok(seenTypes.has('event'), 'Expected live event SSE frame')
    assert.ok(seenTypes.has('config_updated'), 'Expected config_updated SSE frame')
    assert.ok(seenTypes.has('agent_notified'), 'Expected agent_notified SSE frame')

    // Abort SSE cleanly.
    sseAbort.abort()
    await reader.cancel()
  } finally {
    pluginAbort.abort()
    disposeRoutes()
    simulator.dispose()
    await rm(tempDataDir, { recursive: true, force: true })
  }
})
