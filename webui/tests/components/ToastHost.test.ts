import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ToastHost from '@/components/ToastHost.vue'
import { useToastStore } from '@/stores/toasts'

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('ToastHost action button', () => {
  it('renders action button, invokes onAction and dismisses toast', async () => {
    setActivePinia(createPinia())
    const onAction = vi.fn()
    const store = useToastStore()
    const wrapper = mount(ToastHost, { attachTo: document.body })
    store.info('3 models deleted', { actionLabel: 'Undo', onAction, duration: 0 })
    await nextTick()
    const btn = document.body.querySelector<HTMLButtonElement>('[data-testid^="toast-action-"]')!
    expect(btn?.textContent).toContain('Undo')
    // Persistent toasts do not show an Undo countdown or progress bar.
    expect(document.body.querySelector('[data-testid^="toast-countdown-"]')).toBeNull()
    expect(document.body.querySelector('[data-testid^="toast-progress-"]')).toBeNull()
    btn.click()
    await nextTick()
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(store.items).toHaveLength(0)
    wrapper.unmount()
  })

  it('shows a ticking Undo countdown and progress bar, pauses on hover and expires with the toast', async () => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    const store = useToastStore()
    const wrapper = mount(ToastHost, { attachTo: document.body })
    const id = store.info('Deleted model.safetensors', { actionLabel: 'Undo', onAction: vi.fn(), duration: 20000 })
    await nextTick()

    const countdown = () => document.body.querySelector(`[data-testid="toast-countdown-${id}"]`)
    const progress = () => document.body.querySelector<HTMLElement>(`[data-testid="toast-progress-${id}"]`)
    // Ticking numbers are decorative for AT (never spam aria-live each second).
    expect(countdown()?.getAttribute('aria-hidden')).toBe('true')
    expect(countdown()?.textContent?.trim()).toBe('(20s)')
    expect(progress()?.style.width).toBe('100%')

    vi.advanceTimersByTime(5000)
    await nextTick()
    expect(countdown()?.textContent?.trim()).toBe('(15s)')
    expect(progress()?.style.width).toBe('75%')

    const card = progress()!.parentElement!
    card.dispatchEvent(new MouseEvent('mouseenter'))
    await nextTick()
    vi.advanceTimersByTime(4000)
    await nextTick()
    expect(countdown()?.textContent?.trim()).toBe('(15s)')

    card.dispatchEvent(new MouseEvent('mouseleave'))
    vi.advanceTimersByTime(11000)
    await nextTick()
    expect(store.items.find((item) => item.id === id)).toBeTruthy()
    vi.advanceTimersByTime(5000)
    await nextTick()
    expect(store.items.find((item) => item.id === id)).toBeUndefined()

    wrapper.unmount()
  })
})
