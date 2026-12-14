import {
  ARM_TOOL_STATES,
  BANANA_CAMERAS,
  LAB_ANOMALY_KINDS,
  LAB_STAGE_IDS,
  type BananaCamera,
  type LabAnomalyKind,
  type LabStageId,
} from '../shared/protocol.ts'
import type { ArmCommandName, LabLiveSimulator } from './simulator.ts'

export interface DshJsonSchemaNode {
  readonly type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null'
  readonly oneOf?: readonly DshJsonSchemaNode[]
  readonly properties?: Readonly<Record<string, DshJsonSchemaNode>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
  readonly items?: DshJsonSchemaNode
  readonly enum?: readonly (string | number | boolean | null)[]
  readonly const?: string | number | boolean | null
  readonly description?: string
  readonly title?: string
  readonly default?: unknown
  readonly examples?: unknown
}

export interface DshToolContentBlock {
  readonly type: 'text'
  readonly text: string
}

export interface DshToolDefinition {
  readonly name: string
  readonly description: string
  readonly parameters: DshJsonSchemaNode & { readonly type: 'object' }
  readonly output: {
    readonly schema: DshJsonSchemaNode
    readonly render: (args: unknown, value: unknown) => DshToolContentBlock[]
  }
  readonly isConcurrencySafe?: (args: unknown) => boolean
  readonly execute: (args: unknown, exec?: { readonly signal?: AbortSignal }) => Promise<unknown>
}

export interface ToolsServiceLike {
  register(definition: DshToolDefinition): () => void
}

export interface SystemPromptServiceLike {
  section(section: {
    readonly name: string
    readonly order: number
    readonly text: string
    readonly interpolate?: boolean
  }): () => void
}

export const LAB_LIVE_TOOL_NAMES = [
  'lab_live_get_status',
  'lab_live_control_run',
  'lab_live_command_arm',
  'lab_live_adjust_telemetry',
  'lab_live_capture_banana',
] as const

const NULLABLE_STRING_SCHEMA: DshJsonSchemaNode = {
  oneOf: [{ type: 'string' }, { type: 'null' }],
}

const NULLABLE_NUMBER_SCHEMA: DshJsonSchemaNode = {
  oneOf: [{ type: 'number' }, { type: 'null' }],
}

const CAPTURE_SUMMARY_SCHEMA: DshJsonSchemaNode = {
  type: 'object',
  additionalProperties: false,
  required: [
    'assetId',
    'url',
    'localPath',
    'source',
    'model',
    'camera',
    'focusWell',
    'caption',
    'mimeType',
    'width',
    'height',
    'capturedAt',
  ],
  properties: {
    assetId: { type: 'string' },
    url: { type: 'string' },
    localPath: { type: 'string' },
    source: { type: 'string', enum: ['banana-preset', 'banana-live'] },
    model: { type: 'string' },
    camera: { type: 'string', enum: [...BANANA_CAMERAS] },
    focusWell: NULLABLE_STRING_SCHEMA,
    caption: { type: 'string' },
    mimeType: { type: 'string', enum: ['image/png', 'image/jpeg'] },
    width: { type: 'integer' },
    height: { type: 'integer' },
    capturedAt: { type: 'string' },
  },
}

const renderJsonOutput = (_args: unknown, value: unknown): DshToolContentBlock[] => [
  { type: 'text', text: JSON.stringify(value, null, 2) },
]

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function readOptionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function readOptionalBoolean(record: Record<string, unknown>, key: string): boolean | undefined {
  const value = record[key]
  return typeof value === 'boolean' ? value : undefined
}

/**
 * Construct all 5 DSH Agent tool definitions strictly adhering to
 * `@deepseek-ai/dsh-tools`'s enforced JSON Schema subset.
 */
