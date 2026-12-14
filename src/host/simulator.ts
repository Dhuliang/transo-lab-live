import { randomUUID } from 'node:crypto'
import {
  DEFAULT_BANANA_API_BASE_URL,
  DEFAULT_BANANA_MODEL,
  DEFAULT_WAKEUP_COOLDOWN_MS,
  SCHEMA_VERSION,
  WELL_COLS,
  WELL_ROWS,
  type WellRow,
} from '../shared/constants.ts'
import {
  LabRealWorldEventSchema,
  type AgentDispatchReceipt,
  type ArmPose,
  type BananaCamera,
  type BananaCapture,
  type LabAlert,
  type LabAnomalyKind,
  type LabControlRequest,
  type LabDispatchPolicy,
  type LabEventCategory,
  type LabEventSeverity,
  type LabRealWorldEvent,
  type LabRuntimeConfigView,
  type LabStageId,
  type LabWorldSnapshot,
  type TelemetrySample,
  type WellState,
  type WellStatus,
} from '../shared/protocol.ts'
import type { Banana3ContentService } from './banana.ts'

export type ArmCommandName =
  | 'home'
  | 'clear_estop'
  | 'reaspirate_well'
  | 'retry_dispense'
  | 'skip_well'

export interface CommandArmParams {
  readonly command: ArmCommandName
  readonly well?: string
  readonly volumeUl?: number
  readonly replaceTip?: boolean
  readonly reason?: string
  readonly actor?: 'agent' | 'operator'
}

export interface CommandArmResult {
  readonly ok: boolean
  readonly command: ArmCommandName
  readonly well: string | null
  readonly armToolState: ArmPose['toolState']
  readonly torqueNm: number
  readonly resolvedAlertIds: string[]
  readonly paused: boolean
  readonly running: boolean
  readonly summary: string
  readonly event: LabRealWorldEvent
}

export interface AdjustTelemetryParams {
  readonly targetTempC?: number
  readonly co2Pct?: number
  readonly resetDrift?: boolean
  readonly reason?: string
  readonly actor?: 'agent' | 'operator'
}

export interface AdjustTelemetryResult {
  readonly ok: boolean
  readonly incubatorTempC: number
  readonly targetTempC: number
  readonly co2Pct: number
  readonly targetCo2Pct: number
  readonly tempDriftActive: boolean
  readonly resolvedAlertIds: string[]
  readonly summary: string
  readonly event: LabRealWorldEvent
}

export interface TriggerCaptureParams {
  readonly camera: BananaCamera
  readonly focusWell?: string | null
  readonly prompt?: string
  readonly promptHint?: string
  readonly caption?: string
  readonly aspectRatio?: '16:9' | '4:3' | '1:1'
  readonly forcePresetFallback?: boolean
  readonly notifyAgent?: boolean
  readonly actor?: 'agent' | 'operator'
}

export interface ControlRunResult {
  readonly ok: boolean
  readonly action: string
  readonly summary: string
  readonly event: LabRealWorldEvent | null
  readonly snapshot: LabWorldSnapshot
}

export interface LabLiveSimulatorOptions {
  readonly banana: Banana3ContentService
  readonly baseTickMs?: number
  readonly getConfigView?: () => LabRuntimeConfigView
}

const MAX_RECENT_EVENTS = 300
const MAX_TELEMETRY_HISTORY = 80
const MAX_CAPTURES = 20
const DEFAULT_BASE_TICK_MS = 650

const PLATE_ORIGIN_X_MM = 180.0
const PLATE_ORIGIN_Y_MM = 40.0
const WELL_PITCH_MM = 9.0
const TARGET_WELL_VOLUME_UL = 100
const INCUBATOR_TEMP_THRESHOLD_C = 37.8

const DISPENSE_GRADIENT_STOPS: readonly [number, number, number][] = [
  [0xd7, 0xf3, 0xf9], // #d7f3f9 (low concentration / clear-cyan)
  [0x6e, 0xe7, 0xd8], // #6ee7d8 (mid-low teal)
  [0xf5, 0xc2, 0x6b], // #f5c26b (mid-high amber)
  [0xf5, 0x9e, 0x0b], // #f59e0b (high concentration amber-gold)
]

const SCAN_GRADIENT_STOPS: readonly [number, number, number][] = [
  [0x10, 0x26, 0x42], // dim navy blank
  [0x0e, 0x74, 0x90], // deep teal
  [0x14, 0xb8, 0xa6], // luminous cyan-teal
  [0x34, 0xd3, 0x99], // vivid emerald fluorescence
]

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals
  const rounded = Math.round(value * factor) / factor
  return Object.is(rounded, -0) ? 0 : rounded
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number): string => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function interpolateStops(t: number, stops: readonly [number, number, number][]): string {
  const clamped = clamp(t, 0, 1)
  const scaled = clamped * (stops.length - 1)
  const idx = Math.min(Math.floor(scaled), stops.length - 2)
  const localT = scaled - idx
  const start = stops[idx]!
  const end = stops[idx + 1]!
  return rgbToHex(
    start[0] + (end[0] - start[0]) * localT,
    start[1] + (end[1] - start[1]) * localT,
    start[2] + (end[2] - start[2]) * localT,
  )
}

/** Normalize and validate an SBS 96-well identifier (`A1`–`H12`). */
export function normalizeWellId(well: string | null | undefined): string | null {
  if (typeof well !== 'string') return null
  const trimmed = well.trim().toUpperCase()
  const match = /^([A-H])(1[0-2]|[1-9])$/.exec(trimmed)
  if (!match) return null
  return `${match[1]}${match[2]}`
}

function wellCoordsMm(row: WellRow, col: number, z: number): { x: number; y: number; z: number } {
  const rowIndex = WELL_ROWS.indexOf(row)
  return {
    x: round(PLATE_ORIGIN_X_MM + (col - 1) * WELL_PITCH_MM, 1),
    y: round(PLATE_ORIGIN_Y_MM + rowIndex * WELL_PITCH_MM, 1),
    z: round(z, 1),
  }
}

function jointsFromTcp(tcp: { x: number; y: number; z: number }): [number, number, number, number] {
  const j1 = round(clamp((tcp.x - 160) * 0.35, -75, 75), 1)
  const j2 = round(clamp((tcp.y - 72) * 0.48, -55, 55), 1)
  const j3 = round(clamp((145 - tcp.z) * 0.62, 0, 95), 1)
  const j4 = round(clamp((j1 * 0.25) - (j2 * 0.15), -45, 45), 1)
  return [j1, j2, j3, j4]
}

function concentrationForColumn(col: number): number {
  if (col >= 12) return 0
  return round(100 / Math.pow(2, col - 1), 3)
}

function dispenseColorForWell(rowIndex: number, col: number): string {
  // High concentration at col 1 (amber-gold) transitioning smoothly down to col 12 (pale cyan).
  const base = col >= 12 ? 0.04 : 1 - ((col - 1) / 11)
  const rowNudge = (rowIndex - 3.5) * 0.015
  return interpolateStops(clamp(base + rowNudge, 0, 1), DISPENSE_GRADIENT_STOPS)
}

function scanColorForNormalizedSignal(signal: number): string {
  return interpolateStops(clamp(signal, 0, 1), SCAN_GRADIENT_STOPS)
}

function deterministicBioNoise(rowIndex: number, col: number): number {
  const hash = Math.sin((rowIndex + 1) * 12.9898 + col * 78.233) * 43758.5453
  const frac = hash - Math.floor(hash)
  return 0.97 + frac * 0.06 // ~±3% realistic biological CV
}

function computeAssayReading(
  rowIndex: number,
  col: number,
  status: WellStatus,
): { od450: number; fluorescenceRfu: number; normalized: number } {
  if (status === 'skipped') {
    return { od450: 0.08, fluorescenceRfu: 120, normalized: 0 }
  }
  const noise = deterministicBioNoise(rowIndex, col)
  // 4-Parameter Logistic (4PL) sigmoidal dose-response curve across columns 1..12.
  const hill = col >= 12 ? 0 : 1 / (1 + Math.pow(col / 5.5, 3.2))
  const attenuation = status === 'bubble_alert' || status === 'shortfall_alert' ? 0.44 : 1
  const signal = clamp(hill * noise * attenuation, 0, 1)
  const od450 = round(clamp(0.08 + (2.45 - 0.08) * signal, 0.08, 2.45), 3)
  const fluorescenceRfu = Math.round(clamp(120 + (48_500 - 120) * signal, 120, 48_500))
  return { od450, fluorescenceRfu, normalized: signal }
}

function createInitialWells(ts: string): WellState[] {
  const wells: WellState[] = []
  for (const row of WELL_ROWS) {
    for (const col of WELL_COLS) {
      wells.push({
        id: `${row}${col}`,
        row,
        col,
        volumeUl: 0,
        targetVolumeUl: TARGET_WELL_VOLUME_UL,
        reagent: 'PBS Assay Buffer',
        concentrationUm: 0,
        od450: null,
        fluorescenceRfu: null,
        colorHex: '#d7f3f9',
        status: 'empty',
        updatedAt: ts,
      })
    }
  }
  return wells
}

