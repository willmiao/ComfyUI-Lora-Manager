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

describe('toast store keyed replacement', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1000000)
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('replaces a toast with the same key in place instead of stacking', () => {
    const store = useToastStore()
    const firstId = store.push('Fetching all metadata…', 'info', 4000, { key: 'fetch-all' })
    store.push('Other', 'info', 6000)
    vi.advanceTimersByTime(1000)

    const secondId = store.push('Metadata updated', 'success', 3600, { key: 'fetch-all' })
    expect(store.items.map((item) => item.message)).toEqual(['Metadata updated', 'Other'])
    expect(store.items[0]?.id).toBe(secondId)
    expect(store.items.some((item) => item.id === firstId)).toBe(false)
    expect(store.items[0]?.remainingMs).toBe(3600)

    vi.advanceTimersByTime(3700)
    expect(store.items.map((item) => item.message)).toEqual(['Other'])
  })
})
