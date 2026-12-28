import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { useVirtualRows } from '@/features/library/useVirtualRows'

function makeModel(index: number) {
  return { model_name: `M${index}`, file_name: `m${index}`, file_path: `/m/${index}.safetensors`, folder: '' }
}

function mountVirtualGrid(totalCount: number, columnCount: number) {
  let api!: ReturnType<typeof useVirtualRows>
  const Comp = defineComponent({
    setup() {
      const scrollEl = ref<HTMLElement | null>(null)
      const spacerEl = ref<HTMLElement | null>(null)
      const total = ref(totalCount)
      const columns = ref(columnCount)
      api = useVirtualRows({
        scrollEl,
        spacerEl,
        total,
        columns,
        getItemAt: (i) => (i >= 0 && i < totalCount ? makeModel(i) : undefined),
      })
      return () =>
        h('div', { ref: scrollEl, class: 'test-scroller', style: 'height:900px;overflow-y:auto' }, [
          h(
            'div',
            {
              ref: spacerEl,
              class: 'test-spacer',
              style: {
                height: `${api.spacerHeightPx.value}px`,
                position: 'relative',
                rowGap: '18px',
                columnGap: '16px',
              },
            },
            api.rows.value.map((row) =>
              h(
                'div',
                {
                  class: 'test-row',
                  key: row.rowIndex,
                  style: { position: 'absolute', transform: `translateY(${row.translateYPx}px)`, height: '372px' },
                },
                row.cells.map((c) =>
                  h('div', { class: 'test-card', 'data-testid': 'model-card', key: c.index, 'data-idx': c.index }, (c.model as { model_name?: string } | undefined)?.model_name),
                ),
              ),
            ),
          ),
        ])
    },
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(Comp)
  app.mount(host)
  return { host, app, api }
}

describe('useVirtualRows DOM windowing', () => {
  const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
  const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  const origScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('test-scroller')) return 900
        return 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('test-scroller')) {
          const spacer = this.querySelector<HTMLElement>('.test-spacer')
          return (spacer ? Number.parseFloat(spacer.style.height) || 0 : 0) + 212 // footer + bottom padding
        }
        return 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('test-card') && this.getAttribute('data-idx') === '0') return 372
        return 0
      },
    })
  })

  afterEach(() => {
    document.querySelectorAll('.test-scroller').forEach((el) => el.parentElement?.remove())
    if (origClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight)
    if (origScrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', origScrollHeight)
    if (origOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight)
  })

  it('is exact 1:1 pixel scrolling in native mode (50k items)', async () => {
    const { host, app, api } = mountVirtualGrid(50_000, 5)
    try {
      await nextTick()
      await nextTick()
      const scroller = host.querySelector<HTMLElement>('.test-scroller')!
      expect(api.spacerHeightPx.value).toBeLessThan(16_000_000)
      expect(host.querySelectorAll('.test-card').length).toBeLessThan(120)

      scroller.scrollTop = 1200
      scroller.dispatchEvent(new Event('scroll'))
      await nextTick()
      expect(api.logicalOffsetPx.value).toBe(1200)
    } finally {
      app.unmount()
      host.remove()
    }
  })

  it('keeps DOM bounded at 200k in 2 cols, reaches exact last item, and never shifts visible rows on screen', async () => {
    const { host, app, api } = mountVirtualGrid(200_000, 2)
    try {
      await nextTick()
      await nextTick()
      const scroller = host.querySelector<HTMLElement>('.test-scroller')!
      const spacerPx = api.spacerHeightPx.value
      expect(spacerPx).toBeLessThan(16_000_001)
      expect(host.querySelectorAll('.test-card').length).toBeLessThan(100)

      // Random jump via composable scrollToIndex -> only window rows render
      api.scrollToIndex(100_000)
      await nextTick()
      let indices = [...host.querySelectorAll('.test-card')].map((el) => Number(el.getAttribute('data-idx')))
      expect(Math.min(...indices)).toBeLessThanOrEqual(100_000)
      expect(Math.max(...indices)).toBeGreaterThanOrEqual(100_000)

      // Scroll to absolute bottom of container (including footer + bottom padding below spacer)
      const maxDom = scroller.scrollHeight - scroller.clientHeight
      scroller.scrollTop = maxDom
      scroller.dispatchEvent(new Event('scroll'))
      await nextTick()
      indices = [...host.querySelectorAll('.test-card')].map((el) => Number(el.getAttribute('data-idx')))
      expect(Math.max(...indices)).toBe(199_999)
      expect(api.windowRange.value.end).toBe(200_000)
      expect(host.querySelectorAll('.test-card').length).toBeLessThan(100)
      // Last rendered row must sit inside the spacer's own bottom bound (never overlap footer below spacer)
      const rowEls = [...host.querySelectorAll<HTMLElement>('.test-row')]
      const lastRow = rowEls[rowEls.length - 1]!
      const ty = Number(/translateY\(([-\d.]+)px\)/.exec(lastRow.style.transform)?.[1])
      expect(ty + api.cardHeightPx.value).toBeLessThanOrEqual(api.spacerHeightPx.value)

      // For all visible rows, DOM screen position must equal exact logical offset (1:1 row pitch on screen)
      const dom = scroller.scrollTop
      const logical = api.logicalOffsetPx.value
      const pitch = api.rowPitchPx.value
      const visibleIdxs = [...host.querySelectorAll<HTMLElement>('.test-row')].map((el) => {
        const card = el.querySelector<HTMLElement>('.test-card')!
        return { firstIdx: Number(card.getAttribute('data-idx')), transform: el.style.transform }
      })
      for (const v of visibleIdxs) {
        const rowIdx = Math.floor(v.firstIdx / 2)
        const m = /translateY\(([-\d.]+)px\)/.exec(v.transform)
        const ty = m ? Number(m[1]) : NaN
        expect(ty - dom).toBeCloseTo(rowIdx * pitch - logical, 1)
      }
    } finally {
      app.unmount()
      host.remove()
    }
  })

  it('resolves off-screen card rectangles in scroll-content coordinates', async () => {
    const { host, app, api } = mountVirtualGrid(60, 5)
    try {
      await nextTick()
      await nextTick()
      const scroller = host.querySelector<HTMLElement>('.test-scroller')!
      const spacer = host.querySelector<HTMLElement>('.test-spacer')!
      const rect = (left: number, top: number, width: number, height: number) =>
        ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
      scroller.getBoundingClientRect = () => rect(0, 0, 516, 900)
      spacer.getBoundingClientRect = () => rect(40, 120, 516, Number.parseFloat(spacer.style.height) || 0)
      Object.defineProperty(spacer, 'clientWidth', { configurable: true, value: 516 })

      const resolve = api.createItemRectResolver()
      expect(resolve).toBeTypeOf('function')
      const pitch = api.rowPitchPx.value
      const gap = 16
      const cardWidth = (516 - 4 * gap) / 5
      // Index 55 is row 11 (far outside the rendered window for this viewport).
      const box = resolve!(55)!
      expect(box.left).toBeCloseTo(40, 1)
      expect(box.top).toBeCloseTo(120 + 11 * pitch, 1)
      expect(box.width).toBeCloseTo(cardWidth, 1)
      expect(box.height).toBeCloseTo(api.cardHeightPx.value, 1)
      expect(resolve!(56)!.left).toBeCloseTo(40 + cardWidth + gap, 1)
      expect(resolve!(-1)).toBeNull()
      expect(resolve!(60)).toBeNull()
    } finally {
      app.unmount()
      host.remove()
    }
  })
})
