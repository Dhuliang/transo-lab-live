import { randomUUID } from 'node:crypto'
import {
  DEFAULT_WAKEUP_COOLDOWN_MS,
  PLUGIN_ID,
  SCHEMA_VERSION,
} from '../shared/constants.ts'
import type {
  AgentDispatchMode,
  AgentDispatchReceipt,
  BananaCapture,
  BananaCaptureMimeType,
  LabConfigPatch,
  LabDispatchRequest,
  LabRealWorldEvent,
  LabRuntimeConfigView,
  LabWorldSnapshot,
} from '../shared/protocol.ts'
import type { Banana3ContentService } from './banana.ts'

const CONTEXT_SUMMARY_MAX_CHARS = 120

export interface AgentModelSelectionLike {
  readonly provider: string
  readonly model: string
}

export interface PromptTextPart {
  readonly type: 'text'
  readonly text: string
}

export interface PromptEncodedImagePart {
  readonly type: 'image'
  readonly mediaType: BananaCaptureMimeType
  readonly data: string
  readonly name?: string
}

export type PromptAdmissionPart = PromptTextPart | PromptEncodedImagePart

export interface AdmittedContentPart {
  readonly type: string
  readonly [key: string]: unknown
}

export interface TransoLabLiveMessageSource {
  readonly kind: typeof PLUGIN_ID
  readonly form: 'notice'
  readonly summary: string
}

export interface ImmutableUserMessage {
  readonly id: string
  readonly role: 'user'
  readonly content: readonly AdmittedContentPart[]
  readonly source: TransoLabLiveMessageSource
}

export interface LiveAgentLike {
  readonly id: string
  readonly status?: 'idle' | 'running'
  readonly model?: {
    current?: () => Readonly<AgentModelSelectionLike> | undefined
  }
  followup(message: ImmutableUserMessage): void
  steer(message: ImmutableUserMessage): void
  inject(message: ImmutableUserMessage): void
}

export interface AgentRegistryLike {
  get(id: string): LiveAgentLike | undefined
  list(): LiveAgentLike[]
}

export interface LlmModelInfoLike {
  readonly inputModalities?: readonly string[]
}

export interface LlmServiceLike {
  resolveModelInfo?: (provider: string, model: string) => Promise<LlmModelInfoLike | undefined>
}

export interface AttachmentServiceLike {
  admitPromptContent?: (
    content: readonly PromptAdmissionPart[],
  ) => Promise<readonly AdmittedContentPart[]>
}

export interface BridgeLoggerLike {
  info(message: string, ...args: unknown[]): void
  warn(message: string, ...args: unknown[]): void
}

export interface AgentBridgeOptions {
  readonly banana: Banana3ContentService
  readonly autoCallAgent?: boolean
  readonly wakeupCooldownMs?: number
  readonly agents?: AgentRegistryLike
  readonly llm?: LlmServiceLike
  readonly attachments?: AttachmentServiceLike
  readonly logger?: BridgeLoggerLike
  readonly now?: () => number
  readonly onReceiptUpdate?: (eventId: string, receipt: AgentDispatchReceipt) => void
}

export interface DispatchEventOptions {
  readonly mode?: AgentDispatchMode
  readonly sessionId?: string
  readonly force?: boolean
  readonly bypassCooldown?: boolean
  readonly bypassManualGate?: boolean
  readonly attachImage?: boolean
  readonly mediaOverride?: BananaCapture | null
  readonly customPrompt?: string
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const prop of Object.values(value as Record<string, unknown>)) {
    deepFreeze(prop)
  }
  return value
}

function boundSummary(summary: string): string {
  const singleLine = summary.replace(/\s+/g, ' ').trim()
  if (singleLine.length <= CONTEXT_SUMMARY_MAX_CHARS) return singleLine
  return `${singleLine.slice(0, CONTEXT_SUMMARY_MAX_CHARS - 1)}…`
}

/**
 * Construct an immutable DSH-compatible `UserMessage` matching
 * `@deepseek-ai/dsh-llm`'s `createUserMessage` contract.
 */
export function createImmutableUserMessage(
  content: readonly AdmittedContentPart[],
  summary: string,
): ImmutableUserMessage {
  return deepFreeze(
    structuredClone({
      id: randomUUID(),
      role: 'user' as const,
      content: [...content],
      source: {
        kind: PLUGIN_ID,
        form: 'notice' as const,
        summary: boundSummary(summary),
      },
    }),
  )
}

function extractCooldownKey(event: LabRealWorldEvent): string {
  const code = typeof event.payload.code === 'string' ? event.payload.code : undefined
  if (code) return `alert:${code}`
  return `${event.category}:${event.stage}`
}

