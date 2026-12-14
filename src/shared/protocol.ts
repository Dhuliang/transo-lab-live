import { z } from 'zod'
import {
  DEFAULT_BANANA_API_BASE_URL,
  DEFAULT_BANANA_MODEL,
  DEFAULT_WAKEUP_COOLDOWN_MS,
  SCHEMA_VERSION,
  WELL_ROWS,
} from './constants.ts'

// ---------------------------------------------------------------------------
// Stage, Robotic Arm, and 96-Well SBS Plate State
// ---------------------------------------------------------------------------

export const LAB_STAGE_IDS = [
  'STAGE_1_SELF_CHECK',
  'STAGE_2_ASPIRATE_DISPENSE',
  'STAGE_3_MIX_TRANSFER',
  'STAGE_4_INCUBATION_TELEMETRY',
  'STAGE_5_PLATE_SCAN',
  'COMPLETED',
] as const

export const LabStageIdSchema = z.enum(LAB_STAGE_IDS)
export type LabStageId = z.infer<typeof LabStageIdSchema>

export const ARM_TOOL_STATES = [
  'idle',
  'home',
  'pick_tip',
  'aspirate',
  'move',
  'dispense',
  'mix',
  'eject_tip',
  'scan',
  'estop',
] as const

export const ArmToolStateSchema = z.enum(ARM_TOOL_STATES)
export type ArmToolState = z.infer<typeof ArmToolStateSchema>

export const TcpPositionSchema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
})
export type TcpPosition = z.infer<typeof TcpPositionSchema>

export const ArmPoseSchema = z.object({
  jointsDeg: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  tcpMm: TcpPositionSchema,
  toolState: ArmToolStateSchema,
  targetWell: z.string().nullable(),
  pipetteVolumeUl: z.number().min(0),
  torqueNm: z.number(),
  speedMmS: z.number().min(0),
  tipMounted: z.boolean(),
  activeChannelCount: z.number().int().min(0).max(96),
})
export type ArmPose = z.infer<typeof ArmPoseSchema>

export const WELL_STATUSES = [
  'empty',
  'dispensed',
  'mixed',
  'incubating',
  'scanned',
  'bubble_alert',
  'shortfall_alert',
  'skipped',
] as const

export const WellStatusSchema = z.enum(WELL_STATUSES)
export type WellStatus = z.infer<typeof WellStatusSchema>

export const WellStateSchema = z.object({
  id: z.string(),
  row: z.enum(WELL_ROWS),
  col: z.number().int().min(1).max(12),
  volumeUl: z.number().min(0),
  targetVolumeUl: z.number().min(0),
  reagent: z.string(),
  concentrationUm: z.number().min(0),
  od450: z.number().nullable(),
  fluorescenceRfu: z.number().nullable(),
  colorHex: z.string(),
  status: WellStatusSchema,
  updatedAt: z.string(),
})
export type WellState = z.infer<typeof WellStateSchema>

// ---------------------------------------------------------------------------
// Environmental & Hardware Telemetry
// ---------------------------------------------------------------------------

export const TelemetrySampleSchema = z.object({
  ts: z.string(),
  incubatorTempC: z.number(),
  targetTempC: z.number(),
  ambientTempC: z.number(),
  humidityPct: z.number(),
  co2Pct: z.number(),
  targetCo2Pct: z.number(),
  deckPressureKpa: z.number(),
  pipettePressurePa: z.number(),
  vibrationMmS: z.number(),
  armTorquePeakNm: z.number(),
  tempDriftActive: z.boolean(),
})
export type TelemetrySample = z.infer<typeof TelemetrySampleSchema>

// ---------------------------------------------------------------------------
// Nano Banana Optical Camera Captures
// ---------------------------------------------------------------------------

export const BANANA_CAMERAS = [
  'overhead',
  'well_closeup',
  'plate_scan',
  'incubator',
  'arm_closeup',
] as const

export const BananaCameraSchema = z.enum(BANANA_CAMERAS)
export type BananaCamera = z.infer<typeof BananaCameraSchema>

export const BananaCaptureSourceSchema = z.enum(['banana-preset', 'banana-live'])
export type BananaCaptureSource = z.infer<typeof BananaCaptureSourceSchema>

export const BananaCaptureMimeTypeSchema = z.enum(['image/png', 'image/jpeg'])
export type BananaCaptureMimeType = z.infer<typeof BananaCaptureMimeTypeSchema>

export const BananaCaptureSchema = z.object({
  assetId: z.string(),
  url: z.string(),
  localPath: z.string(),
  source: BananaCaptureSourceSchema,
  model: z.string(),
  camera: BananaCameraSchema,
  focusWell: z.string().nullable(),
  caption: z.string(),
  prompt: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  mimeType: BananaCaptureMimeTypeSchema,
  capturedAt: z.string(),
})
export type BananaCapture = z.infer<typeof BananaCaptureSchema>

// ---------------------------------------------------------------------------
// Wet-Lab Anomalies & Alerts
// ---------------------------------------------------------------------------

