import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ModelRatingPopover from '@/features/library/components/ModelRatingPopover.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

const wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountPopover(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(ModelRatingPopover, {
    attachTo: document.body,
    props: {
      open: true,
      x: 200,
      y: 220,
      currentLevel: 4,
      ...props,
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

function options(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[data-testid="model-rating-option"]'))
}

function exists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

beforeEach(() => {
  setI18nMessagesForTests('en',  {}, enCatalog as Record<string, unknown>)
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('ModelRatingPopover', () => {
  it('renders the 5 rating options plus Unrated with clean labels, default title and active highlight on currentLevel', async () => {
    mountPopover()
    await settle()
    const pop = q('model-rating-popover')
    expect(pop.className).toContain('z-[95]')
    expect(pop.className).toContain('w-64')
    expect(pop.textContent).toContain('Content rating')
    expect(q('model-rating-backdrop').className).toContain('z-[94]')

    const opts = options()
    expect(opts.map((o) => o.dataset.level)).toEqual(['1', '2', '4', '8', '16', '0'])
    expect(opts.map((o) => o.textContent?.trim())).toEqual(['PG', 'PG13', 'R', 'X', 'XXX', 'Unrated'])
    expect(opts.map((o) => o.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'true',
      'false',
      'false',
      'false',
    ])
    expect(opts[0]!.getAttribute('role')).toBe('menuitemradio')
    expect(opts[2]!.className).toContain('bg-accent-soft')
    expect(opts[2]!.className).toContain('text-accent')
    expect(opts[0]!.className).not.toContain('bg-accent-soft')
    expect(document.activeElement).toBe(opts[2])

    // F07 M3: all 5 chips sit in one 5-column grid row (no 3+2 wrap).
    const grid = opts[0]!.parentElement!
    expect(grid.className).toContain('grid')
    expect(grid.className).toContain('grid-cols-5')
    expect(grid.className).not.toContain('flex-wrap')
    for (const o of opts) {
      expect(o.className).toContain('h-8')
      expect(o.className).toContain('w-full')
      expect(o.className).toContain('text-xs')
      expect(o.className).not.toContain('basis-16')
    }
  })

  it('supports custom title/subtitle and leaves all unhighlighted for non-option levels', async () => {
    mountPopover({ title: 'Set rating for 12 models', subtitle: 'Multiple values', currentLevel: 3 })
    await settle()
    expect(q('model-rating-popover').textContent).toContain('Set rating for 12 models')
    expect(q('model-rating-popover').textContent).toContain('Multiple values')
    expect(options().every((o) => o.getAttribute('aria-checked') === 'false')).toBe(true)
  })

  it('emits select with level and close on option click', async () => {
    const wrapper = mountPopover()
    options()[4]!.click()
    await settle()
    expect(wrapper.emitted('select')).toEqual([[16]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('closes on Escape (stopping propagation) and backdrop pointerdown, restoring focus to trigger', async () => {
    const parentListener = vi.fn()
    document.addEventListener('keydown', parentListener)

    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountPopover({ open: false })
    await settle()
    await wrapper.setProps({ open: true })
    await settle()
    expect(exists('model-rating-popover')).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(parentListener).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toHaveLength(1)
    document.removeEventListener('keydown', parentListener)

    await wrapper.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(trigger)

    await wrapper.setProps({ open: true })
    await settle()
    q('model-rating-backdrop').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(2)
    expect(wrapper.emitted('select')).toBeUndefined()
    trigger.remove()
  })

  it('renders nothing when closed', () => {
    mountPopover({ open: false })
    expect(exists('model-rating-popover')).toBe(false)
  })
})