function formatInjectText(event: LabRealWorldEvent): string {
  const lines = [
    `[Transo Lab Live Real-World Notice] ${event.summary}`,
    `Stage: ${event.stage} | Device: ${event.device} | Category: ${event.category} | Severity: ${event.severity}`,
  ]
  if (event.media) {
    lines.push(
      `Optical Capture (${event.media.source}, ${event.media.camera}${event.media.focusWell ? `, well ${event.media.focusWell}` : ''}): ${event.media.caption} [localPath: ${event.media.localPath}]`,
    )
  }
  lines.push('```json')
  lines.push(JSON.stringify(event, null, 2))
  lines.push('```')
  return lines.join('\n')
}

function formatWakeupText(
  event: LabRealWorldEvent,
  media: BananaCapture | null,
  customPrompt?: string,
): string {
  const lines: string[] = [
    `[Transo Lab Live Real-World Event — Action Required]`,
    `Summary: ${event.summary}`,
    `Run: ${event.runId} | Stage: ${event.stage} | Device: ${event.device} | Severity: ${event.severity}`,
  ]

  const recommendedTool = typeof event.payload.recommendedTool === 'string'
    ? event.payload.recommendedTool
    : undefined
  const recommendedArgs = event.payload.recommendedArgs
  if (recommendedTool) {
    lines.push(
      `Recommended Action: call \`${recommendedTool}\` with ${JSON.stringify(recommendedArgs ?? {})}`,
    )
  }

  if (media) {
    lines.push(
      `Nano Banana 3 Optical Frame: camera=${media.camera}, focusWell=${media.focusWell ?? 'none'}, source=${media.source}, model=${media.model}`,
    )
    lines.push(`Visual Caption: ${media.caption}`)
    lines.push(`Local Image Path: ${media.localPath}`)
  }

  if (customPrompt && customPrompt.trim().length > 0) {
    lines.push(`Operator Instruction: ${customPrompt.trim()}`)
  }

  lines.push(
    'Guidance: Inspect the live Real-World JSON telemetry below (and attached optical capture if present), verify state via `lab_live_get_status` if needed, and execute autonomous recovery using `lab_live_command_arm`, `lab_live_adjust_telemetry`, `lab_live_control_run`, or `lab_live_capture_banana`.',
  )
  lines.push('```json')
  lines.push(JSON.stringify(event, null, 2))
  lines.push('```')
  return lines.join('\n')
}

/**
 * Bridges `LabLiveSimulator` Real-World JSON events into DSH's live Agent registry
 * (`ctx.agents`), with tiered `stream_only` / `inject` / `wakeup` policies,
 * per-alert-code cooldowns, and multimodal Nano Banana 3 image admission.
 */
export class AgentBridge {
  private readonly banana: Banana3ContentService
  private readonly logger?: BridgeLoggerLike
  private readonly now: () => number
  private readonly onReceiptUpdate?: (eventId: string, receipt: AgentDispatchReceipt) => void

  private agents: AgentRegistryLike | undefined
  private llm: LlmServiceLike | undefined
  private attachments: AttachmentServiceLike | undefined

  private autoCallAgent: boolean
  private wakeupCooldownMs: number
  private boundSessionId: string | null = null
  private readonly lastWakeupByKey = new Map<string, number>()

  private readonly notifiedListeners = new Set<(eventId: string, receipt: AgentDispatchReceipt) => void>()
  private readonly configListeners = new Set<(config: LabRuntimeConfigView) => void>()

  constructor(options: AgentBridgeOptions) {
    this.banana = options.banana
    this.autoCallAgent = options.autoCallAgent ?? true
    this.wakeupCooldownMs = options.wakeupCooldownMs ?? DEFAULT_WAKEUP_COOLDOWN_MS
    this.agents = options.agents
    this.llm = options.llm
    this.attachments = options.attachments
    this.logger = options.logger
    this.now = options.now ?? (() => Date.now())
    this.onReceiptUpdate = options.onReceiptUpdate
  }

  setAgentRegistry(registry: AgentRegistryLike | undefined): void {
    this.agents = registry
    this.notifyConfigUpdated()
  }

  setLlmService(llm: LlmServiceLike | undefined): void {
    this.llm = llm
  }

  setAttachmentService(attachments: AttachmentServiceLike | undefined): void {
    this.attachments = attachments
  }

  onAgentNotified(listener: (eventId: string, receipt: AgentDispatchReceipt) => void): () => void {
    this.notifiedListeners.add(listener)
    return () => {
      this.notifiedListeners.delete(listener)
    }
  }