export function buildLabLiveToolDefinitions(simulator: LabLiveSimulator): readonly DshToolDefinition[] {
  const getStatusTool: DshToolDefinition = {
    name: 'lab_live_get_status',
    description:
      'Inspect live state of the automated 96-well wet-lab workstation: current assay stage, 8-channel robotic arm pose/torque, CO2 incubator telemetry, active alerts, latest Nano Banana 3 camera capture, and optional well/event details.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        includeWells: {
          type: 'boolean',
          description: 'Include all 96 SBS microplate well states (default false to keep responses compact).',
        },
        includeEvents: {
          type: 'boolean',
          description: 'Include recent structured Real-World JSON events (default true).',
        },
        eventLimit: {
          type: 'integer',
          description: 'Maximum number of recent events to return when includeEvents is true (default 8).',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: [
          'runId',
          'running',
          'paused',
          'speed',
          'stage',
          'stageProgress',
          'tickCount',
          'completedWells',
          'arm',
          'telemetry',
          'activeAlerts',
          'latestCapture',
          'wells',
          'recentEvents',
        ],
        properties: {
          runId: { type: 'string' },
          running: { type: 'boolean' },
          paused: { type: 'boolean' },
          speed: { type: 'number' },
          stage: { type: 'string', enum: [...LAB_STAGE_IDS] },
          stageProgress: { type: 'number' },
          tickCount: { type: 'integer' },
          completedWells: { type: 'integer' },
          arm: {
            type: 'object',
            additionalProperties: false,
            required: [
              'toolState',
              'targetWell',
              'tcpMm',
              'pipetteVolumeUl',
              'torqueNm',
              'tipMounted',
              'activeChannelCount',
            ],
            properties: {
              toolState: { type: 'string', enum: [...ARM_TOOL_STATES] },
              targetWell: NULLABLE_STRING_SCHEMA,
              tcpMm: {
                type: 'object',
                additionalProperties: false,
                required: ['x', 'y', 'z'],
                properties: {
                  x: { type: 'number' },
                  y: { type: 'number' },
                  z: { type: 'number' },
                },
              },
              pipetteVolumeUl: { type: 'number' },
              torqueNm: { type: 'number' },
              tipMounted: { type: 'boolean' },
              activeChannelCount: { type: 'integer' },
            },
          },
          telemetry: {
            type: 'object',
            additionalProperties: false,
            required: [
              'incubatorTempC',
              'targetTempC',
              'co2Pct',
              'targetCo2Pct',
              'humidityPct',
              'pipettePressurePa',
              'armTorquePeakNm',
              'tempDriftActive',
            ],
            properties: {
              incubatorTempC: { type: 'number' },
              targetTempC: { type: 'number' },
              co2Pct: { type: 'number' },
              targetCo2Pct: { type: 'number' },
              humidityPct: { type: 'number' },
              pipettePressurePa: { type: 'number' },
              armTorquePeakNm: { type: 'number' },
              tempDriftActive: { type: 'boolean' },
            },
          },
          activeAlerts: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: [
                'alertId',
                'code',
                'kind',
                'severity',
                'device',
                'well',
                'title',
                'message',
                'recommendedTool',
                'recommendedArgs',
              ],
              properties: {
                alertId: { type: 'string' },
                code: { type: 'string' },
                kind: { type: 'string', enum: [...LAB_ANOMALY_KINDS] },
                severity: { type: 'string', enum: ['warning', 'critical'] },
                device: { type: 'string' },
                well: NULLABLE_STRING_SCHEMA,
                title: { type: 'string' },
                message: { type: 'string' },
                recommendedTool: { type: 'string' },
                recommendedArgs: { type: 'object', additionalProperties: true },
              },
            },
          },
          latestCapture: {
            oneOf: [CAPTURE_SUMMARY_SCHEMA, { type: 'null' }],
          },
          wells: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'status', 'volumeUl', 'targetVolumeUl', 'concentrationUm', 'od450', 'fluorescenceRfu'],
              properties: {
                id: { type: 'string' },
                status: { type: 'string' },
                volumeUl: { type: 'number' },
                targetVolumeUl: { type: 'number' },
                concentrationUm: { type: 'number' },
                od450: NULLABLE_NUMBER_SCHEMA,
                fluorescenceRfu: NULLABLE_NUMBER_SCHEMA,
              },
            },
          },
          recentEvents: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['eventId', 'seq', 'ts', 'stage', 'device', 'category', 'severity', 'summary'],
              properties: {
                eventId: { type: 'string' },
                seq: { type: 'integer' },
                ts: { type: 'string' },
                stage: { type: 'string', enum: [...LAB_STAGE_IDS] },
                device: { type: 'string' },
                category: { type: 'string' },
                severity: { type: 'string', enum: ['info', 'warning', 'critical'] },
                summary: { type: 'string' },
              },
            },
          },
        },
      },
      render: renderJsonOutput,
    },
    isConcurrencySafe: () => true,
    execute: async (rawArgs) => {
      const args = asRecord(rawArgs)
      const includeWells = readOptionalBoolean(args, 'includeWells') ?? false
      const includeEvents = readOptionalBoolean(args, 'includeEvents') ?? true
      const rawLimit = readOptionalNumber(args, 'eventLimit')
      const eventLimit = rawLimit !== undefined
        ? Math.max(1, Math.min(50, Math.floor(rawLimit)))
        : 8

      const snapshot = simulator.getSnapshot()
      const activeAlerts = snapshot.alerts
        .filter(a => a.active)
        .map(a => ({
          alertId: a.alertId,
          code: a.code,
          kind: a.kind,
          severity: a.severity,
          device: a.device,
          well: a.well,
          title: a.title,
          message: a.message,
          recommendedTool: a.recommendedTool,
          recommendedArgs: a.recommendedArgs,
        }))

      const latestCapture = snapshot.latestCapture
        ? {
            assetId: snapshot.latestCapture.assetId,
            url: snapshot.latestCapture.url,
            localPath: snapshot.latestCapture.localPath,
            source: snapshot.latestCapture.source,
            model: snapshot.latestCapture.model,
            camera: snapshot.latestCapture.camera,
            focusWell: snapshot.latestCapture.focusWell,
            caption: snapshot.latestCapture.caption,
            mimeType: snapshot.latestCapture.mimeType,
            width: snapshot.latestCapture.width,
            height: snapshot.latestCapture.height,
            capturedAt: snapshot.latestCapture.capturedAt,
          }
        : null

      const wells = includeWells
        ? snapshot.wells.map(w => ({
            id: w.id,
            status: w.status,
            volumeUl: w.volumeUl,
            targetVolumeUl: w.targetVolumeUl,
            concentrationUm: w.concentrationUm,
            od450: w.od450,
            fluorescenceRfu: w.fluorescenceRfu,
          }))
        : []

      const recentEvents = includeEvents
        ? snapshot.recentEvents.slice(-eventLimit).map(e => ({
            eventId: e.eventId,
            seq: e.seq,
            ts: e.ts,
            stage: e.stage,
            device: e.device,
            category: e.category,
            severity: e.severity,
            summary: e.summary,
          }))
        : []

      return {
        runId: snapshot.runId,
        running: snapshot.running,
        paused: snapshot.paused,
        speed: snapshot.speed,
        stage: snapshot.stage,
        stageProgress: snapshot.stageProgress,
        tickCount: snapshot.tickCount,
        completedWells: snapshot.completedWells,
        arm: {
          toolState: snapshot.arm.toolState,
          targetWell: snapshot.arm.targetWell,
          tcpMm: {
            x: snapshot.arm.tcpMm.x,
            y: snapshot.arm.tcpMm.y,
            z: snapshot.arm.tcpMm.z,
          },
          pipetteVolumeUl: snapshot.arm.pipetteVolumeUl,
          torqueNm: snapshot.arm.torqueNm,
          tipMounted: snapshot.arm.tipMounted,
          activeChannelCount: snapshot.arm.activeChannelCount,
        },
        telemetry: {
          incubatorTempC: snapshot.telemetry.incubatorTempC,
          targetTempC: snapshot.telemetry.targetTempC,
          co2Pct: snapshot.telemetry.co2Pct,
          targetCo2Pct: snapshot.telemetry.targetCo2Pct,
          humidityPct: snapshot.telemetry.humidityPct,
          pipettePressurePa: snapshot.telemetry.pipettePressurePa,
          armTorquePeakNm: snapshot.telemetry.armTorquePeakNm,
          tempDriftActive: snapshot.telemetry.tempDriftActive,
        },
        activeAlerts,
        latestCapture,
        wells,
        recentEvents,
      }
    },
  }

  const controlRunTool: DshToolDefinition = {
    name: 'lab_live_control_run',
    description:
      'Control the wet-lab assay lifecycle: start, pause, resume, step one tick, reset, adjust playback speed, jump to a stage, or inject a test anomaly.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['start', 'pause', 'resume', 'step', 'reset', 'set_speed', 'jump_stage', 'inject_anomaly'],
          description: 'Run control action to execute.',
        },
        speed: {
          type: 'number',
          description: 'Speed multiplier (0.25 to 8) when action is set_speed.',
        },
        stage: {
          type: 'string',
          enum: [...LAB_STAGE_IDS],
          description: 'Destination stage when action is jump_stage.',
        },
        anomalyKind: {
          type: 'string',
          enum: [...LAB_ANOMALY_KINDS],
          description: 'Anomaly kind when action is inject_anomaly.',
        },
        well: {
          type: 'string',
          description: 'Optional 96-well id (e.g. C4) when action is inject_anomaly with bubble.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'action', 'runId', 'running', 'paused', 'speed', 'stage', 'stageProgress', 'summary'],
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          runId: { type: 'string' },
          running: { type: 'boolean' },
          paused: { type: 'boolean' },
          speed: { type: 'number' },
          stage: { type: 'string', enum: [...LAB_STAGE_IDS] },
          stageProgress: { type: 'number' },
          summary: { type: 'string' },
        },
      },
      render: renderJsonOutput,
    },
    execute: async (rawArgs) => {
      const args = asRecord(rawArgs)
      const action = readOptionalString(args, 'action') ?? 'step'

      let result
      switch (action) {
        case 'start':
        case 'pause':
        case 'resume':
        case 'reset':
        case 'step':
          result = simulator.controlRun({ action })
          break
        case 'set_speed':
          result = simulator.controlRun({
            action: 'set_speed',
            speed: readOptionalNumber(args, 'speed') ?? 1,
          })
          break
        case 'jump_stage': {
          const stage = readOptionalString(args, 'stage') as LabStageId | undefined
          const validStage = stage && (LAB_STAGE_IDS as readonly string[]).includes(stage)
            ? stage
            : 'STAGE_1_SELF_CHECK'
          result = simulator.controlRun({ action: 'jump_stage', stage: validStage })
          break
        }
        case 'inject_anomaly': {
          const kind = readOptionalString(args, 'anomalyKind') as LabAnomalyKind | undefined
          const validKind = kind && (LAB_ANOMALY_KINDS as readonly string[]).includes(kind)
            ? kind
            : 'bubble'
          result = simulator.controlRun({
            action: 'inject_anomaly',
            kind: validKind,
            well: readOptionalString(args, 'well'),
          })
          break
        }
        default:
          throw new Error(`Unsupported lab_live_control_run action "${action}"`)
      }

      return {
        ok: result.ok,
        action: result.action,
        runId: result.snapshot.runId,
        running: result.snapshot.running,
        paused: result.snapshot.paused,
        speed: result.snapshot.speed,
        stage: result.snapshot.stage,
        stageProgress: result.snapshot.stageProgress,
        summary: result.summary,
      }
    },
  }

  const commandArmTool: DshToolDefinition = {
    name: 'lab_live_command_arm',
    description:
      'Send a physical recovery or motion command to the 8-channel liquid-handling robotic arm: home gantry, clear torque E-stop, re-aspirate/re-dispense a well with bubble shortfall, retry dispense, or skip a well.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['command'],
      properties: {
        command: {
          type: 'string',
          enum: ['home', 'clear_estop', 'reaspirate_well', 'retry_dispense', 'skip_well'],
          description: 'Robotic arm action to execute.',
        },
        well: {
          type: 'string',
          description: 'Target 96-well plate coordinate such as C4 (for well-targeted commands).',
        },
        volumeUl: {
          type: 'number',
          description: 'Target dispense volume in microliters (default 100).',
        },
        replaceTip: {
          type: 'boolean',
          description: 'Replace pipette tip before re-aspirating (default false).',
        },
        reason: {
          type: 'string',
          description: 'Concise diagnostic justification logged into the Real-World JSON stream.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'command', 'well', 'armToolState', 'torqueNm', 'resolvedAlertIds', 'paused', 'running', 'summary'],
        properties: {
          ok: { type: 'boolean' },
          command: { type: 'string', enum: ['home', 'clear_estop', 'reaspirate_well', 'retry_dispense', 'skip_well'] },
          well: NULLABLE_STRING_SCHEMA,
          armToolState: { type: 'string', enum: [...ARM_TOOL_STATES] },
          torqueNm: { type: 'number' },
          resolvedAlertIds: { type: 'array', items: { type: 'string' } },
          paused: { type: 'boolean' },
          running: { type: 'boolean' },
          summary: { type: 'string' },
        },
      },
      render: renderJsonOutput,
    },
    execute: async (rawArgs) => {
      const args = asRecord(rawArgs)
      const command = readOptionalString(args, 'command') as ArmCommandName | undefined
      if (
        command !== 'home'
        && command !== 'clear_estop'
        && command !== 'reaspirate_well'
        && command !== 'retry_dispense'
        && command !== 'skip_well'
      ) {
        throw new Error(`Invalid arm command "${String(args.command)}"`)
      }
      const res = simulator.commandArm({
        command,
        well: readOptionalString(args, 'well'),
        volumeUl: readOptionalNumber(args, 'volumeUl'),
        replaceTip: readOptionalBoolean(args, 'replaceTip'),
        reason: readOptionalString(args, 'reason'),
        actor: 'agent',
      })
      return {
        ok: res.ok,
        command: res.command,
        well: res.well,
        armToolState: res.armToolState,
        torqueNm: res.torqueNm,
        resolvedAlertIds: res.resolvedAlertIds,
        paused: res.paused,
        running: res.running,
        summary: res.summary,
      }
    },
  }

  const adjustTelemetryTool: DshToolDefinition = {
    name: 'lab_live_adjust_telemetry',
    description:
      'Stabilize CO2 incubator temperature and gas setpoints and reset thermal drift alerts (e.g. targetTempC: 37.0, resetDrift: true).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        targetTempC: {
          type: 'number',
          description: 'Target incubator temperature setpoint in Celsius (e.g. 37.0).',
        },
        co2Pct: {
          type: 'number',
          description: 'Target CO2 gas percentage setpoint (e.g. 5.0).',
        },
        resetDrift: {
          type: 'boolean',
          description: 'Reset active thermal drift fault and re-lock PID loop (default true).',
        },
        reason: {
          type: 'string',
          description: 'Concise diagnostic reason recorded in the Real-World JSON stream.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: [
          'ok',
          'incubatorTempC',
          'targetTempC',
          'co2Pct',
          'targetCo2Pct',
          'tempDriftActive',
          'resolvedAlertIds',
          'summary',
        ],
        properties: {
          ok: { type: 'boolean' },
          incubatorTempC: { type: 'number' },
          targetTempC: { type: 'number' },
          co2Pct: { type: 'number' },
          targetCo2Pct: { type: 'number' },
          tempDriftActive: { type: 'boolean' },
          resolvedAlertIds: { type: 'array', items: { type: 'string' } },
          summary: { type: 'string' },
        },
      },
      render: renderJsonOutput,
    },
    execute: async (rawArgs) => {
      const args = asRecord(rawArgs)
      const res = simulator.adjustTelemetry({
        targetTempC: readOptionalNumber(args, 'targetTempC'),
        co2Pct: readOptionalNumber(args, 'co2Pct'),
        resetDrift: readOptionalBoolean(args, 'resetDrift') ?? true,
        reason: readOptionalString(args, 'reason'),
        actor: 'agent',
      })
      return {
        ok: res.ok,
        incubatorTempC: res.incubatorTempC,
        targetTempC: res.targetTempC,
        co2Pct: res.co2Pct,
        targetCo2Pct: res.targetCo2Pct,
        tempDriftActive: res.tempDriftActive,
        resolvedAlertIds: res.resolvedAlertIds,
        summary: res.summary,
      }
    },
  }

  const captureBananaTool: DshToolDefinition = {
    name: 'lab_live_capture_banana',
    description:
      'Capture a high-resolution optical inspection photograph from one of the workstation Nano Banana 3 cameras (overhead, well_closeup, plate_scan, incubator, arm_closeup).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        camera: {
          type: 'string',
          enum: [...BANANA_CAMERAS],
          description: 'Optical camera angle to capture (default overhead).',
        },
        focusWell: {
          type: 'string',
          description: 'Optional 96-well target id to focus inspection on (e.g. C4).',
        },
        promptHint: {
          type: 'string',
          description: 'Optional visual focus description for live Nano Banana 3 generation.',
        },
        forcePresetFallback: {
          type: 'boolean',
          description: 'Force verified pre-generated cleanroom asset instead of live Gemini image call.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: [
          'ok',
          'assetId',
          'url',
          'localPath',
          'source',
          'model',
          'camera',
          'focusWell',
          'caption',
          'mimeType',
          'width',
          'height',
          'capturedAt',
        ],
        properties: {
          ok: { type: 'boolean' },
          assetId: { type: 'string' },
          url: { type: 'string' },
          localPath: { type: 'string' },
          source: { type: 'string', enum: ['banana-preset', 'banana-live'] },
          model: { type: 'string' },
          camera: { type: 'string', enum: [...BANANA_CAMERAS] },
          focusWell: NULLABLE_STRING_SCHEMA,
          caption: { type: 'string' },
          mimeType: { type: 'string', enum: ['image/png', 'image/jpeg'] },
          width: { type: 'integer' },
          height: { type: 'integer' },
          capturedAt: { type: 'string' },
        },
      },
      render: renderJsonOutput,
    },
    execute: async (rawArgs) => {
      const args = asRecord(rawArgs)
      const rawCamera = readOptionalString(args, 'camera') as BananaCamera | undefined
      const camera: BananaCamera = rawCamera && (BANANA_CAMERAS as readonly string[]).includes(rawCamera)
        ? rawCamera
        : 'overhead'
      const { capture } = await simulator.triggerCapture({
        camera,
        focusWell: readOptionalString(args, 'focusWell') ?? null,
        promptHint: readOptionalString(args, 'promptHint'),
        forcePresetFallback: readOptionalBoolean(args, 'forcePresetFallback'),
        notifyAgent: false,
        actor: 'agent',
      })
      return {
        ok: true,
        assetId: capture.assetId,
        url: capture.url,
        localPath: capture.localPath,
        source: capture.source,
        model: capture.model,
        camera: capture.camera,
        focusWell: capture.focusWell,
        caption: capture.caption,
        mimeType: capture.mimeType,
        width: capture.width,
        height: capture.height,
        capturedAt: capture.capturedAt,
      }
    },
  }

  return [
    getStatusTool,
    controlRunTool,
    commandArmTool,
    adjustTelemetryTool,
    captureBananaTool,
  ]
}

