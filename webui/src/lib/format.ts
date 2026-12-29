import { i18nState, t } from '@/i18n'

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return '—'
  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < SIZE_UNITS.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  const maximumFractionDigits = value >= 100 ? 0 : 1
  const formatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits,
    minimumFractionDigits: unitIndex === 0 ? 0 : value < 10 ? 1 : 0,
  }).format(value)
  return `${formatted} ${SIZE_UNITS[unitIndex]}`
}

export function formatCount(value: number | null | undefined, locale = 'en-US'): string {
  const numeric = Number(value) || 0
  try {
    return new Intl.NumberFormat(locale).format(numeric)
  } catch {
    return new Intl.NumberFormat('en-US').format(numeric)
  }
}

/** Magnitude from which dense badge/chip counts start using compact notation. */
export const COUNT_COMPACT_FROM = 10_000

/**
 * Compact count for dense rows, badges and filter chips (classic formatters.js parity).
 * Exact grouped number below `compactFrom`; above it uses locale-aware compact notation
 * with 3 significant digits, only when it is genuinely shorter and not a rounded plain
 * integer (avoids locales like German reading a rounded value as exact).
 */
export function formatCompactCount(
  value: number | null | undefined,
  locale = 'en-US',
  compactFrom = COUNT_COMPACT_FROM,
): string {
  const numeric = Number(value) || 0
  const exact = formatCount(numeric, locale)
  if (numeric < compactFrom) return exact
  try {
    const compact = new Intl.NumberFormat(locale, {
      notation: 'compact',
      maximumSignificantDigits: 3,
    }).format(numeric)
    const roundedPlain = new Intl.NumberFormat(locale).format(Number(numeric.toPrecision(3)))
    return compact !== roundedPlain && compact.length < exact.length ? compact : exact
  } catch {
    return exact
  }
}

/** Hover/aria text pairing the label with the exact locale-grouped count. */
export function formatCountTitle(
  name: string,
  value: number | null | undefined,
  locale = 'en-US',
): string {
  const exact = formatCount(value, locale)
  return t('header.filter.countTitle', { name, count: exact })
}

export function formatDate(timestamp: number | null | undefined): string {
  if (!timestamp || !Number.isFinite(timestamp)) return ''
  const date = new Date(timestamp * 1000)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(i18nState.locale, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function clampText(value: string, max = 120): string {
  if (value.length <= max) return value
  return `${value.slice(0, max - 1).trimEnd()}…`
}

/** Format an ISO-8601 CivitAI timestamp as a short date in the active UI locale (e.g. "Nov 10, 2026"). */
export function formatIsoDate(value: string | null | undefined): string {
  if (!value || typeof value !== 'string') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(i18nState.locale, { year: 'numeric', month: 'short', day: 'numeric' })
}
