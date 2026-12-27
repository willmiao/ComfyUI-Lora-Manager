/**
 * Column model for the library grid.
 *
 * Density drives the number of cards per row, using the viewport tiers below
 * (so the folder rail, scrollbar and `max-width` cap cannot shift a tier):
 *   default — 5 (<1760), 6 (1760–2199), 7 (>=2200)
 *   medium  — 5 (<1440), 6 (1440–1759), 7 (1760–2199), 8 (>=2200)
 *   compact — 5 (<1440), 6 (1440–1599), 7 (1600–1759), 8 (1760–2199), 9 (>=2200)
 *
 * `width` is the measured grid container width. It still bounds the result so
 * the docked Filter Inspector narrows the grid instead of crushing cards, and
 * the below-1020px base columns stay unchanged on small screens. This replaces
 * the old CSS `[data-density] .library-grid` media rules that were overridden
 * by the virtual grid's inline `grid-template-columns`.
 */
export function computeGridColumns(
  width: number,
  density: string,
  viewportWidth: number,
): number {
  if (width < 520) return 2
  if (width < 760) return 3
  if (width < 1020) return 4

  let target: number
  if (density === 'compact') {
    target =
      viewportWidth >= 2200 ? 9
      : viewportWidth >= 1760 ? 8
      : viewportWidth >= 1600 ? 7
      : viewportWidth >= 1440 ? 6
      : 5
  } else if (density === 'medium') {
    target =
      viewportWidth >= 2200 ? 8
      : viewportWidth >= 1760 ? 7
      : viewportWidth >= 1440 ? 6
      : 5
  } else {
    target = viewportWidth >= 2200 ? 7 : viewportWidth >= 1760 ? 6 : 5
  }

  const gap = 16
  const minCardWidth = density === 'compact' ? 165 : density === 'medium' ? 175 : 190
  const fit = Math.floor((width + gap) / (minCardWidth + gap))
  return Math.max(5, Math.min(target, fit))
}
