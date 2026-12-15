/**
 * Browser Cordis Client entry for @transo/transo-lab-live.
 *
 * Strictly obeys DSH client bundle purity:
 * - Zero imports from `@deepseek-ai/*` runtime modules (Cordis services accessed via `ctx`).
 * - Registers right-sidebar tab (`sidebarRightTabs` + `sidebar.right.pane.tab`),
 *   left-sidebar linked launcher (`sidebar.panellist` + `main`), and
 *   global non-blocking alert toast overlay (`shell.overlay`).
 */
import { createElement, type ComponentType, type ReactNode } from 'react'
import { MAIN_PANEL_ID, PACKAGE_ID, PLUGIN_ID, TAB_KIND } from '../shared/constants.ts'
import { AlertOverlay, type AlertOverlayProps } from './AlertOverlay.tsx'
import { L } from './i18n.ts'
import { LauncherPage, type LauncherPageProps } from './LauncherPage.tsx'
import { LivePanel } from './LivePanel.tsx'
import { ensureLabLiveStyles } from './styles.ts'

const SIDEBAR_ENTRY_ORDER = 12
const TOAST_OVERLAY_ID = 'transo-lab-live.toast'

// ---------------------------------------------------------------------------
// Structural Interfaces for DSH Browser Services on `ctx` (Zero runtime imports)
// ---------------------------------------------------------------------------

interface ObservableLike<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

interface ClientSidebarTabsLike {
  register(def: {
    readonly id: string
    readonly kind: string
    readonly priority?: 'extension' | 'builtin' | 'fallback'
    readonly title: () => string
    readonly keepMounted?: boolean
    readonly guide?: ReadonlyArray<{
      readonly id: string
      readonly order?: number
      readonly title: () => string
      readonly description?: () => string
      readonly icon?: ComponentType
    }>
  }): () => void
}

interface ClientSidebarRightLike {
  readonly mounted?: ObservableLike<string | undefined>
  openTab(kind: string, options?: Record<string, unknown>): void
}

interface ClientLayoutLike {
  readonly panelInfo?: ObservableLike<{ readonly activePanelId: string | null }>
  selectPanel(panelId: string | null): void
}

interface ClientSessionsLike {
  readonly list?: ObservableLike<{
    readonly ids: readonly string[]
    readonly byId?: Readonly<Record<string, { readonly origin?: string } | undefined>>
  }>
}

interface ClientUiSessionLike {
  readonly adapter?: {
    readonly current?: ObservableLike<{ readonly key?: string | undefined }>
  }
}

interface ClientUiWorkspaceLike {
  openSession?(target: string): void
  startSession?(workspaceId?: string, options?: Record<string, unknown>): void
}

interface ClientSlotsLike {
  inject(slotName: string, factory: () => () => void): () => void
  register(
    options: {
      readonly name: string
      readonly key?: string
      readonly id?: string
      readonly order?: number
      readonly label?: () => string
      readonly inject?: (sessionId: string) => object
    },
    component: ComponentType<any>,
  ): () => void
}

interface ClientContextLike {
  readonly slots: ClientSlotsLike
  readonly sidebarRightTabs: ClientSidebarTabsLike
  readonly sidebarRight?: ClientSidebarRightLike
  readonly layout?: ClientLayoutLike
  readonly sessions?: ClientSessionsLike
  readonly uiSession?: ClientUiSessionLike
  readonly uiWorkspace?: ClientUiWorkspaceLike
  get?(name: string): unknown
  effect(fn: () => void | (() => void), label?: string): () => void
}

function readClientService<T>(ctx: ClientContextLike, serviceName: string): T | undefined {
  if (typeof ctx.get === 'function') {
    const value = ctx.get(serviceName)
    if (value !== undefined) return value as T
  }
  const direct = (ctx as unknown as Record<string, unknown>)[serviceName]
  return direct as T | undefined
}

export const name = `${PLUGIN_ID}-client`
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight', 'layout']

