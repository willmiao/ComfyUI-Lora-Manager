/**
 * Shared dialog focus trap + trigger focus restoration for New UI modals.
 * Visible check uses native checkVisibility() (honours ancestor v-show display:none)
 * with a jsdom-safe fallback walking inline display/hidden on ancestors.
 */
export function isFocusableElementVisible(el: HTMLElement): boolean {
  if (el.closest('[inert]') || el.closest('label.sr-only, .sr-only')) return false
  if (typeof el.checkVisibility === 'function') {
    return el.checkVisibility({ checkVisibilityCSS: true })
  }
  let cur: HTMLElement | null = el
  while (cur) {
    if (cur.hidden || cur.style.display === 'none') return false
    cur = cur.parentElement
  }
  return true
}

export function getDialogFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return []
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ),
  ).filter(isFocusableElementVisible)
}

export function trapDialogTab(root: HTMLElement | null, event: KeyboardEvent): void {
  if (event.key !== 'Tab') return
  const focusables = getDialogFocusables(root)
  if (!focusables.length) {
    event.preventDefault()
    return
  }
  const first = focusables[0]!
  const last = focusables[focusables.length - 1]!
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (!active || active === first || !root?.contains(active))) {
    event.preventDefault()
    last.focus()
    return
  }
  if (!event.shiftKey && (!active || active === last || !root?.contains(active))) {
    event.preventDefault()
    first.focus()
  }
}

export function restoreDialogTriggerFocus(el: HTMLElement | null, fallbackSelector?: string): void {
  const target =
    el && el.isConnected
      ? el
      : (fallbackSelector ? document.querySelector<HTMLElement>(fallbackSelector) : null)
  if (!target) return
  try {
    target.focus({ preventScroll: true })
  } catch {
    target.focus()
  }
}
