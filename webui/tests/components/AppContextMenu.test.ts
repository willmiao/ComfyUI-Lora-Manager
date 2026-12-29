import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { Copy, Layers, Trash2 } from '@lucide/vue'
import AppContextMenu from '@/components/AppContextMenu.vue'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { setI18nMessagesForTests } from '@/i18n'

const wrappers: VueWrapper[] = []

function makeItems(): ContextMenuActionItem[] {
  return [
    { id: 'open', label: 'Open details', icon: Copy, group: 1, hint: '↵' },
    { id: 'fav', label: 'Favorite', group: 1, checked: true },
    {
      id: 'send',
      label: 'Send to workflow',
      group: 2,
      children: [
        { id: 'send-append', label: 'Append to graph' },
        { id: 'send-replace', label: 'Replace graph', group: 2 },
        { id: 'send-disabled', label: 'Busy target', disabled: true, disabledReason: 'Offline' },
      ],
    },
    {
      id: 'disabled',
      label: 'Copy hash',
      group: 2,
      disabled: true,
      disabledReason: 'No hash yet',
    },
    { id: 'delete', label: 'Delete', group: 3, danger: true, icon: Trash2, testid: 'custom-delete' },
  ]
}

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountMenu(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(AppContextMenu, {
    attachTo: document.body,
    props: {
      open: true,
      x: 120,
      y: 140,
      items: makeItems(),
      ...props,
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing testid ${testId}; body=${document.body.innerHTML.slice(0, 400)}`)
  return el
}

function exists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

function press(target: EventTarget, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
})

afterEach(() => {
  for (const w of wrappers.splice(0)) {
    try {
      w.unmount()
    } catch {
      /* ignore */
    }
  }
  document.body.innerHTML = ''
})

describe('AppContextMenu', () => {
  it('renders title, groups with separators, checkmarks, hints and custom test ids', () => {
    mountMenu({ title: '4 selected', menuTestId: 'bulk-context-menu' })
    const menu = q('bulk-context-menu')
    expect(menu.getAttribute('role')).toBe('menu')
    expect(menu.style.width).toBe('248px')
    expect(menu.className).toContain('p-1.5')
    expect(exists('context-menu')).toBe(false)
    expect(exists('ctx-menu-title')).toBe(true)
    expect(q('ctx-menu-title').textContent).toContain('4 selected')
    expect(q('ctx-menu-title').textContent).not.toContain('Esc to close')
    expect(q('ctx-menu-title').className).toContain('lm-t-menu')
    expect(q('ctx-menu-title').className).toContain('font-semibold')
    expect(q('ctx-menu-title').className).not.toContain('text-xs')
    expect(q('ctx-menu-title').className).not.toContain('uppercase')
    expect(q('ctx-menu-title').querySelector('.text-\\[10\\.5px\\]')).toBeNull()

    // Menu item sizing contract: shared ctx-menu-item row styling (34px rows,
    // --lm-fs-menu text, 8px radius, 9px gap, 10px horizontal padding).
    const openRow = q('ctx-menu-open')
    expect(openRow.className).toContain('ctx-menu-item')
    expect(openRow.className).not.toContain('text-xs')
    expect(openRow.querySelector('svg')?.getAttribute('width')).toBe('16')
    expect(openRow.querySelector('svg')?.getAttribute('height')).toBe('16')
    expect(openRow.querySelector('svg')?.getAttribute('stroke-width')).toBe('1.8')
    expect(q('ctx-menu-fav').querySelector('svg')?.getAttribute('width')).toBe('16')

    const separators = menu.querySelectorAll('[role="separator"]')
    expect(separators).toHaveLength(2)

    const fav = q('ctx-menu-fav')
    expect(fav.getAttribute('role')).toBe('menuitemcheckbox')
    expect(fav.getAttribute('aria-checked')).toBe('true')
    expect(q('ctx-menu-open').textContent).toContain('↵')

    expect(exists('ctx-menu-delete')).toBe(false)
    expect(exists('custom-delete')).toBe(true)
  })

  it('keeps icons, check state and label alignment stable on checkable icon items', () => {
    mountMenu({
      items: [
        { id: 'group-on', label: 'Grouped', icon: Layers, checked: true },
        { id: 'group-off', label: 'Ungrouped', icon: Layers, checked: false },
        { id: 'plain', label: 'Plain action' },
      ],
    })
    const on = q('ctx-menu-group-on')
    const off = q('ctx-menu-group-off')
    const plain = q('ctx-menu-plain')
    expect(on.getAttribute('aria-checked')).toBe('true')
    expect(off.getAttribute('aria-checked')).toBe('false')
    // Both use the same single 16px leading slot, so labels stay aligned and
    // checked state never renders a second icon.
    expect(on.querySelectorAll('svg')).toHaveLength(1)
    expect(off.querySelectorAll('svg')).toHaveLength(1)
    expect(on.querySelector('svg')?.classList.contains('lucide-check')).toBe(true)
    expect(off.querySelector('svg')?.classList.contains('lucide-layers')).toBe(true)
    // Non-icon rows in an icon menu still reserve the leading 16px slot.
    expect(plain.firstElementChild?.tagName).toBe('SPAN')
    expect(plain.firstElementChild?.className).toContain('size-4')
  })

  it('emits select then close on leaf item click, and supports custom testIdPrefix', async () => {
    const wrapper = mountMenu({ testIdPrefix: 'card-ctx' })
    q('card-ctx-open').click()
    await settle()
    expect(wrapper.emitted('select')).toEqual([['open']])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('opens submenu on click without emitting select, emits child select on child click', async () => {
    const wrapper = mountMenu()
    const parent = q<HTMLButtonElement>('ctx-menu-send')
    expect(parent.getAttribute('aria-haspopup')).toBe('menu')

    parent.click()
    await settle()
    expect(exists('context-menu-flyout')).toBe(true)
    expect(parent.getAttribute('aria-expanded')).toBe('true')
    expect(wrapper.emitted('select')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(exists('ctx-menu-send-append')).toBe(true)
    expect(q('ctx-menu-send-disabled').textContent).toContain('Offline')

    // Pointerdown inside flyout must never dismiss via backdrop.
    q('context-menu-flyout').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    q('ctx-menu-send-replace').click()
    await settle()
    expect(wrapper.emitted('select')).toEqual([['send-replace']])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('opens submenu on ArrowRight and supports ArrowLeft, roving focus and sibling hover switching', async () => {
    const wrapper = mountMenu({
      items: [
        { id: 'a', label: 'A' },
        {
          id: 'sub1',
          label: 'Sub 1',
          children: [{ id: 'c1', label: 'Child 1' }, { id: 'c2', label: 'Child 2' }],
        },
        {
          id: 'sub2',
          label: 'Sub 2',
          children: [{ id: 'c3', label: 'Child 3' }],
        },
      ] satisfies ContextMenuActionItem[],
    })
    await settle()
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-a')

    // ArrowDown from 'a' -> sub1, then ArrowRight opens flyout and focuses first child.
    press(document.activeElement!, 'ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-sub1')
    press(document.activeElement!, 'ArrowRight')
    await settle()
    expect(exists('context-menu-flyout')).toBe(true)
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-c1')
    expect(wrapper.emitted('select')).toBeUndefined()

    press(document.activeElement!, 'ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-c2')
    press(document.activeElement!, 'ArrowLeft')
    await settle()
    expect(exists('context-menu-flyout')).toBe(false)
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-sub1')

    // Hovering sub1 opens its flyout; hovering sibling sub2 switches to sub2's flyout.
    q('ctx-menu-sub1').dispatchEvent(new Event('pointerenter'))
    await settle()
    expect(exists('ctx-menu-c1')).toBe(true)
    q('ctx-menu-sub2').dispatchEvent(new Event('pointerenter'))
    await settle()
    expect(exists('ctx-menu-c1')).toBe(false)
    expect(exists('ctx-menu-c3')).toBe(true)

    // Hovering a leaf item closes any open submenu after the hover grace period.
    q('ctx-menu-a').dispatchEvent(new Event('pointerenter'))
    await new Promise((resolve) => setTimeout(resolve, 270))
    expect(exists('context-menu-flyout')).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('keeps flyout open during 250ms hover grace and cancels close when pointer enters flyout', async () => {
    vi.useFakeTimers()
    try {
      mountMenu()
      await vi.advanceTimersByTimeAsync(0)
      await nextTick()
      q('ctx-menu-send').dispatchEvent(new PointerEvent('pointerenter'))
      await nextTick()
      expect(exists('context-menu-flyout')).toBe(true)

      // Diagonal pointer travel leaves the parent row toward the flyout.
      q('ctx-menu-send').dispatchEvent(new PointerEvent('pointerleave'))
      await vi.advanceTimersByTimeAsync(200)
      await nextTick()
      expect(exists('context-menu-flyout')).toBe(true)

      // Reaching the flyout before 250ms cancels the pending close.
      q('context-menu-flyout').dispatchEvent(new PointerEvent('pointerenter'))
      await vi.advanceTimersByTimeAsync(300)
      await nextTick()
      expect(exists('context-menu-flyout')).toBe(true)

      // Leaving the flyout closes once the full grace period expires.
      q('context-menu-flyout').dispatchEvent(new PointerEvent('pointerleave'))
      await vi.advanceTimersByTimeAsync(240)
      await nextTick()
      expect(exists('context-menu-flyout')).toBe(true)
      await vi.advanceTimersByTimeAsync(20)
      await nextTick()
      expect(exists('context-menu-flyout')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Escape closes only the open submenu first, then a second Escape emits close', async () => {
    const wrapper = mountMenu()
    q('ctx-menu-send').click()
    await settle()
    expect(exists('context-menu-flyout')).toBe(true)

    press(window, 'Escape')
    await settle()
    expect(exists('context-menu-flyout')).toBe(false)
    expect(exists('context-menu')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-send')

    press(window, 'Escape')
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('disables disabled items, shows disabledReason hint/title and styles danger items', async () => {
    const wrapper = mountMenu()
    const disabled = q<HTMLButtonElement>('ctx-menu-disabled')
    // Disabled rows use aria-disabled (not native disabled / pointer-events-none) so tooltips fire.
    expect(disabled.hasAttribute('disabled')).toBe(false)
    expect(disabled.getAttribute('aria-disabled')).toBe('true')
    expect(disabled.className).not.toContain('pointer-events-none')
    expect(disabled.title).toBe('No hash yet')
    expect(disabled.textContent).toContain('No hash yet')
    disabled.click()
    await settle()
    expect(wrapper.emitted('select')).toBeUndefined()
    // Keyboard Enter on a disabled row must not select it either.
    press(disabled, 'Enter')
    await settle()
    expect(wrapper.emitted('select')).toBeUndefined()

    const danger = q('custom-delete')
    expect(danger.className).toContain('text-danger')
    expect(danger.className).toContain('ctx-item-danger')
  })

  it('shows compact hint for long standalone disabledReason while tooltip keeps full reason, and never renders both check and icon', () => {
    mountMenu({
      items: [
        {
          id: 'send',
          label: 'Send to ComfyUI',
          disabled: true,
          disabledReason: 'Unavailable in standalone mode — use Copy syntax',
          hint: 'Standalone',
        },
        { id: 'checked-with-icon', label: 'Fav', checked: true, icon: Copy },
      ] satisfies ContextMenuActionItem[],
    })
    const send = q('ctx-menu-send')
    expect(send.textContent).toContain('Standalone')
    expect(send.textContent).not.toContain('Unavailable in standalone mode')
    expect(send.title).toBe('Unavailable in standalone mode — use Copy syntax')

    // checked=true suppresses the icon so only the Check svg renders.
    expect(q('ctx-menu-checked-with-icon').querySelectorAll('svg')).toHaveLength(1)
  })

  it('closes on backdrop pointerdown and contextmenu, not on menu pointerdown, and closes on Escape/scroll/resize', async () => {
    const wrapper = mountMenu()
    const backdrop = q('context-menu-backdrop')
    q('context-menu').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    backdrop.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    backdrop.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(2)

    window.dispatchEvent(new Event('scroll'))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(3)
  })

  it('styles accent items with accent text/hover and icon, with danger taking precedence', async () => {
    mountMenu({
      items: [
        { id: 'accent-item', label: 'Pin to top', accent: true, icon: Copy },
        { id: 'both-item', label: 'Both', accent: true, danger: true, icon: Trash2 },
        { id: 'normal-item', label: 'Normal', icon: Copy },
        {
          id: 'sub',
          label: 'More',
          children: [{ id: 'sub-accent', label: 'Sub accent', accent: true }],
        },
      ] satisfies ContextMenuActionItem[],
    })
    const accent = q('ctx-menu-accent-item')
    expect(accent.className).toContain('ctx-menu-item')
    expect(accent.className).toContain('text-accent')
    expect(accent.className).toContain('hover:bg-accent-soft')
    expect(accent.className).toContain('focus-visible:bg-accent-soft')
    expect(accent.querySelector('svg')?.classList.contains('text-accent')).toBe(true)

    const both = q('ctx-menu-both-item')
    expect(both.className).toContain('text-danger')
    expect(both.className).not.toContain('hover:bg-accent-soft')
    expect(both.querySelector('svg')?.classList.contains('text-danger')).toBe(true)

    const normal = q('ctx-menu-normal-item')
    expect(normal.className).toContain('text-ink')
    expect(normal.className).not.toContain('text-accent')

    q('ctx-menu-sub').click()
    await settle()
    const child = q('ctx-menu-sub-accent')
    expect(child.className).toContain('ctx-menu-item')
    expect(child.className).toContain('hover:bg-accent-soft')
  })

  it('re-dispatches right-click from backdrop to underlying element after close', async () => {
    const wrapper = mountMenu()
    await settle()
    const backdrop = q('context-menu-backdrop')
    const under = document.createElement('div')
    under.dataset.testid = 'under-card'
    document.body.appendChild(under)
    const seen: MouseEvent[] = []
    under.addEventListener('contextmenu', (ev) => seen.push(ev as MouseEvent))

    const originalElementsFromPoint = document.elementsFromPoint
    document.elementsFromPoint = vi.fn(() => [backdrop, under]) as typeof document.elementsFromPoint
    try {
      const dispatched = backdrop.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 222,
          clientY: 333,
          button: 2,
        }),
      )
      expect(dispatched).toBe(false) // preventDefault() called on backdrop event
      expect(wrapper.emitted('close')).toHaveLength(1)
      // Underlying target only receives the re-dispatched event after nextTick.
      expect(seen).toHaveLength(0)

      await settle()
      expect(document.elementsFromPoint).toHaveBeenCalledWith(222, 333)
      expect(seen).toHaveLength(1)
      expect(seen[0]?.clientX).toBe(222)
      expect(seen[0]?.clientY).toBe(333)
      expect(seen[0]?.button).toBe(2)
      expect(seen[0]?.bubbles).toBe(true)
    } finally {
      if (originalElementsFromPoint) {
        document.elementsFromPoint = originalElementsFromPoint
      } else {
        delete (document as Partial<Document>).elementsFromPoint
      }
      under.remove()
    }
  })

  it('guards missing elementsFromPoint without throwing on backdrop contextmenu', async () => {
    const wrapper = mountMenu()
    const backdrop = q('context-menu-backdrop')
    const originalElementsFromPoint = document.elementsFromPoint
    // @ts-expect-error simulate environment without elementsFromPoint
    delete document.elementsFromPoint
    try {
      backdrop.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      await settle()
      expect(wrapper.emitted('close')).toHaveLength(1)
    } finally {
      if (originalElementsFromPoint) document.elementsFromPoint = originalElementsFromPoint
    }
  })

  it('cycles enabled top-level items with ArrowUp/ArrowDown and skips disabled ones', async () => {
    mountMenu()
    await settle()
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-open')

    press(window, 'ArrowUp')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('custom-delete')
    press(window, 'ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-open')
  })

  it('remembers and restores focus to the trigger element after close', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'Context trigger'
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountMenu({ open: false })
    await settle()
    expect(exists('context-menu')).toBe(false)

    await wrapper.setProps({ open: true })
    await settle()
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('ctx-menu-open')

    await wrapper.setProps({ open: false })
    await settle()
    expect(exists('context-menu')).toBe(false)
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it('restores focus without :focus-visible after Esc when opener was mouse-focused, and with it when keyboard-focused', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    const focusSpy = vi.spyOn(trigger, 'focus')
    const matchesSpy = vi.spyOn(trigger, 'matches').mockImplementation((selector) => {
      return selector === ':focus-visible' ? false : HTMLElement.prototype.matches.call(trigger, selector)
    })

    const wrapper = mountMenu({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    press(window, 'Escape')
    await wrapper.setProps({ open: false })
    await settle()
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: false })

    focusSpy.mockClear()
    matchesSpy.mockImplementation((selector) => selector === ':focus-visible')
    trigger.focus()
    await wrapper.setProps({ open: true })
    await settle()
    focusSpy.mockClear()
    press(window, 'Escape')
    await wrapper.setProps({ open: false })
    await settle()
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: true })

    matchesSpy.mockRestore()
    focusSpy.mockRestore()
    trigger.remove()
  })

  it('passes captured focusVisible state when unmounted while open', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    const focusSpy = vi.spyOn(trigger, 'focus')
    const matchesSpy = vi.spyOn(trigger, 'matches').mockImplementation(() => false)

    const wrapper = mountMenu({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    focusSpy.mockClear()
    wrapper.unmount()
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: false })

    matchesSpy.mockRestore()
    focusSpy.mockRestore()
    trigger.remove()
  })
  it('keeps hover-opened submenu open when pointer then clicks parent (regression)', async () => {
    mountMenu()
    await settle()
    const parent = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.getAttribute('aria-haspopup') === 'menu')!
    parent.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }))
    await settle()
    expect(document.querySelector('[data-testid="context-menu-flyout"]')).not.toBeNull()
    parent.click()
    await settle()
    expect(document.querySelector('[data-testid="context-menu-flyout"]')).not.toBeNull()
  })
})