function LabLiveIcon({ size = 18 }: { readonly size?: number }): ReactNode {
  const s = typeof size === 'number' ? size : 18
  return createElement(
    'svg',
    {
      width: s,
      height: s,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.8,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    // Clean laboratory flask + live radar pulse waves
    createElement('path', { d: 'M9 3h6' }),
    createElement('path', { d: 'M10 3v5.2L5.2 16.4A2.5 2.5 0 0 0 7.4 20h9.2a2.5 2.5 0 0 0 2.2-3.6L14 8.2V3' }),
    createElement('path', { d: 'M7.5 15h9' }),
    createElement('circle', { cx: 17.8, cy: 6.2, r: 2.1, fill: 'currentColor', stroke: 'none' }),
  )
}

function GuideIcon(): ReactNode {
  return createElement(LabLiveIcon, { size: 18 })
}

/**
 * Open the right-sidebar Lab Live tab as soon as a Session is mounted and its
 * right-sidebar store has been adopted in React's commit phase.
 */
function createRightTabOpener(ctx: ClientContextLike): {
  scheduleOpenTab: () => void
  dispose: () => void
} {
  let pendingUnsub: (() => void) | null = null
  let pendingRaf = 0
  let pendingTimer: ReturnType<typeof setTimeout> | null = null

  const clearPending = (): void => {
    if (pendingUnsub !== null) {
      pendingUnsub()
      pendingUnsub = null
    }
    if (pendingRaf !== 0) {
      cancelAnimationFrame(pendingRaf)
      pendingRaf = 0
    }
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer)
      pendingTimer = null
    }
  }

  const attemptOpenWithRetry = (attemptsLeft: number): void => {
    const sr = readClientService<ClientSidebarRightLike>(ctx, 'sidebarRight')
    if (sr === undefined) return
    try {
      sr.openTab(TAB_KIND)
      clearPending()
      return
    } catch {
      if (attemptsLeft <= 0) return
      pendingRaf = requestAnimationFrame(() => {
        pendingRaf = 0
        attemptOpenWithRetry(attemptsLeft - 1)
      })
    }
  }

  const scheduleOpenTab = (): void => {
    const sr = readClientService<ClientSidebarRightLike>(ctx, 'sidebarRight')
    if (sr === undefined) return
    clearPending()

    const mountedSession = sr.mounted?.getSnapshot()
    if (mountedSession !== undefined) {
      attemptOpenWithRetry(14)
      return
    }

    if (sr.mounted !== undefined) {
      pendingUnsub = sr.mounted.subscribe(() => {
        if (sr.mounted?.getSnapshot() !== undefined) {
          if (pendingUnsub !== null) {
            pendingUnsub()
            pendingUnsub = null
          }
          // Wait one animation frame so the session's right-sidebar seat adopts its store
          pendingRaf = requestAnimationFrame(() => {
            pendingRaf = 0
            attemptOpenWithRetry(14)
          })
        }
      })
      // Safety expiration so a stale waiter never leaks indefinitely
      pendingTimer = setTimeout(() => {
        clearPending()
      }, 6000)
    } else {
      attemptOpenWithRetry(10)
    }
  }

  return {
    scheduleOpenTab,
    dispose: clearPending,
  }
}

function findAvailableSessionId(ctx: ClientContextLike): string | undefined {
  const uiSession = readClientService<ClientUiSessionLike>(ctx, 'uiSession')
  const currentKey = uiSession?.adapter?.current?.getSnapshot?.()?.key
  if (typeof currentKey === 'string' && currentKey !== '') return currentKey

  const sessions = readClientService<ClientSessionsLike>(ctx, 'sessions')
  const list = sessions?.list?.getSnapshot?.()
  if (list === undefined || !Array.isArray(list.ids) || list.ids.length === 0) return undefined
  const nonSubagent = list.ids.find(id => list.byId?.[id]?.origin !== 'subagent')
  return nonSubagent ?? list.ids[0]
}

