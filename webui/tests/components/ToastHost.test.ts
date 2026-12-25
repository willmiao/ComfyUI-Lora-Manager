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
    // Persistent toasts do not show a progress bar or auto-dismiss hint.
    expect(document.body.querySelector('[data-testid^="toast-countdown-"]')).toBeNull()
    expect(document.body.querySelector('[data-testid^="toast-duration-hint-"]')).toBeNull()
    expect(document.body.querySelector('[data-testid^="toast-progress-"]')).toBeNull()
    btn.click()
    await nextTick()
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(store.items).toHaveLength(0)
    wrapper.unmount()
  })

  it('keeps only the bottom progress bar visually (no mono countdown), pauses on hover and expires with the toast', async () => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    const store = useToastStore()
    const wrapper = mount(ToastHost, { attachTo: document.body })
    const id = store.info('Deleted model.safetensors', { actionLabel: 'Undo', onAction: vi.fn(), duration: 20000 })
    await nextTick()

    const card = document.body.querySelector<HTMLElement>('[role="status"]')!
    const progress = () => document.body.querySelector<HTMLElement>(`[data-testid="toast-progress-${id}"]`)
    // Visual countdown text is removed; only the progress bar shows remaining time.
    expect(document.body.querySelector(`[data-testid="toast-countdown-${id}"]`)).toBeNull()
    expect(card.textContent).not.toContain('(20s)')
    expect(card.textContent).not.toMatch(/\(\d+s\)/)
    // Screen readers still get a static (non-ticking) sr-only auto-dismiss hint.
    const hint = document.body.querySelector<HTMLElement>(`[data-testid="toast-duration-hint-${id}"]`)
    expect(hint?.classList.contains('sr-only')).toBe(true)
    expect(hint?.getAttribute('aria-hidden')).toBeNull()
    expect(hint?.textContent?.trim()).toBe('Dismisses automatically')
    expect(progress()?.style.width).toBe('100%')

    vi.advanceTimersByTime(5000)
    await nextTick()
    expect(card.textContent).not.toMatch(/\(\d+s\)/)
    expect(hint?.textContent?.trim()).toBe('Dismisses automatically')
    expect(progress()?.style.width).toBe('75%')

    card.dispatchEvent(new MouseEvent('mouseenter'))
    await nextTick()
    vi.advanceTimersByTime(4000)
    await nextTick()
    expect(progress()?.style.width).toBe('75%')

    card.dispatchEvent(new MouseEvent('mouseleave'))
    vi.advanceTimersByTime(11000)
    await nextTick()
    expect(store.items.find((item) => item.id === id)).toBeTruthy()
    vi.advanceTimersByTime(5000)
    await nextTick()
    expect(store.items.find((item) => item.id === id)).toBeUndefined()

    wrapper.unmount()
  })

  it('localizes region and dismiss labels and dismisses via close button', async () => {
    setActivePinia(createPinia())
    const store = useToastStore()
    const wrapper = mount(ToastHost, { attachTo: document.body })
    const id = store.warning('Careful', { duration: 0 })
    await nextTick()

    const region = document.body.querySelector('[role="region"][aria-live="polite"]')!
    expect(region.getAttribute('aria-label')).toBe('Notifications')
    const dismissBtn = document.body.querySelector<HTMLButtonElement>('button[aria-label="Dismiss notification"]')!
    expect(dismissBtn).toBeTruthy()
    dismissBtn.click()
    await nextTick()
    expect(store.items.some((item) => item.id === id)).toBe(false)

    wrapper.unmount()
  })
})
