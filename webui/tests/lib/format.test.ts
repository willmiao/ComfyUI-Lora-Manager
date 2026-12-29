import { beforeEach, describe, expect, it } from 'vitest'
import { formatCompactCount, formatCount, formatCountTitle, formatDate, formatIsoDate } from '@/lib/format'
import { setI18nMessagesForTests } from '@/i18n'

beforeEach(() => {
  setI18nMessagesForTests('en', {
    header: { filter: { countTitle: '{name} — {count} models' } },
  })
})

describe('formatCompactCount / formatCountTitle (classic parity)', () => {
  it('keeps exact locale-grouped numbers below 10,000 and compacts at/above threshold', () => {
    expect(formatCompactCount(0, 'en-US')).toBe('0')
    expect(formatCompactCount(9999, 'en-US')).toBe('9,999')
    expect(formatCompactCount(10_000, 'en-US')).toBe('10K')
    expect(formatCompactCount(19_876, 'en-US')).toBe('19.9K')
    expect(formatCompactCount(199_876, 'en-US')).toBe('200K')
    expect(formatCompactCount(2_345_678, 'en-US')).toBe('2.35M')
  })

  it('uses locale compact units for CJK and falls back to exact for non-abbreviating German', () => {
    expect(formatCompactCount(20_000, 'zh-CN')).toBe('2万')
    expect(formatCompactCount(200_000, 'zh-CN')).toBe('20万')
    expect(formatCompactCount(18_475, 'de-DE')).toBe('18.475')
  })

  it('formatCount stays exact while formatCountTitle includes exact formatted value', () => {
    expect(formatCount(199_876, 'en-US')).toBe('199,876')
    expect(formatCountTitle('Anima/anime', 199_876, 'en-US')).toBe('Anima/anime — 199,876 models')
  })
})

describe('date formatting follows the active UI locale', () => {
  it('formats both unix timestamps and ISO strings with i18nState.locale rather than OS locale', () => {
    setI18nMessagesForTests('en', {})
    expect(formatIsoDate('2025-03-04T12:00:00.000Z')).toContain('Mar')
    expect(formatDate(Math.floor(Date.parse('2025-03-04T12:00:00.000Z') / 1000))).toContain('Mar')

    setI18nMessagesForTests('zh-CN', {})
    expect(formatIsoDate('2025-03-04T12:00:00.000Z')).toContain('3月')
    expect(formatDate(Math.floor(Date.parse('2025-03-04T12:00:00.000Z') / 1000))).toContain('3月')
  })
})
