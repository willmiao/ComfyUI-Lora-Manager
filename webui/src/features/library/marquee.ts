export interface MarqueeRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export function normalizeMarqueeRect(x0: number, y0: number, x1: number, y1: number): MarqueeRect {
  const left = Math.min(x0, x1)
  const right = Math.max(x0, x1)
  const top = Math.min(y0, y1)
  const bottom = Math.max(y0, y1)
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

/** Classic guard: marquee begins only after >=100ms hold AND >=5px pointer travel. */
export function shouldBeginMarquee(holdMs: number, distancePx: number): boolean {
  return holdMs >= 100 && distancePx >= 5
}

/** Sub-10px boxes are treated as click jitter, not a real marquee. */
export function isTinyMarquee(rect: Pick<MarqueeRect, 'width' | 'height'>): boolean {
  return Math.max(rect.width, rect.height) < 10
}

export function marqueeIntersectsBox(
  marquee: Pick<MarqueeRect, 'left' | 'top' | 'right' | 'bottom'>,
  box: Pick<MarqueeRect, 'left' | 'top' | 'right' | 'bottom'>,
): boolean {
  return (
    marquee.left < box.right &&
    marquee.right > box.left &&
    marquee.top < box.bottom &&
    marquee.bottom > box.top
  )
}

/** Auto-scroll speed (px/frame) when pointer is within 30px of top/bottom edge. */
export function marqueeScrollVelocity(
  clientY: number,
  containerTop: number,
  containerBottom: number,
  edgeZone = 30,
): number {
  if (clientY < containerTop + edgeZone && clientY >= containerTop - edgeZone) return -16
  if (clientY > containerBottom - edgeZone && clientY <= containerBottom + edgeZone) return 16
  return 0
}
