import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { LoraModel } from '@/api/types'
import type { MarqueeRect } from './marquee'
import { computeSpacerMetrics, domFromLogical, logicalFromDom, visibleRowWindow } from './virtualWindow'

export interface VirtualGridCell<T = LoraModel> {
  index: number
  model: T | undefined
}

export interface VirtualGridRow<T = LoraModel> {
  rowIndex: number
  cells: Array<VirtualGridCell<T>>
  translateYPx: number
}

export interface UseVirtualRowsOptions<T = LoraModel> {
  scrollEl: Ref<HTMLElement | null>
  spacerEl: Ref<HTMLElement | null>
  total: Ref<number>
  columns: Ref<number>
  getItemAt: (index: number) => T | undefined
  /** When false, skip window emission and return zero rendered rows. */
  enabled?: Ref<boolean>
  overscanRows?: number
  initialPitchPx?: number
}

/**
 * Stateless row-windowed virtual grid for fixed-height cards inside `scrollEl`.
 * Maps DOM scrollTop to logical offset (1:1 below MAX_SPACER_PX, proportional
 * above it so 200k items in 2 columns stay below browser height limits), renders
 * only visible rows + overscan with exact 1:1 on-screen row pitch, and exposes
 * `windowRange` so the data layer only keeps nearby pages loaded.
 */
