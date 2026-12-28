import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, withDirectives, type App } from 'vue'
import { useVirtualMasonry } from '@/features/library/useVirtualMasonry'
import type { LoraModel } from '@/api/types'

class IdleResizeObserver implements ResizeObserver {
  static instances: IdleResizeObserver[] = []
  observed = new Set<Element>()
  constructor(private cb: ResizeObserverCallback) {
    IdleResizeObserver.instances.push(this)
  }
  observe(el: Element) { this.observed.add(el) }
  unobserve(el: Element) { this.observed.delete(el) }
  disconnect() { this.observed.clear() }
  trigger() { this.cb([], this) }
}

function makeModels(paths: string[]): LoraModel[] {
  return paths.map((file_path) => ({
    file_path,
    file_name: file_path.split('/').pop() || '',
    model_name: file_path,
    width: 480,
    height: 270,
  } as LoraModel))
}

async function flushLayout() {
  for (let i = 0; i < 6; i++) await nextTick()
}

describe('useVirtualMasonry', () => {
  const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
  const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
  const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  const origRO = globalThis.ResizeObserver
  let apps: App[] = []

  beforeEach(() => {
    IdleResizeObserver.instances = []
    globalThis.ResizeObserver = IdleResizeObserver
    // Real chrome of ModelCard in masonry is ~27px, far below initial 108 estimate.
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('masonry-cell')) return 180
        return 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.dataset.masonrySection === 'true') return 1200
        return origClientWidth?.get?.call(this) ?? 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.dataset.masonryScroll === 'true') return 900
        return origClientHeight?.get?.call(this) ?? 0
      },
    })
  })

  afterEach(() => {
    for (const app of apps) app.unmount()
    apps = []
    globalThis.ResizeObserver = origRO
    if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth)
    if (origClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight)
    if (origOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight)
  })

  function mountMasonry(initialPaths: string[]) {
    const items = ref<LoraModel[]>(makeModels(initialPaths))
    const enabled = ref(true)
    let api!: ReturnType<typeof useVirtualMasonry>
    const Comp = defineComponent({
      setup() {
        const scrollEl = ref<HTMLElement | null>(null)
        const containerEl = ref<HTMLElement | null>(null)
        api = useVirtualMasonry({
          enabled,
          scrollEl,
          containerEl,
          items,
          columnsForWidth: () => 4,
          gapPx: 14,
        })
        return () =>
          h(
            'div',
            { ref: scrollEl, 'data-masonry-scroll': 'true' },
            [
              h(
                'div',
                {
                  ref: containerEl,
                  'data-masonry-section': 'true',
                  style: { position: 'relative', height: `${api.spacerHeightPx.value}px` },
                },
                api.visibleItems.value.map((entry) =>
                  withDirectives(
                    h('div', {
                      key: entry.key,
                      class: 'masonry-cell',
                      style: { position: 'absolute', transform: `translate3d(${entry.leftPx}px, ${entry.topPx}px, 0)` },
                    }),
                    [[api.vMasonryMeasure, entry.index]],
                  ),
                ),
              ),
            ],
          )
      },
    })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(Comp)
    app.mount(host)
    apps.push(app)
    return { items, enabled, api: () => api }
  }

  it('remeasures mounted cards after reset without relying on ResizeObserver re-firing', async () => {
    const rootPaths = Array.from({ length: 12 }, (_, i) => `/r/${i}.webp`)
    const subPaths = rootPaths.slice(2, 7).map((p) => p.replace('/r/', '/alpha/'))
    const { items, api } = mountMasonry(rootPaths)
    await flushLayout()

    // Card width = (1200 - 42) / 4 = 289.5 -> coverH = 162.28. Real card height
    // is 180. All 4 lanes of 3 cards should be packed at 180 + 14 = 194 pitch.
    for (const idx of [4, 5, 6, 7]) {
      const entry = api().visibleItems.value.find((e) => e.index === idx)!
      expect(entry.topPx).toBeCloseTo(194, 1)
    }

    // Switch to subfolder items, then back to root (same :key and DOM size on
    // the overlapping cards, so ResizeObserver would never re-fire).
    items.value = makeModels(subPaths)
    await flushLayout()
    api().reset()
    await flushLayout()

    items.value = makeModels(rootPaths)
    api().reset()
    await flushLayout()

    // No phantom ~81px gap from stale estimates: every visible item's wrapper
    // size in layout matches the real DOM height of 180.
    const entries = api().visibleItems.value
    expect(entries.length).toBe(12)
    const byCol = new Map<number, typeof entries>()
    for (const e of entries) {
      const list = byCol.get(e.col) || []
      list.push(e)
      byCol.set(e.col, list)
    }
    for (const lane of byCol.values()) {
      lane.sort((a, b) => a.topPx - b.topPx)
      for (let i = 1; i < lane.length; i++) {
        expect(lane[i]!.topPx - lane[i - 1]!.topPx).toBeCloseTo(194, 1)
      }
    }
  })

  it('keeps entry keys aligned with item file_path after in-place moves', async () => {
    const rootPaths = Array.from({ length: 12 }, (_, i) => `/r/${i}.webp`)
    const { items, api } = mountMasonry(rootPaths)
    await flushLayout()

    // In-place file_path rewrite with unchanged first item and length.
    items.value = makeModels(rootPaths.map((p, i) => (i >= 2 && i <= 6 ? p.replace('/r/', '/alpha/') : p)))
    await flushLayout()

    for (const entry of api().visibleItems.value) {
      expect(entry.key).toBe(items.value[entry.index]!.file_path)
    }
  })

  it('resolves loaded masonry item rectangles in scroll-content coordinates', async () => {
    const rootPaths = Array.from({ length: 12 }, (_, i) => `/r/${i}.webp`)
    const { api } = mountMasonry(rootPaths)
    await flushLayout()

    const scroller = document.body.querySelector<HTMLElement>('[data-masonry-scroll="true"]')!
    const container = document.body.querySelector<HTMLElement>('[data-masonry-section="true"]')!
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
    scroller.getBoundingClientRect = () => rect(0, 0, 1200, 900)
    container.getBoundingClientRect = () => rect(20, 100, 1200, Number.parseFloat(container.style.height) || 0)

    const resolve = api().createItemRectResolver()
    expect(resolve).toBeTypeOf('function')
    const entry = api().visibleItems.value.find((e) => e.index === 4)!
    const box = resolve!(4)!
    expect(box.left).toBeCloseTo(20 + entry.leftPx, 1)
    expect(box.top).toBeCloseTo(100 + entry.topPx, 1)
    expect(box.width).toBeCloseTo(entry.widthPx, 1)
    expect(box.height).toBeCloseTo(180, 1)
    expect(resolve!(99)).toBeNull()
  })
})
