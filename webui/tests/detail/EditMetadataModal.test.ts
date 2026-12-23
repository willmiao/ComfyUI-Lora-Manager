import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import type { LoraDetailMetadata, LoraModel } from '@/api/types'
import { setI18nMessagesForTests } from '@/i18n'
import EditMetadataModal from '@/features/detail/components/EditMetadataModal.vue'
import { useToastStore } from '@/stores/toasts'

const api = vi.hoisted(() => ({
  fetchLoraDetails: vi.fn(),
  fetchBaseModels: vi.fn(),
  fetchPriorityTags: vi.fn(),
  fetchModelSources: vi.fn(),
  fetchTrainedWords: vi.fn(),
  fetchCreators: vi.fn(),
  saveModelMetadata: vi.fn(),
  renameModelFile: vi.fn(),
  relinkModelCivitai: vi.fn(),
  setModelSourceUrl: vi.fn(),
}))

vi.mock('@/api/lora', () => api)

const FILE = '/models/loras/style/my_model.ckpt'

let wrappers: VueWrapper[] = []
let clients: QueryClient[] = []
let pinia: Pinia
let serverMeta: LoraDetailMetadata

function baseDetailMeta(overrides: Partial<LoraDetailMetadata> = {}): LoraDetailMetadata {
  return {
    file_path: FILE,
    file_name: 'my_model.ckpt',
    model_name: 'My Style LoRA',
    base_model: 'Flux.1 D',
    tags: ['style', 'fantasy'],
    notes: 'Original note',
    modelDescription: 'Model level description',
    usage_tips: {
      strength: 0.8,
      strength_min: 0.6,
      strength_max: 1.0,
      clip_skip: 2,
      custom_boost: 1.5,
    },
    preview_url: '/loras_static/images/thumb.jpg',
    preview_nsfw_level: 1,
    skip_metadata_refresh: false,
    civitai: {
      id: 111,
      modelId: 222,
      name: 'v1.0',
      trainedWords: ['elden ring', 'ornate gold'],
      creator: { username: 'alice', image: 'https://img.example/alice.png', source: 'manual' },
    },
    ...overrides,
  }
}

function listModel(overrides: Partial<LoraModel> = {}): LoraModel {
  return {
    model_name: 'List Preview Name',
    file_name: 'my_model.ckpt',
    file_path: FILE,
    base_model: 'Flux.1 D',
    tags: ['style'],
    ...overrides,
  }
}

async function settle(extraMs = 0): Promise<void> {
  await nextTick()
  await flushPromises()
  if (extraMs > 0) await new Promise((resolve) => setTimeout(resolve, extraMs))
  await flushPromises()
  await nextTick()
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function qOpt<T extends HTMLElement = HTMLElement>(testId: string): T | null {
  return document.body.querySelector<T>(`[data-testid="${testId}"]`)
}

function qa(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

async function setInput(testId: string, value: string): Promise<void> {
  const input = q<HTMLInputElement | HTMLTextAreaElement>(testId)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

async function click(testId: string): Promise<void> {
  q(testId).click()
  await settle()
}

async function selectValue(testId: string, value: string): Promise<void> {
  const select = q<HTMLSelectElement>(testId)
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
}

function pressWindow(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  window.dispatchEvent(event)
  return event
}

async function mountModal(props: Record<string, unknown> = {}): Promise<VueWrapper> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  clients.push(client)
  const wrapper = mount(EditMetadataModal, {
    props: { open: true, filePath: FILE, ...props },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient: client }]] },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await settle()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  setI18nMessagesForTests('en', {})
  pinia = createPinia()
  setActivePinia(pinia)
  document.body.innerHTML = ''
  serverMeta = baseDetailMeta()

  api.fetchLoraDetails.mockImplementation(async () => ({ success: true, metadata: serverMeta }))
  api.fetchBaseModels.mockResolvedValue([{ name: 'Flux.1 D' }, { name: 'SDXL 1.0' }, { name: 'Pony' }])
  api.fetchPriorityTags.mockResolvedValue(['character', 'ornate', 'style'])
  api.fetchModelSources.mockResolvedValue([
    { platform: 'hf', label: 'Hugging Face', example_url: 'https://huggingface.co/user/repo' },
    { platform: 'ms', label: 'ModelScope', example_url: 'https://modelscope.cn/models/a/b' },
  ])
  api.fetchTrainedWords.mockResolvedValue({
    trainedWords: [['ornate gold', 0.9], ['oil painting', 0.7], ['dark fantasy', 0.5]],
    classTokens: ['lora_style_token'],
  })
  api.fetchCreators.mockResolvedValue({
    creators: [
      { username: 'bob', model_count: 12, image: 'https://img.example/bob.png' },
      { username: 'bobby', model_count: 3, image: null },
    ],
    total: 2,
    libraryTotal: 2,
  })
  api.saveModelMetadata.mockResolvedValue({ success: true })
  api.renameModelFile.mockResolvedValue({ success: true, new_file_path: '/models/loras/style/renamed_style.ckpt' })
  api.relinkModelCivitai.mockResolvedValue({ success: true })
  api.setModelSourceUrl.mockResolvedValue({ success: true })
})

afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  for (const client of clients) client.clear()
  clients = []
  document.body.innerHTML = ''
})

describe('EditMetadataModal', () => {
  it('opens from filePath alone, fetches detail, derives real .ckpt extension and renders clean labels without jargon', async () => {
    const wrapper = await mountModal()
    expect(api.fetchLoraDetails).toHaveBeenCalled()
    const dialog = q('edit-metadata-modal')
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')

    expect(q<HTMLInputElement>('meta-input-model-name').value).toBe('My Style LoRA')
    expect(q<HTMLInputElement>('meta-input-version').value).toBe('v1.0')
    expect(q<HTMLInputElement>('meta-input-file-stem').value).toBe('my_model')
    expect(q('meta-file-ext').textContent).toBe('.ckpt')
    expect(q('meta-creator-display').textContent).toContain('alice')
    expect(q('meta-creator-manual').textContent).toBe('Manual')
    expect(q('meta-civitai-url').textContent).toContain('civitai.com/models/222')
    expect(q<HTMLAnchorElement>('meta-open-civitai').href).toContain('https://civitai.com/models/222')

    // Rating labels clean, no bitmask number prefixes like `1 PG` or `4 R`.
    const labels = qa('meta-rating-option').map((el) => el.textContent?.trim())
    expect(labels).toEqual(['Unrated', 'PG', 'PG-13', 'R', 'X', 'XXX'])
    expect(labels!.some((l) => /^\d+\s/.test(l || ''))).toBe(false)

    // Never leak backend field names or JSON wording in visible UI copy.
    expect(dialog.textContent).not.toContain('usage_tips')
    expect(dialog.textContent).not.toContain('SAVE-METADATA')
    expect(dialog.textContent).not.toContain('JSON')

    expect(q<HTMLButtonElement>('meta-modal-save').disabled).toBe(true)
    expect(q('meta-dirty-count').textContent).toContain('No changes')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('renders instant preview from initialModel while detail request is still pending', async () => {
    let resolveDetail: ((v: { success: boolean; metadata: LoraDetailMetadata }) => void) | undefined
    api.fetchLoraDetails.mockImplementationOnce(
      () => new Promise((resolve) => { resolveDetail = resolve }),
    )
    await mountModal({ initialModel: listModel() })
    // Detail not resolved yet, list model preview is already visible.
    expect(q('meta-input-model-name')).toBeTruthy()
    expect(q<HTMLInputElement>('meta-input-model-name').value).toBe('List Preview Name')

    resolveDetail?.({ success: true, metadata: serverMeta })
    await settle()
    expect(q<HTMLInputElement>('meta-input-model-name').value).toBe('My Style LoRA')
    expect(q<HTMLButtonElement>('meta-modal-save').disabled).toBe(true)
  })

  it('flushes uncommitted tagInput and triggerInput on Save, computes one diff patch and closes on success', async () => {
    const wrapper = await mountModal()
    await setInput('meta-input-model-name', 'Renamed LoRA Title')
    await setInput('meta-input-version', 'v2.0')
    await setInput('meta-tag-input', 'Masterpiece, New Tag') // NOT pressing Enter
    await setInput('meta-trigger-input', 'cinematic light') // NOT pressing Enter

    // Save button enabled even though chip inputs are uncommitted.
    expect(q<HTMLButtonElement>('meta-modal-save').disabled).toBe(false)
    await click('meta-modal-save')
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    const [fp, patch] = api.saveModelMetadata.mock.calls[0] as [string, Record<string, unknown>]
    expect(fp).toBe(FILE)
    expect(patch.model_name).toBe('Renamed LoRA Title')
    expect(patch.tags).toEqual(expect.arrayContaining(['style', 'fantasy', 'masterpiece', 'new tag']))
    const civ = patch.civitai as Record<string, unknown>
    expect(civ.name).toBe('v2.0')
    expect(civ.trainedWords).toEqual(['elden ring', 'ornate gold', 'cinematic light'])
    expect(patch.usage_tips).toBeUndefined() // untouched tips not rewritten

    expect(api.renameModelFile).not.toHaveBeenCalled() // unchanged stem skips rename
    expect(wrapper.emitted('saved')).toEqual([[FILE]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(qOpt('edit-metadata-modal')).toBeNull()
    const toast = useToastStore(pinia)
    expect(toast.items.some((item) => item.kind === 'success' && item.message === 'Metadata saved')).toBe(true)
  })

  it('edits trigger chips in place (Enter commits, Esc cancels), reorders and adds lazy weight suggestions once', async () => {
    await mountModal()
    // Click chip text to edit in place.
    qa('meta-trigger-edit')[0]!.click()
    await settle()
    await setInput('meta-trigger-edit-input', 'elden lord')
    const editInput = q('meta-trigger-edit-input')
    editInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    expect(qa('meta-trigger-edit').map((el) => el.textContent?.trim())).toEqual(['elden lord', 'ornate gold'])

    // Esc cancels an in-progress chip edit without opening discard guard.
    qa('meta-trigger-edit')[1]!.click()
    await settle()
    await setInput('meta-trigger-edit-input', 'should not stick')
    pressWindow('Escape')
    await settle()
    expect(qOpt('meta-trigger-edit-input')).toBeNull()
    expect(qa('meta-trigger-edit')[1]!.textContent?.trim()).toBe('ornate gold')
    expect(qOpt('meta-discard-confirm')).toBeNull()

    // Reorder: move second chip left.
    document.querySelector<HTMLElement>('[data-testid="meta-trigger-move-prev"][data-index="1"]')!.click()
    await settle()
    expect(qa('meta-trigger-edit').map((el) => el.textContent?.trim())).toEqual(['ornate gold', 'elden lord'])

    // Weight suggestions fetch lazily once and exclude already-added phrases.
    expect(api.fetchTrainedWords).not.toHaveBeenCalled()
    await click('meta-weights-toggle')
    expect(api.fetchTrainedWords).toHaveBeenCalledTimes(1)
    expect(api.fetchTrainedWords).toHaveBeenCalledWith(FILE)
    const suggestions = qa('meta-weight-suggestion').map((el) => el.getAttribute('data-word'))
    expect(suggestions[0]).toBe('lora_style_token') // class token first
    expect(suggestions).not.toContain('ornate gold') // already added excluded
    const oilBtn = document.querySelector<HTMLElement>('[data-testid="meta-weight-suggestion"][data-word="oil painting"]')!
    oilBtn.click()
    await settle()
    // Collapse & re-open must not refetch.
    await click('meta-weights-toggle')
    await click('meta-weights-toggle')
    expect(api.fetchTrainedWords).toHaveBeenCalledTimes(1)
    expect(qa('meta-trigger-edit').map((el) => el.textContent?.trim())).toContain('oil painting')
  })

  it('merges usage tip presets preserving custom keys and strength_min/max and normalizes ranges consistently', async () => {
    serverMeta = baseDetailMeta({
      usage_tips: {
        strength: 0.8,
        strength_min: 0.6,
        strength_max: 1.0,
        strength_range: '0.6-1.0',
        custom_note_key: 'keep-me',
      },
    })
    await mountModal()
    // Update strength preset.
    await setInput('meta-usage-value', '0.9')
    await click('meta-usage-add')
    // Set negative range preset -> writes strength_min/max numbers and removes stale string range.
    await selectValue('meta-usage-key', 'strength_range')
    await setInput('meta-usage-value', '-0.5 ~ 1.2')
    await click('meta-usage-add')

    // Remove the explicit min chip via its × button.
    const minRemove = document.querySelector<HTMLElement>('[data-testid="meta-usage-chip-remove"][data-tip-key="strength_min"]')!
    minRemove.click()
    await settle()

    await click('meta-modal-save')
    const [, patch] = api.saveModelMetadata.mock.calls[0] as [string, Record<string, unknown>]
    expect(typeof patch.usage_tips).toBe('string')
    expect(JSON.parse(String(patch.usage_tips))).toEqual({
      strength: 0.9,
      strength_max: 1.2,
      custom_note_key: 'keep-me',
    })
  })

  it('searches library creators debounced, uses selected creator avatar and never reuses avatars for new typed names', async () => {
    await mountModal()
    // Open creator edit mode by removing current creator or clicking creator display.
    q('meta-creator-display').querySelector('button')!.click()
    await settle()
    await setInput('meta-creator-input', 'bo')
    // Before debounce expires no new query request yet (initial open query may have fired).
    api.fetchCreators.mockClear()
    await new Promise((resolve) => setTimeout(resolve, 230))
    await settle()
    expect(api.fetchCreators).toHaveBeenCalledWith('bo', 20)

    const bobOption = document.querySelector<HTMLElement>('[data-testid="meta-creator-option"][data-username="bob"]')!
    bobOption.click()
    await settle()
    expect(q('meta-creator-display').textContent).toContain('bob')
    expect(q<HTMLImageElement>('meta-creator-avatar').src).toContain('https://img.example/bob.png')

    // Now type a brand-new custom name (not selected from dropdown) -> image cleared to null.
    q('meta-creator-display').querySelector('button')!.click()
    await settle()
    await setInput('meta-creator-input', 'charlie_new')
    q('meta-creator-input').blur()
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 150))
    await settle()

    await click('meta-modal-save')
    const [, patch] = api.saveModelMetadata.mock.calls[0] as [string, Record<string, unknown>]
    const civ = patch.civitai as Record<string, unknown>
    expect(civ.creator).toEqual({ username: 'charlie_new', image: null, source: 'manual' })
  })

  it('validates creator max length, model/version names and disables Save with visible footer errors', async () => {
    await mountModal()
    await setInput('meta-input-version', '   ')
    expect(q('meta-error-version').textContent).toContain('Version name')
    expect(q<HTMLButtonElement>('meta-modal-save').disabled).toBe(true)

    await setInput('meta-input-version', 'v3')
    q('meta-creator-display').querySelector('button')!.click()
    await settle()
    await setInput('meta-creator-input', 'x'.repeat(65))
    expect(q('meta-error-creator').textContent).toContain('64')
    expect(q<HTMLButtonElement>('meta-modal-save').disabled).toBe(true)
    expect(q('meta-modal-validation-summary').textContent).toContain('64')

    // Ctrl+Enter also refuses to save invalid form.
    pressWindow('Enter', { ctrlKey: true })
    await settle()
    expect(api.saveModelMetadata).not.toHaveBeenCalled()
  })

  it('runs filename rename inside Save transaction after metadata save and emits path-changed', async () => {
    const order: string[] = []
    api.saveModelMetadata.mockImplementation(async () => { order.push('metadata'); return { success: true } })
    api.renameModelFile.mockImplementation(async () => {
      order.push('rename')
      return { success: true, new_file_path: '/models/loras/style/renamed_style.ckpt' }
    })
    const wrapper = await mountModal()
    await setInput('meta-notes-input', 'Keep note on rename')
    await setInput('meta-input-file-stem', 'renamed_style.ckpt') // typed extension is stripped for backend

    expect(q<HTMLButtonElement>('meta-modal-save').disabled).toBe(false)
    await click('meta-modal-save')
    await settle()

    expect(order).toEqual(['metadata', 'rename'])
    expect(api.renameModelFile).toHaveBeenCalledWith(FILE, 'renamed_style')
    expect(wrapper.emitted('path-changed')).toEqual([['/models/loras/style/renamed_style.ckpt']])
    expect(wrapper.emitted('saved')).toEqual([['/models/loras/style/renamed_style.ckpt']])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('handles partial failure honestly: metadata saved but rename failed keeps modal open, keeps draft and retries only rename', async () => {
    const wrapper = await mountModal()
    api.renameModelFile.mockRejectedValueOnce(new Error('permission denied'))

    await setInput('meta-notes-input', 'Unsaved note value')
    await setInput('meta-input-file-stem', 'new_stem')
    await click('meta-modal-save')
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    expect(api.renameModelFile).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(q('edit-metadata-modal')).toBeTruthy()
    expect(q<HTMLTextAreaElement>('meta-notes-input').value).toBe('Unsaved note value')
    expect(q('meta-modal-server-error').textContent).toContain('Metadata was saved')
    expect(q('meta-modal-server-error').textContent).toContain('permission denied')
    expect(useToastStore(pinia).items.some((i) => i.kind === 'error')).toBe(true)

    // Retry: notes already persisted, so only rename runs and closes on success.
    await click('meta-modal-save')
    await settle()
    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1) // metadata NOT re-sent
    expect(api.renameModelFile).toHaveBeenCalledTimes(2)
    expect(api.renameModelFile.mock.calls[1]).toEqual([FILE, 'new_stem'])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('keeps modal open with footer error and Retry button when metadata save itself fails', async () => {
    api.saveModelMetadata.mockRejectedValueOnce(new Error('Disk full'))
    await mountModal()
    await setInput('meta-notes-input', 'will fail')
    await click('meta-modal-save')
    await settle()

    expect(api.renameModelFile).not.toHaveBeenCalled()
    expect(q('meta-modal-server-error').textContent).toContain('Disk full')
    expect(q<HTMLButtonElement>('meta-modal-retry-save').disabled).toBe(false)

    await click('meta-modal-retry-save')
    await settle()
    expect(api.saveModelMetadata).toHaveBeenCalledTimes(2)
    expect(qOpt('edit-metadata-modal')).toBeNull()
  })

  it('guards dirty close (X, Cancel, Esc, backdrop, uncommitted input) with inline discard confirm and restores focus', async () => {
    // External trigger button to verify focus restoration on close.
    const external = document.createElement('button')
    external.textContent = 'trigger'
    document.body.appendChild(external)
    external.focus()

    const wrapper = await mountModal()
    await setInput('meta-tag-input', 'pending tag without enter')

    // Dirty guard via Cancel click.
    await click('meta-modal-cancel')
    expect(wrapper.emitted('close')).toBeUndefined()
    const discard = q('meta-discard-confirm')
    expect(discard.textContent).toContain('Discard')
    // Keep editing gets default focus.
    expect(document.activeElement?.getAttribute('data-testid')).toBe('meta-discard-cancel')

    // Esc while discard dialog open cancels discard, NOT the modal.
    const esc = pressWindow('Escape')
    await settle()
    expect(esc.defaultPrevented).toBe(true)
    expect(qOpt('meta-discard-confirm')).toBeNull()
    expect(q('edit-metadata-modal')).toBeTruthy()
    expect(wrapper.emitted('close')).toBeUndefined()

    // Backdrop click also triggers discard confirm; Discard button confirms close and restores focus.
    q('edit-metadata-modal-overlay').click()
    await settle()
    expect(qOpt('meta-discard-confirm')).not.toBeNull()
    await click('meta-discard-confirm-btn')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(qOpt('edit-metadata-modal')).toBeNull()
    expect(document.activeElement).toBe(external)
  })

  it('closes immediately on Escape and Cancel when clean and yields Escape to child menus', async () => {
    await mountModal()
    // A menu role in DOM owns Escape.
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    document.body.appendChild(menu)
    const yielded = pressWindow('Escape')
    await settle()
    expect(yielded.defaultPrevented).toBe(false)
    expect(q('edit-metadata-modal')).toBeTruthy()
    menu.remove()

    expect(pressWindow('Escape').defaultPrevented).toBe(true)
    await settle()
    expect(qOpt('edit-metadata-modal')).toBeNull()
    expect(qOpt('meta-discard-confirm')).toBeNull()
  })

  it('traps Tab and Shift+Tab inside the modal dialog', async () => {
    await mountModal()
    const dialog = q('edit-metadata-modal')
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
      ),
    ).filter((el) => !el.closest('[hidden]') && el.tabIndex !== -1)
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!

    last.focus()
    pressWindow('Tab')
    expect(document.activeElement).toBe(first)

    first.focus()
    pressWindow('Tab', { shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('saves rating, quantization with Reset to Auto, modelDescription and skip_metadata_refresh', async () => {
    await mountModal()
    document.querySelector<HTMLElement>('[data-testid="meta-rating-option"][data-level="4"]')!.click()
    await selectValue('meta-quant-select', 'Q8_0')
    expect(q('meta-quant-manual-hint')).toBeTruthy()
    await setInput('meta-model-description', 'Edited model summary')
    await click('meta-skip-refresh-toggle')

    // Reset to Auto clears quant before Save? Test both: first reset, then pick FP8 manually to verify Reset works.
    await click('meta-quant-reset')
    expect(q<HTMLSelectElement>('meta-quant-select').value).toBe('')
    await selectValue('meta-quant-select', 'NVFP4')

    await click('meta-modal-save')
    const [, patch] = api.saveModelMetadata.mock.calls[0] as [string, Record<string, unknown>]
    expect(patch.preview_nsfw_level).toBe(4)
    expect(patch.quantization).toBe('NVFP4')
    expect(patch.modelDescription).toBe('Edited model summary')
    expect(patch.skip_metadata_refresh).toBe(true)
  })

  it('opens inline Relink panel without stacking a second dialog and refreshes only non-dirty baseline fields', async () => {
    await mountModal()
    // Keep a local dirty edit in notes; relink will change triggerWords on server.
    await setInput('meta-notes-input', 'My local unsaved note')

    await click('meta-open-relink')
    const panel = q('meta-link-inline-panel')
    expect(panel.getAttribute('data-mode')).toBe('civitai')
    expect(panel.textContent).toContain('destructive')
    // Still only one role="dialog" — no stacked modal.
    expect(document.body.querySelectorAll('[role="dialog"]').length).toBe(1)

    await setInput('meta-link-url-input', 'not-a-url')
    await click('meta-link-apply')
    expect(q('meta-link-error').textContent).toBeTruthy()
    expect(api.relinkModelCivitai).not.toHaveBeenCalled()

    api.relinkModelCivitai.mockImplementationOnce(async () => {
      serverMeta = baseDetailMeta({
        notes: 'server notes',
        civitai: {
          id: 999,
          modelId: 333,
          name: 'v9',
          trainedWords: ['relinked trigger'],
        },
      })
      return { success: true }
    })
    await setInput('meta-link-url-input', 'https://civitai.com/models/333?modelVersionId=999')
    await click('meta-link-apply')
    await settle()

    expect(api.relinkModelCivitai).toHaveBeenCalledWith(
      FILE,
      { modelId: 333, modelVersionId: 999, source: undefined },
    )
    expect(qOpt('meta-link-inline-panel')).toBeNull()
    // Dirty notes preserved; non-dirty trigger words refreshed to server values without phantom dirty.
    expect(q<HTMLTextAreaElement>('meta-notes-input').value).toBe('My local unsaved note')
    expect(qa('meta-trigger-edit').map((el) => el.textContent?.trim())).toEqual(['relinked trigger'])

    // External source URL inline Apply calls setModelSourceUrl.
    await click('meta-open-link-source')
    await setInput('meta-link-url-input', 'https://huggingface.co/owner/repo')
    await click('meta-link-apply')
    await settle()
    expect(api.setModelSourceUrl).toHaveBeenCalledWith(FILE, 'https://huggingface.co/owner/repo')
  })

  it('explicitly removing creator sends null, initialSection scrolls into view and Ctrl+Enter saves valid form', async () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const wrapper = await mountModal({ initialSection: 'tags' })
    expect(scrollSpy.mock.calls.length).toBeGreaterThan(0)

    await click('meta-creator-remove')
    expect(qOpt('meta-creator-input')).not.toBeNull()
    await setInput('meta-creator-input', '')
    pressWindow('Enter', { ctrlKey: true })
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    const [, patch] = api.saveModelMetadata.mock.calls[0] as [string, Record<string, unknown>]
    expect((patch.civitai as Record<string, unknown>).creator).toBeNull()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
