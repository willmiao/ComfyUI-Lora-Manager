import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, type Ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import {
  handleHorizontalStripWheel,
  useHorizontalStripScroll,
} from '@/features/detail/useHorizontalStripScroll'

function mockMetrics(el: HTMLElement, clientWidth: number, scrollWidth: number, scrollLeft = 0) {
  Object.defineProperty(el, 'clientWidth', { value: clientWidth, configurable: true })
  Object.defineProperty(el, 'scrollWidth', { value: scrollWidth, configurable: true })
  el.scrollLeft = scrollLeft
}

function wheel(el: HTMLElement, init: WheelEventInit, nativeOnly = false): WheelEvent {
  const listener = (event: WheelEvent) => handleHorizontalStripWheel(event)
  if (!nativeOnly) el.addEventListener('wheel', listener)
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(event)
  if (!nativeOnly) el.removeEventListener('wheel', listener)
  return event
}

describe('handleHorizontalStripWheel', () => {
  it('converts a downward vertical wheel into horizontal scrolling and prevents default', () => {
    const el = document.createElement('div')
    mockMetrics(el, 200, 600, 0)
    const event = wheel(el, { deltaY: 100 })
    expect(event.defaultPrevented).toBe(true)
    expect(el.scrollLeft).toBe(100)

    const up = wheel(el, { deltaY: -30 })
    expect(up.defaultPrevented).toBe(true)
    expect(el.scrollLeft).toBe(70)
  })

  it('leaves wheel events unconsumed when overflowing or at either boundary', () => {
    const el = document.createElement('div')
    mockMetrics(el, 200, 600, 0)
    expect(wheel(el, { deltaY: -100 }).defaultPrevented).toBe(false)
    expect(el.scrollLeft).toBe(0)

    mockMetrics(el, 200, 600, 380)
    expect(wheel(el, { deltaY: 10 }).defaultPrevented).toBe(true)
    // Within 1px of the right edge, treat as already at the boundary.
    mockMetrics(el, 200, 600, 399)
    expect(wheel(el, { deltaY: 50 }).defaultPrevented).toBe(false)

    mockMetrics(el, 200, 600, 400)
    expect(wheel(el, { deltaY: 100 }).defaultPrevented).toBe(false)
    expect(wheel(el, { deltaY: -100 }).defaultPrevented).toBe(true)
  })

  it('ignores non-overflowing strips, dominant deltaX, and zoom modifiers', () => {
    const narrow = document.createElement('div')
    mockMetrics(narrow, 200, 200, 0)
    expect(wheel(narrow, { deltaY: 100 }).defaultPrevented).toBe(false)

    const el = document.createElement('div')
    mockMetrics(el, 200, 600, 0)
    expect(wheel(el, { deltaX: 60, deltaY: 40 }).defaultPrevented).toBe(false)
    expect(wheel(el, { deltaX: 0, deltaY: 100, ctrlKey: true }).defaultPrevented).toBe(false)
    expect(wheel(el, { deltaX: 0, deltaY: 100, metaKey: true }).defaultPrevented).toBe(false)
  })

  it('scales Firefox line deltaMode', () => {
    const el = document.createElement('div')
    mockMetrics(el, 200, 600, 0)
    expect(wheel(el, { deltaY: 3, deltaMode: 1 }).defaultPrevented).toBe(true)
    expect(el.scrollLeft).toBe(72)
  })
})

describe('useHorizontalStripScroll', () => {
  const wrappers: VueWrapper[] = []
  afterEach(() => {
    while (wrappers.length) wrappers.pop()?.unmount()
  })

  async function mountStrip() {
    let state: ReturnType<typeof useHorizontalStripScroll> | null = null
    const Comp = defineComponent({
      setup() {
        const innerRef: Ref<HTMLElement | null> = ref(null)
        state = useHorizontalStripScroll(innerRef)
        return () => h('div', { ref: innerRef, class: 'strip' }, [h('span', { class: 'child' })])
      },
    })
    const wrapper = mount(Comp, { attachTo: document.body })
    wrappers.push(wrapper)
    const container = wrapper.find('.strip').element as HTMLElement
    return {
      wrapper,
      container,
      state: state as unknown as ReturnType<typeof useHorizontalStripScroll>,
    }
  }

  it('tracks overflow edges across scroll and cleans up on unmount', async () => {
    const { wrapper, container, state } = await mountStrip()
    await nextTick()
    mockMetrics(container, 200, 600, 0)
    container.dispatchEvent(new Event('scroll'))
    expect(state.canScrollLeft.value).toBe(false)
    expect(state.canScrollRight.value).toBe(true)

    container.scrollLeft = 120
    container.dispatchEvent(new Event('scroll'))
    expect(state.canScrollLeft.value).toBe(true)
    expect(state.canScrollRight.value).toBe(true)

    // Native listener attached by the composable consumes wheel events.
    expect(wheel(container, { deltaY: 50 }, true).defaultPrevented).toBe(true)
    await nextTick()
    container.scrollLeft = 600
    container.dispatchEvent(new Event('scroll'))
    expect(state.canScrollLeft.value).toBe(true)
    expect(state.canScrollRight.value).toBe(false)

    wrapper.unmount()
    expect(wheel(container, { deltaY: -50 }, true).defaultPrevented).toBe(false)
  })

  it('recomputes overflow state when child text mutates', async () => {
    const { container, state } = await mountStrip()
    await nextTick()
    mockMetrics(container, 200, 600, 0)
    container.dispatchEvent(new Event('scroll'))
    expect(state.canScrollRight.value).toBe(true)

    mockMetrics(container, 200, 200, 0)
    const child = container.querySelector('.child') as HTMLElement
    child.textContent = 'updated parameter value'
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(state.canScrollRight.value).toBe(false)
    expect(state.canScrollLeft.value).toBe(false)
  })
})
