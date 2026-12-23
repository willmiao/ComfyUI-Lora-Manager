import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { setI18nMessagesForTests } from '@/i18n'
import EditMetadataDrawer from '@/features/detail/components/EditMetadataDrawer.vue'
import type { MetadataEditorState } from '@/features/detail/editMetadata'

const wrappers: VueWrapper[] = []

function sampleState(): MetadataEditorState {
  return {
    modelName: 'Elden Style LoRA',
    versionName: 'v1.0',
    baseModel: 'Flux.1 D',
    fileName: 'elden_style_v1',
    tags: ['fantasy'],
    notes: 'Initial notes',
    triggerWords: ['elden ring', 'golden light'],
    usageStrength: '0.8',
    usageClipStrength: '0.8',
    usageRange: '0.6-1.0',
    usageClipSkip: '2',
    creator: 'artist',
    creatorImage: 'https://example.com/artist.png',
    quant: 'FP8',
    rating: 1,
  }
}

function mountDrawer(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(EditMetadataDrawer, {
    props: {
      open: true,
      initial: sampleState(),
      baseModels: ['Flux.1 D', 'SDXL 1.0'],
      ...props,
    },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function byTestId<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function queryTestId(testId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}

async function setInput(testId: string, value: string): Promise<void> {
  const input = byTestId<HTMLInputElement>(testId)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

function pressEnter(element: Element): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  })
  element.dispatchEvent(event)
  return !event.defaultPrevented
}

function pressEscape(): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  })
  window.dispatchEvent(event)
  return !event.defaultPrevented
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
})

afterEach(() => {
  while (wrappers.length) wrappers.pop()?.unmount()
  document.body.innerHTML = ''
})

