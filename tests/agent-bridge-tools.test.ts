import assert from 'node:assert/strict'
import test from 'node:test'
import { PLUGIN_ID } from '../src/shared/constants.ts'
import {
  AgentBridge,
  type AdmittedContentPart,
  type ImmutableUserMessage,
  type LiveAgentLike,
  type PromptAdmissionPart,
} from '../src/host/agent-bridge.ts'
import { Banana3ContentService } from '../src/host/banana.ts'
import { apply, type HostContextLike } from '../src/host/index.ts'
import { LabLiveSimulator } from '../src/host/simulator.ts'
import {
  buildLabLiveToolDefinitions,
  LAB_LIVE_TOOL_NAMES,
  registerLabLivePromptSection,
  registerLabLiveTools,
  type DshJsonSchemaNode,
  type DshToolDefinition,
} from '../src/host/tools.ts'

const ALLOWED_CONSTRAINT_KEYS = new Set([
  'type',
  'oneOf',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
])
const ALLOWED_ANNOTATION_KEYS = new Set(['description', 'title', 'default', 'examples'])
const ALLOWED_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const ONE_OF_SIBLING_KEYS = ['properties', 'required', 'additionalProperties', 'items', 'enum', 'const']

/** Mirrors `@deepseek-ai/dsh-tools/src/json-schema.ts` strict schema subset enforcement. */
function assertDshSupportedJsonSchema(node: unknown, path = 'schema'): void {
  assert.ok(typeof node === 'object' && node !== null && !Array.isArray(node), `${path} must be object`)
  const record = node as Record<string, unknown>

  for (const key of Object.keys(record)) {
    assert.ok(
      ALLOWED_CONSTRAINT_KEYS.has(key) || ALLOWED_ANNOTATION_KEYS.has(key),
      `${path}.${key} is NOT supported by DSH enforced JSON Schema subset`,
    )
  }

  const hasType = Object.hasOwn(record, 'type')
  const hasOneOf = Object.hasOwn(record, 'oneOf')
  assert.ok(!(hasType && hasOneOf), `${path} cannot declare both type and oneOf`)

  if (hasOneOf) {
    for (const key of ONE_OF_SIBLING_KEYS) {
      assert.ok(!Object.hasOwn(record, key), `${path}.${key} is forbidden beside oneOf`)
    }
    assert.ok(Array.isArray(record.oneOf) && record.oneOf.length >= 2, `${path}.oneOf needs >= 2 branches`)
    record.oneOf.forEach((branch, idx) => assertDshSupportedJsonSchema(branch, `${path}.oneOf[${idx}]`))
    return
  }

  if (!hasType) return

  const type = record.type
  assert.ok(typeof type === 'string' && ALLOWED_TYPES.has(type), `${path}.type "${String(type)}" invalid`)

  if (type === 'object') {
    if (Object.hasOwn(record, 'additionalProperties')) {
      assert.equal(typeof record.additionalProperties, 'boolean', `${path}.additionalProperties must be boolean`)
    }
    const props = (record.properties ?? {}) as Record<string, unknown>
    if (Object.hasOwn(record, 'properties')) {
      assert.ok(typeof props === 'object' && props !== null && !Array.isArray(props))
      for (const [k, v] of Object.entries(props)) {
        assertDshSupportedJsonSchema(v, `${path}.properties.${k}`)
      }
    }
    if (Object.hasOwn(record, 'required')) {
      assert.ok(Array.isArray(record.required))
      for (const reqKey of record.required) {
        assert.equal(typeof reqKey, 'string')
        assert.ok(Object.hasOwn(props, reqKey), `${path}.required names "${reqKey}" missing from properties`)
      }
    }
  } else if (type === 'array') {
    if (Object.hasOwn(record, 'items')) {
      assertDshSupportedJsonSchema(record.items, `${path}.items`)
    }
  } else if (Object.hasOwn(record, 'enum')) {
    assert.ok(Array.isArray(record.enum) && record.enum.length > 0, `${path}.enum must be non-empty array`)
  }
}

