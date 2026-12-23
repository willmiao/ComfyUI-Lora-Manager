import { ref, type Ref } from 'vue'

/**
 * Reka DropdownMenu/Popover restores focus to its trigger with plain `.focus()`
 * on close (or drops focus to `<body>` when closeAutoFocus is prevented). After
 * Esc, browsers switch to keyboard modality so plain `.focus()` lights up
 * `:focus-visible` on mouse-opened triggers, while preventing restore entirely
 * drops keyboard users back to the top of the document.
 *
 * Settle focus on the trigger once after close with an explicit `focusVisible`:
 * keyboard-opened menus keep a visible focus ring; mouse-opened menus keep their
 * place in the Tab order without a ring. Never steal focus if the user already
 * focused a different control outside the closing overlay.
 */
export function useTriggerFocusRestore(): {
  triggerEl: Ref<HTMLElement | null>
  onTriggerKeydown: (event: KeyboardEvent) => void
  onTriggerPointerdown: () => void
  onCloseAutoFocus: (event: Event) => void
} {
  const triggerEl = ref<HTMLElement | null>(null)
  let keyboardOpened = false

  function onTriggerKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      keyboardOpened = true
    }
  }

  function onTriggerPointerdown(): void {
    keyboardOpened = false
  }

  function onCloseAutoFocus(event: Event): void {
    event.preventDefault()
    const contentEl = event.target instanceof HTMLElement ? event.target : null
    window.setTimeout(() => {
      const el = triggerEl.value
      if (!el || !el.isConnected) return
      const active = document.activeElement
      const focusInOverlay = Boolean(contentEl && active && contentEl.contains(active))
      const focusFellBack = !active || active === document.body || active === document.documentElement || focusInOverlay
      if (active !== el && !focusFellBack) return
      if (active === el && el.matches(':focus-visible') === keyboardOpened) return
      el.blur()
      el.focus({ preventScroll: true, focusVisible: keyboardOpened })
    }, 0)
  }

  return { triggerEl, onTriggerKeydown, onTriggerPointerdown, onCloseAutoFocus }
}
