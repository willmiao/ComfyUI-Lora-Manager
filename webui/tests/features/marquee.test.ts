import { describe, expect, it } from 'vitest'
import {
  isTinyMarquee,
  marqueeIntersectsBox,
  marqueeScrollVelocity,
  normalizeMarqueeRect,
  shouldBeginMarquee,
} from '@/features/library/marquee'

describe('marquee geometry helpers', () => {
  it('normalizes any drag direction', () => {
    expect(normalizeMarqueeRect(100, 80, 20, 10)).toEqual({ left: 20, top: 10, right: 100, bottom: 80, width: 80, height: 70 })
  })

  it('requires >=100ms hold and >=5px travel to start', () => {
    expect(shouldBeginMarquee(120, 6)).toBe(true)
    expect(shouldBeginMarquee(50, 20)).toBe(false)
    expect(shouldBeginMarquee(150, 3)).toBe(false)
  })

  it('detects tiny boxes and rectangle overlaps', () => {
    expect(isTinyMarquee({ width: 5, height: 5 })).toBe(true)
    expect(isTinyMarquee({ width: 30, height: 5 })).toBe(false)
    const box = { left: 0, top: 0, right: 50, bottom: 50 }
    expect(marqueeIntersectsBox({ left: 40, top: 40, right: 80, bottom: 80 }, box)).toBe(true)
    expect(marqueeIntersectsBox({ left: 60, top: 60, right: 80, bottom: 80 }, box)).toBe(false)
  })

  it('computes edge auto-scroll velocity', () => {
    expect(marqueeScrollVelocity(105, 100, 600)).toBe(-16)
    expect(marqueeScrollVelocity(595, 100, 600)).toBe(16)
    expect(marqueeScrollVelocity(300, 100, 600)).toBe(0)
  })
})
