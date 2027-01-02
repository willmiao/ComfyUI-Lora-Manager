import { describe, expect, it } from 'vitest'
import {
  DEFAULT_UNDO_TOAST_DURATION_MS,
  resolveUndoToastDurationMs,
} from '@/lib/undoToast'

describe('resolveUndoToastDurationMs', () => {
  it('defaults to 10 seconds to match the backend TTL', () => {
    expect(DEFAULT_UNDO_TOAST_DURATION_MS).toBe(10_000)
    expect(resolveUndoToastDurationMs(undefined)).toBe(10_000)
    expect(resolveUndoToastDurationMs({})).toBe(10_000)
    expect(resolveUndoToastDurationMs({ undo_expires_in_ms: 0 })).toBe(10_000)
    expect(resolveUndoToastDurationMs({ undo_expires_in_ms: Number.NaN })).toBe(10_000)
  })

  it('uses the authoritative remaining window and never drops below 500ms', () => {
    expect(resolveUndoToastDurationMs({ undo_expires_in_ms: 9420 })).toBe(9420)
    expect(resolveUndoToastDurationMs({ remaining_ms: 8100 })).toBe(8100)
    expect(resolveUndoToastDurationMs({ undo_expires_in_ms: 120 })).toBe(500)
  })

  it('honours a custom fallback', () => {
    expect(resolveUndoToastDurationMs(null, 6000)).toBe(6000)
  })
})