/** Validate a runtime return value against a DSH JSON Schema node. */
function assertValueMatchesDshSchema(schema: DshJsonSchemaNode, value: unknown, path = 'value'): void {
  if (schema.oneOf) {
    let matches = 0
    for (const branch of schema.oneOf) {
      try {
        assertValueMatchesDshSchema(branch, value, path)
        matches += 1
      } catch {
        // branch did not match
      }
    }
    assert.equal(matches, 1, `${path} must match exactly 1 oneOf branch (matched ${matches})`)
    return
  }
  switch (schema.type) {
    case 'object': {
      assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value), `${path} must be object`)
      const obj = value as Record<string, unknown>
      const props = schema.properties ?? {}
      for (const req of schema.required ?? []) {
        assert.ok(Object.hasOwn(obj, req) && obj[req] !== undefined, `${path} missing required "${req}"`)
      }
      if (schema.additionalProperties === false) {
        for (const key of Object.keys(obj)) {
          assert.ok(Object.hasOwn(props, key), `${path}.${key} not declared`)
        }
      }
      for (const [key, propSchema] of Object.entries(props)) {
        if (Object.hasOwn(obj, key) && obj[key] !== undefined) {
          assertValueMatchesDshSchema(propSchema, obj[key], `${path}.${key}`)
        }
      }
      break
    }
    case 'array': {
      assert.ok(Array.isArray(value), `${path} must be array`)
      if (schema.items) {
        value.forEach((item, idx) => assertValueMatchesDshSchema(schema.items!, item, `${path}[${idx}]`))
      }
      break
    }
    case 'string': {
      assert.equal(typeof value, 'string', `${path} must be string`)
      const strVal = value as string
      if (schema.enum) assert.ok(schema.enum.includes(strVal), `${path} "${strVal}" not in enum`)
      break
    }
    case 'number':
      assert.ok(typeof value === 'number' && Number.isFinite(value), `${path} must be finite number`)
      break
    case 'integer':
      assert.ok(typeof value === 'number' && Number.isInteger(value), `${path} must be integer`)
      break
    case 'boolean':
      assert.equal(typeof value, 'boolean', `${path} must be boolean`)
      break
    case 'null':
      assert.equal(value, null, `${path} must be null`)
      break
    default:
      break
  }
}

interface MockAgentRecord {
  readonly agent: LiveAgentLike
  readonly followups: ImmutableUserMessage[]
  readonly steers: ImmutableUserMessage[]
  readonly injects: ImmutableUserMessage[]
}

function createMockAgent(
  id: string,
  modelSelection?: { provider: string; model: string },
): MockAgentRecord {
  const followups: ImmutableUserMessage[] = []
  const steers: ImmutableUserMessage[] = []
  const injects: ImmutableUserMessage[] = []
  const agent: LiveAgentLike = {
    id,
    status: 'idle',
    model: modelSelection ? { current: () => modelSelection } : undefined,
    followup: (msg) => { followups.push(msg) },
    steer: (msg) => { steers.push(msg) },
    inject: (msg) => { injects.push(msg) },
  }
  return { agent, followups, steers, injects }
}