  onConfigUpdated(listener: (config: LabRuntimeConfigView) => void): () => void {
    this.configListeners.add(listener)
    return () => {
      this.configListeners.delete(listener)
    }
  }

  /** Called by DSH `agent/created` listener. */
  handleAgentCreated(agent: LiveAgentLike): void {
    if (this.boundSessionId === null) {
      this.boundSessionId = agent.id
    }
    this.notifyConfigUpdated()
  }

  /** Called by DSH `agent/disposed` listener. */
  handleAgentDisposed(agent: LiveAgentLike): void {
    if (this.boundSessionId === agent.id) {
      const remaining = this.listLiveAgents().filter(item => item.id !== agent.id)
      this.boundSessionId = remaining.length > 0 ? remaining[remaining.length - 1]!.id : null
    }
    this.notifyConfigUpdated()
  }

  setBoundSessionId(sessionId: string | null): void {
    const normalized = typeof sessionId === 'string' && sessionId.trim().length > 0
      ? sessionId.trim()
      : null
    if (this.boundSessionId === normalized) return
    this.boundSessionId = normalized
    this.notifyConfigUpdated()
  }

  updateConfig(patch: LabConfigPatch & { bananaApiKey?: string | null }): LabRuntimeConfigView {
    if (patch.autoCallAgent !== undefined) {
      this.autoCallAgent = patch.autoCallAgent
    }
    if (patch.wakeupCooldownMs !== undefined) {
      this.wakeupCooldownMs = Math.max(0, Math.min(300_000, Math.round(patch.wakeupCooldownMs)))
    }
    if (patch.boundSessionId !== undefined) {
      this.boundSessionId = patch.boundSessionId
    }
    if (
      patch.bananaModel !== undefined
      || patch.bananaApiBaseUrl !== undefined
      || patch.bananaApiKey !== undefined
    ) {
      this.banana.updateConfig({
        model: patch.bananaModel,
        apiBaseUrl: patch.bananaApiBaseUrl,
        apiKey: patch.bananaApiKey,
      })
    }
    const view = this.getConfigView()
    this.notifyConfigUpdated(view)
    return view
  }

  private listLiveAgents(): LiveAgentLike[] {
    if (!this.agents || typeof this.agents.list !== 'function') return []
    try {
      return this.agents.list()
    } catch {
      return []
    }
  }

  getConfigView(): LabRuntimeConfigView {
    const live = this.listLiveAgents()
    return {
      autoCallAgent: this.autoCallAgent,
      wakeupCooldownMs: this.wakeupCooldownMs,
      bananaModel: this.banana.getModel(),
      bananaApiBaseUrl: this.banana.getApiBaseUrl(),
      bananaLiveConfigured: this.banana.isLiveConfigured(),
      boundSessionId: this.boundSessionId,
      liveAgentCount: live.length,
      availableSessionIds: live.map(agent => agent.id),
    }
  }

  resolveTargetAgent(explicitSessionId?: string): LiveAgentLike | undefined {
    if (!this.agents) return undefined
    if (explicitSessionId) {
      const explicit = this.agents.get(explicitSessionId)
      if (explicit) return explicit
    }
    if (this.boundSessionId) {
      const bound = this.agents.get(this.boundSessionId)
      if (bound) return bound
    }
    const live = this.listLiveAgents()
    return live.length > 0 ? live[live.length - 1] : undefined
  }

  private notifyConfigUpdated(view?: LabRuntimeConfigView): void {
    if (this.configListeners.size === 0) return
    const payload = view ?? this.getConfigView()
    for (const listener of this.configListeners) {
      try {
        listener(payload)
      } catch {
        // Isolate subscriber failures.
      }
    }
  }

  private publishReceipt(eventId: string, receipt: AgentDispatchReceipt): AgentDispatchReceipt {
    try {
      this.onReceiptUpdate?.(eventId, receipt)
    } catch {
      // Ignore storage callback errors.
    }
    for (const listener of this.notifiedListeners) {
      try {
        listener(eventId, receipt)
      } catch {
        // Isolate SSE listener errors.
      }
    }
    return receipt
  }

  private async canAttachImageForAgent(agent: LiveAgentLike): Promise<boolean> {
    if (!this.attachments || typeof this.attachments.admitPromptContent !== 'function') {
      return false
    }
    const selection = agent.model?.current?.()
    if (!selection || !this.llm || typeof this.llm.resolveModelInfo !== 'function') {
      return false
    }
    try {
      const info = await this.llm.resolveModelInfo(selection.provider, selection.model)
      return Array.isArray(info?.inputModalities) && info.inputModalities.includes('image')
    } catch (error: unknown) {
      this.logger?.warn(
        'resolveModelInfo(%s, %s) failed; falling back to text-only dispatch: %s',
        selection.provider,
        selection.model,
        error instanceof Error ? error.message : String(error),
      )
      return false
    }
  }

