import { z } from 'zod'
import { PLUGIN_ID } from '../shared/constants.ts'
import { LabPluginConfigSchema } from '../shared/protocol.ts'
import {
  AgentBridge,
  type AgentRegistryLike,
  type AttachmentServiceLike,
  type LiveAgentLike,
  type LlmServiceLike,
} from './agent-bridge.ts'
import { Banana3ContentService } from './banana.ts'
import { registerRoutes, type HostConnectionLike } from './routes.ts'
import { LabLiveSimulator } from './simulator.ts'
import {
  registerLabLivePromptSection,
  registerLabLiveTools,
  type SystemPromptServiceLike,
  type ToolsServiceLike,
} from './tools.ts'

export const name = PLUGIN_ID

const hostConfigSchema = LabPluginConfigSchema.extend({
  bananaApiKey: z.string().optional(),
  dataDir: z.string().optional(),
})

export type Config = z.input<typeof hostConfigSchema>

export interface HostLoggerLike {
  info(message: string, ...args: unknown[]): void
  warn(message: string, ...args: unknown[]): void
}

export interface HostContextLike {
  get?(name: string): unknown
  inject?(deps: string[], callback: (ctx: HostContextLike) => void): unknown
  on?(event: string, listener: (...args: unknown[]) => unknown): (() => void) | unknown
  effect(fn: () => (() => unknown) | void, label?: string): unknown
  logger(scope: string): HostLoggerLike
}

function readService<T>(ctx: HostContextLike, serviceName: string): T | undefined {
  if (typeof ctx.get === 'function') {
    const value = ctx.get(serviceName)
    if (value !== undefined) return value as T
  }
  const direct = (ctx as unknown as Record<string, unknown>)[serviceName]
  return direct as T | undefined
}

function injectOptional(
  ctx: HostContextLike,
  deps: string[],
  callback: (subCtx: HostContextLike) => void,
): void {
  if (typeof ctx.inject === 'function') {
    ctx.inject(deps, callback)
    return
  }
  if (deps.every(dep => readService(ctx, dep) !== undefined)) {
    callback(ctx)
  }
}

/**
 * Host Cordis entry point compiled to `lib/index.js`.
 * Mounts the wet-lab digital-twin simulator, Google Nano Banana 3 service,
 * DSH Main Agent wakeup bridge, 5 autonomous agent tools, system prompt guidance,
 * and HTTP/SSE API routes.
 */