function createInitialArm(): ArmPose {
  const tcpMm = { x: 40, y: 20, z: 145 }
  return {
    jointsDeg: jointsFromTcp(tcpMm),
    tcpMm,
    toolState: 'home',
    targetWell: null,
    pipetteVolumeUl: 0,
    torqueNm: 1.2,
    speedMmS: 0,
    tipMounted: false,
    activeChannelCount: 0,
  }
}

function createInitialTelemetry(ts: string): TelemetrySample {
  return {
    ts,
    incubatorTempC: 37.0,
    targetTempC: 37.0,
    ambientTempC: 22.4,
    humidityPct: 48.5,
    co2Pct: 5.0,
    targetCo2Pct: 5.0,
    deckPressureKpa: 101.3,
    pipettePressurePa: 0,
    vibrationMmS: 0.11,
    armTorquePeakNm: 1.4,
    tempDriftActive: false,
  }
}

function defaultConfigView(banana: Banana3ContentService): LabRuntimeConfigView {
  return {
    autoCallAgent: true,
    wakeupCooldownMs: DEFAULT_WAKEUP_COOLDOWN_MS,
    bananaModel: banana.getModel() || DEFAULT_BANANA_MODEL,
    bananaApiBaseUrl: banana.getApiBaseUrl() || DEFAULT_BANANA_API_BASE_URL,
    bananaLiveConfigured: banana.isLiveConfigured(),
    boundSessionId: null,
    liveAgentCount: 0,
    availableSessionIds: [],
  }
}

/**
 * 5-stage 96-well ELISA / compound-screening wet-lab digital-twin state machine
 * emitting schema-validated Real-World JSON events, 3D kinematics, telemetry waves,
 * Nano Banana 3 captures, injectable anomalies, and autonomous Agent counter-controls.
 */
export class LabLiveSimulator {
  private readonly banana: Banana3ContentService
  private readonly baseTickMs: number
  private readonly getConfigView: () => LabRuntimeConfigView

  private runId: string
  private running = false
  private paused = false
  private speed = 1
  private stage: LabStageId = 'STAGE_1_SELF_CHECK'
  private stageStep = 0
  private tickCount = 0
  private eventSeq = 0
  private startedAt: string
  private updatedAt: string

  private arm: ArmPose
  private wells: WellState[]
  private wellIndex = new Map<string, WellState>()
  private telemetry: TelemetrySample
  private telemetryHistory: TelemetrySample[]
  private alerts: LabAlert[] = []
  private captures: BananaCapture[] = []
  private latestCapture: BananaCapture | null = null
  private recentEvents: LabRealWorldEvent[] = []

  private timer: NodeJS.Timeout | undefined
  private disposed = false

  private readonly eventListeners = new Set<(event: LabRealWorldEvent) => void>()
  private readonly stateListeners = new Set<(snapshot: LabWorldSnapshot) => void>()

  constructor(options: LabLiveSimulatorOptions) {
    this.banana = options.banana
    this.baseTickMs = options.baseTickMs ?? DEFAULT_BASE_TICK_MS
    this.getConfigView = options.getConfigView ?? (() => defaultConfigView(this.banana))

    const now = new Date().toISOString()
    this.runId = `run-${randomUUID().slice(0, 8)}`
    this.startedAt = now
    this.updatedAt = now
    this.arm = createInitialArm()
    this.wells = createInitialWells(now)
    this.rebuildWellIndex()
    this.telemetry = createInitialTelemetry(now)
    this.telemetryHistory = [{ ...this.telemetry }]

    const initialCapture = this.banana.getPresetCapture('workstation-overview')
    this.recordCapture(initialCapture)
  }

  private rebuildWellIndex(): void {
    this.wellIndex.clear()
    for (const well of this.wells) {
      this.wellIndex.set(well.id, well)
    }
  }

  onEvent(listener: (event: LabRealWorldEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => {
      this.eventListeners.delete(listener)
    }
  }

  onState(listener: (snapshot: LabWorldSnapshot) => void): () => void {
    this.stateListeners.add(listener)
    return () => {
      this.stateListeners.delete(listener)
    }
  }

  dispose(): void {
    this.disposed = true
    this.stopTimer()
    this.eventListeners.clear()
    this.stateListeners.clear()
  }

  private stopTimer(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  private scheduleTimer(): void {
    this.stopTimer()
    if (this.disposed || !this.running || this.paused || this.stage === 'COMPLETED') {
      return
    }
    const intervalMs = Math.max(80, Math.round(this.baseTickMs / this.speed))
    this.timer = setInterval(() => {
      this.step()
    }, intervalMs)
    this.timer.unref()
  }

  private recordCapture(capture: BananaCapture): void {
    this.latestCapture = capture
    this.captures.push(capture)
    if (this.captures.length > MAX_CAPTURES) {
      this.captures.splice(0, this.captures.length - MAX_CAPTURES)
    }
  }

  private pushTelemetry(sample: TelemetrySample): void {
    this.telemetry = sample
    this.telemetryHistory.push(sample)
    if (this.telemetryHistory.length > MAX_TELEMETRY_HISTORY) {
      this.telemetryHistory.splice(0, this.telemetryHistory.length - MAX_TELEMETRY_HISTORY)
    }
  }

  private computeStageProgress(): number {
    switch (this.stage) {
      case 'STAGE_1_SELF_CHECK':
        return round(clamp(this.stageStep / 4, 0, 1), 3)
      case 'STAGE_2_ASPIRATE_DISPENSE':
        return round(clamp(this.stageStep / 24, 0, 1), 3)
      case 'STAGE_3_MIX_TRANSFER':
        return round(clamp(this.stageStep / 7, 0, 1), 3)
      case 'STAGE_4_INCUBATION_TELEMETRY':
        return round(clamp(this.stageStep / 8, 0, 1), 3)
      case 'STAGE_5_PLATE_SCAN':
        return round(clamp(this.stageStep / 9, 0, 1), 3)
      case 'COMPLETED':
        return 1
    }
  }

  private countCompletedWells(): number {
    let count = 0
    for (const well of this.wells) {
      if (
        well.status === 'dispensed'
        || well.status === 'mixed'
        || well.status === 'incubating'
        || well.status === 'scanned'
      ) {
        count++
      }
    }
    return count
  }

  private emitEvent(input: {
    device: string
    category: LabEventCategory
    severity: LabEventSeverity
    dispatchPolicy: LabDispatchPolicy
    summary: string
    payload: Record<string, unknown>
    media?: BananaCapture
  }): LabRealWorldEvent {
    const ts = new Date().toISOString()
    this.updatedAt = ts
    this.eventSeq += 1
    const event: LabRealWorldEvent = LabRealWorldEventSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      eventId: `evt-${this.runId}-${String(this.eventSeq).padStart(4, '0')}`,
      seq: this.eventSeq,
      ts,
      runId: this.runId,
      stage: this.stage,
      device: input.device,
      category: input.category,
      severity: input.severity,
      dispatchPolicy: input.dispatchPolicy,
      summary: input.summary,
      payload: input.payload,
      ...(input.media ? { media: input.media } : {}),
    })

    this.recentEvents.push(event)
    if (this.recentEvents.length > MAX_RECENT_EVENTS) {
      this.recentEvents.splice(0, this.recentEvents.length - MAX_RECENT_EVENTS)
    }

    for (const listener of this.eventListeners) {
      try {
        listener(event)
      } catch {
        // Isolate subscriber failures from simulation state.
      }
    }
    return event
  }

  private notifyState(): void {
    if (this.stateListeners.size === 0) return
    const snapshot = this.getSnapshot()
    for (const listener of this.stateListeners) {
      try {
        listener(snapshot)
      } catch {
        // Isolate subscriber failures.
      }
    }
  }

  /** Attach an Agent dispatch receipt to a previously emitted event in the ring buffer. */
  updateEventReceipt(eventId: string, receipt: AgentDispatchReceipt): boolean {
    for (let i = this.recentEvents.length - 1; i >= 0; i--) {
      const event = this.recentEvents[i]
      if (event && event.eventId === eventId) {
        this.recentEvents[i] = { ...event, agentDispatch: receipt }
        return true
      }
    }
    return false
  }

  getEventById(eventId: string): LabRealWorldEvent | undefined {
    for (let i = this.recentEvents.length - 1; i >= 0; i--) {
      const event = this.recentEvents[i]
      if (event && event.eventId === eventId) return event
    }
    return undefined
  }

  getAlertById(alertId: string): LabAlert | undefined {
    return this.alerts.find(alert => alert.alertId === alertId)
  }

  getSnapshot(): LabWorldSnapshot {
    return structuredClone({
      runId: this.runId,
      running: this.running,
      paused: this.paused,
      speed: this.speed,
      stage: this.stage,
      stageProgress: this.computeStageProgress(),
      tickCount: this.tickCount,
      startedAt: this.startedAt,
      updatedAt: this.updatedAt,
      arm: this.arm,
      wells: this.wells,
      completedWells: this.countCompletedWells(),
      telemetry: this.telemetry,
      telemetryHistory: this.telemetryHistory,
      alerts: this.alerts,
      latestCapture: this.latestCapture,
      captures: this.captures,
      recentEvents: this.recentEvents,
      config: this.getConfigView(),
    })
  }

