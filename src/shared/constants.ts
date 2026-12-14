/**
 * Shared identifiers, API routes, and 96-well SBS plate constants for @transo/transo-lab-live.
 */

export const PLUGIN_ID = 'transo-lab-live' as const
export const PACKAGE_ID = '@transo/transo-lab-live' as const
export const TAB_KIND = 'transo-lab-live' as const
export const MAIN_PANEL_ID = 'transo-lab-live' as const
export const SCHEMA_VERSION = 'lab-live/1.0' as const

export const ROUTES = {
  state: '/api/lab-live/state',
  events: '/api/lab-live/events',
  asset: '/api/lab-live/asset',
  control: '/api/lab-live/control',
  dispatch: '/api/lab-live/dispatch',
  bananaGenerate: '/api/lab-live/banana/generate',
  config: '/api/lab-live/config',
} as const

export type RouteKey = keyof typeof ROUTES

export const WELL_ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const
export const WELL_COLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

export type WellRow = (typeof WELL_ROWS)[number]
export type WellCol = (typeof WELL_COLS)[number]

export const DEFAULT_WAKEUP_COOLDOWN_MS = 5000
export const DEFAULT_BANANA_MODEL = 'gemini-nano-banana-3'
export const DEFAULT_BANANA_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