export function useVirtualRows<T = LoraModel>(options: UseVirtualRowsOptions<T>) {
  const overscan = options.overscanRows ?? 5
  const rowPitchPx = ref(options.initialPitchPx ?? 390)
  const rowGapPx = ref(18)
  const columnGapPx = ref(16)
  const viewportHeightPx = ref(1200)
  const domScrollPx = ref(0)
  const windowRange = ref<{ start: number; end: number }>({ start: 0, end: 60 })

  const columnsCount = computed(() => Math.max(1, options.columns.value || 5))

  const totalRows = computed(() => {
    const total = options.total.value
    if (total > 0) return Math.max(1, Math.ceil(total / columnsCount.value))
    return Math.max(6, Math.ceil(windowRange.value.end / columnsCount.value))
  })

  // Actual scroll range of the outer scroll element includes any trailing footer
  // below the spacer, so derive maxDomScrollPx from the real element when mounted.
  const domMaxScrollPx = ref(0)
  const spacerMetrics = computed(() => {
    const base = computeSpacerMetrics(totalRows.value, rowPitchPx.value, viewportHeightPx.value)
    const maxDom = domMaxScrollPx.value > 0 ? domMaxScrollPx.value : base.maxDomScrollPx
    // The outer scroll element also contains trailing space below the spacer
    // (footer + bottom padding). Map the full DOM range so that at maximum scroll
    // the last row lands exactly at spacerH - pitch inside the spacer AND right
    // above that trailing region on screen (algebraic offset T cancels).
    const spacerInnerMaxDom = Math.max(0, base.spacerHeightPx - viewportHeightPx.value)
    const trailingPx = Math.max(0, maxDom - spacerInnerMaxDom)
    return {
      ...base,
      maxDomScrollPx: maxDom,
      maxLogicalOffsetPx: base.maxLogicalOffsetPx + trailingPx,
    }
  })

  const spacerHeightPx = computed(() => Math.max(1, spacerMetrics.value.spacerHeightPx))
  const cardHeightPx = computed(() => Math.max(40, Math.round(rowPitchPx.value - rowGapPx.value)))
  const logicalOffsetPx = computed(() => logicalFromDom(domScrollPx.value, spacerMetrics.value))

  const rowWindow = computed(() =>
    visibleRowWindow(
      logicalOffsetPx.value,
      viewportHeightPx.value,
      rowPitchPx.value,
      totalRows.value,
      overscan,
    ),
  )

  const rows: ComputedRef<Array<VirtualGridRow<T>>> = computed(() => {
    if (options.enabled && !options.enabled.value) return []
    const { startRow, endRow } = rowWindow.value
    const m = spacerMetrics.value
    const cols = columnsCount.value
    const total = options.total.value
    const maxRowExcl = total > 0 ? totalRows.value : endRow
    const pitch = rowPitchPx.value
    const logical = logicalOffsetPx.value
    const dom = Math.min(Math.max(0, domScrollPx.value), m.maxDomScrollPx)
    const out: Array<VirtualGridRow<T>> = []
    for (let r = startRow; r < Math.min(endRow, maxRowExcl); r++) {
      const cells: Array<VirtualGridCell<T>> = []
      for (let c = 0; c < cols; c++) {
        const index = r * cols + c
        if (total > 0 && index >= total) continue
        cells.push({ index, model: options.getItemAt(index) })
      }
      if (!cells.length) continue
      // Screen pos = translateY - actual scrollTop; using clamped dom keeps both
      // formulas consistent even when native scrollTop sits at its boundary.
      const translateYPx = dom + r * pitch - logical
      out.push({ rowIndex: r, cells, translateYPx })
    }
    return out
  })

  watch(
    rowWindow,
    (w) => {
      if (options.enabled && !options.enabled.value) return
      const cols = columnsCount.value
      const start = Math.max(0, w.startRow * cols)
      const rawEnd = w.endRow * cols
      const end = options.total.value > 0 ? Math.min(options.total.value, rawEnd) : rawEnd
      const prev = windowRange.value
      const nextEnd = Math.max(start + 1, end)
      if (prev.start !== start || prev.end !== nextEnd) {
        windowRange.value = { start, end: nextEnd }
      }
    },
    { immediate: true },
  )

  function measureLayout() {
    syncFirstCardObservation()
    const scroll = options.scrollEl.value
    const vh = scroll?.clientHeight ?? 0
    viewportHeightPx.value = vh > 0 ? vh : 2400 // jsdom fallback

    const spacer = options.spacerEl.value
    if (spacer && typeof window !== 'undefined') {
      const style = window.getComputedStyle(spacer)
      const gap = Number.parseFloat(style.rowGap || '')
      if (Number.isFinite(gap) && gap >= 0) rowGapPx.value = gap
      const colGap = Number.parseFloat(style.columnGap || '')
      if (Number.isFinite(colGap) && colGap >= 0) columnGapPx.value = colGap
      const firstCard = spacer.querySelector<HTMLElement>('[data-testid="model-card"]')
      const cardH = firstCard ? (firstCard.offsetHeight || firstCard.getBoundingClientRect().height) : 0
      if (cardH > 40) {
        const nextPitch = cardH + rowGapPx.value
        if (Math.abs(nextPitch - rowPitchPx.value) >= 0.5) {
          rowPitchPx.value = nextPitch
        }
      }
    }
    // NEVER write domScrollPx here: measureLayout runs in nextTick from watchers,
    // and feeding scrollTop back into reactive position state causes a nextTick
    // microtask loop. Scroll position is owned solely by onScroll / explicit scrollTo.
    if (scroll) {
      const measuredMaxDom = scroll.scrollHeight - scroll.clientHeight
      if (measuredMaxDom > 0 && Math.abs(measuredMaxDom - domMaxScrollPx.value) >= 1) {
        domMaxScrollPx.value = measuredMaxDom
      }
    }
  }

  let resizeObserver: ResizeObserver | null = null
  let spacerMutationObserver: MutationObserver | null = null
  let observedSpacerEl: HTMLElement | null = null
  let observedFirstCard: HTMLElement | null = null
  let measureQueued = false
  function scheduleMeasure() {
    if (measureQueued) return
    measureQueued = true
    void nextTick(() => {
      measureQueued = false
      measureLayout()
    })
  }

  function syncFirstCardObservation(): boolean {
    const spacer = options.spacerEl.value
    const firstCard = spacer?.querySelector<HTMLElement>('[data-testid="model-card"]') ?? null
    if (firstCard === observedFirstCard) return false
    if (observedFirstCard) resizeObserver?.unobserve(observedFirstCard)
    observedFirstCard = firstCard
    if (observedFirstCard) resizeObserver?.observe(observedFirstCard)
    return true
  }

  function bindSpacer(spacer: HTMLElement | null): void {
    if (observedSpacerEl !== spacer) {
      spacerMutationObserver?.disconnect()
      observedSpacerEl = spacer
      if (spacer && spacerMutationObserver) {
        spacerMutationObserver.observe(spacer, { childList: true, subtree: true })
      }
    }
    syncFirstCardObservation()
    scheduleMeasure()
  }

  const onScroll = () => {
    const el = options.scrollEl.value
    if (el) {
      domScrollPx.value = el.scrollTop
      const measuredMaxDom = el.scrollHeight - el.clientHeight
      if (measuredMaxDom > 0 && Math.abs(measuredMaxDom - domMaxScrollPx.value) > 0.5) {
        domMaxScrollPx.value = measuredMaxDom
      }
    }
  }
  const onWindowResize = () => measureLayout()

  onMounted(() => {
    if (options.scrollEl.value) domScrollPx.value = options.scrollEl.value.scrollTop
    const el = options.scrollEl.value
    if (el) {
      el.addEventListener('scroll', onScroll, { passive: true })
    }
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => measureLayout())
      if (el) resizeObserver.observe(el)
    }
    if (typeof MutationObserver !== 'undefined') {
      // The grid lives behind a v-else branch and initially renders skeletons.
      // When page 1 arrives after a prefetched page already supplied `total`,
      // neither total nor columns changes as skeletons swap to real cards.
      spacerMutationObserver = new MutationObserver(() => {
        if (syncFirstCardObservation()) scheduleMeasure()
      })
    }
    measureLayout()
    bindSpacer(options.spacerEl.value)
    window.addEventListener('resize', onWindowResize, { passive: true })
    scheduleMeasure()
  })

  onBeforeUnmount(() => {
    const el = options.scrollEl.value
    if (el) el.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', onWindowResize)
    spacerMutationObserver?.disconnect()
    spacerMutationObserver = null
    observedSpacerEl = null
    observedFirstCard = null
    resizeObserver?.disconnect()
    resizeObserver = null
  })

  watch(
    () => options.spacerEl.value,
    (spacer) => {
      bindSpacer(spacer)
    },
    { flush: 'post' },
  )

  watch([columnsCount, () => options.total.value], scheduleMeasure, { flush: 'post' })

  function applyLogicalOffset(logical: number) {
    const el = options.scrollEl.value
    const targetDom = domFromLogical(logical, spacerMetrics.value)
    domScrollPx.value = targetDom
    if (el) el.scrollTop = targetDom
  }

  function scrollToIndex(index: number) {
    const cols = columnsCount.value
    const row = Math.max(0, Math.floor(index / cols))
    applyLogicalOffset(row * rowPitchPx.value)
  }

  function resetScrollToTop() {
    domScrollPx.value = 0
    const el = options.scrollEl.value
    if (el) {
      if (typeof el.scrollTo === 'function') el.scrollTo({ top: 0, behavior: 'auto' })
      el.scrollTop = 0
    }
  }

  /**
   * Snapshot the current virtual grid geometry and return a resolver that maps
   * a global item index to its rectangle in scroll-container content
   * coordinates. Used by marquee selection to include off-screen loaded cards.
   */
  function createItemRectResolver(): ((index: number) => MarqueeRect | null) | null {
    if (options.enabled && !options.enabled.value) return null
    const spacer = options.spacerEl.value
    const scroll = options.scrollEl.value
    if (!spacer || !scroll) return null
    const spacerRect = spacer.getBoundingClientRect()
    const scrollRect = scroll.getBoundingClientRect()
    const originLeft = spacerRect.left - scrollRect.left + scroll.scrollLeft
    const originTop = spacerRect.top - scrollRect.top + scroll.scrollTop
    const cols = columnsCount.value
    const gap = columnGapPx.value
    const width = spacer.clientWidth || spacerRect.width
    const cardWidth = Math.max(0, (width - (cols - 1) * gap) / cols)
    const cardHeight = cardHeightPx.value
    const m = spacerMetrics.value
    const dom = Math.min(Math.max(0, domScrollPx.value), m.maxDomScrollPx)
    const logical = logicalOffsetPx.value
    const pitch = rowPitchPx.value
    const total = options.total.value
    return (index: number) => {
      if (index < 0 || (total > 0 && index >= total)) return null
      const row = Math.floor(index / cols)
      const col = index % cols
      const left = originLeft + col * (cardWidth + gap)
      const top = originTop + dom + row * pitch - logical
      return { left, top, right: left + cardWidth, bottom: top + cardHeight, width: cardWidth, height: cardHeight }
    }
  }

  return {
    rowPitchPx,
    cardHeightPx,
    spacerHeightPx,
    logicalOffsetPx,
    rows,
    windowRange,
    measureLayout,
    scrollToIndex,
    resetScrollToTop,
    createItemRectResolver,
  }
}
