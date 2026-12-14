/**
 * Real-World Structured JSON Live Stream Inspector for @transo/transo-lab-live.
 * Provides category filters, text search, auto-scroll pause toggle, live event rate,
 * expandable syntax-colored raw LabRealWorldEvent JSON viewer, Copy JSON, and
 * one-click "Call Left Main Agent" dispatch.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentDispatchStatus, LabEventCategory, LabRealWorldEvent } from '../shared/protocol.ts'
import { dispatchStatusLabel, formatTimeMs, L } from './i18n.ts'
import { dispatchToAgent } from './store.ts'

type StreamFilterId = 'all' | 'arm' | 'plate' | 'telemetry' | 'vision' | 'alert' | 'agent'

const FILTER_MAP: Record<StreamFilterId, readonly LabEventCategory[] | null> = {
  all: null,
  arm: ['motion', 'control'],
  plate: ['liquid', 'scan', 'lifecycle'],
  telemetry: ['telemetry'],
  vision: ['vision'],
  alert: ['alert', 'recovery'],
  agent: ['agent'],
}

function dispatchBadgeClass(status: AgentDispatchStatus): string {
  if (status === 'woken') return 'll-dispatch-pill is-woken'
  if (status === 'injected') return 'll-dispatch-pill is-injected'
  if (status === 'skipped_cooldown') return 'll-dispatch-pill is-cooldown'
  if (status === 'failed' || status === 'no_session') return 'll-dispatch-pill is-failed'
  return 'll-dispatch-pill'
}

/** Lightweight safe syntax highlighter using DSH --dsw-alias-json-tree-* CSS classes. */
function renderHighlightedJson(value: unknown): ReactNode {
  const raw = JSON.stringify(value, null, 2)
  const tokenRegex =
    /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g
  const parts: ReactNode[] = []
  let lastIndex = 0
  let key = 0

  for (let match = tokenRegex.exec(raw); match !== null; match = tokenRegex.exec(raw)) {
    if (match.index > lastIndex) {
      parts.push(raw.slice(lastIndex, match.index))
    }
    const token = match[0]
    let cls = 'll-json-num'
    if (token.startsWith('"')) {
      cls = token.endsWith(':') ? 'll-json-key' : 'll-json-str'
    } else if (token === 'true' || token === 'false' || token === 'null') {
      cls = 'll-json-kw'
    }
    parts.push(
      <span key={key} className={cls}>
        {token}
      </span>,
    )
    key += 1
    lastIndex = match.index + token.length
  }
  if (lastIndex < raw.length) {
    parts.push(raw.slice(lastIndex))
  }
  return parts
}

export interface JsonStreamPaneProps {
  readonly events: readonly LabRealWorldEvent[]
  readonly eventsPerSec: number
  readonly busyAction: string | null
}

