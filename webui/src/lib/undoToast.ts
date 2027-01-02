/**
 * Fallback lifetime for Undo action toasts when the backend omits
 * `undo_expires_in_ms`. Matches `PENDING_DELETE_TTL_SECONDS` (10s) on the server.
 */
export const DEFAULT_UNDO_TOAST_DURATION_MS = 10_000

/**
 * Resolve an Undo toast's countdown from the backend's authoritative remaining
 * window so the toast never outlives the physical purge deadline.
 */
export function resolveUndoToastDurationMs(
  data: object | null | undefined,
  fallbackMs: number = DEFAULT_UNDO_TOAST_DURATION_MS,
): number {
  const record = data as { undo_expires_in_ms?: unknown; remaining_ms?: unknown } | null | undefined
  const raw = record?.undo_expires_in_ms ?? record?.remaining_ms
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.max(500, Math.round(raw))
  }
  return fallbackMs
}
