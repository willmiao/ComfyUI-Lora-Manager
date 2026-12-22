import { describe, expect, it } from 'vitest'
import { NSFW_LEVELS, blurAmount, getMatureBlurThreshold, nsfwLabelKind, shouldBlurPreview } from '@/lib/nsfw'

describe('mature-content blur', () => {
  it('uses R as the default threshold and follows the configured level', () => {
    expect(getMatureBlurThreshold({})).toBe(NSFW_LEVELS.R)
    expect(getMatureBlurThreshold({ mature_blur_level: 'PG13' })).toBe(NSFW_LEVELS.PG13)
    expect(getMatureBlurThreshold({ mature_blur_level: 'xxx' })).toBe(NSFW_LEVELS.XXX)
    expect(getMatureBlurThreshold({ mature_blur_level: 'invalid' })).toBe(NSFW_LEVELS.R)
  })

  it('blurs at or above the threshold when blur is enabled', () => {
    expect(shouldBlurPreview(1, {})).toBe(false)
    expect(shouldBlurPreview(2, {})).toBe(false)
    expect(shouldBlurPreview(4, {})).toBe(true)
    expect(shouldBlurPreview(16, {})).toBe(true)
    expect(shouldBlurPreview(4, { mature_blur_level: 'PG13' })).toBe(true)
    expect(shouldBlurPreview(2, { mature_blur_level: 'PG13' })).toBe(true)
    expect(shouldBlurPreview(4, { blur_mature_content: false })).toBe(false)
    expect(shouldBlurPreview(null, {})).toBe(false)
  })

  it('does not treat show_only_sfw as a blur flag (it is a server-side list filter)', () => {
    expect(shouldBlurPreview(0, { show_only_sfw: true })).toBe(false)
    expect(shouldBlurPreview(1, { show_only_sfw: true })).toBe(false)
    expect(shouldBlurPreview(4, { show_only_sfw: true, blur_mature_content: false })).toBe(false)
  })

  it('labels levels and clamps blur amounts', () => {
    expect(nsfwLabelKind(2)).toBe('mature')
    expect(nsfwLabelKind(4)).toBe('r')
    expect(nsfwLabelKind(8)).toBe('x')
    expect(nsfwLabelKind(16)).toBe('xxx')
    expect(blurAmount({})).toBe(8)
    expect(blurAmount({ card_blur_amount: 14 })).toBe(14)
    expect(blurAmount({ card_blur_amount: 0 })).toBe(8)
  })
})