  private updateArm(patch: Partial<Omit<ArmPose, 'jointsDeg'>> & { tcpMm?: ArmPose['tcpMm'] }): void {
    const nextTcp = patch.tcpMm ?? this.arm.tcpMm
    this.arm = {
      ...this.arm,
      ...patch,
      tcpMm: nextTcp,
      jointsDeg: jointsFromTcp(nextTcp),
    }
  }

  private advanceTelemetry(overrides?: Partial<TelemetrySample>): TelemetrySample {
    const ts = new Date().toISOString()
    const phase = this.tickCount * 0.45
    const targetTempC = overrides?.targetTempC ?? this.telemetry.targetTempC
    const targetCo2Pct = overrides?.targetCo2Pct ?? this.telemetry.targetCo2Pct
    const tempDriftActive = overrides?.tempDriftActive ?? this.telemetry.tempDriftActive

    let nextTempC: number
    if (overrides?.incubatorTempC !== undefined) {
      nextTempC = overrides.incubatorTempC
    } else if (tempDriftActive) {
      const driftTarget = Math.max(targetTempC + 1.6, 38.6)
      nextTempC = this.telemetry.incubatorTempC + (driftTarget - this.telemetry.incubatorTempC) * 0.45 + Math.sin(phase) * 0.05
    } else {
      const pidWave = Math.sin(phase) * 0.06 + Math.cos(phase * 0.5) * 0.03
      nextTempC = this.telemetry.incubatorTempC + (targetTempC - this.telemetry.incubatorTempC) * 0.35 + pidWave
    }

    const nextCo2Pct = overrides?.co2Pct ?? (
      this.telemetry.co2Pct + (targetCo2Pct - this.telemetry.co2Pct) * 0.4 + Math.sin(phase * 0.7) * 0.04
    )
    const inIncubator = this.stage === 'STAGE_4_INCUBATION_TELEMETRY'
    const baseHumidity = inIncubator ? 84.5 : 49.0
    const nextHumidity = overrides?.humidityPct ?? (
      this.telemetry.humidityPct + (baseHumidity - this.telemetry.humidityPct) * 0.3 + Math.cos(phase * 0.6) * 0.35
    )

    const nextSample: TelemetrySample = {
      ts,
      incubatorTempC: round(nextTempC, 2),
      targetTempC: round(targetTempC, 2),
      ambientTempC: round(22.4 + Math.sin(phase * 0.25) * 0.15, 2),
      humidityPct: round(clamp(nextHumidity, 30, 96), 1),
      co2Pct: round(clamp(nextCo2Pct, 0, 20), 2),
      targetCo2Pct: round(targetCo2Pct, 2),
      deckPressureKpa: round(101.3 + Math.sin(phase * 0.3) * 0.08, 2),
      pipettePressurePa: round(overrides?.pipettePressurePa ?? this.telemetry.pipettePressurePa * 0.25, 1),
      vibrationMmS: round(
        overrides?.vibrationMmS ?? (this.arm.speedMmS > 0 ? 0.28 + Math.abs(Math.sin(phase)) * 0.24 : 0.09),
        2,
      ),
      armTorquePeakNm: round(
        overrides?.armTorquePeakNm ?? Math.max(this.arm.torqueNm, this.telemetry.armTorquePeakNm * 0.92),
        2,
      ),
      tempDriftActive,
    }
    this.pushTelemetry(nextSample)
    return nextSample
  }

  /** Advance the wet-lab digital twin by exactly one deterministic tick. */
  step(): LabRealWorldEvent | null {
    if (this.disposed || this.stage === 'COMPLETED') {
      this.running = false
      this.stopTimer()
      return null
    }
    if (this.arm.toolState === 'estop') {
      const sample = this.advanceTelemetry({ pipettePressurePa: 0, vibrationMmS: 0.04 })
      const event = this.emitEvent({
        device: 'gantry-z-actuator',
        category: 'telemetry',
        severity: 'warning',
        dispatchPolicy: 'stream_only',
        summary: 'Gantry halted in protective E-stop hold; awaiting clear_estop recovery.',
        payload: {
          eventType: 'telemetry',
          toolState: 'estop',
          torqueNm: this.arm.torqueNm,
          telemetry: sample,
        },
      })
      this.notifyState()
      return event
    }

    this.tickCount += 1
    let emitted: LabRealWorldEvent

    switch (this.stage) {
      case 'STAGE_1_SELF_CHECK':
        emitted = this.stepStage1SelfCheck()
        break
      case 'STAGE_2_ASPIRATE_DISPENSE':
        emitted = this.stepStage2AspirateDispense()
        break
      case 'STAGE_3_MIX_TRANSFER':
        emitted = this.stepStage3MixTransfer()
        break
      case 'STAGE_4_INCUBATION_TELEMETRY':
        emitted = this.stepStage4Incubation()
        break
      case 'STAGE_5_PLATE_SCAN':
        emitted = this.stepStage5PlateScan()
        break
    }

    this.notifyState()
    return emitted
  }

  private stepStage1SelfCheck(): LabRealWorldEvent {
    const step = this.stageStep
    this.stageStep += 1

    if (step === 0) {
      this.updateArm({
        tcpMm: { x: 40, y: 20, z: 145 },
        toolState: 'home',
        targetWell: null,
        torqueNm: 1.4,
        speedMmS: 120,
        tipMounted: false,
        activeChannelCount: 0,
      })
      this.advanceTelemetry({ pipettePressurePa: 0 })
      return this.emitEvent({
        device: 'gantry-8ch',
        category: 'motion',
        severity: 'info',
        dispatchPolicy: 'stream_only',
        summary: 'Stage 1 self-check: homing 8-channel gantry and verifying optical encoders.',
        payload: {
          eventType: 'arm_motion',
          arm: this.arm,
          check: 'encoder_home',
        },
      })
    }

    if (step === 1) {
      this.updateArm({
        tcpMm: { x: PLATE_ORIGIN_X_MM, y: PLATE_ORIGIN_Y_MM, z: 96 },
        toolState: 'move',
        targetWell: 'A1',
        torqueNm: 2.1,
        speedMmS: 185,
      })
      const sample = this.advanceTelemetry({ pipettePressurePa: 18 })
      return this.emitEvent({
        device: 'deck-calibrator',
        category: 'telemetry',
        severity: 'info',
        dispatchPolicy: 'stream_only',
        summary: 'Deck optical fiducials locked for 96-well SBS microplate (9.0 mm pitch).',
        payload: {
          eventType: 'telemetry',
          arm: this.arm,
          telemetry: sample,
        },
      })
    }

    if (step === 2) {
      const capture = this.banana.getPresetCapture('workstation-overview')
      this.recordCapture(capture)
      this.advanceTelemetry({ pipettePressurePa: 0 })
      return this.emitEvent({
        device: 'banana-cam-overhead',
        category: 'vision',
        severity: 'info',
        dispatchPolicy: 'inject',
        summary: 'Optical workstation calibration snapshot verified via Nano Banana 3 camera.',
        payload: {
          eventType: 'vision_capture',
          assetId: capture.assetId,
          camera: capture.camera,
          source: capture.source,
        },
        media: capture,
      })
    }

    this.stage = 'STAGE_2_ASPIRATE_DISPENSE'
    this.stageStep = 0
    this.advanceTelemetry({ pipettePressurePa: 0 })
    return this.emitEvent({
      device: 'lab-controller',
      category: 'lifecycle',
      severity: 'info',
      dispatchPolicy: 'inject',
      summary: 'Stage 1 self-check passed; entering Stage 2 (96-well serial dilution aspirate & dispense).',
      payload: {
        eventType: 'stage_transition',
        fromStage: 'STAGE_1_SELF_CHECK',
        toStage: 'STAGE_2_ASPIRATE_DISPENSE',
      },
    })
  }

