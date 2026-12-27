import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRangeThrottle } from '@/features/library/virtualWindow'

describe('createRangeThrottle', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('emits first push immediately and coalesces rapid bursts into leading + trailing commits', () => {
    const emitted: Array<{ start: number; end: number }> = []
    const t = createRangeThrottle<{ start: number; end: number }>(120, (v) => emitted.push(v))
    t.push({ start: 0, end: 60 })
    expect(emitted.length).toBe(1)

    // 40 rapid updates over 400ms (every 10ms): only bounded commits, last value wins.
    for (let i = 1; i <= 40; i++) {
      vi.advanceTimersByTime(10)
      t.push({ start: i * 100, end: i * 100 + 60 })
    }
    vi.advanceTimersByTime(130)
    t.flush()

    const last = emitted[emitted.length - 1]!
    expect(last.start).toBe(4000)
    expect(emitted.length).toBeLessThanOrEqual(6)
  })

  it('cancel drops pending trailing commit without emitting', () => {
    const emitted: Array<{ start: number; end: number }> = []
    const t = createRangeThrottle<{ start: number; end: number }>(120, (v) => emitted.push(v))
    t.push({ start: 0, end: 60 })
    t.push({ start: 100, end: 160 })
    t.cancel()
    vi.advanceTimersByTime(500)
    expect(emitted.length).toBe(1)
    expect(emitted[0]!.start).toBe(0)
  })
})
