import { describe, expect, it } from 'vitest'
import {
  buildUsageTipsFromDraft,
  compactLocation,
  usageDraftFromTips,
  validateTriggerWords,
} from '@/features/detail/inlineEdit'
import { MAX_TRIGGER_PHRASES } from '@/features/detail/editMetadata'

describe('Overview inline editing helpers', () => {
  it('compacts long model paths from the models segment and leaves short paths alone', () => {
    expect(compactLocation('/models/loras/Flux.1 D/style/')).toBe('/models/loras/Flux.1 D/style/')
    expect(compactLocation('/home/u/models/loras/Pony/style/')).toBe('…/models/loras/Pony/style/')
  })

  it('validates chip-array trigger phrases without splitting commas inside a phrase', () => {
    expect(validateTriggerWords(['rim lighting, neon glow', 'rim lighting, neon glow', 'two'])).toEqual({
      words: ['rim lighting, neon glow', 'two'],
      error: '',
    })
    const tooMany = validateTriggerWords(Array.from({ length: MAX_TRIGGER_PHRASES + 1 }, (_, i) => `t${i}`))
    expect(tooMany.error).not.toBe('')
  })

  it('round-trips Usage Tips range values and keeps custom non-preset keys', () => {
    const draft = usageDraftFromTips({ strength: 0.8, strength_min: 0.6, strength_max: 0.9, custom: 'keep' })
    expect(draft.range).toBe('0.6-0.9')
    expect(buildUsageTipsFromDraft({ custom: 'keep' }, { ...draft, strength: '0.7', range: '0.5–0.85' })).toEqual({
      tips: { custom: 'keep', strength_min: 0.5, strength_max: 0.85, strength: 0.7 },
    })
    expect(buildUsageTipsFromDraft({}, { ...draft, strength: 'bad' }).error).toContain('number')
  })
})