  private stepStage2AspirateDispense(): LabRealWorldEvent {
    const step = this.stageStep
    if (step >= 24) {
      this.stage = 'STAGE_3_MIX_TRANSFER'
      this.stageStep = 0
      return this.emitEvent({
        device: 'lab-controller',
        category: 'lifecycle',
        severity: 'info',
        dispatchPolicy: 'inject',
        summary: `Stage 2 complete (${this.countCompletedWells()}/96 wells filled); entering Stage 3 (multi-well mix & transfer).`,
        payload: {
          eventType: 'stage_transition',
          fromStage: 'STAGE_2_ASPIRATE_DISPENSE',
          toStage: 'STAGE_3_MIX_TRANSFER',
          completedWells: this.countCompletedWells(),
        },
      })
    }

    const col = Math.floor(step / 2) + 1
    const phase = step % 2
    this.stageStep += 1

    if (phase === 0) {
      if (col === 1) {
        this.updateArm({
          tcpMm: { x: 64, y: 72, z: 42 },
          toolState: 'pick_tip',
          targetWell: null,
          pipetteVolumeUl: 0,
          torqueNm: 3.4,
          speedMmS: 140,
          tipMounted: true,
          activeChannelCount: 8,
        })
        this.advanceTelemetry({ pipettePressurePa: -110 })
        return this.emitEvent({
          device: 'pipettor-8ch',
          category: 'motion',
          severity: 'info',
          dispatchPolicy: 'stream_only',
          summary: 'Mounted 8 sterile 200 uL pipette tips from Rack 1 for ELISA serial dilution.',
          payload: {
            eventType: 'arm_motion',
            arm: this.arm,
            column: col,
          },
        })
      }

      this.updateArm({
        tcpMm: { x: 136, y: 72, z: 34 },
        toolState: 'aspirate',
        targetWell: null,
        pipetteVolumeUl: TARGET_WELL_VOLUME_UL,
        torqueNm: 2.6,
        speedMmS: 165,
        tipMounted: true,
        activeChannelCount: 8,
      })
      const sample = this.advanceTelemetry({ pipettePressurePa: -1440 })
      return this.emitEvent({
        device: 'pipettor-8ch',
        category: 'motion',
        severity: 'info',
        dispatchPolicy: 'stream_only',
        summary: `Aspirated ${TARGET_WELL_VOLUME_UL} uL x 8 channels from reagent reservoir for column ${col}.`,
        payload: {
          eventType: 'arm_motion',
          arm: this.arm,
          column: col,
          pipettePressurePa: sample.pipettePressurePa,
        },
      })
    }

    // Phase 1: Dispense across all 8 rows (A-H) of column `col`.
    const focalWellId = `C${col}`
    const targetTcp = wellCoordsMm('C', col, 26)
    this.updateArm({
      tcpMm: targetTcp,
      toolState: 'dispense',
      targetWell: focalWellId,
      pipetteVolumeUl: 0,
      torqueNm: 2.9,
      speedMmS: 115,
      tipMounted: true,
      activeChannelCount: 8,
    })

    const ts = new Date().toISOString()
    const conc = concentrationForColumn(col)
    const reagent = col === 12 ? 'Blank PBS Control' : 'ELISA Compound-X Dilution'
    const updatedWellIds: string[] = []

    for (let rowIndex = 0; rowIndex < WELL_ROWS.length; rowIndex++) {
      const row = WELL_ROWS[rowIndex]!
      const id = `${row}${col}`
      const well = this.wellIndex.get(id)
      if (!well) continue
      if (well.status === 'bubble_alert' || well.status === 'shortfall_alert' || well.status === 'skipped') {
        continue
      }
      well.volumeUl = TARGET_WELL_VOLUME_UL
      well.targetVolumeUl = TARGET_WELL_VOLUME_UL
      well.reagent = reagent
      well.concentrationUm = conc
      well.colorHex = dispenseColorForWell(rowIndex, col)
      well.status = 'dispensed'
      well.updatedAt = ts
      updatedWellIds.push(id)
    }

    const sample = this.advanceTelemetry({ pipettePressurePa: 1190 })

    // Emit mid-stage Banana 3 optical capture at column 6.
    let midStageCapture: BananaCapture | undefined
    if (col === 6) {
      midStageCapture = this.banana.getPresetCapture('plate-dispensing', {
        focusWell: 'C6',
      })
      this.recordCapture(midStageCapture)
    }

    const liquidEvent = this.emitEvent({
      device: 'pipettor-8ch',
      category: 'liquid',
      severity: 'info',
      dispatchPolicy: 'stream_only',
      summary: `Dispensed ${TARGET_WELL_VOLUME_UL} uL (${conc} uM) into column ${col} (A${col}-H${col}); ${this.countCompletedWells()}/96 wells filled.`,
      payload: {
        eventType: 'plate_well',
        column: col,
        wellIds: updatedWellIds,
        volumeUl: TARGET_WELL_VOLUME_UL,
        concentrationUm: conc,
        reagent,
        arm: this.arm,
      },
    })

    if (midStageCapture) {
      this.emitEvent({
        device: 'banana-cam-overhead',
        category: 'vision',
        severity: 'info',
        dispatchPolicy: 'inject',
        summary: 'Mid-dispensing 96-well meniscus gradient inspection captured via Nano Banana 3.',
        payload: {
          eventType: 'vision_capture',
          assetId: midStageCapture.assetId,
          column: col,
          completedWells: this.countCompletedWells(),
        },
        media: midStageCapture,
      })
    } else if (col % 4 === 0) {
      this.emitEvent({
        device: 'deck-telemetry',
        category: 'telemetry',
        severity: 'info',
        dispatchPolicy: 'stream_only',
        summary: `Deck telemetry nominal: incubator ${sample.incubatorTempC}°C, CO2 ${sample.co2Pct}%, pipette ${sample.pipettePressurePa} Pa.`,
        payload: {
          eventType: 'telemetry',
          telemetry: sample,
        },
      })
    }

    return liquidEvent
  }

  private stepStage3MixTransfer(): LabRealWorldEvent {
    const step = this.stageStep
    this.stageStep += 1

    if (step < 6) {
      const startCol = step * 2 + 1
      const endCol = startCol + 1
      const pressureWave = Math.round(Math.sin((step + 1) * 1.45) * 1480)
      const tcp = wellCoordsMm('D', startCol, 28)
      this.updateArm({
        tcpMm: tcp,
        toolState: 'mix',
        targetWell: `D${startCol}`,
        pipetteVolumeUl: 60,
        torqueNm: 3.1,
        speedMmS: 95,
        tipMounted: true,
        activeChannelCount: 8,
      })

      const ts = new Date().toISOString()
      const mixedWellIds: string[] = []
      for (let col = startCol; col <= endCol; col++) {
        for (const row of WELL_ROWS) {
          const well = this.wellIndex.get(`${row}${col}`)
          if (!well) continue
          if (well.status === 'dispensed' || well.status === 'empty') {
            if (well.volumeUl === 0) {
              well.volumeUl = TARGET_WELL_VOLUME_UL
              well.concentrationUm = concentrationForColumn(col)
              well.colorHex = dispenseColorForWell(WELL_ROWS.indexOf(row), col)
            }
            well.status = 'mixed'
            well.updatedAt = ts
            mixedWellIds.push(well.id)
          }
        }
      }

      const sample = this.advanceTelemetry({
        pipettePressurePa: pressureWave,
        vibrationMmS: 0.34,
      })
      return this.emitEvent({
        device: 'pipettor-8ch',
        category: 'liquid',
        severity: 'info',
        dispatchPolicy: 'stream_only',
        summary: `Mixed columns ${startCol}-${endCol} (3 aspiration strokes, pipette pressure ${sample.pipettePressurePa} Pa).`,
        payload: {
          eventType: 'plate_well',
          columns: [startCol, endCol],
          wellIds: mixedWellIds,
          pipettePressurePa: sample.pipettePressurePa,
          arm: this.arm,
        },
      })
    }

    // Final tick of Stage 3: eject sterile tips and move to Stage 4.
    this.updateArm({
      tcpMm: { x: 92, y: 118, z: 68 },
      toolState: 'eject_tip',
      targetWell: null,
      pipetteVolumeUl: 0,
      torqueNm: 2.2,
      speedMmS: 130,
      tipMounted: false,
      activeChannelCount: 0,
    })
    this.stage = 'STAGE_4_INCUBATION_TELEMETRY'
    this.stageStep = 0
    this.advanceTelemetry({ pipettePressurePa: 0 })
    return this.emitEvent({
      device: 'lab-controller',
      category: 'lifecycle',
      severity: 'info',
      dispatchPolicy: 'inject',
      summary: 'Stage 3 mixing complete & tips ejected; transferring plate to Stage 4 CO2 thermal incubation.',
      payload: {
        eventType: 'stage_transition',
        fromStage: 'STAGE_3_MIX_TRANSFER',
        toStage: 'STAGE_4_INCUBATION_TELEMETRY',
        arm: this.arm,
      },
    })
  }

  private stepStage4Incubation(): LabRealWorldEvent {
    const step = this.stageStep
    this.stageStep += 1

    if (step === 0) {
      this.updateArm({
        tcpMm: { x: 340, y: 70, z: 85 },
        toolState: 'idle',
        targetWell: null,
        pipetteVolumeUl: 0,
        torqueNm: 1.3,
        speedMmS: 0,
        tipMounted: false,
        activeChannelCount: 0,
      })
      const ts = new Date().toISOString()
      for (const well of this.wells) {
        if (well.status === 'dispensed' || well.status === 'mixed') {
          well.status = 'incubating'
          well.updatedAt = ts
        }
      }
      const capture = this.banana.getPresetCapture('incubator-telemetry-view')
      this.recordCapture(capture)
      const sample = this.advanceTelemetry({ pipettePressurePa: 0, humidityPct: 83.4 })
      return this.emitEvent({
        device: 'co2-incubator',
        category: 'vision',
        severity: 'info',
        dispatchPolicy: 'inject',
        summary: `Plate seated in CO2 incubator (${sample.incubatorTempC}°C / ${sample.co2Pct}% CO2); Nano Banana 3 chamber view acquired.`,
        payload: {
          eventType: 'vision_capture',
          assetId: capture.assetId,
          telemetry: sample,
        },
        media: capture,
      })
    }

    const sample = this.advanceTelemetry({ pipettePressurePa: 0 })

    if (step < 7) {
      const overThreshold = sample.incubatorTempC > INCUBATOR_TEMP_THRESHOLD_C
      return this.emitEvent({
        device: 'co2-incubator',
        category: 'telemetry',
        severity: overThreshold ? 'warning' : 'info',
        dispatchPolicy: 'stream_only',
        summary: `Incubation PID telemetry (${step}/6): ${sample.incubatorTempC}°C (target ${sample.targetTempC}°C), CO2 ${sample.co2Pct}%, RH ${sample.humidityPct}%.`,
        payload: {
          eventType: 'telemetry',
          cycle: step,
          telemetry: sample,
        },
      })
    }

    this.stage = 'STAGE_5_PLATE_SCAN'
    this.stageStep = 0
    return this.emitEvent({
      device: 'lab-controller',
      category: 'lifecycle',
      severity: 'info',
      dispatchPolicy: 'inject',
      summary: 'Stage 4 thermal incubation complete; transferring plate to Stage 5 optical ELISA & fluorescence scan.',
      payload: {
        eventType: 'stage_transition',
        fromStage: 'STAGE_4_INCUBATION_TELEMETRY',
        toStage: 'STAGE_5_PLATE_SCAN',
        telemetry: sample,
      },
    })
  }