export function JsonStreamPane({
  events,
  eventsPerSec,
  busyAction,
}: JsonStreamPaneProps): ReactNode {
  const [filter, setFilter] = useState<StreamFilterId>('all')
  const [search, setSearch] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const filtered = useMemo(() => {
    const allowed = FILTER_MAP[filter]
    const q = search.trim().toLowerCase()
    const list: LabRealWorldEvent[] = []
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i]!
      if (allowed !== null && !allowed.includes(ev.category)) continue
      if (q !== '') {
        const hay = `${ev.device} ${ev.summary} ${ev.category} ${ev.stage} #${String(ev.seq)}`.toLowerCase()
        if (!hay.includes(q)) continue
      }
      list.push(ev)
    }
    return list
  }, [events, filter, search])

  // Newest events appear at the top; keep pinned to top when autoScroll is active
  useEffect(() => {
    if (!autoScroll || expandedId !== null) return
    const el = listRef.current
    if (el !== null) el.scrollTop = 0
  }, [filtered.length, autoScroll, expandedId])

  const filters: readonly { readonly id: StreamFilterId; readonly label: string }[] = [
    { id: 'all', label: L('全部', 'All') },
    { id: 'arm', label: L('机械臂', 'Arm') },
    { id: 'plate', label: L('96孔板', '96-Well') },
    { id: 'telemetry', label: L('遥测', 'Telemetry') },
    { id: 'vision', label: L('Banana视觉', 'Vision') },
    { id: 'alert', label: L('告警', 'Alerts') },
    { id: 'agent', label: L('Agent反控', 'Agent') },
  ]

  const handleCopy = async (ev: LabRealWorldEvent): Promise<void> => {
    const text = JSON.stringify(ev, null, 2)
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(ev.eventId)
      setTimeout(() => {
        setCopiedId(prev => (prev === ev.eventId ? null : prev))
      }, 1500)
    } catch {
      // Clipboard API unavailable in restricted context
    }
  }

  const handleCallAgent = async (ev: LabRealWorldEvent): Promise<void> => {
    await dispatchToAgent({
      mode: 'followup',
      eventId: ev.eventId,
      attachLatestImage: true,
      bypassCooldown: true,
    })
  }

  return (
    <div className="ll-stream-root">
      <div className="ll-stream-header">
        <div className="ll-stream-title-row">
          <div className="ll-stream-title">
            <span>{L('Real-World JSON 实时事件流', 'Real-World JSON Live Stream')}</span>
            <span className="ll-mono-pill">{eventsPerSec.toFixed(1)} evt/s</span>
            <span className="ll-mono-pill">
              {filtered.length}/{events.length}
            </span>
          </div>

          <div className="ll-stream-controls">
            <input
              type="search"
              className="ll-search-input"
              value={search}
              onChange={ev => { setSearch(ev.target.value) }}
              placeholder={L('过滤设备/摘要…', 'Filter device/text…')}
              aria-label={L('搜索实时事件', 'Search live events')}
            />
            <button
              type="button"
              className={`ll-btn ll-btn-xs ${autoScroll ? 'll-btn-cyan' : ''}`}
              onClick={() => { setAutoScroll(v => !v) }}
              title={L('切换自动跟踪最新事件', 'Toggle auto-follow newest events')}
            >
              {autoScroll ? L('自动跟踪', 'Follow') : L('已暂停滚动', 'Paused')}
            </button>
          </div>
        </div>

        <div className="ll-filter-pills" role="tablist" aria-label={L('事件分类筛选', 'Event Category Filter')}>
          {filters.map(f => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className={`ll-filter-pill ${filter === f.id ? 'is-active' : ''}`}
              onClick={() => { setFilter(f.id) }}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div ref={listRef} className="ll-stream-list" role="log" aria-live="polite">
        {filtered.length === 0 ? (
          <div
            style={{
              padding: '20px 12px',
              textAlign: 'center',
              color: 'var(--ll-text-tertiary)',
              fontSize: 11.5,
            }}
          >
            {events.length === 0
              ? L('等待湿实验仿真器输出结构化 JSON 事件…', 'Awaiting Real-World JSON telemetry events…')
              : L('当前筛选条件下暂无匹配事件', 'No events match current filter')}
          </div>
        ) : (
          filtered.map(ev => {
            const expanded = expandedId === ev.eventId
            const sevClass =
              ev.severity === 'critical'
                ? 'is-critical'
                : ev.severity === 'warning'
                  ? 'is-warning'
                  : ''
            return (
              <div
                key={ev.eventId}
                className={`ll-event-item ${sevClass} ${expanded ? 'is-selected' : ''}`}
              >
                <button
                  type="button"
                  className="ll-event-row"
                  aria-expanded={expanded}
                  onClick={() => { setExpandedId(prev => (prev === ev.eventId ? null : ev.eventId)) }}
                >
                  <span className="ll-event-seq">#{ev.seq}</span>
                  <span className="ll-event-ts">{formatTimeMs(ev.ts)}</span>
                  <span className={`ll-sev-dot ${sevClass}`} />
                  <span className="ll-device-tag">{ev.device}</span>
                  <span className="ll-event-summary">{ev.summary}</span>
                  {ev.agentDispatch !== undefined && (
                    <span className={dispatchBadgeClass(ev.agentDispatch.status)}>
                      {dispatchStatusLabel(ev.agentDispatch.status)}
                    </span>
                  )}
                </button>

                {expanded && (
                  <div className="ll-event-detail">
                    <div className="ll-event-detail-bar">
                      <span className="ll-mono-pill">
                        {ev.schemaVersion} · {ev.category} · {ev.dispatchPolicy}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <button
                          type="button"
                          className="ll-btn ll-btn-xs ll-btn-primary"
                          disabled={busyAction === 'dispatch'}
                          onClick={() => { void handleCallAgent(ev) }}
                        >
                          {L('Call 左侧主 Agent', 'Call Main Agent')}
                        </button>
                        <button
                          type="button"
                          className="ll-btn ll-btn-xs"
                          onClick={() => { void handleCopy(ev) }}
                        >
                          {copiedId === ev.eventId
                            ? L('已复制', 'Copied')
                            : L('复制 JSON', 'Copy JSON')}
                        </button>
                      </div>
                    </div>
                    <pre className="ll-json-pre">{renderHighlightedJson(ev)}</pre>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
