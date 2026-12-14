/**
 * Global Alert Overlay (`shell.overlay`, id: 'transo-lab-live.toast').
 * Non-blocking top-right notification stack that pops whenever `agent_notified`
 * or a `critical` wet-lab alert arrives over SSE.
 */
import { useEffect, type ReactNode } from 'react'
import { L } from './i18n.ts'
import { dismissToast, useLabLiveStore } from './store.ts'
import { ensureLabLiveStyles } from './styles.ts'

export interface AlertOverlayProps {
  /** Opens or focuses the Right-Sidebar Lab Live tab when the user clicks the toast CTA. */
  readonly onFocusLiveTab?: () => void
}

export function AlertOverlay({ onFocusLiveTab }: AlertOverlayProps): ReactNode {
  const { toasts } = useLabLiveStore()

  useEffect(() => {
    ensureLabLiveStyles()
  }, [])

  if (toasts.length === 0) return null

  return (
    <div
      className="labLiveOverlayHost"
      role="region"
      aria-label={L('实验 Live 实时告警通知', 'Lab Live Real-Time Notifications')}
    >
      {toasts.map(toast => {
        const cardClass =
          toast.severity === 'critical'
            ? 'll-toast-card is-critical'
            : toast.severity === 'warning'
              ? 'll-toast-card is-warning'
              : 'll-toast-card'

        return (
          <div key={toast.id} className={cardClass} role="status" aria-live="polite">
            {toast.imageUrl !== null && (
              <img
                src={toast.imageUrl}
                alt={toast.title}
                className="ll-toast-thumb"
              />
            )}

            <div className="ll-toast-body">
              <div className="ll-toast-top">
                <span className={`ll-toast-badge ${toast.severity === 'critical' ? 'is-critical' : ''}`}>
                  {toast.agentWoken && toast.severity === 'critical'
                    ? L('严重告警 · 已唤醒主 Agent', 'Critical · Agent Woken')
                    : toast.agentWoken
                      ? L('已主动唤醒左侧主 Agent', 'Main Agent Woken')
                      : toast.title}
                </span>
              </div>

              <div className="ll-toast-summary">{toast.summary}</div>

              <div className="ll-toast-actions">
                {onFocusLiveTab !== undefined && (
                  <button
                    type="button"
                    className="ll-toast-btn is-primary"
                    onClick={() => {
                      onFocusLiveTab()
                      dismissToast(toast.id)
                    }}
                  >
                    {L('聚焦实验 Live', 'Open Lab Live')}
                  </button>
                )}
                <button
                  type="button"
                  className="ll-toast-btn"
                  onClick={() => { dismissToast(toast.id) }}
                >
                  {L('忽略', 'Dismiss')}
                </button>
              </div>
            </div>

            <button
              type="button"
              className="ll-toast-close"
              aria-label={L('关闭通知', 'Dismiss notification')}
              onClick={() => { dismissToast(toast.id) }}
            >
              ✕
            </button>
          </div>
        )
      })}
    </div>
  )
}