  private stepStage5PlateScan(): LabRealWorldEvent {
    const step = this.stageStep
    this.stageStep += 1

    if (step < WELL_ROWS.length) {
      const row = WELL_ROWS[step]!
      const tcp = wellCoordsMm(row, 6, 52)
      this.updateArm({
        tcpMm: tcp,
        toolState: 'scan',
        targetWell: `${row}6`,
        pipetteVolumeUl: 0,
        torqueNm: 1.5,
        speedMmS: 150,
      })

      const ts = new Date().toISOString()
      let minOd = Number.POSITIVE_INFINITY
      let maxOd = 0
      let maxRfu = 0
      const readings: { well: string; od450: number; fluorescenceRfu: number }[] = []

      for (const col of WELL_COLS) {
        const well = this.wellIndex.get(`${row}${col}`)
        if (!well) continue
        const reading = computeAssayReading(step, col, well.status)
        well.od450 = reading.od450
        well.fluorescenceRfu = reading.fluorescenceRfu
        if (well.status !== 'bubble_alert' && well.status !== 'shortfall_alert' && well.status !== 'skipped') {
          well.status = 'scanned'
          well.colorHex = scanColorForNormalizedSignal(reading.normalized)
        }
        well.updatedAt = ts
        minOd = Math.min(minOd, reading.od450)
        maxOd = Math.max(maxOd, reading.od450)
        maxRfu = Math.max(maxRfu, reading.fluorescenceRfu)
        readings.push({
          well: well.id,
          od450: reading.od450,
          fluorescenceRfu: reading.fluorescenceRfu,
        })
      }

      this.advanceTelemetry({ pipettePressurePa: 0, vibrationMmS: 0.16 })
      return this.emitEvent({
        device: 'plate-reader-optics',
        category: 'scan',
        severity: 'info',
        dispatchPolicy: 'stream_only',
        summary: `Scanned row ${row} (12 wells): OD450 ${round(minOd, 3)}-${round(maxOd, 3)}, peak fluorescence ${maxRfu} RFU.`,
        payload: {
          eventType: 'plate_scan',
          row,
          minOd450: round(minOd, 3),
          maxOd450: round(maxOd, 3),
          peakFluorescenceRfu: maxRfu,
          readings,
        },
      })
    }

    // Final scan capture & transition to COMPLETED.
    const capture = this.banana.getPresetCapture('plate-fluorescence-scan')
    this.recordCapture(capture)
    this.updateArm({
      tcpMm: { x: 40, y: 20, z: 145 },
      toolState: 'home',
      targetWell: null,
      pipetteVolumeUl: 0,
      torqueNm: 1.2,
      speedMmS: 0,
      tipMounted: false,
      activeChannelCount: 0,
    })

    this.stage = 'COMPLETED'
    this.running = false
    this.paused = false
    this.stopTimer()

    const scanned = this.wells.filter(w => w.od450 !== null)
    const meanOd450 = scanned.length > 0
      ? round(scanned.reduce((sum, w) => sum + (w.od450 ?? 0), 0) / scanned.length, 3)
      : 0
    const maxFluorescenceRfu = scanned.reduce((max, w) => Math.max(max, w.fluorescenceRfu ?? 0), 0)
    const activeAlerts = this.alerts.filter(a => a.active).length

    this.emitEvent({
      device: 'plate-reader-optics',
      category: 'vision',
      severity: 'info',
      dispatchPolicy: 'inject',
      summary: '96-well ELISA & fluorescence optical scan image captured via Nano Banana 3.',
      payload: {
        eventType: 'vision_capture',
        assetId: capture.assetId,
        camera: capture.camera,
      },
      media: capture,
    })

    return this.emitEvent({
      device: 'lab-controller',
      category: 'lifecycle',
      severity: 'info',
      dispatchPolicy: 'wakeup',
      summary: `Assay run ${this.runId} COMPLETED: ${this.countCompletedWells()}/96 wells assayed, mean OD450 ${meanOd450}, peak ${maxFluorescenceRfu} RFU (${activeAlerts} active alerts).`,
      payload: {
        eventType: 'run_completed',
        runId: this.runId,
        completedWells: this.countCompletedWells(),
        meanOd450,
        maxFluorescenceRfu,
        ec50ColumnEstimate: 5.5,
        activeAlertCount: activeAlerts,
        telemetry: this.telemetry,
      },
      media: capture,
    })
  }

  private upsertActiveAlert(alert: Omit<LabAlert, 'alertId' | 'active' | 'createdAt' | 'resolvedAt'>): LabAlert {
    const now = new Date().toISOString()
    // Mark any prior active alert of the same code/well as superseded.
    for (const existing of this.alerts) {
      if (existing.active && existing.code === alert.code && existing.well === alert.well) {
        existing.active = false
        existing.resolvedAt = now
      }
    }
    const created: LabAlert = {
      ...alert,
      alertId: `alrt-${randomUUID().slice(0, 8)}`,
      active: true,
      createdAt: now,
      resolvedAt: null,
    }
    this.alerts.unshift(created)
    if (this.alerts.length > 40) {
      this.alerts.length = 40
    }
    return created
  }

