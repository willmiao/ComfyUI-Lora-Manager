export const CREATOR_PICKER_LIMIT = 8
export const CREATOR_SEARCH_DEBOUNCE_MS = 200
export const CREATOR_USERNAME_MAX_LENGTH = 64

export interface CreatorSelection {
  username: string
  image: string | null
}

/**
 * Mirror classic CreatorPicker normalization: trim, strip leading '@'s, and
 * collapse runs of whitespace (matches backend normalize_creator_updates).
 */
export function normalizeCreatorName(raw: unknown): string {
  let name = String(raw ?? '').trim()
  name = name.replace(/^@+/, '')
  return name.replace(/\s+/g, ' ').trim()
}

export function creatorInitialOf(name: string): string {
  const first = Array.from(String(name || '').trim())[0]
  return first ? first.toUpperCase() : '?'
}

export function splitCreatorHighlight(
  name: string,
  query: string,
): { before: string; match: string; after: string } {
  const index = query ? name.toLowerCase().indexOf(query.toLowerCase()) : -1
  if (index < 0 || !query) return { before: name, match: '', after: '' }
  return {
    before: name.slice(0, index),
    match: name.slice(index, index + query.length),
    after: name.slice(index + query.length),
  }
}
