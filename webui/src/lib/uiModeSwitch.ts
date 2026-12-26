import { saveAppSettings } from '@/api/lora'
import { assignLocation } from '@/lib/navigation'
import { resolveUiSwitchTarget } from '@/lib/uiSwitchTarget'

/** Indirection point for tests to stub full-page navigation. */
export const uiModeNavigation = {
  assign(url: string): void {
    assignLocation(url)
  },
}

/**
 * Persist a UI mode choice (POST also syncs the HttpOnly lm_ui_next cookie on
 * the backend) and load the matching current module page on the target UI.
 */
export async function switchWebuiUiMode(
  mode: 'next' | 'legacy',
  currentHref: string = window.location.href,
): Promise<void> {
  await saveAppSettings({ webui_ui_mode: mode })
  uiModeNavigation.assign(resolveUiSwitchTarget(currentHref, mode))
}