  /** Inject one of the 3 realistic physical wet-lab anomalies (`bubble`, `temp_drift`, `arm_torque`). */
  injectAnomaly(kind: LabAnomalyKind, requestedWell?: string): { alert: LabAlert; event: LabRealWorldEvent } {
    const now = new Date().toISOString()

    if (kind === 'bubble') {
      const targetWellId = normalizeWellId(requestedWell) ?? 'C4'
      const well = this.wellIndex.get(targetWellId) ?? this.wellIndex.get('C4')!
      well.status = 'bubble_alert'
      well.volumeUl = 42.3
      well.targetVolumeUl = TARGET_WELL_VOLUME_UL
      well.concentrationUm = concentrationForColumn(well.col)
      well.reagent = well.col === 12 ? 'Blank PBS Control' : 'ELISA Compound-X Dilution'
      well.colorHex = '#f97316'
      well.updatedAt = now

      const tcp = wellCoordsMm(well.row, well.col, 32)
      this.updateArm({
        tcpMm: tcp,
        toolState: 'dispense',
        targetWell: well.id,
        pipetteVolumeUl: 57.7,
        torqueNm: 3.2,
        speedMmS: 0,
        tipMounted: true,
        activeChannelCount: 8,
      })
      const sample = this.advanceTelemetry({ pipettePressurePa: -385, vibrationMmS: 0.42 })
      const capture = this.banana.getPresetCapture('well-bubble-anomaly', {
        camera: 'well_closeup',
        focusWell: well.id,
        caption: `Well ${well.id} high-magnification QC capture: trapped air bubble & meniscus shortfall (42.3 / 100 uL)`,
      })
      this.recordCapture(capture)

      const alert = this.upsertActiveAlert({
        code: 'LIQUID_SHORTFALL_BUBBLE',
        kind: 'bubble',
        severity: 'critical',
        device: 'pipettor-8ch',
        well: well.id,
        title: `Well ${well.id} Bubble & Volume Shortfall`,
        message: `Optical meniscus QC detected a trapped air bubble in well ${well.id} (${well.volumeUl} uL vs ${TARGET_WELL_VOLUME_UL} uL target; pipette pressure ${sample.pipettePressurePa} Pa).`,
        recommendedTool: 'lab_live_command_arm',
        recommendedArgs: {
          command: 'reaspirate_well',
          well: well.id,
          volumeUl: TARGET_WELL_VOLUME_UL,
        },
      })

      const event = this.emitEvent({
        device: 'pipettor-8ch',
        category: 'alert',
        severity: 'critical',
        dispatchPolicy: 'wakeup',
        summary: `CRITICAL [LIQUID_SHORTFALL_BUBBLE] Well ${well.id}: trapped air bubble & liquid shortfall (${well.volumeUl} uL / ${TARGET_WELL_VOLUME_UL} uL).`,
        payload: {
          eventType: 'anomaly_alert',
          alertId: alert.alertId,
          code: alert.code,
          kind: alert.kind,
          well: well.id,
          measuredVolumeUl: well.volumeUl,
          targetVolumeUl: TARGET_WELL_VOLUME_UL,
          pipettePressurePa: sample.pipettePressurePa,
          recommendedTool: alert.recommendedTool,
          recommendedArgs: alert.recommendedArgs,
        },
        media: capture,
      })
      this.notifyState()
      return { alert, event }
    }

    if (kind === 'temp_drift') {
      const sample = this.advanceTelemetry({
        incubatorTempC: 38.6,
        tempDriftActive: true,
        humidityPct: 76.2,
      })
      const capture = this.banana.getPresetCapture('incubator-telemetry-view', {
        camera: 'incubator',
        focusWell: null,
        caption: `CO2 incubator thermal drift alert: ${sample.incubatorTempC}°C (threshold 37.8°C, target ${sample.targetTempC}°C)`,
      })
      this.recordCapture(capture)

      const alert = this.upsertActiveAlert({
        code: 'INCUBATOR_TEMP_DRIFT',
        kind: 'temp_drift',
        severity: 'critical',
        device: 'co2-incubator',
        well: null,
        title: `Incubator Thermal Drift (${sample.incubatorTempC}°C)`,
        message: `CO2 incubator chamber temperature drifted to ${sample.incubatorTempC}°C, exceeding the ${INCUBATOR_TEMP_THRESHOLD_C}°C ELISA stability ceiling.`,
        recommendedTool: 'lab_live_adjust_telemetry',
        recommendedArgs: {
          targetTempC: 37.0,
          resetDrift: true,
        },
      })

      const event = this.emitEvent({
        device: 'co2-incubator',
        category: 'alert',
        severity: 'critical',
        dispatchPolicy: 'wakeup',
        summary: `CRITICAL [INCUBATOR_TEMP_DRIFT] Chamber drifted to ${sample.incubatorTempC}°C (> ${INCUBATOR_TEMP_THRESHOLD_C}°C ceiling).`,
        payload: {
          eventType: 'anomaly_alert',
          alertId: alert.alertId,
          code: alert.code,
          kind: alert.kind,
          incubatorTempC: sample.incubatorTempC,
          targetTempC: sample.targetTempC,
          thresholdTempC: INCUBATOR_TEMP_THRESHOLD_C,
          telemetry: sample,
          recommendedTool: alert.recommendedTool,
          recommendedArgs: alert.recommendedArgs,
        },
        media: capture,
      })
      this.notifyState()
      return { alert, event }
    }

    // `arm_torque` (`ARM_TORQUE_COLLISION`)
    const torqueNm = 19.4
    this.paused = true
    this.stopTimer()
    this.updateArm({
      toolState: 'estop',
      torqueNm,
      speedMmS: 0,
    })
    const sample = this.advanceTelemetry({
      armTorquePeakNm: torqueNm,
      vibrationMmS: 1.85,
      pipettePressurePa: 0,
    })
    const capture = this.banana.getPresetCapture('arm-torque-hold', {
      camera: 'arm_closeup',
      focusWell: this.arm.targetWell,
      caption: `Gantry Z-axis actuator halted in E-stop safety hold (torque spike ${torqueNm} N·m)`,
    })
    this.recordCapture(capture)

    const alert = this.upsertActiveAlert({
      code: 'ARM_TORQUE_COLLISION',
      kind: 'arm_torque',
      severity: 'critical',
      device: 'gantry-z-actuator',
      well: this.arm.targetWell,
      title: `Gantry Z-Axis Torque E-Stop (${torqueNm} N·m)`,
      message: `Protective collision stop triggered at ${torqueNm} N·m on the Z-axis actuator; motion paused pending inspection and E-stop clearance.`,
      recommendedTool: 'lab_live_command_arm',
      recommendedArgs: {
        command: 'clear_estop',
      },
    })

    const event = this.emitEvent({
      device: 'gantry-z-actuator',
      category: 'alert',
      severity: 'critical',
      dispatchPolicy: 'wakeup',
      summary: `CRITICAL [ARM_TORQUE_COLLISION] Z-axis torque spiked to ${torqueNm} N·m; gantry entered protective E-stop hold.`,
      payload: {
        eventType: 'anomaly_alert',
        alertId: alert.alertId,
        code: alert.code,
        kind: alert.kind,
        torqueNm,
        toolState: 'estop',
        arm: this.arm,
        telemetry: sample,
        recommendedTool: alert.recommendedTool,
        recommendedArgs: alert.recommendedArgs,
      },
      media: capture,
    })
    this.notifyState()
    return { alert, event }
  }

  /** Execute an arm command (used by both DSH Agent tools and operator controls). */
  commandArm(params: CommandArmParams): CommandArmResult {
    const now = new Date().toISOString()
    const actor = params.actor ?? 'agent'
    const resolvedAlertIds: string[] = []
    let targetWellId: string | null = normalizeWellId(params.well)
    let summary: string

    if (params.command === 'home' || params.command === 'clear_estop') {
      const wasEstop = this.arm.toolState === 'estop'
      this.updateArm({
        tcpMm: { x: 40, y: 20, z: 145 },
        toolState: 'home',
        targetWell: null,
        torqueNm: 1.3,
        speedMmS: 110,
      })
      this.advanceTelemetry({ armTorquePeakNm: 2.1, vibrationMmS: 0.14, pipettePressurePa: 0 })

      for (const alert of this.alerts) {
        if (alert.active && alert.code === 'ARM_TORQUE_COLLISION') {
          alert.active = false
          alert.resolvedAt = now
          resolvedAlertIds.push(alert.alertId)
        }
      }

      if (params.command === 'clear_estop' || wasEstop) {
        if (this.running && this.paused) {
          this.paused = false
          this.scheduleTimer()
        }
      }

      summary = params.command === 'clear_estop'
        ? `Cleared protective E-stop, homed gantry (torque nominal 1.3 N·m), resolved ${resolvedAlertIds.length} alert(s).`
        : `Homed 8-channel robotic gantry to (40, 20, 145) mm.`

      const actionEvent = this.emitEvent({
        device: 'gantry-8ch',
        category: actor === 'agent' ? 'agent' : 'recovery',
        severity: 'info',
        dispatchPolicy: 'stream_only',
        summary,
        payload: {
          eventType: 'agent_action',
          actor,
          command: params.command,
          reason: params.reason ?? null,
          resolvedAlertIds,
          arm: this.arm,
        },
      })
      this.emitEvent({
        device: 'gantry-8ch',
        category: 'motion',
        severity: 'info',
        dispatchPolicy: 'stream_only',
        summary: `Arm motion verified at home pose (${this.arm.toolState}, ${this.arm.torqueNm} N·m).`,
        payload: {
          eventType: 'arm_motion',
          arm: this.arm,
        },
      })
      this.notifyState()
      return {
        ok: true,
        command: params.command,
        well: null,
        armToolState: this.arm.toolState,
        torqueNm: this.arm.torqueNm,
        resolvedAlertIds,
        paused: this.paused,
        running: this.running,
        summary,
        event: actionEvent,
      }
    }

    // Well-targeted commands: `reaspirate_well`, `retry_dispense`, `skip_well`.
    if (!targetWellId) {
      const activeBubble = this.alerts.find(a => a.active && a.code === 'LIQUID_SHORTFALL_BUBBLE' && a.well)
      targetWellId = activeBubble?.well ?? 'C4'
    }
    const well = this.wellIndex.get(targetWellId) ?? this.wellIndex.get('C4')!
    targetWellId = well.id

    const tcp = wellCoordsMm(well.row, well.col, 26)
    const targetVolume = clamp(params.volumeUl ?? TARGET_WELL_VOLUME_UL, 10, 1000)

    if (params.command === 'skip_well') {
      well.status = 'skipped'
      well.volumeUl = 0
      well.colorHex = '#94a3b8'
      well.updatedAt = now
      this.updateArm({
        tcpMm: { ...tcp, z: 92 },
        toolState: 'move',
        targetWell: well.id,
        torqueNm: 1.8,
        speedMmS: 140,
      })
      summary = `Marked well ${well.id} as skipped per ${actor} command.`
    } else {
      const recoveredStatus: WellStatus = this.stage === 'STAGE_4_INCUBATION_TELEMETRY'
        ? 'incubating'
        : this.stage === 'STAGE_3_MIX_TRANSFER'
          ? 'mixed'
          : this.stage === 'STAGE_5_PLATE_SCAN' || this.stage === 'COMPLETED'
            ? 'scanned'
            : 'dispensed'

      well.volumeUl = round(targetVolume, 1)
      well.targetVolumeUl = TARGET_WELL_VOLUME_UL
      well.concentrationUm = concentrationForColumn(well.col)
      well.reagent = well.col === 12 ? 'Blank PBS Control' : 'ELISA Compound-X Dilution'
      well.status = recoveredStatus
      well.colorHex = dispenseColorForWell(WELL_ROWS.indexOf(well.row), well.col)
      if (recoveredStatus === 'scanned') {
        const reading = computeAssayReading(WELL_ROWS.indexOf(well.row), well.col, 'scanned')
        well.od450 = reading.od450
        well.fluorescenceRfu = reading.fluorescenceRfu
        well.colorHex = scanColorForNormalizedSignal(reading.normalized)
      }
      well.updatedAt = now

      this.updateArm({
        tcpMm: tcp,
        toolState: 'dispense',
        targetWell: well.id,
        pipetteVolumeUl: 0,
        torqueNm: 2.5,
        speedMmS: 105,
        tipMounted: true,
        activeChannelCount: 1,
      })
      this.advanceTelemetry({ pipettePressurePa: 1120, vibrationMmS: 0.22 })
      summary = `${params.command === 'reaspirate_well' ? 'Re-aspirated & re-dispensed' : 'Retried dispense on'} well ${well.id} to ${well.volumeUl} uL${params.replaceTip ? ' with fresh sterile tip' : ''}.`
    }

    for (const alert of this.alerts) {
      if (
        alert.active
        && alert.code === 'LIQUID_SHORTFALL_BUBBLE'
        && (alert.well === well.id || alert.well === null)
      ) {
        alert.active = false
        alert.resolvedAt = now
        resolvedAlertIds.push(alert.alertId)
      }
    }

    const actionEvent = this.emitEvent({
      device: 'pipettor-8ch',
      category: actor === 'agent' ? 'agent' : 'recovery',
      severity: 'info',
      dispatchPolicy: 'stream_only',
      summary,
      payload: {
        eventType: 'agent_action',
        actor,
        command: params.command,
        well: well.id,
        volumeUl: well.volumeUl,
        replaceTip: params.replaceTip ?? false,
        reason: params.reason ?? null,
        resolvedAlertIds,
        arm: this.arm,
      },
    })
    this.emitEvent({
      device: 'pipettor-8ch',
      category: 'liquid',
      severity: 'info',
      dispatchPolicy: 'stream_only',
      summary: `Well ${well.id} updated: status=${well.status}, volume=${well.volumeUl} uL.`,
      payload: {
        eventType: 'plate_well',
        well,
      },
    })
    this.notifyState()

    return {
      ok: true,
      command: params.command,
      well: well.id,
      armToolState: this.arm.toolState,
      torqueNm: this.arm.torqueNm,
      resolvedAlertIds,
      paused: this.paused,
      running: this.running,
      summary,
      event: actionEvent,
    }
  }