/** Register all 5 `lab_live_*` tools on DSH `ctx.tools` and return a combined disposer. */
export function registerLabLiveTools(
  tools: ToolsServiceLike,
  simulator: LabLiveSimulator,
): () => void {
  const definitions = buildLabLiveToolDefinitions(simulator)
  const disposers = definitions.map(def => tools.register(def))
  return () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // Ignore teardown errors.
      }
    }
  }
}

/** Register a concise system-prompt section instructing the Main Agent how to act on live wet-lab notices. */
export function registerLabLivePromptSection(systemPrompt: SystemPromptServiceLike): () => void {
  return systemPrompt.section({
    name: 'transo-lab-live:wet-lab-agent',
    order: 3200,
    interpolate: false,
    text: [
      '## Transo Lab Live Wet-Lab Instrumentation',
      'Incoming notices tagged `transo-lab-live` carry live Real-World JSON telemetry and optical Nano Banana 3 camera captures from an automated 96-well liquid-handling workstation.',
      'When alerted to a physical anomaly or stage completion:',
      '- Diagnose the exact failure from the structured JSON payload (and attached optical image if available) or call `lab_live_get_status`.',
      '- For `LIQUID_SHORTFALL_BUBBLE`, recover the well via `lab_live_command_arm` (`reaspirate_well` or `retry_dispense`, or `skip_well` if unrecoverable).',
      '- For `INCUBATOR_TEMP_DRIFT`, stabilize setpoints and clear drift via `lab_live_adjust_telemetry` (`targetTempC: 37.0, resetDrift: true`).',
      '- For `ARM_TORQUE_COLLISION`, verify clearance and recover via `lab_live_command_arm` (`clear_estop`).',
      '- Use `lab_live_capture_banana` when additional optical QC confirmation is helpful, then report concise root-cause and recovery verification.',
    ].join('\n'),
  })
}
