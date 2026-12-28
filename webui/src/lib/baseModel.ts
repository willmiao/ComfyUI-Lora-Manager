/**
 * Normalize a stored base model value. Older metadata sidecars use the
 * literal string "Unknown" as a placeholder for a missing base model; treat
 * it as empty so the UI can render the localized Unknown state and edits do
 * not start from the placeholder text.
 */
export function normalizeBaseModelValue(value: unknown): string {
  const text = String(value ?? '').trim()
  return text && text.toLowerCase() !== 'unknown' ? text : ''
}
