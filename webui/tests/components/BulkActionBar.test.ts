import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import BulkActionBar from '@/features/library/components/BulkActionBar.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { resetI18n } from './fixtures'

function mountBar(props: Record<string, unknown> = {}) {
  return mount(BulkActionBar, {
    props: {
      count: 4,
      ...props,
    },
  })
}

function spyOnMountParent(wrapper: VueWrapper) {
  const parent = wrapper.element.parentElement as HTMLElement
  const spy = vi.fn()
  parent.addEventListener('click', spy)
  return spy
}

const ALL_BUTTONS = ['bulk-tags', 'bulk-favorite', 'bulk-move', 'bulk-more', 'bulk-delete', 'bulk-exit']

function isDisabled(wrapper: VueWrapper, testId: string): boolean {
  return wrapper.get(`[data-testid="${testId}"]`).attributes('disabled') !== undefined
}

function isAriaDisabled(wrapper: VueWrapper, testId: string): boolean {
  return wrapper.get(`[data-testid="${testId}"]`).attributes('aria-disabled') === 'true'
}

beforeEach(() => {
  resetI18n()
})

afterEach(() => {
  resetI18n()
  vi.restoreAllMocks()
})

describe('BulkActionBar — structure and content', () => {
  it('renders the Select design: dot + count, action labels and icon actions', () => {
    const wrapper = mountBar()
    const bar = wrapper.get('[data-testid="bulk-action-bar"]')

    expect(bar.attributes('role')).toBe('toolbar')
    expect(bar.attributes('aria-label')).toBe('Bulk actions')
    expect(bar.attributes('aria-orientation')).toBe('horizontal')
    expect(bar.classes()).toEqual(expect.arrayContaining(['lm-bulk-bar', 'lm-bulk-bar--absolute']))

    const count = wrapper.get('[data-testid="bulk-count"]')
    expect(count.attributes('aria-live')).toBe('polite')
    expect(count.attributes('aria-atomic')).toBe('true')
    expect(count.text()).toContain('4 selected')
    expect(count.find('.lm-bulk-dot').exists()).toBe(true)

    expect(wrapper.get('[data-testid="bulk-tags"]').text()).toBe('Add tags')
    expect(wrapper.get('[data-testid="bulk-favorite"]').text()).toBe('Favorite')
    expect(wrapper.get('[data-testid="bulk-move"]').text()).toBe('Move')
    expect(wrapper.get('[data-testid="bulk-more"]').text()).toContain('More')
    expect(wrapper.get('[data-testid="bulk-more"]').attributes('aria-haspopup')).toBe('menu')

    expect(wrapper.get('[data-testid="bulk-delete"]').attributes('aria-label')).toBe('Delete selected')
    expect(wrapper.get('[data-testid="bulk-exit"]').attributes('aria-label')).toBe('Exit bulk mode')

    // Design order: tags, favorite, move, more, delete, exit.
    expect(wrapper.findAll('button').map((button) => button.attributes('data-testid'))).toEqual(ALL_BUTTONS)
  })

  it('can switch between content-area absolute and viewport fixed positioning', () => {
    const defaultBar = mountBar()
    expect(defaultBar.get('[data-testid="bulk-action-bar"]').classes()).toContain('lm-bulk-bar--absolute')

    const fixedBar = mountBar({ position: 'fixed' })
    expect(fixedBar.get('[data-testid="bulk-action-bar"]').classes()).toContain('lm-bulk-bar--fixed')
    expect(fixedBar.get('[data-testid="bulk-action-bar"]').classes()).not.toContain('lm-bulk-bar--absolute')
  })

  it('updates the count label reactively', async () => {
    const wrapper = mountBar({ count: 4 })
    expect(wrapper.get('[data-testid="bulk-count"]').text()).toContain('4 selected')

    await wrapper.setProps({ count: 12 })
    expect(wrapper.get('[data-testid="bulk-count"]').text()).toContain('12 selected')

    await wrapper.setProps({ count: 1 })
    expect(wrapper.get('[data-testid="bulk-count"]').text()).toContain('1 selected')
  })

  it('stays on the Select design: no inline select-all / clear controls', () => {
    const wrapper = mountBar({ count: 3, loadedCount: 100, allLoadedSelected: false })
    expect(wrapper.findAll('button')).toHaveLength(6)
    expect(wrapper.text().toLowerCase()).not.toContain('select all')
    expect(wrapper.text().toLowerCase()).not.toContain('clear')
    // Props are still accepted and exposed for the parent / e2e.
    expect(wrapper.get('[data-testid="bulk-action-bar"]').attributes('data-loaded-count')).toBe('100')
    expect(wrapper.get('[data-testid="bulk-action-bar"]').attributes('data-all-loaded-selected')).toBe('false')
    expect(wrapper.get('[data-testid="bulk-action-bar"]').attributes('data-count')).toBe('3')
  })
})

