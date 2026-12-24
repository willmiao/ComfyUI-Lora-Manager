import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useToastStore } from '@/stores/toasts'

describe('toast store fixedDeadline (backend Undo window)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1000000)
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not pause or extend expiry on hover/focus pause+resume for fixedDeadline toasts', () => {
    const store = useToastStore()
    const id = store.push('Deleted 1 item(s)', 'info', 20000, { fixedDeadline: true, actionLabel: 'Undo' })
    vi.advanceTimersByTime(5000)
    const expiresAt = store.items.find((i) => i.id === id)!.expiresAt
    store.pause(id)
    store.resume(id)
    expect(store.items.find((i) => i.id === id)!.paused).toBe(false)
    expect(store.items.find((i) => i.id === id)!.expiresAt).toBe(expiresAt)
    vi.advanceTimersByTime(15050)
    expect(store.items.some((i) => i.id === id)).toBe(false)
  })

  it('still pauses ordinary non-fixedDeadline toasts on hover', () => {
    const store = useToastStore()
    const id = store.push('Info', 'info', 4000)
    vi.advanceTimersByTime(1000)
    store.pause(id)
    vi.advanceTimersByTime(10000)
    expect(store.items.some((i) => i.id === id)).toBe(true)
    store.resume(id)
    vi.advanceTimersByTime(3100)
    expect(store.items.some((i) => i.id === id)).toBe(false)
  })
})
