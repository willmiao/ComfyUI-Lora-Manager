import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Directive, type ComputedRef, type Ref } from 'vue'
import type { LoraModel } from '@/api/types'
import type { MarqueeRect } from './marquee'
import { IncrementalMasonryLayout, type MasonryRenderedEntry } from './virtualMasonry'

export interface VirtualMasonryItem extends MasonryRenderedEntry {
  model: LoraModel | undefined
}

export interface UseVirtualMasonryOptions {
  enabled: Ref<boolean>
  scrollEl: Ref<HTMLElement | null>
  containerEl: Ref<HTMLElement | null>
  items: Ref<LoraModel[]>
  columnsForWidth: (widthPx: number) => number
  hasNextPage?: Ref<boolean>
  isFetchingNextPage?: Ref<boolean>
  loadNextPage?: () => Promise<unknown> | unknown
  gapPx?: number
  overscanPx?: number
  initialCardWidthPx?: number
  initialChromePx?: number
}

/**
 * Virtualized masonry renderer over IncrementalMasonryLayout.
 * Keeps DOM bounded to visible + overscan cards, measures real card heights via
 * a single shared ResizeObserver, and triggers sequential page loads near the
 * bottom of the loaded prefix.
 */
export function useVirtualMasonry(options: UseVirtualMasonryOptions) {
  const gapPx = options.gapPx ?? 14
  const overscanPx = options.overscanPx ?? 1400

  const containerWidthPx = ref(0)
  const viewportHeightPx = ref(0)
  const scrollTopPx = ref(0)
  const chromeHeightPx = ref(options.initialChromePx ?? 108)
  const layoutVersion = ref(0)

  const layout = new IncrementalMasonryLayout(1, gapPx)
  let appliedColumns = 1
  let appliedCardWidth = options.initialCardWidthPx ?? 260

  const columnsCount = computed(() =>
    options.columnsForWidth(containerWidthPx.value > 0 ? containerWidthPx.value : 1200),
  )
  const effectiveCardWidthPx = computed(() => {
    const w = containerWidthPx.value > 0 ? containerWidthPx.value : 1200
    const cols = Math.max(1, columnsCount.value)
    return Math.max(80, (w - (cols - 1) * gapPx) / cols)
  })

  const spacerHeightPx = computed(() => {
    void layoutVersion.value
    return Math.max(1, layout.totalHeightPx)
  })

  const visibleItems = computed<VirtualMasonryItem[]>(() => {
    void layoutVersion.value
    if (!options.enabled.value) return []
    const cardW = effectiveCardWidthPx.value
    const entries = layout.visibleEntries(
      scrollTopPx.value,
      viewportHeightPx.value > 0 ? viewportHeightPx.value : 1200,
      overscanPx,
      cardW,
    )
    const items = options.items.value
    return entries
      .filter((e) => e.index < items.length)
      .map((e) => ({ ...e, model: items[e.index] }))
  })

  let remeasureQueued = false

  function scheduleRemeasureMounted(): void {
    if (remeasureQueued) return
    remeasureQueued = true
    void nextTick(() => {
      remeasureQueued = false
      remeasureMounted()
    })
  }

  function syncLayout(rebuildAll = false): boolean {
    const cols = columnsCount.value
    const cardW = effectiveCardWidthPx.value
    if (rebuildAll || cols !== appliedColumns || Math.abs(cardW - appliedCardWidth) >= 1) {
      appliedColumns = cols
      appliedCardWidth = cardW
      layout.setColumns(cols)
      layout.ensureLaidOut(options.items.value, cardW, chromeHeightPx.value)
      layoutVersion.value++
      scheduleRemeasureMounted()
      return true
    }
    const res = layout.ensureLaidOut(options.items.value, cardW, chromeHeightPx.value)
    if (res.appended > 0 || res.rebuilt) {
      layoutVersion.value++
      scheduleRemeasureMounted()
      return res.rebuilt
    }
    return false
  }

  function reset(): void {
    scrollTopPx.value = 0
    const el = options.scrollEl.value
    if (el) el.scrollTop = 0
    // Rebuild immediately so layout is never left empty waiting for a
    // container ResizeObserver callback. Keep sampled chromeHeightPx: it is a
    // global estimate and still closer to real card chrome than initialChromePx.
    syncLayout(true)
  }

  const elementToIndex = new WeakMap<Element, number>()
  const measuredElements = new Set<HTMLElement>()
  let itemResizeObserver: ResizeObserver | null = null
  let containerResizeObserver: ResizeObserver | null = null

  function bindMeasuredElement(el: HTMLElement, index: number): void {
    if (!(index >= 0)) return
    elementToIndex.set(el, index)
    if (!measuredElements.has(el)) {
      measuredElements.add(el)
      itemResizeObserver?.observe(el)
    }
  }

  // Custom directive (`v-masonry-measure="entry.index"`) gives exact element
  // lifecycle hooks, so unmounting an old key can never unbind a new element.
  const vMasonryMeasure: Directive<HTMLElement, number> = {
    mounted: (el, binding) => bindMeasuredElement(el, binding.value),
    updated: (el, binding) => {
      if (binding.value !== binding.oldValue) bindMeasuredElement(el, binding.value)
    },
    unmounted: (el) => {
      elementToIndex.delete(el)
      measuredElements.delete(el)
      itemResizeObserver?.unobserve(el)
    },
  }

  function measureChromeSample(el: Element, cardHeightPx: number): void {
    const modelIndex = elementToIndex.get(el)
    if (modelIndex === undefined) return
    const model = options.items.value[modelIndex]
    const cardW = el instanceof HTMLElement ? el.offsetWidth || appliedCardWidth : appliedCardWidth
    if (!(cardW > 0)) return
    const w = Number(model?.width || 4) || 4
    const h = Number(model?.height || 5) || 5
    const coverH = cardW * (h > 0 && w > 0 ? h / w : 1.25)
    const chrome = cardHeightPx - coverH
    if (chrome > 40 && chrome < 240) {
      chromeHeightPx.value = chromeHeightPx.value * 0.85 + chrome * 0.15
    }
  }

  /**
   * Re-apply real DOM heights to positions. Layout rebuilds reset sizes to
   * estimates, but already-mounted wrappers keep their size (only transform
   * changes), so ResizeObserver never re-fires for them.
   */
  function remeasureMounted(): void {
    if (!options.enabled.value) return
    let changed = false
    for (const el of measuredElements) {
      const idx = elementToIndex.get(el)
      if (idx === undefined) continue
      const h = el.offsetHeight || el.getBoundingClientRect().height
      if (!(h > 0)) continue
      if (layout.measureAt(idx, h)) changed = true
      measureChromeSample(el, h)
    }
    if (changed) layoutVersion.value++
  }

  function measureContainer(): void {
    const container = options.containerEl.value
    const scroll = options.scrollEl.value
    const nextW = container?.clientWidth || 0
    const nextVh = scroll?.clientHeight || 0
    if (nextW > 0 && Math.abs(nextW - containerWidthPx.value) >= 1) {
      containerWidthPx.value = nextW
    }
    if (nextVh > 0 && Math.abs(nextVh - viewportHeightPx.value) >= 1) {
      viewportHeightPx.value = nextVh
    }
  }

  function maybeLoadMoreNearBottom(): void {
    if (!options.enabled.value || !options.loadNextPage || !options.hasNextPage?.value || options.isFetchingNextPage?.value) {
      return
    }
    const el = options.scrollEl.value
    if (!el) return
    const scrollHeight = Math.max(el.scrollHeight, layout.totalHeightPx)
    const clientHeight = el.clientHeight || viewportHeightPx.value || 1200
    if (el.scrollTop + clientHeight >= scrollHeight - clientHeight * 1.5) {
      void options.loadNextPage()
    }
  }

  const onScroll = () => {
    if (!options.enabled.value) return
    const el = options.scrollEl.value
    if (!el) return
    scrollTopPx.value = el.scrollTop
    maybeLoadMoreNearBottom()
  }

  onMounted(() => {
    itemResizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            let changed = false
            for (const entry of entries) {
              const idx = elementToIndex.get(entry.target)
              if (idx === undefined) continue
              const h = entry.contentRect.height || (entry.target as HTMLElement).offsetHeight || 0
              if (layout.measureAt(idx, h)) changed = true
              measureChromeSample(entry.target, h)
            }
            if (changed) layoutVersion.value++
          })
        : null
    // Re-bind any directive elements mounted before observer creation.
    for (const el of measuredElements) itemResizeObserver?.observe(el)

    measureContainer()
    syncLayout(true)
    const scroll = options.scrollEl.value
    if (scroll) {
      scrollTopPx.value = scroll.scrollTop
      scroll.addEventListener('scroll', onScroll, { passive: true })
      if (typeof ResizeObserver !== 'undefined') {
        containerResizeObserver = new ResizeObserver(() => {
          measureContainer()
          syncLayout()
          nextTick(maybeLoadMoreNearBottom)
        })
        if (options.containerEl.value) containerResizeObserver.observe(options.containerEl.value)
        containerResizeObserver.observe(scroll)
      }
    }
    window.addEventListener('resize', measureContainer, { passive: true })
  })

  onBeforeUnmount(() => {
    const scroll = options.scrollEl.value
    if (scroll) scroll.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', measureContainer)
    itemResizeObserver?.disconnect()
    containerResizeObserver?.disconnect()
    itemResizeObserver = null
    containerResizeObserver = null
    measuredElements.clear()
  })

  watch(
    () => [options.containerEl.value, options.scrollEl.value] as const,
    ([container, scroll], [, prevScroll]) => {
      if (prevScroll && prevScroll !== scroll) prevScroll.removeEventListener('scroll', onScroll)
      if (scroll) {
        scroll.addEventListener('scroll', onScroll, { passive: true })
        containerResizeObserver?.observe(scroll)
      }
      if (container) containerResizeObserver?.observe(container)
      measureContainer()
      syncLayout()
    },
  )

  watch(
    () => options.items.value,
    () => {
      if (!options.enabled.value) return
      syncLayout()
      nextTick(maybeLoadMoreNearBottom)
    },
  )

  watch(columnsCount, () => {
    if (!options.enabled.value) return
    syncLayout(true)
  })

  watch(
    options.enabled,
    (on) => {
      if (on) {
        // Elements kept mounted while disabled were unobserved below; observing
        // an already-observed element is a no-op, so re-observe all of them.
        for (const el of measuredElements) itemResizeObserver?.observe(el)
        syncLayout(true)
        nextTick(() => {
          measureContainer()
          syncLayout(true)
          const el = options.scrollEl.value
          if (el) scrollTopPx.value = el.scrollTop
          remeasureMounted()
          layoutVersion.value++
          maybeLoadMoreNearBottom()
        })
      } else {
        for (const el of measuredElements) itemResizeObserver?.unobserve(el)
      }
    },
    { immediate: true },
  )

  return {
    vMasonryMeasure,
    visibleItems: visibleItems as ComputedRef<VirtualMasonryItem[]>,
    spacerHeightPx,
    containerWidthPx,
    columnsCount,
    cardWidthPx: effectiveCardWidthPx,
    reset,
    refreshLayout: () => syncLayout(),
    createItemRectResolver(): ((index: number) => MarqueeRect | null) | null {
      if (!options.enabled.value) return null
      const container = options.containerEl.value
      const scroll = options.scrollEl.value
      if (!container || !scroll) return null
      const containerRect = container.getBoundingClientRect()
      const scrollRect = scroll.getBoundingClientRect()
      const originLeft = containerRect.left - scrollRect.left + scroll.scrollLeft
      const originTop = containerRect.top - scrollRect.top + scroll.scrollTop
      const cardWidth = effectiveCardWidthPx.value
      const colStep = cardWidth + gapPx
      return (index: number) => {
        const pos = layout.positions[index]
        if (!pos) return null
        const left = originLeft + pos.col * colStep
        const top = originTop + pos.top
        return { left, top, right: left + cardWidth, bottom: top + pos.size, width: cardWidth, height: pos.size }
      }
    },
  }
}