describe('BulkActionBar — emits and propagation', () => {
  it('emits each action intent with no payload and stops propagation', async () => {
    const wrapper = mountBar()
    const parentClick = spyOnMountParent(wrapper)

    await wrapper.get('[data-testid="bulk-tags"]').trigger('click')
    await wrapper.get('[data-testid="bulk-favorite"]').trigger('click')
    await wrapper.get('[data-testid="bulk-move"]').trigger('click')
    await wrapper.get('[data-testid="bulk-more"]').trigger('click')
    await wrapper.get('[data-testid="bulk-delete"]').trigger('click')
    await wrapper.get('[data-testid="bulk-exit"]').trigger('click')

    expect(wrapper.emitted('tags')).toEqual([[]])
    expect(wrapper.emitted('favorite')).toEqual([[]])
    expect(wrapper.emitted('move')).toEqual([[]])
    expect(wrapper.emitted('more')).toEqual([[]])
    expect(wrapper.emitted('delete')).toEqual([[]])
    expect(wrapper.emitted('exit')).toEqual([[]])
    expect(parentClick).not.toHaveBeenCalled()
  })

  it('stops clicks on empty bar space from reaching the parent too', async () => {
    const wrapper = mountBar()
    const parentClick = spyOnMountParent(wrapper)
    await wrapper.get('[data-testid="bulk-action-bar"]').trigger('click')
    expect(parentClick).not.toHaveBeenCalled()
  })
})

