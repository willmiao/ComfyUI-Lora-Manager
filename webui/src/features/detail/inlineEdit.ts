import {
  MAX_TRIGGER_PHRASES,
  USAGE_RANGE_RE,
} from './editMetadata'

/** Classic TriggerWords limit: whitespace-separated tokens per phrase, not characters. */
export const MAX_TRIGGER_WORDS_PER_GROUP = 500

export interface UsageDraftValues {
  strength: string
  clipStrength: string
  strengthMin: string
  strengthMax: string
  clipSkip: string
}

export interface TriggerValidationMessages {
  tooMany?: (max: number) => string
  tooLong?: (max: number) => string
  empty?: (index: number) => string
  duplicate?: (word: string) => string
}

export interface UsageValidationMessages {
  labels?: Partial<Record<'strength' | 'clipStrength' | 'clipSkip' | 'min' | 'max', string>>
  number?: (label: string) => string
  integer?: (label: string) => string
  rangeOrder?: () => string
}

export function compactLocation(location: string): string {
  const normalized = (location || '').replace(/\\/g, '/')
  const trailing = normalized.endsWith('/') ? '/' : ''
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length <= 4) return normalized || '—'
  if (!parts.length) return location || '—'
  const modelIdx = parts.lastIndexOf('models')
  if (modelIdx >= 0) {
    const tail = parts.slice(modelIdx + 1)
    return tail.length ? `…/models/${tail.join('/')}/` : '…/models/'
  }
  if (parts.length <= 3) return normalized
  return `…/${parts.slice(-3).join('/')}${trailing}`
}

export function validateTriggerWords(
  input: string[],
  messages: TriggerValidationMessages = {},
): { words: string[]; error: string } {
  const words = input.map((raw) => String(raw || '').trim().replace(/\s*\n+\s*/g, ' '))
  const emptyIndex = words.findIndex((word) => !word)
  if (emptyIndex >= 0) {
    const position = emptyIndex + 1
    return {
      words: [],
      error:
        messages.empty?.(position) ||
        `Trigger phrase #${position} is empty. Remove the chip or enter text.`,
    }
  }
  const seen = new Set<string>()
  for (const word of words) {
    if (seen.has(word)) {
      return {
        words: [],
        error:
          messages.duplicate?.(word) ||
          `Duplicate trigger phrase: "${word}".`,
      }
    }
    seen.add(word)
  }
  if (words.length > MAX_TRIGGER_PHRASES) {
    return {
      words: [],
      error:
        messages.tooMany?.(MAX_TRIGGER_PHRASES) ||
        `Keep trigger words to ${MAX_TRIGGER_PHRASES} phrases or fewer.`,
    }
  }
  const tooLong = words.find(
    (word) => word.split(/\s+/).filter(Boolean).length > MAX_TRIGGER_WORDS_PER_GROUP,
  )
  if (tooLong) {
    return {
      words: [],
      error:
        messages.tooLong?.(MAX_TRIGGER_WORDS_PER_GROUP) ||
        `Trigger phrase should not exceed ${MAX_TRIGGER_WORDS_PER_GROUP} words.`,
    }
  }
  return { words, error: '' }
}

export function usageDraftFromTips(tips: Record<string, unknown>): UsageDraftValues {
  const text = (v: unknown) => (v === undefined || v === null ? '' : String(v))
  let strengthMin = text(tips.strength_min).trim()
  let strengthMax = text(tips.strength_max).trim()
  if (!strengthMin && !strengthMax && typeof tips.strength_range === 'string' && tips.strength_range.trim()) {
    const match = USAGE_RANGE_RE.exec(tips.strength_range)
    if (match) {
      strengthMin = match[1]
      strengthMax = match[2]
    }
  }
  return {
    strength: text(tips.strength),
    clipStrength: text(tips.clip_strength ?? tips.clipStrength),
    strengthMin,
    strengthMax,
    clipSkip: text(tips.clip_skip),
  }
}

export function buildUsageTipsFromDraft(
  existing: Record<string, unknown>,
  draft: UsageDraftValues,
  messages: UsageValidationMessages = {},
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
  const numberMessage = (label: string) =>
    messages.number ? messages.number(label) : `${label} must be a number.`
  const integerMessage = (label: string) =>
    messages.integer ? messages.integer(label) : `${label} must be a whole number.`
  const numberValue = (
    raw: string,
    label: string,
  ): { value?: number; error?: string } => {
    const trimmed = raw.trim()
    if (!trimmed) return {}
    const value = Number(trimmed)
    if (!Number.isFinite(value)) return { error: numberMessage(label) }
    return { value }
  }

  const strengthLabel = messages.labels?.strength || 'Strength'
  const clipStrengthLabel = messages.labels?.clipStrength || 'Clip strength'
  const clipSkipLabel = messages.labels?.clipSkip || 'Clip skip'
  const minLabel = messages.labels?.min || 'Strength min'
  const maxLabel = messages.labels?.max || 'Strength max'

  const strength = numberValue(draft.strength, strengthLabel)
  if (strength.error) return { error: strength.error }
  const clipStrength = numberValue(draft.clipStrength, clipStrengthLabel)
  if (clipStrength.error) return { error: clipStrength.error }
  const clipSkip = numberValue(draft.clipSkip, clipSkipLabel)
  if (clipSkip.error) return { error: clipSkip.error }
  if (clipSkip.value !== undefined && !Number.isInteger(clipSkip.value)) {
    return { error: integerMessage(clipSkipLabel) }
  }
  const min = numberValue(draft.strengthMin, minLabel)
  if (min.error) return { error: min.error }
  const max = numberValue(draft.strengthMax, maxLabel)
  if (max.error) return { error: max.error }
  if (min.value !== undefined && max.value !== undefined && min.value > max.value) {
    return {
      error:
        messages.rangeOrder?.() ||
        'Strength range min must be less than or equal to max.',
    }
  }

  if (min.value !== undefined) next.strength_min = min.value
  if (max.value !== undefined) next.strength_max = max.value
  if (strength.value !== undefined) next.strength = strength.value
  if (clipStrength.value !== undefined) next.clip_strength = clipStrength.value
  if (clipSkip.value !== undefined) next.clip_skip = clipSkip.value
  // Keep an unparsable legacy strength_range string unless user supplied min/max values.
  if (
    min.value === undefined &&
    max.value === undefined &&
    typeof existing.strength_range === 'string' &&
    existing.strength_range.trim()
  ) {
    next.strength_range = existing.strength_range
  }
  return { tips: next }
}

export type InlineEditField =
  | 'model'
  | 'version'
  | 'file'
  | 'base'
  | 'tags'
  | 'triggers'
  | 'usage'
  | 'notes'
  | 'modelDescription'

/** Map legacy `pendingEditSection` hints to Overview inline editor fields (default tags). */
export function inlineFieldForEditSection(section: unknown): InlineEditField {
  const key = typeof section === 'string' ? section.trim().toLowerCase().replace(/[_\-\s]/g, '') : ''
  switch (key) {
    case 'model':
    case 'modelname':
    case 'name':
      return 'model'
    case 'version':
    case 'versionname':
      return 'version'
    case 'file':
    case 'filename':
    case 'rename':
      return 'file'
    case 'base':
    case 'basemodel':
      return 'base'
    case 'triggers':
    case 'trigger':
    case 'triggerwords':
      return 'triggers'
    case 'usage':
    case 'usagetips':
      return 'usage'
    case 'notes':
    case 'note':
      return 'notes'
    case 'modeldescription':
      return 'modelDescription'
    default:
      return 'tags'
  }
}
