import { describe, expect, it } from 'vitest'
import {
  buildUsageTipsFromDraft,
  compactLocation,
  parseTriggerDraft,
  usageDraftFromTips,
} from '@/features/detail/inlineEdit'
import { MAX_TRIGGER_PHRASES } from '@/features/detail/editMetadata'

describe('inline field editor helpers', () => {
  it('shortens long locations while keeping the last four folders', () => {
    expect(compactLocation('/home/u/models/loras/Flux.1 D/style/')).toBe('…/models/loras/Flux.1 D/style/')
    expect(compactLocation('C:\\models\\loras\\Pony\\')).toBe('C:/models/loras/Pony/')
  })

  it('parses comma/newline triggers, dedupes and enforces phrase count limits', () => {
    expect(parseTriggerDraft('one, two\nthree, four')).toEqual({ words: ['one, two', 'three, four'], error: '' })
    expect(parseTriggerDraft('one, two')).toEqual({ words: ['one', 'two'], error: '' })
    const tooMany = parseTriggerDraft(Array.from({ length: MAX_TRIGGER_PHRASES + 1 }, (_, i) => `t${i}`).join(','))
    expect(tooMany.error).not.toBe('')
  })

  it('hydrates and serializes Usage Tips with validation while preserving custom keys', () => {
    const draft = usageDraftFromTips({ strength: 0.8, strength_min: 0.6, strength_max: 1, custom_note: 'keep me' })
    expect(draft.range).toBe('0.6-1')
    expect(buildUsageTipsFromDraft({ custom_note: 'keep me' }, { ...draft, strength: '0.7', range: '0.5-0.9' })).toEqual({
      tips: { custom_note: 'keep me', strength_min: 0.5, strength_max: 0.9, strength: 0.7 },
    })
    expect(buildUsageTipsFromDraft({}, { ...draft, range: 'bad' }).error).toContain('0.6-1.0')
  })
})
