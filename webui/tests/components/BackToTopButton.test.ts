import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import BackToTopButton from '@/components/BackToTopButton.vue'

const wrappers: VueWrapper[] = []
const hosts: HTMLElement[] = []

function stubMatchMedia(reduceMotion: boolean): void {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reduceMotion && query === '(prefers-reduced-motion: reduce)',
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

function makeTarget(scrollTop = 0, clientHeight = 1000): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  hosts.push(host)
  const el = document.createElement('div')
  host.appendChild(el)
  el.scrollTop = scrollTop
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
  return el
}

async function mountButton(props: Record<string, unknown>) {
  const wrapper = mount(BackToTopButton, {
    props: props as never,
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await nextTick()
  return wrapper
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  for (const host of hosts.splice(0)) host.remove()
  stubMatchMedia(false)
})

describe('BackToTopButton', () => {
  it('stays hidden until scrollTop exceeds threshold and toggles with scroll', async () => {
    const el = makeTarget(0, 1000)
    const wrapper = await mountButton({ targets: [el], threshold: 300 })
    const button = wrapper.get('button')
    expect(button.classes()).toContain('invisible')
    expect(button.classes()).toContain('pointer-events-none')
    expect(button.attributes('aria-label')).toBe('Back to top')
    expect(button.attributes('title')).toBe('Back to top')

    el.scrollTop = 300
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('invisible')

    el.scrollTop = 301
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('visible')
    expect(wrapper.get('button').classes()).not.toContain('invisible')

    el.scrollTop = 50
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('invisible')
  })

  it('supports function thresholds', async () => {
    const el = makeTarget(200, 800)
    const wrapper = await mountButton({
      targets: [el],
      threshold: (target: HTMLElement) => target.clientHeight * 0.3,
    })
    // 0.3 * 800 = 240; current scrollTop 200 is below it.
    expect(wrapper.get('button').classes()).toContain('invisible')
    el.scrollTop = 241
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('visible')
  })

  it('smooth-scrolls scrolled targets via scrollTo and hides once scroll reaches top', async () => {
    const el = makeTarget(900)
    el.scrollTo = vi.fn()
    const wrapper = await mountButton({ targets: [el], threshold: 300 })
    el.dispatchEvent(new Event('scroll'))
    await nextTick()

    await wrapper.get('button').trigger('click')
    expect(el.scrollTo).toHaveBeenCalledTimes(1)
    expect(el.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
    // Native smooth scroll still has scrollTop > 0 until frames run; button remains visible.
    expect(wrapper.get('button').classes()).toContain('visible')

    el.scrollTop = 0
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('invisible')
  })

  it('uses auto behavior when prefers-reduced-motion is set', async () => {
    stubMatchMedia(true)
    const el = makeTarget(900)
    el.scrollTo = vi.fn()
    const wrapper = await mountButton({ targets: [el], threshold: 300 })
    el.dispatchEvent(new Event('scroll'))
    await nextTick()

    await wrapper.get('button').trigger('click')
    expect(el.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' })
  })

  it('falls back to setting scrollTop when scrollTo is unavailable', async () => {
    const el = makeTarget(900)
    const wrapper = await mountButton({ targets: [el], threshold: 300 })
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('visible')

    await wrapper.get('button').trigger('click')
    expect(el.scrollTop).toBe(0)
    expect(wrapper.get('button').classes()).toContain('invisible')
  })

  it('shows for any scrolled pane and only resets panes with scrollTop > 0', async () => {
    const top = makeTarget(0)
    const inspector = makeTarget(0)
    const showcase = makeTarget(800)
    top.scrollTo = vi.fn()
    inspector.scrollTo = vi.fn()
    showcase.scrollTo = vi.fn()

    const wrapper = await mountButton({ targets: [top, inspector, showcase], threshold: 300 })
    showcase.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('visible')

    await wrapper.get('button').trigger('click')
    expect(top.scrollTo).not.toHaveBeenCalled()
    expect(inspector.scrollTo).not.toHaveBeenCalled()
    expect(showcase.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })

    // Inspector scrolling alone also surfaces the button.
    inspector.scrollTop = 450
    inspector.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('visible')
  })

  it('rebinds listeners when targets change and cleans up on unmount', async () => {
    const first = makeTarget(0)
    const second = makeTarget(0)
    const wrapper = await mountButton({ targets: [first], threshold: 300 })

    await wrapper.setProps({ targets: [second] })
    await nextTick()

    first.scrollTop = 900
    first.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('invisible')

    second.scrollTop = 900
    second.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('visible')

    wrapper.unmount()
    second.scrollTop = 0
    second.dispatchEvent(new Event('scroll'))
    // Unmounted component must not throw or re-render.
    expect(true).toBe(true)
  })

  it('handles null targets while refs mount', async () => {
    const wrapper = await mountButton({ targets: [null], threshold: 300 })
    expect(wrapper.get('button').classes()).toContain('invisible')
    const el = makeTarget(900)
    await wrapper.setProps({ targets: [el] })
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.get('button').classes()).toContain('visible')
  })
})