  private async preparePromptContent(
    agent: LiveAgentLike,
    text: string,
    media: BananaCapture | null,
    attachImage: boolean,
  ): Promise<{ content: readonly AdmittedContentPart[]; imageAttached: boolean }> {
    const fallback = { content: [{ type: 'text', text }] as const, imageAttached: false }
    if (!attachImage || !media) return fallback

    const supportsImage = await this.canAttachImageForAgent(agent)
    if (!supportsImage || !this.attachments?.admitPromptContent) return fallback

    try {
      const asset = await this.banana.readAssetBytes(media.assetId)
      if (!asset || asset.bytes.byteLength === 0) return fallback
      const base64 = asset.bytes.toString('base64')
      const admitted = await this.attachments.admitPromptContent([
        { type: 'text', text },
        {
          type: 'image',
          mediaType: asset.mimeType,
          data: base64,
          name: asset.filename,
        },
      ])
      if (!Array.isArray(admitted) || admitted.length === 0) return fallback
      const hasImage = admitted.some(part => part.type === 'image')
      return { content: admitted, imageAttached: hasImage }
    } catch (error: unknown) {
      this.logger?.warn(
        'Multimodal image admission failed for asset "%s"; falling back to text-only wakeup: %s',
        media.assetId,
        error instanceof Error ? error.message : String(error),
      )
      return fallback
    }
  }

