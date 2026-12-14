/**
 * Shared singleton reactive store for @transo/transo-lab-live.
 * Connects once to GET /api/lab-live/state and GET /api/lab-live/events (SSE with
 * exponential backoff reconnect), and exposes `useSyncExternalStore` selectors + actions.
 */
import { useSyncExternalStore } from 'react'
import type {
  AgentDispatchReceipt,
  BananaGenerateRequest,
  LabDispatchRequest,
  LabEventCategory,
  LabEventSeverity,
  LabRealWorldEvent,
  LabSseMessage,
  LabWorldSnapshot,
} from '../shared/protocol.ts'
import {
  consumeLabEvents,
  fetchLabState,
  postBananaGenerate,
  postLabConfig,
  postLabControl,
  postLabDispatch,
  type LabClientControlRequest,
  type LabConfigUpdatePayload,
} from './api.ts'
import { L } from './i18n.ts'

export interface AlertToastItem {
  readonly id: string
  readonly kind: 'agent_notified' | 'critical_alert' | 'info'
  readonly severity: LabEventSeverity
  readonly title: string
  readonly summary: string
  readonly imageUrl: string | null
  readonly agentWoken: boolean
  readonly dispatchStatus?: AgentDispatchReceipt['status']
  readonly createdAt: number
}

export interface AgentNotificationRecord {
  readonly eventId: string
  readonly ts: string
  readonly receipt: AgentDispatchReceipt
}

export interface EventConduitPulse {
  readonly seq: number
  readonly category: LabEventCategory
  readonly severity: LabEventSeverity
  readonly agentBurst: boolean
  readonly at: number
}

export interface LabLiveStoreState {
  readonly snapshot: LabWorldSnapshot | null
  readonly connected: boolean
  readonly reconnecting: boolean
  readonly error: string | null
  readonly eventsPerSec: number
  readonly toasts: readonly AlertToastItem[]
  readonly lastAgentNotification: AgentNotificationRecord | null
  readonly lastPulse: EventConduitPulse | null
  readonly busyAction: string | null
}

const MAX_RECENT_EVENTS = 160
const MAX_TOASTS = 2
const TOAST_TTL_MS = 6200

class LabLiveStore {
  private state: LabLiveStoreState = {
    snapshot: null,
    connected: false,
    reconnecting: false,
    error: null,
    eventsPerSec: 0,
    toasts: [],
    lastAgentNotification: null,
    lastPulse: null,
    busyAction: null,
  }

  private readonly listeners = new Set<() => void>()
  private started = false
  private abortController: AbortController | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private rateTimer: ReturnType<typeof setInterval> | null = null
  private readonly toastTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly eventTimestamps: number[] = []
  private lastBoundSessionId: string | null = null
  private pulseCounter = 0

