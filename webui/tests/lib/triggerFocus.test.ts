import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTriggerFocusRestore } from '@/lib/triggerFocus'

describe('useTriggerFocusRestore', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  function mountTrigger() {
    const el = document.createElement('button')
    document.body.appendChild(el)
    return el
  }

  it('keeps focus on trigger without :focus-visible after pointer-open + Esc (focus had fallen back to body)', () => {
    vi.useFakeTimers()
    const el = mountTrigger()
    let fv = false
    vi.spyOn(el, 'matches').mockImplementation(((sel: string) => sel === ':focus-visible' && fv) as Element['matches'])
    el.focus = ((opts?: FocusOptions) => { fv = opts?.focusVisible ?? true; HTMLElement.prototype.focus.call(el) }) as HTMLButtonElement['focus']

    const f = useTriggerFocusRestore()
    f.triggerEl.value = el
    f.onTriggerPointerdown()
    // Focus fell back to body when menu unmounted.
    document.body.focus()
    f.onCloseAutoFocus(new Event('closeAutoFocus'))
    vi.runAllTimers()
    expect(document.activeElement).toBe(el)
    expect(fv).toBe(false)
  })

  it('restores focus with :focus-visible when menu was opened with keyboard and focus fell back to body', () => {
    vi.useFakeTimers()
    const el = mountTrigger()
    let fv = false
    vi.spyOn(el, 'matches').mockImplementation(((sel: string) => sel === ':focus-visible' && fv) as Element['matches'])
    el.focus = ((opts?: FocusOptions) => { fv = opts?.focusVisible ?? true; HTMLElement.prototype.focus.call(el) }) as HTMLButtonElement['focus']

    const f = useTriggerFocusRestore()
    f.triggerEl.value = el
    f.onTriggerKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    f.onCloseAutoFocus(new Event('closeAutoFocus'))
    vi.runAllTimers()
    expect(document.activeElement).toBe(el)
    expect(fv).toBe(true)
  })

  it('does not steal focus if the user already focused a different control after close', () => {
    vi.useFakeTimers()
    const el = mountTrigger()
    const other = mountTrigger()
    const f = useTriggerFocusRestore()
    f.triggerEl.value = el
    el.focus()
    other.focus()
    f.onCloseAutoFocus(new Event('closeAutoFocus'))
    vi.runAllTimers()
    expect(document.activeElement).toBe(other)
  })
})