  /**
   * Automatically route a simulator event according to its `dispatchPolicy`.
   * Returns `null` for `stream_only` events unless overridden via `options.mode`.
   */
  async handleEvent(
    event: LabRealWorldEvent,
    options: DispatchEventOptions = {},
  ): Promise<AgentDispatchReceipt | null> {
    const effectivePolicy = options.mode !== undefined
      ? (options.mode === 'inject' ? 'inject' : 'wakeup')
      : event.dispatchPolicy

    if (effectivePolicy === 'stream_only') {
      return null
    }

    const mode: AgentDispatchMode = options.mode ?? (effectivePolicy === 'inject' ? 'inject' : 'followup')
    const at = new Date(this.now()).toISOString()

    if (mode === 'inject') {
      const agent = this.resolveTargetAgent(options.sessionId)
      if (!agent) {
        return this.publishReceipt(event.eventId, {
          status: 'no_session',
          mode: 'inject',
          imageAttached: false,
          at,
          detail: 'No live DSH Main Agent session available for context injection.',
        })
      }

      const text = options.customPrompt
        ? `${formatInjectText(event)}\n\nOperator Note: ${options.customPrompt.trim()}`
        : formatInjectText(event)
      const message = createImmutableUserMessage([{ type: 'text', text }], event.summary)

      try {
        agent.inject(message)
        return this.publishReceipt(event.eventId, {
          status: 'injected',
          sessionId: agent.id,
          mode: 'inject',
          imageAttached: false,
          at,
          detail: `Injected real-world notice into agent "${agent.id}".`,
        })
      } catch (error: unknown) {
        return this.publishReceipt(event.eventId, {
          status: 'failed',
          sessionId: agent.id,
          mode: 'inject',
          imageAttached: false,
          at,
          detail: error instanceof Error ? error.message : String(error),
        })
      }
    }

    // Wakeup path (`followup` or `steer`)
    const bypassManualGate = options.bypassManualGate === true || options.force === true
    if (!this.autoCallAgent && !bypassManualGate) {
      return this.publishReceipt(event.eventId, {
        status: 'skipped_manual',
        mode,
        imageAttached: false,
        at,
        detail: 'Auto-call Agent is disabled (manual dispatch mode).',
      })
    }

    const cooldownKey = extractCooldownKey(event)
    const bypassCooldown = options.bypassCooldown === true || options.force === true
    const currentMs = this.now()
    const lastMs = this.lastWakeupByKey.get(cooldownKey)
    if (
      !bypassCooldown
      && this.wakeupCooldownMs > 0
      && lastMs !== undefined
      && currentMs - lastMs < this.wakeupCooldownMs
    ) {
      const remainingMs = this.wakeupCooldownMs - (currentMs - lastMs)
      return this.publishReceipt(event.eventId, {
        status: 'skipped_cooldown',
        mode,
        imageAttached: false,
        at,
        detail: `Cooldown active for ${cooldownKey} (${remainingMs} ms remaining).`,
      })
    }

    const agent = this.resolveTargetAgent(options.sessionId)
    if (!agent) {
      return this.publishReceipt(event.eventId, {
        status: 'no_session',
        mode,
        imageAttached: false,
        at,
        detail: 'No live DSH Main Agent session available to wake.',
      })
    }

    const media = options.mediaOverride !== undefined
      ? options.mediaOverride
      : (event.media ?? null)
    const text = formatWakeupText(event, media, options.customPrompt)
    const prepared = await this.preparePromptContent(
      agent,
      text,
      media,
      options.attachImage !== false,
    )
    const message = createImmutableUserMessage(prepared.content, event.summary)

    try {
      if (mode === 'steer') {
        agent.steer(message)
      } else {
        agent.followup(message)
      }
      this.lastWakeupByKey.set(cooldownKey, currentMs)
      return this.publishReceipt(event.eventId, {
        status: 'woken',
        sessionId: agent.id,
        mode,
        imageAttached: prepared.imageAttached,
        at,
        detail: `Woke Main Agent "${agent.id}" via ${mode}${prepared.imageAttached ? ' with Nano Banana 3 image' : ' (text-only)'}.`,
      })
    } catch (error: unknown) {
      return this.publishReceipt(event.eventId, {
        status: 'failed',
        sessionId: agent.id,
        mode,
        imageAttached: prepared.imageAttached,
        at,
        detail: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * Manually dispatch a specific event, alert, or live snapshot summary from the Right Panel
   * directly into the bound left-side DSH Main Agent.
   */
  async dispatchManual(
    request: LabDispatchRequest & { force?: boolean },
    snapshot: LabWorldSnapshot,
    resolveEvent?: (eventId: string) => LabRealWorldEvent | undefined,
  ): Promise<AgentDispatchReceipt> {
    let targetEvent: LabRealWorldEvent | undefined
    if (request.eventId) {
      targetEvent = resolveEvent?.(request.eventId)
        ?? snapshot.recentEvents.find(e => e.eventId === request.eventId)
    }
    if (!targetEvent && request.alertId) {
      targetEvent = [...snapshot.recentEvents]
        .reverse()
        .find(e => e.payload.alertId === request.alertId)
    }
    if (!targetEvent) {
      const activeAlert = snapshot.alerts.find(a => a.active)
      const now = new Date(this.now()).toISOString()
      targetEvent = {
        schemaVersion: SCHEMA_VERSION,
        eventId: `manual-${snapshot.runId}-${randomUUID().slice(0, 6)}`,
        seq: (snapshot.recentEvents.at(-1)?.seq ?? 0) + 1,
        ts: now,
        runId: snapshot.runId,
        stage: snapshot.stage,
        device: activeAlert?.device ?? 'lab-controller',
        category: activeAlert ? 'alert' : 'agent',
        severity: activeAlert ? activeAlert.severity : 'info',
        dispatchPolicy: request.mode === 'inject' ? 'inject' : 'wakeup',
        summary: activeAlert
          ? `Operator dispatched active alert [${activeAlert.code}]: ${activeAlert.title}`
          : `Operator dispatched live workstation snapshot (${snapshot.stage}, ${snapshot.completedWells}/96 wells, ${snapshot.telemetry.incubatorTempC}°C).`,
        payload: {
          eventType: 'manual_snapshot_dispatch',
          stage: snapshot.stage,
          completedWells: snapshot.completedWells,
          arm: snapshot.arm,
          telemetry: snapshot.telemetry,
          activeAlerts: snapshot.alerts.filter(a => a.active),
          ...(activeAlert
            ? {
                alertId: activeAlert.alertId,
                code: activeAlert.code,
                recommendedTool: activeAlert.recommendedTool,
                recommendedArgs: activeAlert.recommendedArgs,
              }
            : {}),
        },
        ...(request.attachLatestImage && snapshot.latestCapture
          ? { media: snapshot.latestCapture }
          : {}),
      }
    }

    const mediaOverride = request.attachLatestImage
      ? (targetEvent.media ?? snapshot.latestCapture ?? null)
      : null

    const receipt = await this.handleEvent(targetEvent, {
      mode: request.mode,
      sessionId: request.sessionId,
      bypassCooldown: request.force ?? request.bypassCooldown,
      bypassManualGate: true,
      attachImage: request.attachLatestImage,
      mediaOverride,
      customPrompt: request.prompt,
    })

    return receipt ?? {
      status: 'failed',
      mode: request.mode,
      imageAttached: false,
      at: new Date(this.now()).toISOString(),
      detail: 'Manual dispatch did not produce a receipt.',
    }
  }
}