test('AgentBridge dispatches followup, steer, inject with cooldown, manual gate, and multimodal image admission', async () => {
  const banana = new Banana3ContentService({ getEnvApiKey: () => undefined })
  const simulator = new LabLiveSimulator({ banana })

  const visionAgent = createMockAgent('session-vision', { provider: 'gemini', model: 'gemini-2.5-pro' })
  const textOnlyAgent = createMockAgent('session-text', { provider: 'deepseek', model: 'deepseek-chat' })

  const agentsMap = new Map<string, LiveAgentLike>([
    [visionAgent.agent.id, visionAgent.agent],
    [textOnlyAgent.agent.id, textOnlyAgent.agent],
  ])

  const admittedCalls: (readonly PromptAdmissionPart[])[] = []
  let nowMs = 1_700_000_000_000
  const notified: { eventId: string; status: string }[] = []

  const bridge = new AgentBridge({
    banana,
    autoCallAgent: true,
    wakeupCooldownMs: 5000,
    now: () => nowMs,
    agents: {
      get: id => agentsMap.get(id),
      list: () => [...agentsMap.values()],
    },
    llm: {
      resolveModelInfo: async (_provider, model) => {
        if (model === 'gemini-2.5-pro') return { inputModalities: ['text', 'image'] }
        return { inputModalities: ['text'] }
      },
    },
    attachments: {
      admitPromptContent: async (parts) => {
        admittedCalls.push(parts)
        return parts.map((part): AdmittedContentPart => {
          if (part.type === 'text') return { type: 'text', text: part.text }
          return {
            type: 'image',
            attachment: {
              attachmentId: 'att-banana-1',
              mediaType: part.mediaType,
              bytes: Buffer.byteLength(part.data, 'base64'),
              width: 1344,
              height: 756,
              name: part.name,
            },
          }
        })
      },
    },
    onReceiptUpdate: (eventId, receipt) => {
      simulator.updateEventReceipt(eventId, receipt)
    },
  })
  bridge.onAgentNotified((eventId, receipt) => {
    notified.push({ eventId, status: receipt.status })
  })

  try {
    // 1. Bind vision agent and trigger bubble anomaly -> wakes via followup WITH Nano Banana 3 image!
    bridge.setBoundSessionId(visionAgent.agent.id)
    const { event: bubbleEvent } = simulator.injectAnomaly('bubble', 'C4')
    const r1 = await bridge.handleEvent(bubbleEvent)
    assert.ok(r1)
    assert.equal(r1.status, 'woken')
    assert.equal(r1.mode, 'followup')
    assert.equal(r1.sessionId, 'session-vision')
    assert.equal(r1.imageAttached, true)
    assert.equal(visionAgent.followups.length, 1)
    assert.equal(admittedCalls.length, 1)

    const msg = visionAgent.followups[0]!
    assert.equal(msg.role, 'user')
    assert.equal(msg.source.kind, PLUGIN_ID)
    assert.equal(msg.source.form, 'notice')
    assert.ok(msg.source.summary.length > 0 && msg.source.summary.length <= 120)
    assert.ok(Object.isFrozen(msg), 'UserMessage must be frozen')
    assert.ok(Object.isFrozen(msg.content), 'UserMessage content must be deep-frozen')
    assert.equal(msg.content.length, 2)
    assert.equal(msg.content[1]?.type, 'image')

    // Verify canonical base64 JPEG was passed to admitPromptContent.
    const admittedImg = admittedCalls[0]![1]!
    assert.equal(admittedImg.type, 'image')
    assert.equal(admittedImg.mediaType, 'image/jpeg')
    const decoded = Buffer.from(admittedImg.data, 'base64')
    assert.equal(decoded[0], 0xff)
    assert.equal(decoded[1], 0xd8)

    // 2. Cooldown blocks second immediate bubble wakeup within 5000 ms.
    nowMs += 1000
    const { event: bubbleEvent2 } = simulator.injectAnomaly('bubble', 'C4')
    const r2 = await bridge.handleEvent(bubbleEvent2)
    assert.equal(r2?.status, 'skipped_cooldown')
    assert.equal(visionAgent.followups.length, 1)

    // 3. `force: true` bypasses cooldown and supports `steer` mode!
    const r3 = await bridge.handleEvent(bubbleEvent2, { mode: 'steer', force: true })
    assert.equal(r3?.status, 'woken')
    assert.equal(r3?.mode, 'steer')
    assert.equal(visionAgent.steers.length, 1)

    // 4. Text-only model gracefully falls back to text-only with localPath & caption.
    nowMs += 10_000
    bridge.setBoundSessionId(textOnlyAgent.agent.id)
    const { event: driftEvent } = simulator.injectAnomaly('temp_drift')
    const r4 = await bridge.handleEvent(driftEvent)
    assert.equal(r4?.status, 'woken')
    assert.equal(r4?.sessionId, 'session-text')
    assert.equal(r4?.imageAttached, false)
    assert.equal(textOnlyAgent.followups.length, 1)
    assert.equal(textOnlyAgent.followups[0]!.content.length, 1)
    const textPart = textOnlyAgent.followups[0]!.content[0] as { type: string; text: string }
    assert.ok(textPart.text.includes('Local Image Path:'))
    assert.ok(textPart.text.includes('incubator-telemetry-view.jpg'))

    // 5. `inject` policy calls `agent.inject()` without waking.
    const visionStageEvent = simulator.step()
    assert.ok(visionStageEvent)
    const injectReceipt = await bridge.handleEvent(driftEvent, { mode: 'inject' })
    assert.equal(injectReceipt?.status, 'injected')
    assert.equal(textOnlyAgent.injects.length, 1)

    // 6. Manual mode (`autoCallAgent: false`) skips automatic wakeup, while manual dispatch succeeds!
    bridge.updateConfig({ autoCallAgent: false })
    nowMs += 10_000
    const { event: torqueEvent } = simulator.injectAnomaly('arm_torque')
    const rManualSkip = await bridge.handleEvent(torqueEvent)
    assert.equal(rManualSkip?.status, 'skipped_manual')

    const rManualForce = await bridge.dispatchManual(
      {
        mode: 'followup',
        eventId: torqueEvent.eventId,
        attachLatestImage: true,
        bypassCooldown: true,
        prompt: 'Please inspect and clear the Z-axis torque hold.',
      },
      simulator.getSnapshot(),
      id => simulator.getEventById(id),
    )
    assert.equal(rManualForce.status, 'woken')
    assert.equal(textOnlyAgent.followups.length, 2)

    // 7. Attachment admission failure gracefully degrades to text-only (never fails wakeup).
    const failingBridge = new AgentBridge({
      banana,
      agents: { get: id => agentsMap.get(id), list: () => [visionAgent.agent] },
      llm: { resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }) },
      attachments: {
        admitPromptContent: async () => {
          throw new Error('storage full')
        },
      },
    })
    const rFallback = await failingBridge.handleEvent(torqueEvent, { force: true })
    assert.equal(rFallback?.status, 'woken')
    assert.equal(rFallback?.imageAttached, false)

    // 8. Disposing bound agent clears/falls back cleanly, and empty registry returns `no_session`.
    agentsMap.clear()
    bridge.handleAgentDisposed(textOnlyAgent.agent)
    const rNoSession = await bridge.handleEvent(torqueEvent, { force: true })
    assert.equal(rNoSession?.status, 'no_session')
    assert.ok(notified.length >= 6)
  } finally {
    simulator.dispose()
  }
})