  /** Stabilize / adjust incubator environmental telemetry setpoints and clear thermal drift. */
  adjustTelemetry(params: AdjustTelemetryParams): AdjustTelemetryResult {
    const now = new Date().toISOString()
    const actor = params.actor ?? 'agent'
    const nextTargetTempC = params.targetTempC !== undefined
      ? round(clamp(params.targetTempC, 4, 60), 2)
      : this.telemetry.targetTempC
    const nextTargetCo2Pct = params.co2Pct !== undefined
      ? round(clamp(params.co2Pct, 0, 20), 2)
      : this.telemetry.targetCo2Pct
    const shouldResetDrift = params.resetDrift ?? true

    const pulledTempC = shouldResetDrift
      ? round(nextTargetTempC + (this.telemetry.incubatorTempC > nextTargetTempC ? 0.14 : -0.06), 2)
      : this.telemetry.incubatorTempC

    const sample = this.advanceTelemetry({
      targetTempC: nextTargetTempC,
      targetCo2Pct: nextTargetCo2Pct,
      incubatorTempC: pulledTempC,
      co2Pct: round(nextTargetCo2Pct + 0.02, 2),
      tempDriftActive: shouldResetDrift ? false : this.telemetry.tempDriftActive,
    })

    const resolvedAlertIds: string[] = []
    if (shouldResetDrift) {
      for (const alert of this.alerts) {
        if (alert.active && alert.code === 'INCUBATOR_TEMP_DRIFT') {
          alert.active = false
          alert.resolvedAt = now
          resolvedAlertIds.push(alert.alertId)
        }
      }
    }

    const summary = `Stabilized CO2 incubator PID setpoint to ${sample.targetTempC}°C / ${sample.targetCo2Pct}% CO2 (chamber now ${sample.incubatorTempC}°C, drift cleared=${shouldResetDrift}).`

    const actionEvent = this.emitEvent({
      device: 'co2-incubator',
      category: actor === 'agent' ? 'agent' : 'recovery',
      severity: 'info',
      dispatchPolicy: 'stream_only',
      summary,
      payload: {
        eventType: 'agent_action',
        actor,
        targetTempC: sample.targetTempC,
        co2Pct: sample.targetCo2Pct,
        resetDrift: shouldResetDrift,
        reason: params.reason ?? null,
        resolvedAlertIds,
        telemetry: sample,
      },
    })
    this.emitEvent({
      device: 'co2-incubator',
      category: 'telemetry',
      severity: 'info',
      dispatchPolicy: 'stream_only',
      summary: `Incubator telemetry recovered: ${sample.incubatorTempC}°C / ${sample.co2Pct}% CO2.`,
      payload: {
        eventType: 'telemetry',
        telemetry: sample,
      },
    })
    this.notifyState()

    return {
      ok: true,
      incubatorTempC: sample.incubatorTempC,
      targetTempC: sample.targetTempC,
      co2Pct: sample.co2Pct,
      targetCo2Pct: sample.targetCo2Pct,
      tempDriftActive: sample.tempDriftActive,
      resolvedAlertIds,
      summary,
      event: actionEvent,
    }
  }

  /** Trigger a Nano Banana 3 camera capture (live API if configured, preset fallback otherwise). */
  async triggerCapture(params: TriggerCaptureParams): Promise<{ capture: BananaCapture; event: LabRealWorldEvent }> {
    const focusWell = params.focusWell !== undefined ? normalizeWellId(params.focusWell) : this.arm.targetWell
    const capture = await this.banana.capture({
      camera: params.camera,
      focusWell,
      prompt: params.prompt,
      promptHint: params.promptHint,
      caption: params.caption,
      aspectRatio: params.aspectRatio,
      forcePresetFallback: params.forcePresetFallback,
      stage: this.stage,
    })
    this.recordCapture(capture)

    const event = this.emitEvent({
      device: `banana-cam-${params.camera}`,
      category: 'vision',
      severity: 'info',
      dispatchPolicy: params.notifyAgent ? 'wakeup' : 'inject',
      summary: `Nano Banana 3 capture (${capture.source}, ${capture.camera}${capture.focusWell ? `, well ${capture.focusWell}` : ''}): ${capture.caption}`,
      payload: {
        eventType: 'vision_capture',
        actor: params.actor ?? 'operator',
        assetId: capture.assetId,
        camera: capture.camera,
        focusWell: capture.focusWell,
        source: capture.source,
        model: capture.model,
      },
      media: capture,
    })
    this.notifyState()
    return { capture, event }
  }

