import {
  MAX_TRIGGER_LENGTH,
  MAX_TRIGGER_PHRASES,
  normalizeTriggerWords,
  parseUsageRange,
} from './editMetadata'

export interface UsageDraftValues {
  strength: string
  clipStrength: string
  range: string
  clipSkip: string
}

export function compactLocation(location: string): string {
  const normalized = (location || '').replace(/\\/g, '/')
  const trailing = normalized.endsWith('/') ? '/' : ''
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length <= 4) return normalized || '—'
  return `…/${parts.slice(-4).join('/')}${trailing}`
}

export function parseTriggerDraft(raw: string): { words: string[]; error: string } {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  // Multi-line mode treats each line as one phrase so commas inside real
  // trigger phrases stay intact; single-line pastes remain comma-friendly.
  const tokens = lines.length > 1 ? lines : raw.split(',')
  const words = normalizeTriggerWords(tokens)
  if (words.length > MAX_TRIGGER_PHRASES) {
    return { words: [], error: `Keep trigger words to ${MAX_TRIGGER_PHRASES} phrases or fewer.` }
  }
  const tooLong = words.find((word) => word.length > MAX_TRIGGER_LENGTH)
  if (tooLong) {
    return { words: [], error: `Each trigger phrase must be ${MAX_TRIGGER_LENGTH} characters or fewer.` }
  }
  return { words, error: '' }
}

export function usageDraftFromTips(tips: Record<string, unknown>): UsageDraftValues {
  const text = (v: unknown) => (v === undefined || v === null ? '' : String(v))
  const range = text(tips.strength_range)
  return {
    strength: text(tips.strength),
    clipStrength: text(tips.clip_strength ?? tips.clipStrength),
    range:
      range ||
      (tips.strength_min !== undefined &&
      tips.strength_min !== null &&
      tips.strength_max !== undefined &&
      tips.strength_max !== null
        ? `${String(tips.strength_min)}-${String(tips.strength_max)}`
        : ''),
    clipSkip: text(tips.clip_skip),
  }
}

export function buildUsageTipsFromDraft(
  existing: Record<string, unknown>,
  draft: UsageDraftValues,
): { tips?: Record<string, unknown>; error?: string } {
  const next: Record<string, unknown> = { ...existing }
  for (const key of [
    'strength',
    'clip_strength',
    'clipStrength',
    'clip_skip',
    'strength_min',
    'strength_max',
    'strength_range',
  ]) {
    delete next[key]
  }
  const numberValue = (raw: string, label: string): { value?: number; error?: string } => {
    const trimmed = raw.trim()
    if (!trimmed) return {}
    const value = Number(trimmed)
    if (!Number.isFinite(value)) return { error: `${label} must be a number.` }
    return { value }
  }
  const strength = numberValue(draft.strength, 'Strength')
  if (strength.error) return { error: strength.error }
  const clipStrength = numberValue(draft.clipStrength, 'Clip strength')
  if (clipStrength.error) return { error: clipStrength.error }
  const clipSkip = numberValue(draft.clipSkip, 'Clip skip')
  if (clipSkip.error) return { error: clipSkip.error }

  const rangeText = draft.range.trim()
  if (rangeText) {
    const range = parseUsageRange(rangeText)
    if (!range) return { error: 'Strength range must look like 0.6-1.0.' }
    next.strength_min = range.min
    next.strength_max = range.max
  }
  if (strength.value !== undefined) next.strength = strength.value
  if (clipStrength.value !== undefined) next.clip_strength = clipStrength.value
  if (clipSkip.value !== undefined) next.clip_skip = clipSkip.value
  return { tips: next }
}
