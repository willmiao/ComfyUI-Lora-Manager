import { saveAppSettings } from '@/api/lora'
import { assignLocation } from '@/lib/navigation'
import { runtime } from '@/runtime/adapter'

/** Indirection point for tests to stub full-page navigation. */
export const uiModeNavigation = {
  assign(url: string): void {
    assignLocation(url)
  },
}

/**
 * Persist a UI mode choice (POST also syncs the HttpOnly lm_ui_next cookie on
 * the backend) and load a clean /loras URL so shell and setting never drift.
 */
export async function switchWebuiUiMode(mode: 'next' | 'legacy'): Promise<void> {
  await saveAppSettings({ webui_ui_mode: mode })
  uiModeNavigation.assign(runtime.url('/loras'))
}
