/**
 * Bilingual Chinese / English copy helpers for @transo/transo-lab-live.
 * Detects DSH/browser locale cleanly without importing any external locale module.
 */
import type {
  AgentDispatchStatus,
  ArmToolState,
  BananaCamera,
  LabEventCategory,
  LabStageId,
  WellStatus,
} from '../shared/protocol.ts'

function detectZh(): boolean {
  if (typeof document === 'undefined') return true
  const docLang = document.documentElement.lang || ''
  const navLang = typeof navigator === 'undefined' ? '' : navigator.language || ''
  const lang = (docLang || navLang).toLowerCase()
  return lang === '' || lang.startsWith('zh')
}

export const isZh: boolean = detectZh()

/** Return localized copy based on the active DSH/browser locale. */
export function L(zh: string, en: string): string {
  return isZh ? zh : en
}

export function stageLabel(stage: LabStageId): string {
  const map: Record<LabStageId, [string, string]> = {
    STAGE_1_SELF_CHECK: ['S1 自检校准', 'S1 Self-Check'],
    STAGE_2_ASPIRATE_DISPENSE: ['S2 梯度移液', 'S2 Dispense'],
    STAGE_3_MIX_TRANSFER: ['S3 混匀转移', 'S3 Mix & Transfer'],
    STAGE_4_INCUBATION_TELEMETRY: ['S4 CO₂ 孵育', 'S4 Incubation'],
    STAGE_5_PLATE_SCAN: ['S5 荧光扫板', 'S5 Plate Scan'],
    COMPLETED: ['已完成', 'Completed'],
  }
  const pair = map[stage]
  return L(pair[0], pair[1])
}

export function armStateLabel(state: ArmToolState): string {
  const map: Record<ArmToolState, [string, string]> = {
    idle: ['待机', 'Idle'],
    home: ['归位', 'Homing'],
    pick_tip: ['取吸头', 'Pick Tip'],
    aspirate: ['吸液', 'Aspirate'],
    move: ['定位移动', 'Moving'],
    dispense: ['分液', 'Dispense'],
    mix: ['吹打混匀', 'Mixing'],
    eject_tip: ['退吸头', 'Eject Tip'],
    scan: ['光学扫描', 'Scanning'],
    estop: ['扭矩急停', 'E-STOP'],
  }
  const pair = map[state]
  return L(pair[0], pair[1])
}

export function wellStatusLabel(status: WellStatus): string {
  const map: Record<WellStatus, [string, string]> = {
    empty: ['空孔', 'Empty'],
    dispensed: ['已分液', 'Dispensed'],
    mixed: ['已混匀', 'Mixed'],
    incubating: ['孵育中', 'Incubating'],
    scanned: ['已读板', 'Scanned'],
    bubble_alert: ['气泡异常', 'Bubble Alert'],
    shortfall_alert: ['液量不足', 'Shortfall'],
    skipped: ['已跳过', 'Skipped'],
  }
  const pair = map[status]
  return L(pair[0], pair[1])
}

export function cameraLabel(camera: BananaCamera): string {
  const map: Record<BananaCamera, [string, string]> = {
    overhead: ['OVERHEAD 俯拍', 'OVERHEAD'],
    well_closeup: ['WELL QC 微距', 'WELL QC'],
    plate_scan: ['PLATE SCAN 扫板', 'PLATE SCAN'],
    incubator: ['INCUBATOR 孵育仓', 'INCUBATOR'],
    arm_closeup: ['ARM HEAD 机械臂', 'ARM HEAD'],
  }
  const pair = map[camera]
  return L(pair[0], pair[1])
}

export function categoryLabel(category: LabEventCategory): string {
  const map: Record<LabEventCategory, [string, string]> = {
    lifecycle: ['流程', 'Lifecycle'],
    motion: ['机械臂', 'Arm'],
    liquid: ['96孔板', 'Plate'],
    telemetry: ['遥测', 'Telemetry'],
    vision: ['Banana视觉', 'Vision'],
    scan: ['读板', 'Scan'],
    alert: ['告警', 'Alert'],
    recovery: ['恢复', 'Recovery'],
    agent: ['Agent反控', 'Agent'],
    control: ['控制', 'Control'],
  }
  const pair = map[category]
  return L(pair[0], pair[1])
}

export function dispatchStatusLabel(status: AgentDispatchStatus): string {
  const map: Record<AgentDispatchStatus, [string, string]> = {
    pending: ['派发中', 'Pending'],
    injected: ['已注入上下文', 'Injected'],
    woken: ['已唤醒 Agent', 'Agent Woken'],
    skipped_cooldown: ['已节流', 'Cooldown'],
    skipped_manual: ['手动模式', 'Manual'],
    no_session: ['未绑定会话', 'No Session'],
    failed: ['派发失败', 'Failed'],
  }
  const pair = map[status]
  return L(pair[0], pair[1])
}

export function formatTimeMs(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(11, 23) || iso
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  const ms = String(d.getMilliseconds()).padStart(3, '0')
  return `${hh}:${mm}:${ss}.${ms}`
}

export function formatClock(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}