export function apply(ctx: ClientContextLike): void {
  ensureLabLiveStyles()

  const opener = createRightTabOpener(ctx)

  const tryLinkedLaunch = (): boolean => {
    const layout = readClientService<ClientLayoutLike>(ctx, 'layout')
    const uiSession = readClientService<ClientUiSessionLike>(ctx, 'uiSession')
    const uiWorkspace = readClientService<ClientUiWorkspaceLike>(ctx, 'uiWorkspace')
    const sidebarRight = readClientService<ClientSidebarRightLike>(ctx, 'sidebarRight')

    const currentKey = uiSession?.adapter?.current?.getSnapshot?.()?.key
    if (typeof currentKey === 'string' && currentKey !== '' && layout !== undefined) {
      opener.scheduleOpenTab()
      layout.selectPanel(null)
      return true
    }

    const availableId = findAvailableSessionId(ctx)
    if (availableId !== undefined) {
      opener.scheduleOpenTab()
      if (uiWorkspace?.openSession !== undefined) {
        uiWorkspace.openSession(availableId)
      } else {
        layout?.selectPanel(null)
      }
      return true
    }

    // If a session is already mounted on the right sidebar even without session list metadata
    if (sidebarRight?.mounted?.getSnapshot() !== undefined) {
      opener.scheduleOpenTab()
      layout?.selectPanel(null)
      return true
    }

    return false
  }

  const startSessionAndOpenLive = (): void => {
    const layout = readClientService<ClientLayoutLike>(ctx, 'layout')
    const uiWorkspace = readClientService<ClientUiWorkspaceLike>(ctx, 'uiWorkspace')
    opener.scheduleOpenTab()
    if (uiWorkspace?.startSession !== undefined) {
      uiWorkspace.startSession()
    } else {
      layout?.selectPanel(null)
    }
  }

  const focusLiveTab = (): void => {
    if (!tryLinkedLaunch()) {
      opener.scheduleOpenTab()
    }
  }

  // 1. Register Right-Sidebar Tab Definition (`sidebarRightTabs`)
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: PACKAGE_ID,
        kind: TAB_KIND,
        priority: 'extension',
        title: () => L('实验 Live', 'Lab Live'),
        keepMounted: true,
        guide: [
          {
            id: 'open',
            order: 65,
            title: () => L('实验 Live', 'Lab Live'),
            description: () =>
              L(
                '3D 湿实验数字孪生、Nano Banana 3 实拍与主 Agent 实时闭环',
                '3D wet-lab twin, Nano Banana 3 vision & live Agent loop',
              ),
            icon: GuideIcon,
          },
        ],
      }),
    `${PLUGIN_ID}: sidebar right tab`,
  )

  // 2. Register Right-Sidebar Panel Body (`sidebar.right.pane.tab`)
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab',
            key: PACKAGE_ID,
            inject: (sessionId: string) => ({ sessionId }),
          },
          LivePanel,
        ),
      ),
    `${PLUGIN_ID}: sidebar right body`,
  )

  // 3. Register Main-Slot Linked Launcher (`main`)
  ctx.effect(
    () =>
      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: MAIN_PANEL_ID,
            inject: (): LauncherPageProps => ({
              tryLinkedLaunch,
              startSessionAndOpenLive,
              openRightTabNow: focusLiveTab,
            }),
          },
          LauncherPage,
        ),
      ),
    `${PLUGIN_ID}: main launcher`,
  )

  // 4. Register Left-Sidebar Menu Entry (`sidebar.panellist`)
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: MAIN_PANEL_ID,
            order: SIDEBAR_ENTRY_ORDER,
            label: () => L('实验 Live', 'Lab Live'),
          },
          LabLiveIcon,
        ),
      ),
    `${PLUGIN_ID}: left sidebar entry`,
  )

  // 5. Register Global Non-Blocking Alert Toast Overlay (`shell.overlay`)
  ctx.effect(
    () =>
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          {
            name: 'shell.overlay',
            id: TOAST_OVERLAY_ID,
            inject: (): AlertOverlayProps => ({
              onFocusLiveTab: focusLiveTab,
            }),
          },
          AlertOverlay,
        ),
      ),
    `${PLUGIN_ID}: shell alert overlay`,
  )

  // 6. Lightweight layout.panelInfo listener so re-selecting `transo-lab-live` triggers linked launch cleanly
  ctx.effect(() => {
    const layout = readClientService<ClientLayoutLike>(ctx, 'layout')
    const panelInfo = layout?.panelInfo
    if (panelInfo === undefined) return () => { opener.dispose() }
    let lastActive: string | null = panelInfo.getSnapshot().activePanelId
    const unsub = panelInfo.subscribe(() => {
      const nextActive = panelInfo.getSnapshot().activePanelId
      if (nextActive === MAIN_PANEL_ID && lastActive !== MAIN_PANEL_ID) {
        queueMicrotask(() => {
          if (readClientService<ClientLayoutLike>(ctx, 'layout')?.panelInfo?.getSnapshot().activePanelId === MAIN_PANEL_ID) {
            tryLinkedLaunch()
          }
        })
      }
      lastActive = nextActive
    })
    return () => {
      unsub()
      opener.dispose()
    }
  }, `${PLUGIN_ID}: linked panel launcher listener`)
}