  getSnapshot = (): LabLiveStoreState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    this.ensureStarted()
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }

  private patch(partial: Partial<LabLiveStoreState>): void {
    this.state = { ...this.state, ...partial }
    this.emit()
  }

  ensureStarted(): void {
    if (this.started || typeof window === 'undefined') return
    this.started = true

    void this.refreshState()
    this.connectStream(800)

    this.rateTimer = setInterval(() => {
      const now = Date.now()
      const cutoff = now - 4000
      while (this.eventTimestamps.length > 0 && (this.eventTimestamps[0] ?? 0) < cutoff) {
        this.eventTimestamps.shift()
      }
      const nextRate = Math.round((this.eventTimestamps.length / 4) * 10) / 10
      if (nextRate !== this.state.eventsPerSec) {
        this.patch({ eventsPerSec: nextRate })
      }
    }, 1000)
  }

  async refreshState(): Promise<void> {
    const res = await fetchLabState()
    if (res.ok && res.data !== undefined) {
      this.patch({ snapshot: res.data, error: null })
    } else if (res.error !== undefined && res.error !== 'aborted') {
      this.patch({ error: res.error })
    }
  }

  private connectStream(delayMs: number): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.abortController?.abort()
    const controller = new AbortController()
    this.abortController = controller

    void consumeLabEvents(
      controller.signal,
      msg => {
        this.handleSseMessage(msg)
      },
      () => {
        this.patch({ connected: true, reconnecting: false, error: null })
      },
    ).then(
      () => {
        if (controller.signal.aborted) return
        this.scheduleReconnect(delayMs)
      },
      err => {
        if (controller.signal.aborted) return
        this.patch({
          connected: false,
          reconnecting: true,
          error: err instanceof Error ? err.message : String(err),
        })
        this.scheduleReconnect(Math.min(Math.round(delayMs * 1.8), 15_000))
      },
    )
  }

  private scheduleReconnect(delayMs: number): void {
    this.patch({ connected: false, reconnecting: true })
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.connectStream(delayMs)
    }, delayMs)
  }

  private pushToast(item: Omit<AlertToastItem, 'createdAt'>): void {
    const existingIdx = this.state.toasts.findIndex(t => t.id === item.id)
    const now = Date.now()
    let nextToasts: AlertToastItem[]

    if (existingIdx >= 0) {
      const prev = this.state.toasts[existingIdx]!
      const merged: AlertToastItem = {
        ...prev,
        ...item,
        // Keep critical severity & woken flag once upgraded for this incident
        severity: prev.severity === 'critical' || item.severity === 'critical' ? 'critical' : item.severity,
        agentWoken: prev.agentWoken || item.agentWoken,
        imageUrl: item.imageUrl ?? prev.imageUrl,
        createdAt: now,
      }
      nextToasts = this.state.toasts.map((t, idx) => (idx === existingIdx ? merged : t))
    } else {
      const nextItem: AlertToastItem = { ...item, createdAt: now }
      nextToasts = [nextItem, ...this.state.toasts].slice(0, MAX_TOASTS)
    }

    // Clear timers for any evicted toasts
    const survivingIds = new Set(nextToasts.map(t => t.id))
    for (const [key, timer] of this.toastTimers.entries()) {
      if (!survivingIds.has(key)) {
        clearTimeout(timer)
        this.toastTimers.delete(key)
      }
    }

    this.patch({ toasts: nextToasts })

    const prevTimer = this.toastTimers.get(item.id)
    if (prevTimer !== undefined) clearTimeout(prevTimer)
    const timer = setTimeout(() => {
      this.dismissToast(item.id)
    }, TOAST_TTL_MS)
    this.toastTimers.set(item.id, timer)
  }

  dismissToast = (id: string): void => {
    const timer = this.toastTimers.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.toastTimers.delete(id)
    }
    const next = this.state.toasts.filter(t => t.id !== id)
    if (next.length !== this.state.toasts.length) {
      this.patch({ toasts: next })
    }
  }

  private handleSseMessage(msg: LabSseMessage): void {
    switch (msg.type) {
      case 'hello':
      case 'state': {
        this.patch({
          snapshot: msg.snapshot,
          connected: true,
          reconnecting: false,
          error: null,
        })
        return
      }
      case 'config_updated': {
        if (this.state.snapshot !== null) {
          this.patch({
            snapshot: {
              ...this.state.snapshot,
              config: msg.config,
            },
          })
        }
        return
      }
      case 'event': {
        this.recordIncomingEvent(msg.event)
        return
      }
      case 'agent_notified': {
        const snap = this.state.snapshot
        const matchedEvent = snap?.recentEvents.find(e => e.eventId === msg.eventId)
        let nextSnapshot = snap
        if (snap !== null) {
          const updatedEvents = snap.recentEvents.map(ev =>
            ev.eventId === msg.eventId ? { ...ev, agentDispatch: msg.receipt } : ev,
          )
          nextSnapshot = { ...snap, recentEvents: updatedEvents }
        }
        this.pulseCounter += 1
        this.patch({
          snapshot: nextSnapshot,
          lastAgentNotification: {
            eventId: msg.eventId,
            ts: msg.ts,
            receipt: msg.receipt,
          },
          lastPulse: {
            seq: this.pulseCounter,
            category: 'agent',
            severity: matchedEvent?.severity ?? 'warning',
            agentBurst: true,
            at: Date.now(),
          },
        })
        // Only pop a toast for active Main Agent wakeups (followup/steer), NEVER silent background inject
        if (msg.receipt.status === 'woken' && msg.receipt.mode !== 'inject') {
          const alertId =
            typeof matchedEvent?.payload?.alertId === 'string' && matchedEvent.payload.alertId !== ''
              ? matchedEvent.payload.alertId
              : null
          const coalesceId = alertId !== null ? `incident-${alertId}` : `incident-${msg.eventId}`
          this.pushToast({
            id: coalesceId,
            kind: 'agent_notified',
            severity: matchedEvent?.severity ?? 'warning',
            title: L('已主动唤醒左侧主 Agent', 'Main Agent Woken Automatically'),
            summary:
              matchedEvent?.summary ??
              msg.receipt.detail ??
              L('实况结构化 JSON 与光学快照已送达主会话', 'Live JSON telemetry & capture delivered to session'),
            imageUrl: matchedEvent?.media?.url ?? snap?.latestCapture?.url ?? null,
            agentWoken: true,
            dispatchStatus: msg.receipt.status,
          })
        }
        return
      }
    }
  }

  private recordIncomingEvent(ev: LabRealWorldEvent): void {
    const now = Date.now()
    this.eventTimestamps.push(now)
    this.pulseCounter += 1

    const snap = this.state.snapshot
    let nextSnapshot = snap
    if (snap !== null) {
      const deduped = snap.recentEvents.filter(e => e.eventId !== ev.eventId)
      const recentEvents = [...deduped, ev].slice(-MAX_RECENT_EVENTS)
      let captures = snap.captures
      let latestCapture = snap.latestCapture
      if (ev.media !== undefined) {
        latestCapture = ev.media
        if (!captures.some(c => c.assetId === ev.media!.assetId)) {
          captures = [ev.media, ...captures].slice(0, 24)
        }
      }
      nextSnapshot = {
        ...snap,
        stage: ev.stage,
        updatedAt: ev.ts,
        recentEvents,
        captures,
        latestCapture,
      }
    }

    const isAgentBurst =
      ev.agentDispatch?.status === 'woken' ||
      ev.category === 'alert' ||
      ev.category === 'agent'

    this.patch({
      snapshot: nextSnapshot,
      lastPulse: {
        seq: this.pulseCounter,
        category: ev.category,
        severity: ev.severity,
        agentBurst: isAgentBurst,
        at: now,
      },
    })

    if (ev.severity === 'critical' && ev.category === 'alert') {
      const alertId =
        typeof ev.payload?.alertId === 'string' && ev.payload.alertId !== ''
          ? ev.payload.alertId
          : null
      const coalesceId = alertId !== null ? `incident-${alertId}` : `incident-${ev.eventId}`
      this.pushToast({
        id: coalesceId,
        kind: 'critical_alert',
        severity: 'critical',
        title: L('实验严重告警触发', 'Critical Wet-Lab Alert'),
        summary: ev.summary,
        imageUrl: ev.media?.url ?? snap?.latestCapture?.url ?? null,
        agentWoken: ev.agentDispatch?.status === 'woken',
        dispatchStatus: ev.agentDispatch?.status,
      })
    }
  }

  async bindSession(sessionId: string | null | undefined): Promise<void> {
    if (sessionId === undefined || sessionId === null || sessionId.trim() === '') return
    if (this.lastBoundSessionId === sessionId && this.state.snapshot?.config.boundSessionId === sessionId) {
      return
    }
    this.lastBoundSessionId = sessionId
    const res = await postLabConfig({ boundSessionId: sessionId })
    if (res.ok && res.data?.snapshot !== undefined) {
      this.patch({ snapshot: res.data.snapshot })
    } else if (res.ok && res.data?.config !== undefined && this.state.snapshot !== null) {
      this.patch({ snapshot: { ...this.state.snapshot, config: res.data.config } })
    }
  }

  async sendControl(req: LabClientControlRequest): Promise<boolean> {
    this.patch({ busyAction: req.action })
    try {
      const res = await postLabControl(req)
      if (res.ok) {
        if (res.data?.snapshot !== undefined) {
          this.patch({ snapshot: res.data.snapshot, error: null })
        }
        return true
      }
      this.patch({ error: res.error ?? 'Control failed' })
      return false
    } finally {
      this.patch({ busyAction: null })
    }
  }

  async dispatchToAgent(req: Partial<LabDispatchRequest>): Promise<AgentDispatchReceipt | undefined> {
    this.patch({ busyAction: 'dispatch' })
    try {
      const res = await postLabDispatch(req)
      if (res.ok) {
        if (res.data?.snapshot !== undefined) {
          this.patch({ snapshot: res.data.snapshot, error: null })
        }
        const receipt = res.data?.receipt
        if (receipt !== undefined && receipt.status !== 'woken' && receipt.status !== 'injected') {
          this.pushToast({
            id: `manual-dispatch-${String(Date.now())}`,
            kind: 'info',
            severity: receipt.status === 'failed' || receipt.status === 'no_session' ? 'warning' : 'info',
            title: L('主 Agent 派发反馈', 'Agent Dispatch Result'),
            summary: receipt.detail ?? receipt.status,
            imageUrl: this.state.snapshot?.latestCapture?.url ?? null,
            agentWoken: false,
            dispatchStatus: receipt.status,
          })
        }
        return receipt
      }
      this.patch({ error: res.error ?? 'Dispatch failed' })
      return undefined
    } finally {
      this.patch({ busyAction: null })
    }
  }

  async generateBananaCapture(req: Partial<BananaGenerateRequest>): Promise<boolean> {
    this.patch({ busyAction: 'banana' })
    try {
      const res = await postBananaGenerate(req)
      if (res.ok) {
        if (res.data?.snapshot !== undefined) {
          this.patch({ snapshot: res.data.snapshot, error: null })
        } else if (res.data?.capture !== undefined && this.state.snapshot !== null) {
          const cap = res.data.capture
          const rest = this.state.snapshot.captures.filter(c => c.assetId !== cap.assetId)
          this.patch({
            snapshot: {
              ...this.state.snapshot,
              latestCapture: cap,
              captures: [cap, ...rest],
            },
            error: null,
          })
        }
        return true
      }
      this.patch({ error: res.error ?? 'Capture failed' })
      return false
    } finally {
      this.patch({ busyAction: null })
    }
  }

  async updateConfig(patch: LabConfigUpdatePayload): Promise<boolean> {
    this.patch({ busyAction: 'config' })
    try {
      const res = await postLabConfig(patch)
      if (res.ok) {
        if (res.data?.snapshot !== undefined) {
          this.patch({ snapshot: res.data.snapshot, error: null })
        } else if (res.data?.config !== undefined && this.state.snapshot !== null) {
          this.patch({
            snapshot: { ...this.state.snapshot, config: res.data.config },
            error: null,
          })
        }
        return true
      }
      this.patch({ error: res.error ?? 'Config update failed' })
      return false
    } finally {
      this.patch({ busyAction: null })
    }
  }
}

export const labLiveStore = new LabLiveStore()

export function useLabLiveStore(): LabLiveStoreState {
  return useSyncExternalStore(labLiveStore.subscribe, labLiveStore.getSnapshot, labLiveStore.getSnapshot)
}

export const bindSession = (sessionId: string | null | undefined): Promise<void> =>
  labLiveStore.bindSession(sessionId)

export const sendControl = (req: LabClientControlRequest): Promise<boolean> =>
  labLiveStore.sendControl(req)

export const dispatchToAgent = (req: Partial<LabDispatchRequest>): Promise<AgentDispatchReceipt | undefined> =>
  labLiveStore.dispatchToAgent(req)

export const generateBananaCapture = (req: Partial<BananaGenerateRequest>): Promise<boolean> =>
  labLiveStore.generateBananaCapture(req)

export const updateConfig = (patch: LabConfigUpdatePayload): Promise<boolean> =>
  labLiveStore.updateConfig(patch)

export const dismissToast = (id: string): void => {
  labLiveStore.dismissToast(id)
}
