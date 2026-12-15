/**
 * Main Right-Sidebar Live Panel for @transo/transo-lab-live.
 * Rendered in `sidebar.right.pane.tab` with `{ sessionId }`.
 * Automatically binds `sessionId` so Host Agent wakeups target the active left-side conversation.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type { LabAlert, LabStageId, TelemetrySample } from '../shared/protocol.ts'
import { BananaFeed, LabSettingsModal } from './BananaFeed.tsx'
import { L, stageLabel } from './i18n.ts'
import { JsonStreamPane } from './JsonStreamPane.tsx'
import { LabScene3D } from './LabScene3D.tsx'
import {
  bindSession,
  dispatchToAgent,
  sendControl,
  updateConfig,
  useLabLiveStore,
} from './store.ts'
import { ensureLabLiveStyles } from './styles.ts'

type VisualStageMode = '3d-pip' | '3d' | 'banana' | 'split'

export interface LivePanelProps {
  readonly sessionId?: string | undefined
}

const STAGE_ORDER: readonly LabStageId[] = [
  'STAGE_1_SELF_CHECK',
  'STAGE_2_ASPIRATE_DISPENSE',
  'STAGE_3_MIX_TRANSFER',
  'STAGE_4_INCUBATION_TELEMETRY',
  'STAGE_5_PLATE_SCAN',
  'COMPLETED',
]

function nextStageOf(current: LabStageId): LabStageId {
  const idx = STAGE_ORDER.indexOf(current)
  if (idx < 0 || idx >= STAGE_ORDER.length - 1) return STAGE_ORDER[0]!
  return STAGE_ORDER[idx + 1]!
}

function TempSparkline({
  history,
  drift,
}: {
  readonly history: readonly TelemetrySample[]
  readonly drift: boolean
}): ReactNode {
  const points = useMemo(() => {
    const samples = history.slice(-24)
    if (samples.length < 2) return ''
    const temps = samples.map(s => s.incubatorTempC)
    const min = Math.min(...temps, 36.6)
    const max = Math.max(...temps, 37.6)
    const span = Math.max(max - min, 0.4)
    return temps
      .map((val, idx) => {
        const x = (idx / (temps.length - 1)) * 100
        const y = 14 - ((val - min) / span) * 12
        return `${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
  }, [history])

  if (points === '') return null

  return (
    <div className="ll-sparkline-wrap" aria-hidden="true">
      <svg
        className="ll-sparkline-svg"
        viewBox="0 0 100 16"
        preserveAspectRatio="none"
      >
        <polyline
          fill="none"
          stroke={drift ? 'var(--ll-error)' : 'var(--ll-cyan)'}
          strokeWidth="1.6"
          vectorEffect="non-scaling-stroke"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={points}
        />
      </svg>
    </div>
  )
}

const STAGE_HEIGHT_STORAGE_KEY = 'transo-lab-live:stage-height-pct'
const SPLIT_WIDTH_STORAGE_KEY = 'transo-lab-live:split-width-pct'
const DEFAULT_STAGE_HEIGHT_PCT = 40
const MIN_STAGE_HEIGHT_PCT = 20
const MAX_STAGE_HEIGHT_PCT = 60
const DEFAULT_SPLIT_WIDTH_PCT = 57
const MIN_SPLIT_WIDTH_PCT = 30
const MAX_SPLIT_WIDTH_PCT = 78

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function readStoredPercent(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (raw === null || raw === undefined) return fallback
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return fallback
    return clampNumber(Math.round(parsed * 10) / 10, min, max)
  } catch {
    return fallback
  }
}

function writeStoredPercent(key: string, value: number): void {
  try {
    globalThis.localStorage?.setItem(key, String(Math.round(value * 10) / 10))
  } catch {
    // Ignore storage quota / sandbox restrictions
  }
}

export function LivePanel({ sessionId }: LivePanelProps): ReactNode {
  const store = useLabLiveStore()
  const [mode, setMode] = useState<VisualStageMode>('3d-pip')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [stageHeightPct, setStageHeightPct] = useState<number>(() =>
    readStoredPercent(
      STAGE_HEIGHT_STORAGE_KEY,
      DEFAULT_STAGE_HEIGHT_PCT,
      MIN_STAGE_HEIGHT_PCT,
      MAX_STAGE_HEIGHT_PCT,
    ),
  )
  const [splitWidthPct, setSplitWidthPct] = useState<number>(() =>
    readStoredPercent(
      SPLIT_WIDTH_STORAGE_KEY,
      DEFAULT_SPLIT_WIDTH_PCT,
      MIN_SPLIT_WIDTH_PCT,
      MAX_SPLIT_WIDTH_PCT,
    ),
  )
  const [resizingAxis, setResizingAxis] = useState<'height' | 'split' | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const splitWrapRef = useRef<HTMLDivElement | null>(null)
  const dragStateRef = useRef<{
    axis: 'height' | 'split'
    startPos: number
    startPct: number
    lastPct: number
    containerSpan: number
  } | null>(null)

  const handleHeightPointerDown = (ev: ReactPointerEvent<HTMLDivElement>): void => {
    const rootRect = rootRef.current?.getBoundingClientRect()
    const containerHeight = rootRect !== undefined && rootRect.height > 120 ? rootRect.height : 800
    dragStateRef.current = {
      axis: 'height',
      startPos: ev.clientY,
      startPct: stageHeightPct,
      lastPct: stageHeightPct,
      containerSpan: containerHeight,
    }
    setResizingAxis('height')
    ev.currentTarget.setPointerCapture(ev.pointerId)
    ev.preventDefault()
  }

  const handleHeightPointerMove = (ev: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragStateRef.current
    if (drag === null || drag.axis !== 'height') return
    const deltaPct = ((ev.clientY - drag.startPos) / drag.containerSpan) * 100
    const next = clampNumber(
      Math.round((drag.startPct + deltaPct) * 10) / 10,
      MIN_STAGE_HEIGHT_PCT,
      MAX_STAGE_HEIGHT_PCT,
    )
    drag.lastPct = next
    setStageHeightPct(next)
  }

  const handleHeightPointerUp = (ev: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragStateRef.current
    if (drag === null || drag.axis !== 'height') return
    dragStateRef.current = null
    setResizingAxis(null)
    if (ev.currentTarget.hasPointerCapture(ev.pointerId)) {
      ev.currentTarget.releasePointerCapture(ev.pointerId)
    }
    writeStoredPercent(STAGE_HEIGHT_STORAGE_KEY, drag.lastPct)
  }

  const handleHeightKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault()
      const step = ev.shiftKey ? 5 : 2
      const next = clampNumber(
        stageHeightPct + (ev.key === 'ArrowDown' ? step : -step),
        MIN_STAGE_HEIGHT_PCT,
        MAX_STAGE_HEIGHT_PCT,
      )
      setStageHeightPct(next)
      writeStoredPercent(STAGE_HEIGHT_STORAGE_KEY, next)
    } else if (ev.key === 'Home') {
      ev.preventDefault()
      setStageHeightPct(DEFAULT_STAGE_HEIGHT_PCT)
      writeStoredPercent(STAGE_HEIGHT_STORAGE_KEY, DEFAULT_STAGE_HEIGHT_PCT)
    }
  }

  const handleSplitPointerDown = (ev: ReactPointerEvent<HTMLDivElement>): void => {
    const splitRect = splitWrapRef.current?.getBoundingClientRect()
    const containerWidth = splitRect !== undefined && splitRect.width > 160 ? splitRect.width : 560
    dragStateRef.current = {
      axis: 'split',
      startPos: ev.clientX,
      startPct: splitWidthPct,
      lastPct: splitWidthPct,
      containerSpan: containerWidth,
    }
    setResizingAxis('split')
    ev.currentTarget.setPointerCapture(ev.pointerId)
    ev.preventDefault()
  }

  const handleSplitPointerMove = (ev: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragStateRef.current
    if (drag === null || drag.axis !== 'split') return
    const deltaPct = ((ev.clientX - drag.startPos) / drag.containerSpan) * 100
    const next = clampNumber(
      Math.round((drag.startPct + deltaPct) * 10) / 10,
      MIN_SPLIT_WIDTH_PCT,
      MAX_SPLIT_WIDTH_PCT,
    )
    drag.lastPct = next
    setSplitWidthPct(next)
  }

  const handleSplitPointerUp = (ev: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragStateRef.current
    if (drag === null || drag.axis !== 'split') return
    dragStateRef.current = null
    setResizingAxis(null)
    if (ev.currentTarget.hasPointerCapture(ev.pointerId)) {
      ev.currentTarget.releasePointerCapture(ev.pointerId)
    }
    writeStoredPercent(SPLIT_WIDTH_STORAGE_KEY, drag.lastPct)
  }

  const handleSplitKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
      ev.preventDefault()
      const step = ev.shiftKey ? 5 : 2
      const next = clampNumber(
        splitWidthPct + (ev.key === 'ArrowRight' ? step : -step),
        MIN_SPLIT_WIDTH_PCT,
        MAX_SPLIT_WIDTH_PCT,
      )
      setSplitWidthPct(next)
      writeStoredPercent(SPLIT_WIDTH_STORAGE_KEY, next)
    } else if (ev.key === 'Home') {
      ev.preventDefault()
      setSplitWidthPct(DEFAULT_SPLIT_WIDTH_PCT)
      writeStoredPercent(SPLIT_WIDTH_STORAGE_KEY, DEFAULT_SPLIT_WIDTH_PCT)
    }
  }

  useEffect(() => {
    ensureLabLiveStyles()
  }, [])

  useEffect(() => {
    if (sessionId !== undefined && sessionId !== '') {
      void bindSession(sessionId)
    }
  }, [sessionId])

  const snap = store.snapshot
  const activeAlerts = useMemo<readonly LabAlert[]>(
    () => snap?.alerts.filter(a => a.active) ?? [],
    [snap?.alerts],
  )
  const primaryAlert = activeAlerts[0] ?? null
  const hasCriticalAlert = activeAlerts.some(a => a.severity === 'critical')
  const isRunning = snap !== null && snap.running && !snap.paused
  const autoCallAgent = snap?.config.autoCallAgent ?? true
  const speed = snap?.speed ?? 1
  const stage: LabStageId = snap?.stage ?? 'STAGE_1_SELF_CHECK'
  const stagePct = Math.round((snap?.stageProgress ?? 0) * 100)

  const focusWell =
    primaryAlert?.well ??
    snap?.arm.targetWell ??
    snap?.wells.find(w => w.status === 'bubble_alert' || w.status === 'shortfall_alert')?.id ??
    'C4'

  const tel = snap?.telemetry
  const tempDelta = tel !== undefined ? tel.incubatorTempC - tel.targetTempC : 0
  const tempDrift = tel !== undefined && (tel.tempDriftActive || Math.abs(tempDelta) > 0.6)
  const torqueHigh = (snap?.arm.torqueNm ?? 0) > 1.8 || snap?.arm.toolState === 'estop'

  const handlePlayPause = async (): Promise<void> => {
    if (snap === null) return
    if (!snap.running) {
      await sendControl({ action: 'start' })
    } else if (snap.paused) {
      await sendControl({ action: 'resume' })
    } else {
      await sendControl({ action: 'pause' })
    }
  }

  const handleStepTick = async (): Promise<void> => {
    await sendControl({ action: 'step' })
  }

  const handleNextStage = async (): Promise<void> => {
    await sendControl({ action: 'jump_stage', stage: nextStageOf(stage) })
  }

  const handleQuickRecover = async (alert: LabAlert): Promise<void> => {
    if (alert.kind === 'bubble') {
      await sendControl({
        action: 'reaspirate_well',
        well: alert.well ?? 'C4',
        volumeUl: 100,
        replaceTip: true,
      })
    } else if (alert.kind === 'temp_drift') {
      await sendControl({
        action: 'stabilize_incubator',
        targetTempC: 37.0,
        targetCo2Pct: 5.0,
      })
    } else {
      await sendControl({ action: 'home_arm', clearEstop: true })
    }
  }

  const handleCallAgentNow = async (): Promise<void> => {
    await dispatchToAgent({
      mode: 'followup',
      ...(sessionId !== undefined && sessionId !== '' ? { sessionId } : {}),
      ...(primaryAlert !== null ? { alertId: primaryAlert.alertId } : {}),
      attachLatestImage: true,
      bypassCooldown: true,
    })
  }

  const dotClass = !store.connected
    ? 'is-offline'
    : hasCriticalAlert || torqueHigh || tempDrift
      ? 'is-alert'
      : !isRunning
        ? 'is-paused'
        : ''

  const rootVars = {
    '--ll-stage-h': `${String(stageHeightPct)}cqh`,
    '--ll-split-left': `${String(splitWidthPct)}%`,
  } as CSSProperties

  return (
    <div
      ref={rootRef}
      className={`labLiveRoot ${resizingAxis !== null ? `is-resizing-${resizingAxis}` : ''}`}
      style={rootVars}
    >
      {/* Top Control Bar (strict uniform 28px controls) */}
      <header className="ll-topbar">
        <div className="ll-topbar-group">
          <div className="ll-live-badge" title={store.error ?? undefined}>
            <span className={`ll-live-dot ${dotClass}`} />
            <span>
              {!store.connected
                ? L('重连中', 'SYNC')
                : isRunning
                  ? 'LIVE'
                  : L('已暂停', 'PAUSED')}
            </span>
          </div>

          <button
            type="button"
            className="ll-stage-pill"
            style={{ cursor: 'pointer' }}
            disabled={snap === null || store.busyAction !== null}
            onClick={() => { void handleNextStage() }}
            title={L(`${stageLabel(stage)} · ${stagePct}%（点击切换下一阶段）`, `${stageLabel(stage)} · ${stagePct}% (click to jump stage)`)}
          >
            <span>{stageLabel(stage)}</span>
            <span className="ll-stage-bar">
              <span className="ll-stage-bar-fill" style={{ width: `${String(stagePct)}%` }} />
            </span>
          </button>

          <button
            type="button"
            className="ll-btn"
            disabled={snap === null || store.busyAction !== null}
            onClick={() => { void handlePlayPause() }}
            title={isRunning ? L('暂停仿真', 'Pause run') : L('继续仿真', 'Play / Resume run')}
          >
            {isRunning ? '❚❚' : '▶'}
            <span>{isRunning ? L('暂停', 'Pause') : L('运行', 'Play')}</span>
          </button>

          <button
            type="button"
            className="ll-btn"
            disabled={snap === null || store.busyAction !== null}
            onClick={() => { void handleStepTick() }}
            title={L('单步推进一个实验节拍', 'Step simulation by one tick')}
          >
            ⏭ <span>{L('单步', 'Step')}</span>
          </button>

          <button
            type="button"
            className="ll-btn"
            disabled={store.busyAction !== null}
            onClick={() => { void sendControl({ action: 'reset' }) }}
            title={L('重置实验流程与 96 孔板', 'Reset simulation & 96-well plate')}
          >
            ↺ <span>{L('重置', 'Reset')}</span>
          </button>
        </div>

        <div className="ll-topbar-group">
          <div className="ll-speed-group" role="group" aria-label={L('仿真倍速', 'Simulation Speed')}>
            {([1, 2, 4] as const).map(s => (
              <button
                key={s}
                type="button"
                className={`ll-speed-btn ${Math.abs(speed - s) < 0.05 ? 'is-active' : ''}`}
                onClick={() => { void sendControl({ action: 'set_speed', speed: s }) }}
              >
                {s}x
              </button>
            ))}
          </div>

          <div
            className="ll-switch-wrap"
            onClick={() => { void updateConfig({ autoCallAgent: !autoCallAgent }) }}
          >
            <span>{L('自动唤醒 Agent', 'Auto-Call')}</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoCallAgent}
              aria-label={L('异常自动唤醒主 Agent', 'Auto-Call Main Agent on Anomaly')}
              className="ll-switch"
              onClick={ev => {
                ev.stopPropagation()
                void updateConfig({ autoCallAgent: !autoCallAgent })
              }}
            >
              <span className="ll-switch-thumb" />
            </button>
          </div>

          <button
            type="button"
            className="ll-btn ll-btn-icon"
            onClick={() => { setSettingsOpen(true) }}
            title={L('Nano Banana 3 与唤醒配置', 'Nano Banana 3 & Wakeup Settings')}
            aria-label={L('设置', 'Settings')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </header>

      <div className="ll-workspace">
        {/* Upper Visual Stage + Telemetry + Anomaly Closed-Loop Controls */}
        <section className="ll-upper">
          <div className="ll-mode-row">
            <div className="ll-segmented" role="tablist" aria-label={L('视觉视图模式', 'Visual Stage Mode')}>
              {(
                [
                  ['3d-pip', L('3D 孪生 + 画中画', '3D + PiP')],
                  ['3d', L('仅 3D 孪生', '3D Only')],
                  ['banana', L('Banana 3 实拍', 'Banana 3')],
                  ['split', L('双屏对比', 'Dual Split')],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mode === id}
                  className={`ll-seg-btn ${mode === id ? 'is-active' : ''}`}
                  onClick={() => { setMode(id) }}
                >
                  {label}
                </button>
              ))}
            </div>

            <span
              className="ll-session-chip"
              title={
                snap?.config.boundSessionId !== null && snap?.config.boundSessionId !== undefined
                  ? `${L('已绑定左侧主会话', 'Bound Left Session')}: ${snap.config.boundSessionId}`
                  : L('未绑定会话', 'No bound session')
              }
            >
              <span className="ll-session-dot" aria-hidden="true" />
              <span className="ll-session-text">
                {snap?.config.boundSessionId !== null && snap?.config.boundSessionId !== undefined
                  ? snap.config.boundSessionId.length > 16
                    ? `…${snap.config.boundSessionId.slice(-12)}`
                    : snap.config.boundSessionId
                  : L('待绑定会话', 'Unbound')}
              </span>
            </span>
          </div>

          {/* 3D Digital Twin + Nano Banana 3 Optical Stage */}
          {mode === 'split' ? (
            <div ref={splitWrapRef} className="ll-stage-wrap is-split">
              <div className="ll-stage-cell ll-stage-cell-left">
                <LabScene3D
                  snapshot={snap}
                  lastPulse={store.lastPulse}
                  connected={store.connected}
                />
              </div>
              <div
                className={`ll-split-divider ${resizingAxis === 'split' ? 'is-dragging' : ''}`}
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label={L('左右拖拽调整 3D 与 Banana 3 宽度比例（双击复位）', 'Drag to resize 3D vs Banana 3 width (double-click to reset)')}
                aria-valuemin={MIN_SPLIT_WIDTH_PCT}
                aria-valuemax={MAX_SPLIT_WIDTH_PCT}
                aria-valuenow={Math.round(splitWidthPct)}
                title={L('拖拽调整 3D 宽度，双击复位', 'Drag to resize 3D width, double-click to reset')}
                onPointerDown={handleSplitPointerDown}
                onPointerMove={handleSplitPointerMove}
                onPointerUp={handleSplitPointerUp}
                onPointerCancel={handleSplitPointerUp}
                onKeyDown={handleSplitKeyDown}
                onDoubleClick={() => {
                  setSplitWidthPct(DEFAULT_SPLIT_WIDTH_PCT)
                  writeStoredPercent(SPLIT_WIDTH_STORAGE_KEY, DEFAULT_SPLIT_WIDTH_PCT)
                }}
              >
                <span className="ll-split-grip" aria-hidden="true" />
              </div>
              <div className="ll-stage-cell ll-stage-cell-right">
                <BananaFeed
                  latestCapture={snap?.latestCapture ?? null}
                  captures={snap?.captures ?? []}
                  focusWell={focusWell}
                  busyAction={store.busyAction}
                  compact
                />
              </div>
            </div>
          ) : (
            <div className="ll-stage-wrap">
              {(mode === '3d-pip' || mode === '3d') && (
                <LabScene3D
                  snapshot={snap}
                  lastPulse={store.lastPulse}
                  connected={store.connected}
                />
              )}

              {mode === '3d-pip' && snap?.latestCapture !== null && snap?.latestCapture !== undefined && (
                <div
                  className="ll-pip-card"
                  role="button"
                  tabIndex={0}
                  title={L('点击展开 Google Nano Banana 3 光学实拍画廊', 'Click to expand Nano Banana 3 capture feed')}
                  onClick={() => { setMode('banana') }}
                  onKeyDown={ev => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault()
                      setMode('banana')
                    }
                  }}
                >
                  <img
                    src={snap.latestCapture.url}
                    alt={snap.latestCapture.caption}
                    className="ll-pip-img"
                  />
                  <div className="ll-pip-meta">
                    <span className="ll-pip-tag">
                      {snap.latestCapture.source === 'banana-live' ? 'Banana 3 · Live' : 'Banana 3'}
                    </span>
                    <span>↗</span>
                  </div>
                </div>
              )}

              {mode === 'banana' && (
                <BananaFeed
                  latestCapture={snap?.latestCapture ?? null}
                  captures={snap?.captures ?? []}
                  focusWell={focusWell}
                  busyAction={store.busyAction}
                  onOpenSettings={() => { setSettingsOpen(true) }}
                />
              )}
            </div>
          )}

          {/* Vertical Resize Handle for 3D Stage Panel (20% - 60% height, double-click resets to 40%) */}
          <div
            className={`ll-stage-resizer ${resizingAxis === 'height' ? 'is-dragging' : ''}`}
            role="separator"
            tabIndex={0}
            aria-orientation="horizontal"
            aria-label={L('上下拖拽调整 3D 视口高度（上限 60%，双击复位 40%）', 'Drag to resize 3D viewport height (max 60%, double-click to reset to 40%)')}
            aria-valuemin={MIN_STAGE_HEIGHT_PCT}
            aria-valuemax={MAX_STAGE_HEIGHT_PCT}
            aria-valuenow={Math.round(stageHeightPct)}
            title={L(
              `上下拖拽拉伸 3D 视口高度（当前 ${String(Math.round(stageHeightPct))}%，最大 60%，双击复位 40%）`,
              `Drag to resize 3D viewport height (${String(Math.round(stageHeightPct))}%, max 60%, double-click to reset)`,
            )}
            onPointerDown={handleHeightPointerDown}
            onPointerMove={handleHeightPointerMove}
            onPointerUp={handleHeightPointerUp}
            onPointerCancel={handleHeightPointerUp}
            onKeyDown={handleHeightKeyDown}
            onDoubleClick={() => {
              setStageHeightPct(DEFAULT_STAGE_HEIGHT_PCT)
              writeStoredPercent(STAGE_HEIGHT_STORAGE_KEY, DEFAULT_STAGE_HEIGHT_PCT)
            }}
          >
            <span className="ll-stage-resizer-grip" aria-hidden="true" />
            {resizingAxis === 'height' && (
              <span className="ll-stage-resizer-badge">{`${String(Math.round(stageHeightPct))}%`}</span>
            )}
          </div>

          {/* Compact Real-Time Telemetry Strip + Incubator Sparkline */}
          <div className="ll-telemetry-grid">
            <div className={`ll-metric-card ${tempDrift ? 'is-danger' : ''}`}>
              <div className="ll-metric-head">
                <span>{L('孵育温度', 'Temp')}</span>
                <span className="ll-metric-delta">
                  {tel !== undefined
                    ? `Δ${tempDelta >= 0 ? '+' : ''}${tempDelta.toFixed(1)}°C`
                    : '--'}
                </span>
              </div>
              <div className="ll-metric-val">
                {tel !== undefined ? `${tel.incubatorTempC.toFixed(1)}°C` : '--'}
              </div>
              <TempSparkline history={snap?.telemetryHistory ?? []} drift={tempDrift} />
            </div>

            <div className="ll-metric-card">
              <div className="ll-metric-head">
                <span>CO₂</span>
              </div>
              <div className="ll-metric-val">
                {tel !== undefined ? `${tel.co2Pct.toFixed(2)}%` : '--'}
              </div>
              <div className="ll-metric-sub">
                {tel !== undefined ? `SET ${tel.targetCo2Pct.toFixed(1)}%` : '--'}
              </div>
            </div>

            <div className="ll-metric-card">
              <div className="ll-metric-head">
                <span>{L('湿度', 'RH')}</span>
              </div>
              <div className="ll-metric-val">
                {tel !== undefined ? `${tel.humidityPct.toFixed(0)}%` : '--'}
              </div>
              <div className="ll-metric-sub">
                {tel !== undefined ? `${tel.deckPressureKpa.toFixed(1)} kPa` : '--'}
              </div>
            </div>

            <div className="ll-metric-card">
              <div className="ll-metric-head">
                <span>{L('移液气压', 'Pipette')}</span>
              </div>
              <div className="ll-metric-val">
                {tel !== undefined ? `${tel.pipettePressurePa.toFixed(0)} Pa` : '--'}
              </div>
              <div className="ll-metric-sub">
                {tel !== undefined ? `${tel.vibrationMmS.toFixed(2)} mm/s` : '--'}
              </div>
            </div>

            <div className={`ll-metric-card ${torqueHigh ? 'is-danger' : ''}`}>
              <div className="ll-metric-head">
                <span>{L('臂扭矩', 'Torque')}</span>
              </div>
              <div className="ll-metric-val">
                {snap !== undefined && snap !== null ? `${snap.arm.torqueNm.toFixed(2)} N·m` : '--'}
              </div>
              <div className="ll-metric-sub">
                {tel !== undefined ? `PK ${tel.armTorquePeakNm.toFixed(2)}` : '--'}
              </div>
            </div>

            <div className="ll-metric-card">
              <div className="ll-metric-head">
                <span>{L('96孔板', 'Plate')}</span>
              </div>
              <div className="ll-metric-val">
                {snap !== null ? `${String(snap.completedWells)}/96` : '--'}
              </div>
              <div className="ll-metric-sub">
                {snap !== null ? `${Math.round((snap.completedWells / 96) * 100)}%` : '--'}
              </div>
            </div>
          </div>

          {/* Active Alert Banner (when anomaly is live) */}
          {primaryAlert !== null && (
            <div
              className={`ll-alert-banner ${primaryAlert.severity === 'warning' ? 'is-warning' : ''}`}
              role="alert"
            >
              <div className="ll-alert-text">
                <span className="ll-alert-title">
                  ⚠ {primaryAlert.title} ({primaryAlert.code})
                </span>
                <span className="ll-alert-msg">{primaryAlert.message}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flex: 'none' }}>
                <button
                  type="button"
                  className="ll-btn ll-btn-xs ll-btn-cyan"
                  disabled={store.busyAction !== null}
                  onClick={() => { void handleQuickRecover(primaryAlert) }}
                >
                  {L('快速恢复', 'Recover')}
                </button>
              </div>
            </div>
          )}

          {/* Interactive Anomaly Injection & Agent Closed-Loop Bar */}
          <div className="ll-anomaly-bar">
            <div className="ll-topbar-group">
              <button
                type="button"
                className="ll-btn ll-btn-warn"
                disabled={store.busyAction !== null}
                onClick={() => {
                  void sendControl({ action: 'inject_anomaly', kind: 'bubble', well: 'C4' })
                }}
              >
                {L('注入气泡 C4', 'Bubble C4')}
              </button>
              <button
                type="button"
                className="ll-btn ll-btn-warn"
                disabled={store.busyAction !== null}
                onClick={() => {
                  void sendControl({ action: 'inject_anomaly', kind: 'temp_drift' })
                }}
              >
                {L('注入温漂 38.6°C', 'Temp 38.6°C')}
              </button>
              <button
                type="button"
                className="ll-btn ll-btn-danger"
                disabled={store.busyAction !== null}
                onClick={() => {
                  void sendControl({ action: 'inject_anomaly', kind: 'arm_torque' })
                }}
              >
                {L('注入扭矩急停', 'Torque E-Stop')}
              </button>
            </div>

            <button
              type="button"
              className="ll-btn ll-btn-primary"
              disabled={store.busyAction === 'dispatch'}
              onClick={() => { void handleCallAgentNow() }}
            >
              {store.busyAction === 'dispatch'
                ? L('正在呼叫…', 'Calling…')
                : L('立即 Call 主 Agent', 'Call Main Agent')}
            </button>
          </div>
        </section>

        {/* Lower Real-World Structured JSON Live Stream */}
        <JsonStreamPane
          events={snap?.recentEvents ?? []}
          eventsPerSec={store.eventsPerSec}
          busyAction={store.busyAction}
        />
      </div>

      {/* Runtime Settings Modal (Escape to close) */}
      <LabSettingsModal
        open={settingsOpen}
        config={snap?.config}
        busy={store.busyAction === 'config'}
        onClose={() => { setSettingsOpen(false) }}
      />
    </div>
  )
}