  /** Execute high-level run lifecycle & operator controls (supports all `LabControlRequest` actions + `step`). */
  controlRun(
    request: LabControlRequest | { action: 'step' },
  ): ControlRunResult {
    switch (request.action) {
      case 'start': {
        if (this.stage === 'COMPLETED') {
          this.resetState(false)
        }
        this.running = true
        this.paused = false
        this.scheduleTimer()
        const event = this.emitEvent({
          device: 'lab-controller',
          category: 'lifecycle',
          severity: 'info',
          dispatchPolicy: 'stream_only',
          summary: `Started wet-lab run ${this.runId} at ${this.speed}x speed (${this.stage}).`,
          payload: { eventType: 'run_control', action: 'start', speed: this.speed, stage: this.stage },
        })
        this.notifyState()
        return { ok: true, action: 'start', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'pause': {
        this.paused = true
        this.stopTimer()
        const event = this.emitEvent({
          device: 'lab-controller',
          category: 'control',
          severity: 'info',
          dispatchPolicy: 'stream_only',
          summary: `Paused wet-lab run ${this.runId} at ${this.stage}.`,
          payload: { eventType: 'run_control', action: 'pause', stage: this.stage },
        })
        this.notifyState()
        return { ok: true, action: 'pause', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'resume': {
        if (this.stage === 'COMPLETED') {
          this.resetState(false)
        }
        this.running = true
        this.paused = false
        if (this.arm.toolState !== 'estop') {
          this.scheduleTimer()
        }
        const event = this.emitEvent({
          device: 'lab-controller',
          category: 'control',
          severity: 'info',
          dispatchPolicy: 'stream_only',
          summary: `Resumed wet-lab run ${this.runId} (${this.stage}).`,
          payload: { eventType: 'run_control', action: 'resume', stage: this.stage },
        })
        this.notifyState()
        return { ok: true, action: 'resume', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'step': {
        const event = this.step()
        return {
          ok: true,
          action: 'step',
          summary: event?.summary ?? `Run ${this.runId} already at ${this.stage}.`,
          event,
          snapshot: this.getSnapshot(),
        }
      }

      case 'reset': {
        this.resetState(false)
        const event = this.emitEvent({
          device: 'lab-controller',
          category: 'lifecycle',
          severity: 'info',
          dispatchPolicy: 'stream_only',
          summary: `Reset workstation to clean 96-well plate (${this.runId}, STAGE_1_SELF_CHECK).`,
          payload: { eventType: 'run_control', action: 'reset', runId: this.runId },
        })
        this.notifyState()
        return { ok: true, action: 'reset', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'set_speed': {
        this.speed = round(clamp(request.speed, 0.25, 8), 2)
        if (this.running && !this.paused) {
          this.scheduleTimer()
        }
        const event = this.emitEvent({
          device: 'lab-controller',
          category: 'control',
          severity: 'info',
          dispatchPolicy: 'stream_only',
          summary: `Updated simulation speed to ${this.speed}x.`,
          payload: { eventType: 'run_control', action: 'set_speed', speed: this.speed },
        })
        this.notifyState()
        return { ok: true, action: 'set_speed', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'jump_stage': {
        this.applyStageJump(request.stage)
        const event = this.emitEvent({
          device: 'lab-controller',
          category: 'control',
          severity: 'info',
          dispatchPolicy: 'inject',
          summary: `Jumped workstation directly to ${request.stage}.`,
          payload: { eventType: 'stage_jump', stage: request.stage },
        })
        this.notifyState()
        return { ok: true, action: 'jump_stage', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'inject_anomaly': {
        const { event } = this.injectAnomaly(request.kind, request.well)
        return { ok: true, action: 'inject_anomaly', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'resolve_alert': {
        const now = new Date().toISOString()
        const resolved: string[] = []
        for (const alert of this.alerts) {
          if (!alert.active) continue
          const matchesId = request.alertId ? alert.alertId === request.alertId : true
          const matchesKind = request.kind ? alert.kind === request.kind : true
          if (matchesId && matchesKind) {
            alert.active = false
            alert.resolvedAt = now
            resolved.push(alert.alertId)
            if (alert.code === 'INCUBATOR_TEMP_DRIFT') {
              this.advanceTelemetry({ incubatorTempC: this.telemetry.targetTempC, tempDriftActive: false })
            } else if (alert.code === 'ARM_TORQUE_COLLISION' && this.arm.toolState === 'estop') {
              this.updateArm({ toolState: 'home', torqueNm: 1.3 })
              if (this.running && this.paused) {
                this.paused = false
                this.scheduleTimer()
              }
            }
          }
        }
        const event = this.emitEvent({
          device: 'lab-controller',
          category: 'recovery',
          severity: 'info',
          dispatchPolicy: 'stream_only',
          summary: `Resolved ${resolved.length} active alert(s)${request.note ? `: ${request.note}` : '.'}`,
          payload: { eventType: 'resolve_alert', resolvedAlertIds: resolved, note: request.note ?? null },
        })
        this.notifyState()
        return { ok: true, action: 'resolve_alert', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'reaspirate_well': {
        const res = this.commandArm({
          command: 'reaspirate_well',
          well: request.well,
          volumeUl: request.volumeUl,
          replaceTip: request.replaceTip,
          actor: 'operator',
        })
        return { ok: res.ok, action: 'reaspirate_well', summary: res.summary, event: res.event, snapshot: this.getSnapshot() }
      }

      case 'stabilize_incubator': {
        const res = this.adjustTelemetry({
          targetTempC: request.targetTempC,
          co2Pct: request.targetCo2Pct,
          resetDrift: true,
          actor: 'operator',
        })
        return { ok: res.ok, action: 'stabilize_incubator', summary: res.summary, event: res.event, snapshot: this.getSnapshot() }
      }

      case 'home_arm': {
        const res = this.commandArm({
          command: request.clearEstop ? 'clear_estop' : 'home',
          actor: 'operator',
        })
        return { ok: res.ok, action: 'home_arm', summary: res.summary, event: res.event, snapshot: this.getSnapshot() }
      }

      case 'estop': {
        this.paused = true
        this.stopTimer()
        this.updateArm({ toolState: 'estop', speedMmS: 0 })
        const event = this.emitEvent({
          device: 'gantry-z-actuator',
          category: 'alert',
          severity: 'critical',
          dispatchPolicy: 'wakeup',
          summary: `Emergency stop engaged${request.reason ? `: ${request.reason}` : '.'}`,
          payload: { eventType: 'manual_estop', reason: request.reason ?? null, arm: this.arm },
        })
        this.notifyState()
        return { ok: true, action: 'estop', summary: event.summary, event, snapshot: this.getSnapshot() }
      }

      case 'focus_camera': {
        const well = normalizeWellId(request.well)
        const capture = this.banana.getPresetCapture(request.camera, {
          camera: request.camera,
          focusWell: well,
          stage: this.stage,
        })
        this.recordCapture(capture)
        const event = this.emitEvent({
          device: `banana-cam-${request.camera}`,
          category: 'vision',
          severity: 'info',
          dispatchPolicy: 'stream_only',
          summary: `Switched optical camera focus to ${request.camera}${well ? ` (well ${well})` : ''}.`,
          payload: { eventType: 'camera_focus', camera: request.camera, focusWell: well, assetId: capture.assetId },
          media: capture,
        })
        this.notifyState()
        return { ok: true, action: 'focus_camera', summary: event.summary, event, snapshot: this.getSnapshot() }
      }
    }
  }

  private resetState(keepRunning: boolean): void {
    this.stopTimer()
    const now = new Date().toISOString()
    this.runId = `run-${randomUUID().slice(0, 8)}`
    this.running = keepRunning
    this.paused = false
    this.stage = 'STAGE_1_SELF_CHECK'
    this.stageStep = 0
    this.tickCount = 0
    this.startedAt = now
    this.updatedAt = now
    this.arm = createInitialArm()
    this.wells = createInitialWells(now)
    this.rebuildWellIndex()
    this.telemetry = createInitialTelemetry(now)
    this.telemetryHistory = [{ ...this.telemetry }]
    this.alerts = []
    this.captures = []
    this.recentEvents = []
    this.recordCapture(this.banana.getPresetCapture('workstation-overview'))
    if (keepRunning) {
      this.scheduleTimer()
    }
  }

  private applyStageJump(targetStage: LabStageId): void {
    const now = new Date().toISOString()
    this.stage = targetStage
    this.stageStep = 0
    this.updatedAt = now

    const stageRank: Record<LabStageId, number> = {
      STAGE_1_SELF_CHECK: 1,
      STAGE_2_ASPIRATE_DISPENSE: 2,
      STAGE_3_MIX_TRANSFER: 3,
      STAGE_4_INCUBATION_TELEMETRY: 4,
      STAGE_5_PLATE_SCAN: 5,
      COMPLETED: 6,
    }
    const rank = stageRank[targetStage]

    for (let r = 0; r < WELL_ROWS.length; r++) {
      const row = WELL_ROWS[r]!
      for (const col of WELL_COLS) {
        const well = this.wellIndex.get(`${row}${col}`)
        if (!well) continue
        if (well.status === 'bubble_alert' || well.status === 'skipped') continue
        if (rank <= 2) {
          well.status = 'empty'
          well.volumeUl = 0
          well.concentrationUm = 0
          well.od450 = null
          well.fluorescenceRfu = null
          well.colorHex = '#d7f3f9'
        } else if (rank === 3) {
          well.status = 'dispensed'
          well.volumeUl = TARGET_WELL_VOLUME_UL
          well.concentrationUm = concentrationForColumn(col)
          well.colorHex = dispenseColorForWell(r, col)
          well.od450 = null
          well.fluorescenceRfu = null
        } else if (rank === 4) {
          well.status = 'mixed'
          well.volumeUl = TARGET_WELL_VOLUME_UL
          well.concentrationUm = concentrationForColumn(col)
          well.colorHex = dispenseColorForWell(r, col)
          well.od450 = null
          well.fluorescenceRfu = null
        } else if (rank === 5) {
          well.status = 'incubating'
          well.volumeUl = TARGET_WELL_VOLUME_UL
          well.concentrationUm = concentrationForColumn(col)
          well.colorHex = dispenseColorForWell(r, col)
          well.od450 = null
          well.fluorescenceRfu = null
        } else {
          const reading = computeAssayReading(r, col, 'scanned')
          well.status = 'scanned'
          well.volumeUl = TARGET_WELL_VOLUME_UL
          well.concentrationUm = concentrationForColumn(col)
          well.od450 = reading.od450
          well.fluorescenceRfu = reading.fluorescenceRfu
          well.colorHex = scanColorForNormalizedSignal(reading.normalized)
        }
        well.updatedAt = now
      }
    }

    if (targetStage === 'COMPLETED') {
      this.running = false
      this.paused = false
      this.stopTimer()
      this.recordCapture(this.banana.getPresetCapture('plate-fluorescence-scan'))
    } else if (targetStage === 'STAGE_4_INCUBATION_TELEMETRY') {
      this.recordCapture(this.banana.getPresetCapture('incubator-telemetry-view'))
    } else if (targetStage === 'STAGE_5_PLATE_SCAN') {
      this.recordCapture(this.banana.getPresetCapture('plate-fluorescence-scan'))
    } else if (targetStage === 'STAGE_2_ASPIRATE_DISPENSE' || targetStage === 'STAGE_3_MIX_TRANSFER') {
      this.recordCapture(this.banana.getPresetCapture('plate-dispensing'))
    } else {
      this.recordCapture(this.banana.getPresetCapture('workstation-overview'))
    }
  }
}
