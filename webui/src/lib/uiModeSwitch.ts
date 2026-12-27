import { assignLocation } from '@/lib/navigation'

export const UI_MODE_COOKIE = 'lm_ui_mode'
export const UI_MODE_COOKIE_MAX_AGE = 30 * 24 * 60 * 60

/** Indirection point for tests to stub full-page navigation. */
export const uiModeNavigation = {
  assign(url: string): void {
    assignLocation(url)
  },
}

/**
 * Persist the chosen shell in the single preference cookie read by
 * py/routes/webui_next.py. The server-side default still decides the rollout
 * phase, so removing this helper later only requires removing the cookie read.
 */
export function setUiModePreference(mode: 'next' | 'legacy'): void {
  if (typeof document === 'undefined') return
  document.cookie = `${UI_MODE_COOKIE}=${mode}; path=/; max-age=${UI_MODE_COOKIE_MAX_AGE}; samesite=lax`
}

/**
 * Switch the UI shell by writing the preference cookie and reloading the
 * current page. The middleware handles cross-shell route aliasing (for example
 * /recipes <-> /loras/recipes), so no client-side path mapper is needed.
 */
export async function switchWebuiUiMode(
  mode: 'next' | 'legacy',
  currentHref: string = window.location.href,
): Promise<void> {
  setUiModePreference(mode)
  uiModeNavigation.assign(currentHref)
}
