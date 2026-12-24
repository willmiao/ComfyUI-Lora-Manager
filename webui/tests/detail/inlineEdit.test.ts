import { describe, expect, it } from 'vitest'
import {
  buildUsageTipsFromDraft,
  compactLocation,
  usageDraftFromTips,
  validateTriggerWords,
} from '@/features/detail/inlineEdit'
import { MAX_TRIGGER_PHRASES, stripModelExtension, USAGE_RANGE_RE, validateFileStem } from '@/features/detail/inlineEdit'

describe('Overview inline editing helpers', () => {
  it('compacts long model paths from the models segment and leaves short paths alone', () => {
    expect(compactLocation('/models/loras/Flux.1 D/style/')).toBe('/models/loras/Flux.1 D/style/')
    expect(compactLocation('/home/u/models/loras/Pony/style/')).toBe('…/models/loras/Pony/style/')
  })

  it('keeps commas inside phrases but rejects duplicates and empty chips explicitly', () => {
    expect(validateTriggerWords(['rim lighting, neon glow', 'rim lighting, neon glow', 'two'])).toEqual({
      words: [],
      error: 'Duplicate trigger phrase: "rim lighting, neon glow".',
    })
    expect(validateTriggerWords(['rim lighting, neon glow', 'two']).words).toEqual(['rim lighting, neon glow', 'two'])
    expect(validateTriggerWords(['ok', '   '], { empty: (index) => `empty-${index}` }).error).toBe('empty-2')
    const tooMany = validateTriggerWords(
      Array.from({ length: MAX_TRIGGER_PHRASES + 1 }, (_, i) => `t${i}`),
      { tooMany: (max) => `localized max ${max}` },
    )
    expect(tooMany.error).toBe(`localized max ${MAX_TRIGGER_PHRASES}`)
  })

  it('limits trigger groups by 500 whitespace tokens rather than 500 characters', () => {
    const longSingleToken = 'a'.repeat(650)
    expect(validateTriggerWords([longSingleToken]).error).toBe('')
    const tooManyTokens = Array.from({ length: 501 }, () => 'x').join(' ')
    expect(validateTriggerWords([tooManyTokens], { tooLong: (max) => `max ${max} words` }).error).toBe('max 500 words')
  })

  it('round-trips Usage Tips min/max range values and keeps custom non-preset keys', () => {
    const draft = usageDraftFromTips({ strength: 0.8, strength_min: 0.6, strength_max: 0.9, custom: 'keep' })
    expect(draft.strengthMin).toBe('0.6')
    expect(draft.strengthMax).toBe('0.9')
    expect(
      buildUsageTipsFromDraft(
        { custom: 'keep' },
        { ...draft, strength: '0.7', strengthMin: '0.5', strengthMax: '0.85' },
      ),
    ).toEqual({
      tips: { custom: 'keep', strength_min: 0.5, strength_max: 0.85, strength: 0.7 },
    })
    expect(buildUsageTipsFromDraft({}, { ...draft, strength: 'bad' }).error).toContain('number')
  })

  it('preserves half-open strength ranges when editing an unrelated field', () => {
    const minOnly = usageDraftFromTips({ strength: 0.8, strength_min: 0.6, custom: 1 })
    expect(minOnly.strengthMin).toBe('0.6')
    expect(minOnly.strengthMax).toBe('')
    expect(buildUsageTipsFromDraft({ strength_min: 0.6, custom: 1 }, { ...minOnly, strength: '0.75' })).toEqual({
      tips: { custom: 1, strength_min: 0.6, strength: 0.75 },
    })

    const maxOnly = usageDraftFromTips({ strength_max: 1.2 })
    expect(buildUsageTipsFromDraft({ strength_max: 1.2 }, { ...maxOnly, clipSkip: '2' })).toEqual({
      tips: { strength_max: 1.2, clip_skip: 2 },
    })
  })

  it('converts legacy string strength_range and validates integer clipSkip and range order', () => {
    const legacy = usageDraftFromTips({ strength_range: '0.6 - 0.9' })
    expect(legacy.strengthMin).toBe('0.6')
    expect(legacy.strengthMax).toBe('0.9')
    expect(buildUsageTipsFromDraft({ strength_range: '0.6-0.9' }, legacy).tips).toEqual({
      strength_min: 0.6,
      strength_max: 0.9,
    })

    expect(
      buildUsageTipsFromDraft({}, { ...usageDraftFromTips({}), clipSkip: '1.5' }, {
        integer: (label) => `${label} integer required`,
      }).error,
    ).toBe('Clip skip integer required')
    expect(
      buildUsageTipsFromDraft({}, { ...usageDraftFromTips({}), strengthMin: '1.1', strengthMax: '0.8' }, {
        rangeOrder: () => 'min exceeds max',
      }).error,
    ).toBe('min exceeds max')
  })
})

describe('shared field validators folded from removed modal helper module', () => {
  it('validates usage ranges with tilde, dashes and decimals', () => {
    expect(USAGE_RANGE_RE.test('0.6-1.0')).toBe(true)
    expect(USAGE_RANGE_RE.test('0.6 ~ 1.0')).toBe(true)
    expect(USAGE_RANGE_RE.test('.5—1.2')).toBe(true)
    expect(USAGE_RANGE_RE.test('abc')).toBe(false)
  })

  it('strips model extensions and validates file stems', () => {
    expect(stripModelExtension('foo.safetensors')).toBe('foo')
    expect(stripModelExtension('foo.ckpt')).toBe('foo')
    expect(validateFileStem('good-name_1')).toBe('')
    expect(validateFileStem('')).toBeTruthy()
    expect(validateFileStem('../bad')).toBeTruthy()
  })
})