export const LAB_ANOMALY_KINDS = ['bubble', 'temp_drift', 'arm_torque'] as const
export const LabAnomalyKindSchema = z.enum(LAB_ANOMALY_KINDS)
export type LabAnomalyKind = z.infer<typeof LabAnomalyKindSchema>

export const LAB_ALERT_CODES = [
  'LIQUID_SHORTFALL_BUBBLE',
  'INCUBATOR_TEMP_DRIFT',
  'ARM_TORQUE_COLLISION',
] as const
export const LabAlertCodeSchema = z.enum(LAB_ALERT_CODES)
export type LabAlertCode = z.infer<typeof LabAlertCodeSchema>

export const LabAlertSeveritySchema = z.enum(['warning', 'critical'])
export type LabAlertSeverity = z.infer<typeof LabAlertSeveritySchema>

export const LabAlertSchema = z.object({
  alertId: z.string(),
  code: LabAlertCodeSchema,
  kind: LabAnomalyKindSchema,
  severity: LabAlertSeveritySchema,
  device: z.string(),
  well: z.string().nullable(),
  title: z.string(),
  message: z.string(),
  recommendedTool: z.string(),
  recommendedArgs: z.record(z.string(), z.unknown()),
  active: z.boolean(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
})
export type LabAlert = z.infer<typeof LabAlertSchema>

// ---------------------------------------------------------------------------
// DSH Main Agent Dispatch & Real-World JSON Events
// ---------------------------------------------------------------------------

export const AGENT_DISPATCH_STATUSES = [
  'pending',
  'injected',
  'woken',
  'skipped_cooldown',
  'skipped_manual',
  'no_session',
  'failed',
] as const
export const AgentDispatchStatusSchema = z.enum(AGENT_DISPATCH_STATUSES)
export type AgentDispatchStatus = z.infer<typeof AgentDispatchStatusSchema>

export const AgentDispatchModeSchema = z.enum(['followup', 'steer', 'inject'])
export type AgentDispatchMode = z.infer<typeof AgentDispatchModeSchema>

export const AgentDispatchReceiptSchema = z.object({
  status: AgentDispatchStatusSchema,
  sessionId: z.string().optional(),
  mode: AgentDispatchModeSchema.optional(),
  imageAttached: z.boolean().optional(),
  at: z.string().optional(),
  detail: z.string().optional(),
})
export type AgentDispatchReceipt = z.infer<typeof AgentDispatchReceiptSchema>

export const LAB_EVENT_CATEGORIES = [
  'lifecycle',
  'motion',
  'liquid',
  'telemetry',
  'vision',
  'scan',
  'alert',
  'recovery',
  'agent',
  'control',
] as const
export const LabEventCategorySchema = z.enum(LAB_EVENT_CATEGORIES)
export type LabEventCategory = z.infer<typeof LabEventCategorySchema>

export const LabEventSeveritySchema = z.enum(['info', 'warning', 'critical'])
export type LabEventSeverity = z.infer<typeof LabEventSeveritySchema>

export const LabDispatchPolicySchema = z.enum(['stream_only', 'inject', 'wakeup'])
export type LabDispatchPolicy = z.infer<typeof LabDispatchPolicySchema>

export const LabRealWorldEventSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  eventId: z.string(),
  seq: z.number().int().nonnegative(),
  ts: z.string(),
  runId: z.string(),
  stage: LabStageIdSchema,
  device: z.string(),
  category: LabEventCategorySchema,
  severity: LabEventSeveritySchema,
  dispatchPolicy: LabDispatchPolicySchema,
  agentDispatch: AgentDispatchReceiptSchema.optional(),
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()),
  media: BananaCaptureSchema.optional(),
})
export type LabRealWorldEvent = z.infer<typeof LabRealWorldEventSchema>

// ---------------------------------------------------------------------------
// Runtime Config & Full World Snapshot
// ---------------------------------------------------------------------------

export const LabPluginConfigSchema = z.object({
  enabled: z.boolean().default(true),
  autoStart: z.boolean().default(true),
  autoCallAgent: z.boolean().default(true),
  wakeupCooldownMs: z.number().int().min(0).max(300_000).default(DEFAULT_WAKEUP_COOLDOWN_MS),
  bananaModel: z.string().min(1).default(DEFAULT_BANANA_MODEL),
  bananaApiBaseUrl: z.string().url().default(DEFAULT_BANANA_API_BASE_URL),
})
export type LabPluginConfig = z.infer<typeof LabPluginConfigSchema>

export const LabRuntimeConfigViewSchema = z.object({
  autoCallAgent: z.boolean(),
  wakeupCooldownMs: z.number().int().nonnegative(),
  bananaModel: z.string(),
  bananaApiBaseUrl: z.string(),
  bananaLiveConfigured: z.boolean(),
  boundSessionId: z.string().nullable(),
  liveAgentCount: z.number().int().nonnegative(),
  availableSessionIds: z.array(z.string()),
})
export type LabRuntimeConfigView = z.infer<typeof LabRuntimeConfigViewSchema>

