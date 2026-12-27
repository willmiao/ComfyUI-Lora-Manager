import type { AppSettings } from '@/api/types'

export const NSFW_LEVELS = {
  UNKNOWN: 0,
  PG: 1,
  PG13: 2,
  R: 4,
  X: 8,
  XXX: 16,
  BLOCKED: 32,
} as const

const VALID_MATURE_BLUR_LEVELS = ['PG13', 'R', 'X', 'XXX'] as const

export function getMatureBlurThreshold(settings?: AppSettings): number {
  const raw = settings?.mature_blur_level
  const normalized = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
  const level = (VALID_MATURE_BLUR_LEVELS as readonly string[]).includes(normalized) ? normalized : 'R'
  return NSFW_LEVELS[level as keyof typeof NSFW_LEVELS] ?? NSFW_LEVELS.R
}

export function shouldBlurPreview(level: number | null | undefined, settings?: AppSettings): boolean {
  // `show_only_sfw` is enforced server-side as a list filter, not as a blur
  // flag. Blur only follows `blur_mature_content` + the user's threshold.
  if (settings?.blur_mature_content === false) return false
  return Number(level || 0) >= getMatureBlurThreshold(settings)
}

export type NsfwLabelKey = 'mature' | 'r' | 'x' | 'xxx'

export function nsfwLabelKind(level: number | null | undefined): NsfwLabelKey {
  const value = Number(level || 0)
  if (value >= NSFW_LEVELS.XXX) return 'xxx'
  if (value >= NSFW_LEVELS.X) return 'x'
  if (value >= NSFW_LEVELS.R) return 'r'
  return 'mature'
}

export function blurAmount(settings?: AppSettings): number {
  const raw = Number(settings?.card_blur_amount)
  return Number.isFinite(raw) && raw > 0 ? raw : 8
}

import { t } from '@/i18n'

export function nsfwBadgeLabel(level: number | null | undefined): string {
  switch (nsfwLabelKind(level)) {
    case 'xxx':
      return t('modelCard.nsfw.xxxRated', {})
    case 'x':
      return t('modelCard.nsfw.xRated', {})
    case 'r':
      return t('modelCard.nsfw.rRated', {})
    default:
      return t('modelCard.nsfw.matureContent', {})
  }
}