describe('BulkActionBar — disabled and busy states', () => {
  it('dims and disables actions listed in disabledActions without emitting', async () => {
    const wrapper = mountBar({ disabledActions: ['tags', 'move', 'delete'] })

    for (const id of ['bulk-tags', 'bulk-move', 'bulk-delete']) {
      expect(isDisabled(wrapper, id)).toBe(true)
      expect(isAriaDisabled(wrapper, id)).toBe(true)
    }
    for (const id of ['bulk-favorite', 'bulk-more', 'bulk-exit']) {
      expect(isDisabled(wrapper, id)).toBe(false)
      expect(isAriaDisabled(wrapper, id)).toBe(false)
    }

    await wrapper.get('[data-testid="bulk-tags"]').trigger('click')
    await wrapper.get('[data-testid="bulk-move"]').trigger('click')
    await wrapper.get('[data-testid="bulk-delete"]').trigger('click')
    expect(wrapper.emitted('tags')).toBeUndefined()
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(wrapper.emitted('delete')).toBeUndefined()

    await wrapper.get('[data-testid="bulk-favorite"]').trigger('click')
    await wrapper.get('[data-testid="bulk-more"]').trigger('click')
    await wrapper.get('[data-testid="bulk-exit"]').trigger('click')
    expect(wrapper.emitted('favorite')).toEqual([[]])
    expect(wrapper.emitted('more')).toEqual([[]])
    expect(wrapper.emitted('exit')).toEqual([[]])
  })

  it('disables all actions while busy but keeps Exit usable', async () => {
    const wrapper = mountBar({ busy: true })
    expect(wrapper.get('[data-testid="bulk-action-bar"]').attributes('aria-busy')).toBe('true')

    for (const id of ['bulk-tags', 'bulk-favorite', 'bulk-move', 'bulk-more', 'bulk-delete']) {
      expect(isDisabled(wrapper, id)).toBe(true)
      expect(isAriaDisabled(wrapper, id)).toBe(true)
    }
    expect(isDisabled(wrapper, 'bulk-exit')).toBe(false)

    for (const id of ['bulk-tags', 'bulk-favorite', 'bulk-move', 'bulk-more', 'bulk-delete']) {
      await wrapper.get(`[data-testid="${id}"]`).trigger('click')
    }
    expect(wrapper.emitted('tags')).toBeUndefined()
    expect(wrapper.emitted('favorite')).toBeUndefined()
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(wrapper.emitted('more')).toBeUndefined()
    expect(wrapper.emitted('delete')).toBeUndefined()

    await wrapper.get('[data-testid="bulk-exit"]').trigger('click')
    expect(wrapper.emitted('exit')).toEqual([[]])
  })

  it('disables only Favorite during favoriteBusy and shows progress', async () => {
    const wrapper = mountBar({ favoriteBusy: true })

    const favorite = wrapper.get('[data-testid="bulk-favorite"]')
    expect(favorite.attributes('disabled')).toBeDefined()
    expect(favorite.attributes('aria-disabled')).toBe('true')
    expect(favorite.attributes('aria-busy')).toBe('true')
    expect(favorite.find('.animate-spin').exists()).toBe(true)

    await favorite.trigger('click')
    expect(wrapper.emitted('favorite')).toBeUndefined()

    expect(isDisabled(wrapper, 'bulk-tags')).toBe(false)
    expect(isDisabled(wrapper, 'bulk-move')).toBe(false)
    await wrapper.get('[data-testid="bulk-tags"]').trigger('click')
    expect(wrapper.emitted('tags')).toEqual([[]])
  })

  it('disables selection actions at count=0 while keeping More and Exit available', async () => {
    const wrapper = mountBar({ count: 0 })
    for (const id of ['bulk-tags', 'bulk-favorite', 'bulk-move', 'bulk-delete']) {
      expect(isDisabled(wrapper, id)).toBe(true)
      expect(isAriaDisabled(wrapper, id)).toBe(true)
    }
    expect(isDisabled(wrapper, 'bulk-more')).toBe(false)
    expect(isDisabled(wrapper, 'bulk-exit')).toBe(false)
    expect(wrapper.get('[data-testid="bulk-count"]').text()).toContain('0 selected')

    await wrapper.get('[data-testid="bulk-delete"]').trigger('click')
    expect(wrapper.emitted('delete')).toBeUndefined()
    await wrapper.get('[data-testid="bulk-more"]').trigger('click')
    await wrapper.get('[data-testid="bulk-exit"]').trigger('click')
    expect(wrapper.emitted('more')).toEqual([[]])
    expect(wrapper.emitted('exit')).toEqual([[]])
  })

  it('supports explicitly disabling exit', async () => {
    const wrapper = mountBar({ disabledActions: ['exit'] })
    expect(isDisabled(wrapper, 'bulk-exit')).toBe(true)
    expect(isAriaDisabled(wrapper, 'bulk-exit')).toBe(true)
    await wrapper.get('[data-testid="bulk-exit"]').trigger('click')
    expect(wrapper.emitted('exit')).toBeUndefined()
  })
})

describe('BulkActionBar — i18n integration', () => {
  it('uses the shared catalog when loaded and keeps English fallbacks', () => {
    setI18nMessagesForTests('en', {
      loras: {
        bulkOperations: {
          selected: '{count} models chosen',
          addTags: 'Add tags to selected models',
          setFavorite: 'Mark as favorite',
          deleteAll: 'Delete selected models',
        },
      },
      help: { shortcuts: { entries: { exitBulkMode: 'Leave bulk mode' } } },
    })
    const wrapper = mountBar({ count: 3 })

    expect(wrapper.get('[data-testid="bulk-count"]').text()).toContain('3 models chosen')
    // Short visible labels come from dedicated webui keys with fallbacks...
    expect(wrapper.get('[data-testid="bulk-tags"]').text()).toBe('Add tags')
    // ...while existing full-length keys are used as tooltips / aria labels.
    expect(wrapper.get('[data-testid="bulk-tags"]').attributes('title')).toBe('Add tags to selected models')
    expect(wrapper.get('[data-testid="bulk-favorite"]').attributes('title')).toBe('Mark as favorite')
    expect(wrapper.get('[data-testid="bulk-delete"]').attributes('aria-label')).toBe('Delete selected models')
    expect(wrapper.get('[data-testid="bulk-exit"]').attributes('aria-label')).toBe('Leave bulk mode')
  })
})