export const LabWorldSnapshotSchema = z.object({
  runId: z.string(),
  running: z.boolean(),
  paused: z.boolean(),
  speed: z.number().positive(),
  stage: LabStageIdSchema,
  stageProgress: z.number().min(0).max(1),
  tickCount: z.number().int().nonnegative(),
  startedAt: z.string(),
  updatedAt: z.string(),
  arm: ArmPoseSchema,
  wells: z.array(WellStateSchema),
  completedWells: z.number().int().nonnegative(),
  telemetry: TelemetrySampleSchema,
  telemetryHistory: z.array(TelemetrySampleSchema),
  alerts: z.array(LabAlertSchema),
  latestCapture: BananaCaptureSchema.nullable(),
  captures: z.array(BananaCaptureSchema),
  recentEvents: z.array(LabRealWorldEventSchema),
  config: LabRuntimeConfigViewSchema,
})
export type LabWorldSnapshot = z.infer<typeof LabWorldSnapshotSchema>

// ---------------------------------------------------------------------------
// SSE Stream Messages
// ---------------------------------------------------------------------------

export const LabSseMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    schemaVersion: z.literal(SCHEMA_VERSION),
    ts: z.string(),
    snapshot: LabWorldSnapshotSchema,
  }),
  z.object({
    type: z.literal('event'),
    ts: z.string(),
    event: LabRealWorldEventSchema,
  }),
  z.object({
    type: z.literal('state'),
    ts: z.string(),
    snapshot: LabWorldSnapshotSchema,
  }),
  z.object({
    type: z.literal('agent_notified'),
    ts: z.string(),
    eventId: z.string(),
    receipt: AgentDispatchReceiptSchema,
  }),
  z.object({
    type: z.literal('config_updated'),
    ts: z.string(),
    config: LabRuntimeConfigViewSchema,
  }),
])
export type LabSseMessage = z.infer<typeof LabSseMessageSchema>

// ---------------------------------------------------------------------------
// HTTP Request Schemas
// ---------------------------------------------------------------------------

export const LabControlRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('pause') }),
  z.object({ action: z.literal('resume') }),
  z.object({ action: z.literal('reset') }),
  z.object({
    action: z.literal('set_speed'),
    speed: z.number().min(0.25).max(8),
  }),
  z.object({
    action: z.literal('jump_stage'),
    stage: LabStageIdSchema,
  }),
  z.object({
    action: z.literal('inject_anomaly'),
    kind: LabAnomalyKindSchema,
    well: z.string().min(2).max(4).optional(),
  }),
  z.object({
    action: z.literal('resolve_alert'),
    alertId: z.string().min(1).optional(),
    kind: LabAnomalyKindSchema.optional(),
    note: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal('reaspirate_well'),
    well: z.string().min(2).max(4),
    volumeUl: z.number().positive().max(1000).optional(),
    replaceTip: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('stabilize_incubator'),
    targetTempC: z.number().min(4).max(60).optional(),
    targetCo2Pct: z.number().min(0).max(20).optional(),
  }),
  z.object({
    action: z.literal('home_arm'),
    clearEstop: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('estop'),
    reason: z.string().max(300).optional(),
  }),
  z.object({
    action: z.literal('focus_camera'),
    camera: BananaCameraSchema,
    well: z.string().min(2).max(4).nullable().optional(),
  }),
])
export type LabControlRequest = z.infer<typeof LabControlRequestSchema>

export const LabDispatchRequestSchema = z.object({
  mode: AgentDispatchModeSchema.default('followup'),
  sessionId: z.string().min(1).optional(),
  eventId: z.string().min(1).optional(),
  alertId: z.string().min(1).optional(),
  prompt: z.string().min(1).max(4000).optional(),
  attachLatestImage: z.boolean().default(true),
  bypassCooldown: z.boolean().default(true),
})
export type LabDispatchRequest = z.infer<typeof LabDispatchRequestSchema>

export const BananaGenerateRequestSchema = z.object({
  camera: BananaCameraSchema.default('overhead'),
  focusWell: z.string().min(2).max(4).nullable().optional(),
  prompt: z.string().min(1).max(2000).optional(),
  caption: z.string().max(400).optional(),
  aspectRatio: z.enum(['16:9', '4:3', '1:1']).default('16:9'),
  forcePresetFallback: z.boolean().default(false),
  notifyAgent: z.boolean().default(false),
})
export type BananaGenerateRequest = z.infer<typeof BananaGenerateRequestSchema>

export const LabConfigPatchSchema = z.object({
  autoCallAgent: z.boolean().optional(),
  wakeupCooldownMs: z.number().int().min(0).max(300_000).optional(),
  boundSessionId: z.string().min(1).nullable().optional(),
  bananaModel: z.string().min(1).max(120).optional(),
  bananaApiBaseUrl: z.string().url().optional(),
})
export type LabConfigPatch = z.infer<typeof LabConfigPatchSchema>