test('All 5 lab_live_* tools pass DSH strict JSON Schema checks and execute end-to-end recovery', async () => {
  const banana = new Banana3ContentService({ getEnvApiKey: () => undefined })
  const simulator = new LabLiveSimulator({ banana })
  const registered = new Map<string, DshToolDefinition>()

  const disposeTools = registerLabLiveTools(
    {
      register: (def) => {
        // Validate strict DSH schema subset at registration time!
        assertDshSupportedJsonSchema(def.parameters, `${def.name}.parameters`)
        assert.equal(def.parameters.type, 'object')
        assert.ok(def.output && typeof def.output.render === 'function')
        assertDshSupportedJsonSchema(def.output.schema, `${def.name}.output.schema`)
        registered.set(def.name, def)
        return () => { registered.delete(def.name) }
      },
    },
    simulator,
  )

  let registeredSectionName = ''
  const disposeSection = registerLabLivePromptSection({
    section: (sec) => {
      assert.equal(sec.interpolate, false)
      assert.ok(Number.isFinite(sec.order))
      assert.ok(sec.text.includes('lab_live_command_arm'))
      registeredSectionName = sec.name
      return () => { registeredSectionName = '' }
    },
  })

  try {
    assert.deepEqual([...registered.keys()], [...LAB_LIVE_TOOL_NAMES])
    assert.equal(registeredSectionName, 'transo-lab-live:wet-lab-agent')
    assert.equal(buildLabLiveToolDefinitions(simulator).length, 5)

    // 1. lab_live_control_run -> inject bubble anomaly
    const controlTool = registered.get('lab_live_control_run')!
    const controlOut = await controlTool.execute({
      action: 'inject_anomaly',
      anomalyKind: 'bubble',
      well: 'C4',
    })
    assertValueMatchesDshSchema(controlTool.output.schema, controlOut, 'lab_live_control_run.output')
    const renderedControl = controlTool.output.render({}, controlOut)
    assert.equal(renderedControl[0]?.type, 'text')

    // 2. lab_live_get_status -> sees active bubble alert
    const statusTool = registered.get('lab_live_get_status')!
    assert.equal(statusTool.isConcurrencySafe?.({}), true)
    const statusOut = (await statusTool.execute({ includeWells: true, includeEvents: true, eventLimit: 5 })) as {
      activeAlerts: { code: string; well: string | null }[]
      wells: { id: string; status: string }[]
    }
    assertValueMatchesDshSchema(statusTool.output.schema, statusOut, 'lab_live_get_status.output')
    assert.equal(statusOut.wells.length, 96)
    assert.equal(statusOut.activeAlerts[0]?.code, 'LIQUID_SHORTFALL_BUBBLE')
    assert.equal(statusOut.activeAlerts[0]?.well, 'C4')

    // 3. lab_live_command_arm -> reaspirate well C4
    const armTool = registered.get('lab_live_command_arm')!
    const armOut = (await armTool.execute({
      command: 'reaspirate_well',
      well: 'C4',
      volumeUl: 100,
      replaceTip: true,
      reason: 'Autonomous agent bubble recovery',
    })) as { ok: boolean; resolvedAlertIds: string[]; well: string | null }
    assertValueMatchesDshSchema(armTool.output.schema, armOut, 'lab_live_command_arm.output')
    assert.equal(armOut.ok, true)
    assert.equal(armOut.well, 'C4')
    assert.equal(armOut.resolvedAlertIds.length, 1)

    // 4. lab_live_adjust_telemetry -> clear thermal drift
    simulator.injectAnomaly('temp_drift')
    const telemetryTool = registered.get('lab_live_adjust_telemetry')!
    const telemetryOut = (await telemetryTool.execute({
      targetTempC: 37.0,
      co2Pct: 5.0,
      resetDrift: true,
      reason: 'Autonomous thermal stabilization',
    })) as { ok: boolean; tempDriftActive: boolean; resolvedAlertIds: string[] }
    assertValueMatchesDshSchema(telemetryTool.output.schema, telemetryOut, 'lab_live_adjust_telemetry.output')
    assert.equal(telemetryOut.ok, true)
    assert.equal(telemetryOut.tempDriftActive, false)
    assert.equal(telemetryOut.resolvedAlertIds.length, 1)

    // 5. lab_live_capture_banana -> capture well closeup
    const captureTool = registered.get('lab_live_capture_banana')!
    const captureOut = (await captureTool.execute({
      camera: 'well_closeup',
      focusWell: 'C4',
      forcePresetFallback: true,
    })) as { ok: boolean; assetId: string; source: string; focusWell: string | null }
    assertValueMatchesDshSchema(captureTool.output.schema, captureOut, 'lab_live_capture_banana.output')
    assert.equal(captureOut.ok, true)
    assert.equal(captureOut.assetId, 'well-bubble-anomaly')
    assert.equal(captureOut.source, 'banana-preset')
    assert.equal(captureOut.focusWell, 'C4')
  } finally {
    disposeTools()
    disposeSection()
    simulator.dispose()
  }
})