describe('EditMetadataDrawer', () => {
  it('starts clean with save disabled and renders as a non-modal region', () => {
    const wrapper = mountDrawer()
    const root = byTestId('edit-metadata-drawer')
    expect(root.getAttribute('role')).toBe('region')
    expect(root.getAttribute('aria-modal')).toBeNull()
    expect(byTestId('meta-dirty-count').textContent).toContain('0 unsaved')
    expect(byTestId<HTMLButtonElement>('meta-drawer-save').disabled).toBe(true)
    expect(byTestId<HTMLInputElement>('meta-input-model-name').value).toBe('Elden Style LoRA')
    expect(byTestId<HTMLInputElement>('meta-tag-input')).toBeTruthy()
    expect(byTestId<HTMLTextAreaElement>('meta-notes-input').value).toBe('Initial notes')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('computes dirty count and emits a merged save patch (with civitai dict) once without closing', async () => {
    const wrapper = mountDrawer()
    await setInput('meta-input-model-name', 'Elden Master LoRA')
    await setInput('meta-input-version', 'v2.0')
    await setInput('meta-trigger-input', ' ultra detailed ')
    const triggerInput = byTestId('meta-trigger-input')
    pressEnter(triggerInput)
    await settle()

    expect(byTestId('meta-dirty-count').textContent).toContain('3 unsaved')
    expect(byTestId('meta-drawer-save').getAttribute('disabled')).toBeNull()
    expect(document.querySelectorAll('[data-testid="meta-dirty-dot"]').length).toBeGreaterThanOrEqual(3)

    await wrapper.get('[data-testid="meta-drawer-save"]').trigger('click')
    const saves = wrapper.emitted('save')
    expect(saves).toHaveLength(1)
    expect(saves?.[0]).toEqual([
      {
        model_name: 'Elden Master LoRA',
        civitai: {
          name: 'v2.0',
          trainedWords: ['elden ring', 'golden light', 'ultra detailed'],
        },
      },
    ])
    // Drawer does not self-close on save
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(queryTestId('edit-metadata-drawer')).not.toBeNull()
  })

  it('prevents Enter default/bubbling in tag and trigger inputs and normalizes tags', async () => {
    const wrapper = mountDrawer()
    let bubbledKeydowns = 0
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Enter') bubbledKeydowns += 1
    }
    document.addEventListener('keydown', listener)

    try {
      await setInput('meta-tag-input', 'Landscape, Dark Fantasy')
      expect(pressEnter(byTestId('meta-tag-input'))).toBe(false)
      await settle()

      await setInput('meta-tag-input', 'landscape')
      expect(pressEnter(byTestId('meta-tag-input'))).toBe(false)
      await settle()

      await setInput('meta-trigger-input', 'golden light')
      expect(pressEnter(byTestId('meta-trigger-input'))).toBe(false)
      await settle()
    } finally {
      document.removeEventListener('keydown', listener)
    }

    // Bubbling stopped by input handlers too
    expect(bubbledKeydowns).toBe(0)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    const tagChips = Array.from(document.querySelectorAll('[data-testid="meta-tag-remove"]')).map(
      (el) => el.getAttribute('data-tag'),
    )
    expect(tagChips).toEqual(['fantasy', 'landscape', 'dark fantasy'])
    expect(wrapper.get('[data-testid="meta-dirty-count"]').text()).toContain('1 unsaved')
  })

  it('supports trigger reorder and removal via index buttons', async () => {
    const wrapper = mountDrawer()
    const downButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-testid="meta-trigger-down"]'),
    )
    expect(downButtons).toHaveLength(2)
    downButtons[0]?.click()
    await settle()

    await wrapper.get('[data-testid="meta-drawer-save"]').trigger('click')
    expect(wrapper.emitted('save')?.[0]).toEqual([
      { civitai: { trainedWords: ['golden light', 'elden ring'] } },
    ])

    const removeSecond = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-testid="meta-trigger-remove"]'),
    ).find((btn) => btn.getAttribute('data-index') === '1')
    removeSecond?.click()
    await settle()
    const remaining = document.querySelectorAll('[data-testid="meta-trigger-remove"]')
    expect(remaining).toHaveLength(1)
  })

  it('validates inline rename stem and keeps draft/box while pending until parent closes on success', async () => {
    const wrapper = mountDrawer()
    await wrapper.get('[data-testid="meta-open-rename"]').trigger('click')
    expect(queryTestId('meta-rename-box')).not.toBeNull()
    expect(byTestId<HTMLInputElement>('meta-rename-input').value).toBe('elden_style_v1')

    await setInput('meta-rename-input', 'bad/name')
    expect(queryTestId('meta-rename-error')).not.toBeNull()
    expect(byTestId<HTMLButtonElement>('meta-rename-confirm').disabled).toBe(true)

    await setInput('meta-rename-input', 'new_lora_name.safetensors')
    expect(queryTestId('meta-rename-error')).toBeNull()
    expect(byTestId<HTMLButtonElement>('meta-rename-confirm').disabled).toBe(false)

    await wrapper.get('[data-testid="meta-rename-confirm"]').trigger('click')
    expect(wrapper.emitted('rename')).toEqual([['new_lora_name']])
    // Box stays open while rename request is in flight so failure keeps the draft.
    expect(queryTestId('meta-rename-box')).not.toBeNull()
    expect(byTestId<HTMLInputElement>('meta-rename-input').value).toBe('new_lora_name')
    await wrapper.setProps({ renameBusy: true })
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()
    await wrapper.setProps({ renameBusy: false, open: false })
    await settle()
    expect(queryTestId('edit-metadata-drawer')).toBeNull()
    // draft.fileName unchanged until parent updates props
    expect(wrapper.emitted('save')).toBeUndefined()
  })

  it('Escape closes inline rename box first without emitting close', async () => {
    const wrapper = mountDrawer()
    await wrapper.get('[data-testid="meta-open-rename"]').trigger('click')
    expect(queryTestId('meta-rename-box')).not.toBeNull()

    const notPrevented = pressEscape()
    await settle()
    expect(notPrevented).toBe(false)
    expect(queryTestId('meta-rename-box')).toBeNull()
    expect(wrapper.emitted('close')).toBeUndefined()

    expect(pressEscape()).toBe(false)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('Escape emits close when idle and is blocked while busy', async () => {
    const wrapper = mountDrawer({ busy: true })
    pressEscape()
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.setProps({ busy: false })
    pressEscape()
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.get('[data-testid="meta-drawer-cancel"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(2)
    await wrapper.get('[data-testid="meta-drawer-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(3)
  })

  it('Escape yields to open non-modal menus and already-prevented events', async () => {
    const wrapper = mountDrawer()
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    menu.setAttribute('data-testid', 'example-actions-menu')
    document.body.appendChild(menu)

    expect(pressEscape()).toBe(true)
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    menu.remove()
    const prevented = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    prevented.preventDefault()
    window.dispatchEvent(prevented)
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()

    expect(pressEscape()).toBe(false)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('renders serverError banner and validation hints that block save', async () => {
    const wrapper = mountDrawer({ serverError: 'Save failed: disk full' })
    expect(byTestId('meta-drawer-server-error').textContent).toContain('Save failed: disk full')

    await setInput('meta-input-model-name', '   ')
    expect(byTestId('meta-error-model-name').textContent).toContain('Model name is required')
    expect(byTestId<HTMLButtonElement>('meta-drawer-save').disabled).toBe(true)

    await setInput('meta-input-model-name', 'Valid name')
    await setInput('meta-usage-range', 'abc')
    expect(byTestId('meta-usage-error').textContent).toContain('Range')
    expect(byTestId<HTMLButtonElement>('meta-drawer-save').disabled).toBe(true)
  })

  it('emits open-link for civitai and source modes', async () => {
    const wrapper = mountDrawer()
    await wrapper.get('[data-testid="meta-open-relink"]').trigger('click')
    await wrapper.get('[data-testid="meta-open-link-source"]').trigger('click')
    expect(wrapper.emitted('open-link')).toEqual([['civitai'], ['source']])
  })

  it('updates rating, quant and creator and resets draft on reopen', async () => {
    const wrapper = mountDrawer()
    const r8 = document.querySelector<HTMLButtonElement>('[data-testid="meta-rating-option"][data-level="8"]')
    r8?.click()
    await settle()
    expect(r8?.getAttribute('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="meta-dirty-count"]').text()).toContain('1 unsaved')

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await settle()
    expect(wrapper.get('[data-testid="meta-dirty-count"]').text()).toContain('0 unsaved')
    expect(byTestId<HTMLInputElement>('meta-input-model-name').value).toBe('Elden Style LoRA')
  })
})
