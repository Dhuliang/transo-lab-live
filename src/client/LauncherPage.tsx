/**
 * Left-Sidebar Linked Launcher Page (`main` slot, key: MAIN_PANEL_ID).
 *
 * When the user clicks 「实验 Live」 in the left sidebar:
 * - If a session exists, smoothly returns the left column to the Main Agent Conversation
 *   (`layout.selectPanel(null)` or `uiWorkspace.openSession(...)`) and opens the right-sidebar
 *   `Lab Live` tab (`sidebarRight.openTab(TAB_KIND)`).
 * - If no session exists yet (or right sidebar has not mounted after a short grace window),
 *   presents a crisp native-styled launcher card inviting the user to start a new session
 *   and auto-open the Live panel.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { assetUrl } from './api.ts'
import { L, stageLabel } from './i18n.ts'
import { useLabLiveStore } from './store.ts'
import { ensureLabLiveStyles } from './styles.ts'

export interface LauncherPageProps {
  /** Attempts to switch to an existing conversation and open the right Live tab. Returns true if initiated. */
  readonly tryLinkedLaunch?: () => boolean
  /** Creates a new session in the current/default workspace and auto-opens the right Live tab. */
  readonly startSessionAndOpenLive?: () => void
  /** Opens the right Live tab directly if a session is already mounted. */
  readonly openRightTabNow?: () => void
}

export function LauncherPage({
  tryLinkedLaunch,
  startSessionAndOpenLive,
  openRightTabNow,
}: LauncherPageProps): ReactNode {
  const store = useLabLiveStore()
  const [showFallbackCard, setShowFallbackCard] = useState(false)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    ensureLabLiveStyles()
  }, [])

  useEffect(() => {
    const initiated = tryLinkedLaunch?.() ?? false
    if (!initiated) {
      setShowFallbackCard(true)
      return
    }
    // Safety fallback: if no right sidebar mounted within 480ms, show the interactive card
    const timer = setTimeout(() => {
      setShowFallbackCard(true)
    }, 480)
    return () => { clearTimeout(timer) }
  }, [tryLinkedLaunch])

  const handleStartNew = (): void => {
    setStarting(true)
    startSessionAndOpenLive?.()
    setTimeout(() => { setStarting(false) }, 1200)
  }

  const snap = store.snapshot
  const heroUrl = snap?.latestCapture?.url ?? assetUrl('workstation-overview')

  if (!showFallbackCard) {
    return (
      <div className="labLiveRoot ll-launcher-page">
        <div className="ll-live-badge">
          <span className="ll-live-dot" />
          <span>{L('正在联动开启左侧主 Agent 与右侧实验 Live 面板…', 'Linking Main Agent & Lab Live Panel…')}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="labLiveRoot ll-launcher-page">
      <div className="ll-launcher-card">
        <div className="ll-launcher-hero">
          <img src={heroUrl} alt={L('实验 Live 自动化移液工作站', 'Lab Live Automated Workstation')} />
          <div className="ll-launcher-hero-overlay">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="ll-banana-pill">
                {store.connected ? 'LIVE · Nano Banana 3 + Three.js' : 'Lab Live'}
              </span>
              {snap !== null && (
                <span className="ll-banana-pill">{stageLabel(snap.stage)}</span>
              )}
            </div>
            <h2 className="ll-launcher-title">{L('实验 Live · 湿实验数字孪生闭环', 'Lab Live · Wet-Lab Digital Twin')}</h2>
          </div>
        </div>

        <div className="ll-launcher-body">
          <p className="ll-launcher-desc">
            {L(
              '实验 Live 将左侧主 Agent 对话与右侧 3D 湿实验工作台、Google Nano Banana 3 光学实拍及 Real-World JSON 事件流深度联动。当 96 孔板气泡、温漂或机械臂扭矩异常发生时，将自动唤醒主 Agent 诊断并调用工具反控设备。',
              'Lab Live links your Left Main Agent conversation with the Right 3D Wet-Lab Digital Twin, Google Nano Banana 3 optical camera captures, and live Real-World JSON telemetry — automatically waking the Main Agent on anomalies.',
            )}
          </p>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ll-btn ll-btn-primary"
              style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
              disabled={starting}
              onClick={handleStartNew}
            >
              {starting
                ? L('正在创建实验会话…', 'Starting Lab Session…')
                : L('新建实验会话并开启 Live 面板', 'Start Lab Session & Open Live Panel')}
            </button>

            {openRightTabNow !== undefined && (
              <button
                type="button"
                className="ll-btn"
                style={{ height: 34, padding: '0 12px', fontSize: 12 }}
                onClick={openRightTabNow}
              >
                {L('返回当前会话并打开', 'Return to Session')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