test('Host apply() mounts cleanly with optional services and disposes all resources cleanly', () => {
  const cleanups: (() => unknown)[] = []
  const registeredTools: string[] = []
  const registeredRoutes: string[] = []
  const listeners = new Map<string, ((...args: unknown[]) => unknown)[]>()

  const services: Record<string, unknown> = {
    tools: {
      register: (def: DshToolDefinition) => {
        registeredTools.push(def.name)
        return () => undefined
      },
    },
    systemPrompt: {
      section: () => () => undefined,
    },
    agents: {
      get: () => undefined,
      list: () => [],
    },
    connection: {
      fetch: {
        register: (route: { path: string }) => {
          registeredRoutes.push(route.path)
          return () => undefined
        },
      },
    },
  }

  const mockCtx: HostContextLike = {
    get: name => services[name],
    inject: (deps, cb) => {
      if (deps.every(d => services[d] !== undefined)) {
        cb(mockCtx)
      }
    },
    on: (event, listener) => {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {
        listeners.set(event, (listeners.get(event) ?? []).filter(fn => fn !== listener))
      }
    },
    effect: (fn) => {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return () => {
        if (typeof cleanup === 'function') cleanup()
      }
    },
    logger: () => ({
      info: () => undefined,
      warn: () => undefined,
    }),
  }

  apply(mockCtx, { enabled: true, autoStart: false })
  assert.equal(registeredTools.length, 5)
  assert.equal(registeredRoutes.length, 7)
  assert.ok((listeners.get('agent/created')?.length ?? 0) === 1)
  assert.ok((listeners.get('agent/disposed')?.length ?? 0) === 1)

  // Minimal host with no optional services must not throw either.
  const minimalCleanups: (() => unknown)[] = []
  apply(
    {
      inject: () => undefined,
      effect: (fn) => {
        const c = fn()
        if (typeof c === 'function') minimalCleanups.push(c)
      },
      logger: () => ({ info: () => undefined, warn: () => undefined }),
    },
    { enabled: true, autoStart: false },
  )

  for (const cleanup of [...cleanups, ...minimalCleanups]) cleanup()
})
