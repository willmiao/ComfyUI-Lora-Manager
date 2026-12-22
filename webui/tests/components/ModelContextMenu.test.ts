import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import ModelContextMenu from '@/features/library/components/ModelContextMenu.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'

const model: LoraModel = {
  model_name: 'Friendly Model',
  file_name: 'friendly_model',
  file_path: '/models/loras/anime/friendly_model.safetensors',
  sha256: 'abc123',
  civitai: { id: 1, modelId: 2, name: 'V1' },
}

let wrapper: VueWrapper | null = null

function mountMenu(props: Record<string, unknown> = {}) {
  wrapper = mount(ModelContextMenu, {
    attachTo: document.body,
    props: {
      open: true,
      x: 200,
      y: 200,
      model,
      favorite: false,
      ...props,
    },
  })
  return wrapper
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('ModelContextMenu', () => {
  it('renders the card actions when open', () => {
    mountMenu()
    const menu = document.body.querySelector('[data-testid="card-context-menu"]')
    expect(menu).not.toBeNull()
    expect(menu!.getAttribute('role')).toBe('menu')
    expect(document.body.querySelector('[data-testid="card-menu-open-details"]')?.textContent).toContain('Open details')
    expect(document.body.querySelector('[data-testid="card-menu-toggle-favorite"]')?.textContent).toContain('Add to favorites')
    expect(document.body.querySelector('[data-testid="card-menu-open-source"]')?.textContent).toContain('View on CivitAI')
    expect(document.body.querySelector('[data-testid="card-menu-edit-classic"]')?.textContent).toContain('Edit metadata')
    expect(document.body.querySelectorAll('[role="separator"]').length).toBe(3)
  })

  it('reflects the favorite state and hides source when unavailable', () => {
    mountMenu({ favorite: true, model: { ...model, civitai: {}, sha256: undefined } })
    expect(document.body.querySelector('[data-testid="card-menu-toggle-favorite"]')?.textContent).toContain('Remove from favorites')
    expect(document.body.querySelector('[data-testid="card-menu-open-source"]')).toBeNull()
    expect(document.body.querySelector<HTMLButtonElement>('[data-testid="card-menu-copy-hash"]')?.disabled).toBe(true)
  })

  it('emits select and close when an item is clicked', async () => {
    const w = mountMenu()
    const button = document.body.querySelector<HTMLButtonElement>('[data-testid="card-menu-copy-path"]')!
    button.click()
    await w.vm.$nextTick()
    expect(w.emitted('select')).toEqual([['copy-path']])
    expect(w.emitted('close')).toEqual([[]])
  })

  it('does not emit from a disabled item', async () => {
    const w = mountMenu({ model: { ...model, sha256: undefined } })
    const button = document.body.querySelector<HTMLButtonElement>('[data-testid="card-menu-copy-hash"]')!
    button.click()
    await w.vm.$nextTick()
    expect(w.emitted('select')).toBeUndefined()
  })

  it('closes on backdrop click and Escape', async () => {
    const w = mountMenu()
    document.body.querySelector<HTMLElement>('[data-testid="card-context-backdrop"]')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await w.vm.$nextTick()
    expect(w.emitted('close')).toHaveLength(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await w.vm.$nextTick()
    expect(w.emitted('close')).toHaveLength(2)
  })

  it('moves focus through enabled items with arrow keys and wraps', async () => {
    mountMenu()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const first = document.body.querySelector<HTMLButtonElement>('[data-testid="card-menu-open-details"]')!
    expect(document.activeElement).toBe(first)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('card-menu-copy-syntax')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }))
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('card-menu-open-classic')
  })

  it('restores focus to the previously focused element after closing', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'Card trigger'
    document.body.appendChild(trigger)
    trigger.focus()
    const w = mountMenu()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(document.activeElement).not.toBe(trigger)
    await w.setProps({ open: false })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it('renders nothing when closed', () => {
    mountMenu({ open: false })
    expect(document.body.querySelector('[data-testid="card-context-menu"]')).toBeNull()
  })
})
