import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ModelConfirmDialog from '@/features/library/components/ModelConfirmDialog.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

let wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(ModelConfirmDialog, {
    attachTo: document.body,
    props: {
      open: true,
      kind: 'delete',
      ...props,
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

beforeEach(() => {
  setI18nMessagesForTests('en',  {}, enCatalog as Record<string, unknown>)
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  document.body.innerHTML = ''
})

describe('ModelConfirmDialog', () => {
  it('renders single delete copy, mono path, freed size and Undo window', async () => {
    const wrapper = mountDialog({
      modelName: 'Dream LoRA',
      filePath: '/models/loras/dream.safetensors',
      sizeBytes: 20 * 1048576,
    })
    await settle()

    expect(q('model-confirm-dialog').getAttribute('role')).toBe('alertdialog')
    expect(q('model-confirm-dialog').getAttribute('aria-modal')).toBe('true')
    expect(document.body.querySelector('#model-confirm-title')?.textContent?.trim()).toBe('Delete model')
    expect(q('model-confirm-dialog').textContent).toContain('Dream LoRA')
    expect(q('model-confirm-dialog').textContent).toContain('/models/loras/dream.safetensors')
    expect(q('model-confirm-dialog').textContent).toContain('20.0 MB')
    expect(document.body.querySelector('#model-confirm-body')?.textContent).toContain('all associated files')
    expect(q('model-confirm-dialog').textContent).toContain('20 seconds')
    expect(q('model-confirm-dialog').textContent).toContain('undo')
    expect(q('model-confirm-accept').textContent?.trim()).toBe('Delete')

    q('model-confirm-accept').click()
    await settle()
    expect(wrapper.emitted('confirm')).toHaveLength(1)
    expect(wrapper.emitted('cancel')).toBeUndefined()
  })

  it('offers directory-boundary soft breaks in long paths', async () => {
    mountDialog({
      modelName: 'RDBT',
      filePath: '/home/miao/ComfyUI/models/loras/Flux.2 Klein 9B/character/rdbt_lora.safetensors',
    })
    await settle()
    expect(q('model-confirm-info').querySelectorAll('wbr').length).toBe(8)
  })

  it('renders bulk-delete count emphasis and exclude copy with amber styling', async () => {
    mountDialog({ kind: 'bulk-delete', count: 7 })
    await settle()
    expect(document.body.querySelector('#model-confirm-title')?.textContent?.trim()).toBe('Delete models')
    expect(document.querySelector('[data-testid="model-confirm-count"]')).toBeNull()
    expect(q('model-confirm-accept').textContent?.trim()).toBe('Delete 7 models')

    wrappers.splice(0).forEach((w) => w.unmount())
    document.body.innerHTML = ''

    const exclude = mountDialog({ kind: 'exclude' })
    await settle()
    expect(document.body.querySelector('#model-confirm-title')?.textContent?.trim()).toBe('Exclude model')
    expect(q('model-confirm-dialog').textContent).toContain("Excluded models won't appear in searches or model lists.")
    expect(q('model-confirm-dialog').textContent).not.toContain('permanently delete')
    const accept = q('model-confirm-accept')
    expect(accept.textContent?.trim()).toBe('Exclude')
    expect(accept.className).not.toContain('bg-[#b6535c]')
    expect(accept.className).toContain('amber')

    accept.click()
    await settle()
    expect(exclude.emitted('confirm')).toHaveLength(1)
  })

  it('focuses Cancel initially and traps Tab inside the dialog', async () => {
    mountDialog()
    await settle()
    const cancel = q('model-confirm-cancel')
    const accept = q('model-confirm-accept')
    expect(document.activeElement).toBe(cancel)

    const pressTab = (shiftKey = false) =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }),
      )

    pressTab()
    expect(document.activeElement).toBe(accept)
    pressTab()
    expect(document.activeElement).toBe(cancel)
    pressTab(true)
    expect(document.activeElement).toBe(accept)
  })

  it('emits cancel on Esc and overlay press, both blocked while busy, and shows inline error', async () => {
    const wrapper = mountDialog({ error: 'Delete failed: permission denied' })
    await settle()
    expect(q('model-confirm-error').textContent?.trim()).toBe('Delete failed: permission denied')

    const cancel = q('model-confirm-cancel')
    cancel.click()
    await settle()
    expect(wrapper.emitted('cancel')).toHaveLength(1)

    // Overlay pointerdown emits once (trailing click does not double-emit).
    const overlay = q('model-confirm-overlay')
    overlay.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('cancel')).toHaveLength(2)

    await wrapper.setProps({ busy: true })
    await settle()
    expect(q<HTMLButtonElement>('model-confirm-cancel').disabled).toBe(true)
    expect(q<HTMLButtonElement>('model-confirm-accept').disabled).toBe(true)
    expect(q('model-confirm-accept').textContent).toContain('Working…')

    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(esc)
    q('model-confirm-overlay').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    q('model-confirm-cancel').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    q('model-confirm-accept').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await settle()

    expect(esc.defaultPrevented).toBe(true)
    expect(wrapper.emitted('cancel')).toHaveLength(2)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })
})
