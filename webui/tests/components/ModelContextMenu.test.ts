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

function byTestId<T extends HTMLElement = HTMLElement>(testId: string): T | null {
  return document.body.querySelector<T>(`[data-testid="${testId}"]`)
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('ModelContextMenu (grouped with submenus)', () => {
  it('renders top-level groups and hides submenu children until opened', () => {
    mountMenu()
    const menu = byTestId('card-context-menu')!
    expect(menu.getAttribute('role')).toBe('menu')
    expect(byTestId('card-menu-open-details')).toBeNull()
    expect(byTestId('card-menu-toggle-favorite')?.textContent).toContain('Add to favorites')
    expect(byTestId('card-menu-open-source')).toBeNull()
    expect(byTestId('card-menu-delete')?.textContent).toContain('Delete Model')
    expect(byTestId('card-menu-open-example-images')?.textContent).toContain('Open Examples Folder')
    expect(byTestId('card-menu-send-append')?.textContent).toContain('Send to Workflow (Append)')
    expect(byTestId('card-menu-send-replace')?.textContent).toContain('Send to Workflow (Replace)')
    expect(byTestId('card-menu-send-to-workflow')).toBeNull()
    expect(byTestId('card-menu-copy-info')).not.toBeNull()
    expect(byTestId('card-menu-copy-path')).toBeNull()
    expect(menu.querySelectorAll('[role="separator"]').length).toBe(5)
  })

  it('puts View on source inside Link Model flyout and swaps Exclude for Restore when excluded', async () => {
    const w = mountMenu({ excluded: true })
    expect(byTestId('card-menu-exclude')).toBeNull()
    expect(byTestId('card-menu-restore')?.textContent).toContain('Restore model')
    expect(byTestId('card-menu-refresh-metadata')).not.toBeNull()

    byTestId('card-menu-link-model')!.click()
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    expect(byTestId('card-menu-open-source')?.textContent).toContain('View on CivitAI')
  })

  it('reflects favorite state and disables submenu hash copy when hash missing', async () => {
    const w = mountMenu({ favorite: true, model: { ...model, civitai: {}, sha256: undefined } })
    expect(byTestId('card-menu-toggle-favorite')?.textContent).toContain('Remove from favorites')
    expect(byTestId('card-menu-open-source')).toBeNull()

    byTestId('card-menu-copy-info')!.click()
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    const hash = byTestId<HTMLButtonElement>('card-menu-copy-hash')!
    expect(hash).not.toBeNull()
    expect(hash.hasAttribute('disabled')).toBe(false)
    expect(hash.getAttribute('aria-disabled')).toBe('true')
    hash.click()
    await w.vm.$nextTick()
    expect(w.emitted('select')).toBeUndefined()
  })

  it('emits select and close from a submenu child item', async () => {
    const w = mountMenu()
    byTestId('card-menu-copy-info')!.click()
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    const child = byTestId<HTMLButtonElement>('card-menu-copy-path')!
    expect(child).not.toBeNull()
    child.click()
    await w.vm.$nextTick()
    expect(w.emitted('select')).toEqual([['copy-path']])
    expect(w.emitted('close')).toEqual([[]])
  })

  it('disables flat Send Append and Replace with reason in standalone mode', () => {
    mountMenu({ standalone: true })
    for (const testid of ['card-menu-send-append', 'card-menu-send-replace']) {
      const send = byTestId<HTMLButtonElement>(testid)!
      expect(send.getAttribute('aria-disabled')).toBe('true')
      expect(send.getAttribute('title')).toContain('standalone')
    }
  })

  it('emits check-updates and edit-precision action ids from group 2 leaves without full metadata edit', async () => {
    const w = mountMenu()
    expect(byTestId('card-menu-edit-metadata')).toBeNull()
    const precision = byTestId<HTMLButtonElement>('card-menu-edit-precision')!
    const check = byTestId<HTMLButtonElement>('card-menu-check-updates')!
    expect(precision).not.toBeNull()
    expect(check).not.toBeNull()
    check.click()
    precision.click()
    await w.vm.$nextTick()
    expect(w.emitted('select')).toEqual([['check-updates'], ['edit-precision']])
  })

  it('closes on backdrop click and Escape', async () => {
    const w = mountMenu()
    byTestId('context-menu-backdrop')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await w.vm.$nextTick()
    expect(w.emitted('close')).toHaveLength(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await w.vm.$nextTick()
    expect(w.emitted('close')).toHaveLength(2)
  })

  it('moves focus through enabled top-level items and wraps on Shift+Tab', async () => {
    mountMenu()
    await settle()
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('card-menu-refresh-metadata')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('card-menu-check-updates')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('card-menu-refresh-metadata')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }))
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('card-menu-delete')
  })

  it('restores focus to the previously focused element after closing', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'Card trigger'
    document.body.appendChild(trigger)
    trigger.focus()
    const w = mountMenu()
    await settle()
    expect(document.activeElement).not.toBe(trigger)
    await w.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it('renders nothing when closed', () => {
    mountMenu({ open: false })
    expect(byTestId('card-context-menu')).toBeNull()
  })
})