export function apply(ctx: HostContextLike, rawConfig: Config = {}): void {
  const config = hostConfigSchema.parse(rawConfig ?? {})
  const logger = ctx.logger(PLUGIN_ID)

  if (!config.enabled) {
    logger.info('%s is disabled by config', PLUGIN_ID)
    return
  }

  const lifetime = new AbortController()
  const banana = new Banana3ContentService({
    model: config.bananaModel,
    apiBaseUrl: config.bananaApiBaseUrl,
    apiKey: config.bananaApiKey,
    dataDir: config.dataDir,
    logger,
  })

  let simulatorRef: LabLiveSimulator | undefined
  const agentBridge = new AgentBridge({
    banana,
    autoCallAgent: config.autoCallAgent,
    wakeupCooldownMs: config.wakeupCooldownMs,
    logger,
    onReceiptUpdate: (eventId, receipt) => {
      simulatorRef?.updateEventReceipt(eventId, receipt)
    },
  })

  const simulator = new LabLiveSimulator({
    banana,
    getConfigView: () => agentBridge.getConfigView(),
  })
  simulatorRef = simulator

  const stopEventBridge = simulator.onEvent((event) => {
    void agentBridge.handleEvent(event).catch((error: unknown) => {
      logger.warn(
        'Agent bridge dispatch error on event %s: %s',
        event.eventId,
        error instanceof Error ? error.message : String(error),
      )
    })
  })

  // Optional DSH Agents registry + lifecycle listeners
  injectOptional(ctx, ['agents'], (agentsCtx) => {
    const registry = readService<AgentRegistryLike>(agentsCtx, 'agents')
    if (!registry || typeof registry.get !== 'function' || typeof registry.list !== 'function') return

    agentsCtx.effect(() => {
      agentBridge.setAgentRegistry(registry)
      const offCreated = typeof agentsCtx.on === 'function'
        ? agentsCtx.on('agent/created', (payload: unknown) => {
            try {
              const agent = (payload as { agent?: LiveAgentLike } | undefined)?.agent
              if (agent && typeof agent.id === 'string') {
                agentBridge.handleAgentCreated(agent)
              }
            } catch {
              // Never fail DSH serial agent/created hook.
            }
            return undefined
          })
        : undefined
      const offDisposed = typeof agentsCtx.on === 'function'
        ? agentsCtx.on('agent/disposed', (payload: unknown) => {
            try {
              const agent = (payload as { agent?: LiveAgentLike } | undefined)?.agent
              if (agent && typeof agent.id === 'string') {
                agentBridge.handleAgentDisposed(agent)
              }
            } catch {
              // Never throw from agent/disposed listener.
            }
          })
        : undefined

      return () => {
        if (typeof offCreated === 'function') offCreated()
        if (typeof offDisposed === 'function') offDisposed()
        agentBridge.setAgentRegistry(undefined)
      }
    }, `${PLUGIN_ID}: agents`)
  })

  // Optional DSH LLM capability service (for multimodal image modality check)
  injectOptional(ctx, ['llm'], (llmCtx) => {
    const llm = readService<LlmServiceLike>(llmCtx, 'llm')
    if (!llm) return
    llmCtx.effect(() => {
      agentBridge.setLlmService(llm)
      return () => {
        agentBridge.setLlmService(undefined)
      }
    }, `${PLUGIN_ID}: llm`)
  })

  // Optional DSH Attachments service (for durable multimodal Banana 3 image admission)
  injectOptional(ctx, ['attachments'], (attCtx) => {
    const attachments = readService<AttachmentServiceLike>(attCtx, 'attachments')
    if (!attachments) return
    attCtx.effect(() => {
      agentBridge.setAttachmentService(attachments)
      return () => {
        agentBridge.setAttachmentService(undefined)
      }
    }, `${PLUGIN_ID}: attachments`)
  })

  // Optional DSH Agent tools registration (5 wet-lab control & inspection tools)
  injectOptional(ctx, ['tools'], (toolsCtx) => {
    const tools = readService<ToolsServiceLike>(toolsCtx, 'tools')
    if (!tools || typeof tools.register !== 'function') return
    toolsCtx.effect(
      () => registerLabLiveTools(tools, simulator),
      `${PLUGIN_ID}: tools`,
    )
  })

  // Optional DSH System Prompt guidance section
  injectOptional(ctx, ['systemPrompt'], (promptCtx) => {
    const systemPrompt = readService<SystemPromptServiceLike>(promptCtx, 'systemPrompt')
    if (!systemPrompt || typeof systemPrompt.section !== 'function') return
    promptCtx.effect(
      () => registerLabLivePromptSection(systemPrompt),
      `${PLUGIN_ID}: system-prompt`,
    )
  })

  // Optional DSH HTTP/SSE routes
  injectOptional(ctx, ['connection'], (connCtx) => {
    const connection = readService<HostConnectionLike>(connCtx, 'connection')
    if (!connection || typeof connection.fetch?.register !== 'function') return
    connCtx.effect(
      () =>
        registerRoutes(connection, {
          simulator,
          banana,
          agentBridge,
          signal: lifetime.signal,
        }),
      `${PLUGIN_ID}: routes`,
    )
  })

  if (config.autoStart) {
    simulator.controlRun({ action: 'start' })
  }

  ctx.effect(() => () => {
    lifetime.abort()
    stopEventBridge()
    simulator.dispose()
  }, `${PLUGIN_ID}: dispose`)

  logger.info(
    '%s host mounted (autoStart=%s, autoCallAgent=%s, bananaModel=%s, liveConfigured=%s)',
    PLUGIN_ID,
    config.autoStart,
    config.autoCallAgent,
    banana.getModel(),
    banana.isLiveConfigured(),
  )
}
