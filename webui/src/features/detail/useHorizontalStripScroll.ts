import { ref, watch, type Ref } from 'vue'

const EDGE_EPSILON_PX = 1
const LINE_HEIGHT_PX = 24

function wheelDeltaPx(event: WheelEvent, clientWidth: number): number {
  if (event.deltaMode === 1) return event.deltaY * LINE_HEIGHT_PX
  if (event.deltaMode === 2) return event.deltaY * Math.max(clientWidth, 1)
  return event.deltaY
}

/**
 * Converts a vertical mouse-wheel tick into horizontal movement on a strip.
 * Only consumes the event when the strip can scroll further in that direction,
 * leaving native horizontal deltas, pinch-zoom, and boundary scroll-chaining intact.
 */
export function handleHorizontalStripWheel(event: WheelEvent): boolean {
  const el = event.currentTarget as HTMLElement | null
  if (!el || event.ctrlKey || event.metaKey) return false
  if (event.deltaY === 0 || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return false

  const delta = wheelDeltaPx(event, el.clientWidth)
  const max = Math.max(0, el.scrollWidth - el.clientWidth)
  if (max <= EDGE_EPSILON_PX) return false
  if (delta < 0 && el.scrollLeft <= EDGE_EPSILON_PX) return false
  if (delta > 0 && el.scrollLeft >= max - EDGE_EPSILON_PX) return false

  event.preventDefault()
  el.scrollLeft += delta
  return true
}

/**
 * Tracks whether a horizontal strip is scrolled away from either edge so CSS
 * masks can hint at hidden content without showing a layout-shifting scrollbar.
 */
export function useHorizontalStripScroll(containerRef: Ref<HTMLElement | null>) {
  const canScrollLeft = ref(false)
  const canScrollRight = ref(false)

  function updateOverflowState(): void {
    const el = containerRef.value
    if (!el) {
      canScrollLeft.value = false
      canScrollRight.value = false
      return
    }
    const max = Math.max(0, el.scrollWidth - el.clientWidth)
    const overflowed = max > EDGE_EPSILON_PX
    canScrollLeft.value = overflowed && el.scrollLeft > EDGE_EPSILON_PX
    canScrollRight.value = overflowed && el.scrollLeft < max - EDGE_EPSILON_PX
  }

  watch(
    containerRef,
    (el, _prev, onCleanup) => {
      if (!el) {
        updateOverflowState()
        return
      }

      const onWheel = (event: WheelEvent) => handleHorizontalStripWheel(event)
      const onScroll = () => updateOverflowState()
      el.addEventListener('wheel', onWheel, { passive: false })
      el.addEventListener('scroll', onScroll, { passive: true })

      const resizeObserver =
        typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateOverflowState) : null
      const observeSizes = () => {
        if (!resizeObserver) return
        resizeObserver.disconnect()
        resizeObserver.observe(el)
        for (const child of Array.from(el.children)) resizeObserver.observe(child)
      }
      observeSizes()

      const mutationObserver =
        typeof MutationObserver !== 'undefined'
          ? new MutationObserver(() => {
              observeSizes()
              updateOverflowState()
            })
          : null
      mutationObserver?.observe(el, { childList: true, subtree: true, characterData: true })

      updateOverflowState()

      onCleanup(() => {
        el.removeEventListener('wheel', onWheel)
        el.removeEventListener('scroll', onScroll)
        resizeObserver?.disconnect()
        mutationObserver?.disconnect()
      })
    },
    { immediate: true, flush: 'post' },
  )

  return { canScrollLeft, canScrollRight }
}
