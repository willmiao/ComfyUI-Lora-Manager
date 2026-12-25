import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import {
  DETAIL_PATH,
  makeDetailMetadata,
  makeListModel,
  makeSettings,
} from './sheetFixtures'
import { resetI18n } from '../components/fixtures'
import type { AppSettings, LoraModel } from '@/api/types'
import { useToastStore } from '@/stores/toasts'
import {
  fetchWorkflowRegistry,
  injectPromptTextToNodes,
  sendImageToWorkflow,
  sendWidgetValueToNodes,
} from '@/api/workflow'
import { buildUsageTipsFromDraft, usageDraftFromTips } from '@/features/detail/inlineEdit'
import { normalizeModelDetail } from '@/features/detail/modelDetail'

const api = vi.hoisted(() => ({
  fetchLoraDetails: vi.fn(),
  fetchCivitaiVersions: vi.fn().mockResolvedValue([]),
  fetchLoraUpdateVersionsRecord: vi.fn(),
  fetchExampleImageFiles: vi.fn().mockResolvedValue([]),
  fetchMediaBlob: vi.fn().mockResolvedValue(new Blob(['x'])),
  setPreviewFromUrl: vi.fn(),
  replacePreview: vi.fn(),
  setExampleNsfwLevel: vi.fn().mockResolvedValue({ success: true }),
  deleteExampleImage: vi.fn(),
  importExampleImages: vi.fn(),
  openModelFileLocation: vi.fn().mockResolvedValue({ success: true }),
  calculateModelHash: vi.fn().mockResolvedValue({ success: true, sha256: 'abc' }),
  fetchBaseModels: vi.fn().mockResolvedValue([{ name: 'Pony' }, { name: 'SDXL 1.0' }]),
  saveModelMetadata: vi.fn().mockResolvedValue({ success: true }),
  fetchTrainedWords: vi.fn().mockResolvedValue({ trainedWords: [], classTokens: [] }),
  fetchModelSources: vi.fn().mockResolvedValue([]),
  fetchPriorityTags: vi.fn().mockResolvedValue(['concept', 'style', 'extra']),
  deleteModelByPath: vi.fn().mockResolvedValue({ success: true, batch_id: 'b1' }),
  undoDeleteBatch: vi.fn().mockResolvedValue({ success: true }),
}))

vi.mock('@/api/lora', () => api)
vi.mock('@/api/workflow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workflow')>()
  return {
    ...actual,
    fetchWorkflowRegistry: vi.fn(),
    injectPromptTextToNodes: vi.fn().mockResolvedValue({ success: true }),
    sendWidgetValueToNodes: vi.fn().mockResolvedValue({ success: true }),
    sendImageToWorkflow: vi.fn().mockResolvedValue({ success: true }),
    addNodeClassExclusion: vi.fn().mockResolvedValue({ node_classes: [], title_patterns: [] }),
  }
})

const mockedFetchRegistry = vi.mocked(fetchWorkflowRegistry)
const mockedInject = vi.mocked(injectPromptTextToNodes)
const mockedWidget = vi.mocked(sendWidgetValueToNodes)
const mockedSendImage = vi.mocked(sendImageToWorkflow)

const wrappers: VueWrapper[] = []
const queryClients: QueryClient[] = []
const pinias: ReturnType<typeof createPinia>[] = []

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

function mountSheet(settingsOverrides: Partial<AppSettings> = {}, initialOverrides: Partial<LoraModel> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: Infinity } },
  })
  const wrapper = mount(ModelDetailSheet, {
    props: {
      open: true,
      filePath: DETAIL_PATH,
      initialModel: makeListModel(initialOverrides),
      settings: makeSettings(settingsOverrides),
    },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  queryClients.push(queryClient)
  pinias.push(pinia)
  return { wrapper, toast: useToastStore(pinia) }
}

async function mountReady(
  detailOverrides: Record<string, unknown> = {},
  settingsOverrides: Partial<AppSettings> = {},
  initialOverrides: Partial<LoraModel> = {},
) {
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata(detailOverrides) })
  const mounted = mountSheet(settingsOverrides, initialOverrides)
  await settle()
  return mounted
}

function q<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${id}"]`)
  if (!el) throw new Error(`Missing [data-testid="${id}"]`)
  return el
}
function qa<T extends HTMLElement = HTMLElement>(id: string): T[] {
  return Array.from(document.body.querySelectorAll<T>(`[data-testid="${id}"]`))
}
function qExists(id: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${id}"]`))
}
function textOf(el: Element): string {
  return (el.textContent || '').replace(/\s+/g, ' ').trim()
}
async function click(el: Element): Promise<void> {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await settle()
}
function setInput(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
function key(el: Element, k: string): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
}

function civitaiWithSampleMeta() {
  const base = makeDetailMetadata().civitai!
  return {
    ...base,
    images: [
      {
        url: 'https://image.civitai.com/1.jpeg',
        nsfwLevel: 1,
        width: 800,
        height: 1200,
        type: 'image',
        meta: {
          prompt: 'elden style <lora:other:1.0>',
          negative_prompt: 'bad hands',
          steps: 25,
          cfg_scale: 6.5,
          sampler: 'Euler',
          seed: 1234,
        },
      },
      ...(base.images || []).slice(1),
    ],
  }
}

beforeEach(() => {
  resetI18n()
  localStorage.removeItem('lora_manager_preview_source_hints')
  vi.clearAllMocks()
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchPriorityTags.mockResolvedValue(['concept', 'style', 'extra'])
  api.fetchBaseModels.mockResolvedValue([{ name: 'Pony' }, { name: 'SDXL 1.0' }])
  api.saveModelMetadata.mockResolvedValue({ success: true })
  mockedInject.mockResolvedValue({ success: true })
  mockedWidget.mockResolvedValue({ success: true })
  mockedSendImage.mockResolvedValue({ success: true })
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  for (const client of queryClients.splice(0)) client.clear()
  for (const p of pinias.splice(0)) useToastStore(p).clearAll()
  document.body.innerHTML = ''
  resetI18n()
})

describe('ModelDetailSheet Batch 2 — workflow prompt/params/image sends', () => {
  it('sends prompt (stripping lora tags per setting) and negative prompt to a single marked target', async () => {
    mockedFetchRegistry.mockResolvedValue({
      '10': {
        id: 10,
        comfy_class: 'CLIPTextEncode',
        capabilities: { has_text_widget: true },
      },
    })
    await mountReady(
      { preview_source: { type: 'civitai', index: 0 }, civitai: civitaiWithSampleMeta() },
      { strip_lora_on_copy: true },
    )

    await click(q('detail-send-prompt-workflow'))
    expect(mockedInject).toHaveBeenCalledTimes(1)
    expect(mockedInject.mock.calls[0]?.[0]).toBe('elden style')
    expect(mockedInject.mock.calls[0]?.[2]).toBe('replace')

    await click(q('detail-send-negative-workflow'))
    expect(mockedInject).toHaveBeenCalledTimes(2)
    expect(mockedInject.mock.calls[1]?.[0]).toBe('bad hands')
  })

  it('shows node selector when multiple prompt targets exist and sends only to the clicked node', async () => {
    mockedFetchRegistry.mockResolvedValue({
      '10': { id: 10, comfy_class: 'CLIPTextEncode', title: 'Positive', capabilities: { has_text_widget: true } },
      '11': { id: 11, comfy_class: 'CLIPTextEncode', title: 'Other', capabilities: { has_text_widget: true } },
    })
    await mountReady(
      { preview_source: { type: 'civitai', index: 0 }, civitai: civitaiWithSampleMeta() },
      { strip_lora_on_copy: false },
    )
    await click(q('detail-send-prompt-workflow'))
    expect(qExists('node-selector')).toBe(true)
    expect(mockedInject).not.toHaveBeenCalled()
    await click(qa('node-selector-item')[1]!)
    expect(mockedInject).toHaveBeenCalledTimes(1)
    expect(mockedInject.mock.calls[0]?.[0]).toBe('elden style <lora:other:1.0>')
    expect(mockedInject.mock.calls[0]?.[1]).toHaveLength(1)
  })

  it('sends gen params widgets to a marked Send Gen Params node', async () => {
    mockedFetchRegistry.mockResolvedValue({
      '20': {
        id: 20,
        comfy_class: 'KSampler',
        type_name: 'KSampler',
        widget_names: ['seed', 'steps', 'cfg', 'sampler_name'],
        marker_role: 'send_gen_params',
        capabilities: {},
      },
    })
    await mountReady({ preview_source: { type: 'civitai', index: 0 }, civitai: civitaiWithSampleMeta() })
    await click(q('detail-send-gen-params'))
    expect(mockedWidget).toHaveBeenCalled()
    const widgetNames = mockedWidget.mock.calls.map((call) => call[0])
    expect(widgetNames).toEqual(expect.arrayContaining(['seed', 'steps', 'cfg', 'sampler_name']))
  })

  it('warns when a marked image target lacks image capability and sends via auto target fallback', async () => {
    mockedFetchRegistry.mockResolvedValue({
      '9': { id: 9, comfy_class: 'WeirdNode', title: 'Broken Mark', marker_role: 'send_image_target', capabilities: { has_image_widget: false } },
      '12': { id: 12, comfy_class: 'LoadImage', title: 'Load Image', capabilities: { has_image_widget: true, image_folder: 'input' } },
    })
    const { toast } = await mountReady()
    expect(qExists('detail-stage-send-image')).toBe(true)
    await click(q('detail-stage-send-image'))
    expect(mockedSendImage).toHaveBeenCalled()
    expect(toast.items.some((item) => item.message.includes('Ignored the Send Image Target marker'))).toBe(true)
  })
})

describe('ModelDetailSheet Batch 2 — links, creator, tags, usage, base and model description', () => {
  it('shows CivitAI (on civitai_host mirror) and external links together and creator homepage link', async () => {
    await mountReady(
      {
        source_url: 'https://huggingface.co/org/repo',
        source_platform: 'huggingface',
        civitai: { ...makeDetailMetadata().civitai!, creator: { username: 'Alicient', source: 'manual' } },
      },
      { civitai_host: 'civitai.red' } as Partial<AppSettings>,
    )
    expect(q('detail-source-link').getAttribute('href')).toBe('https://civitai.red/models/667004?modelVersionId=746484')
    expect(textOf(q('detail-source-link'))).toContain('View on CivitAI')
    expect(q('detail-external-source-link').getAttribute('href')).toBe('https://huggingface.co/org/repo')
    expect(textOf(q('detail-external-source-link'))).toContain('View on Hugging Face')
    expect(q('detail-creator-link').getAttribute('href')).toBe('https://civitai.red/user/Alicient')
    expect(textOf(q('detail-creator-manual'))).toBe('Manual')
  })

  it('builds version-only CivitAI link and hides remote model.description as local Model Description', () => {
    const versionOnly = normalizeModelDetail(
      makeListModel({ civitai: { id: 999 } }),
      { civitai: { id: 999 }, model: { description: 'REMOTE MODEL DOC' } } as never,
    )!
    expect(versionOnly.civitaiPageUrl).toBe('https://civitai.com/model-versions/999')
    expect(versionOnly.modelDescription).toBe('')
    expect(versionOnly.modelDescriptionHtml).toBe('')
  })

  it('edits local modelDescription inline and shows Notes shortcut hint', async () => {
    await mountReady({ modelDescription: 'Local model description text' })
    await click(q('detail-model-description-edit'))
    const area = q<HTMLTextAreaElement>('detail-model-description-input')
    setInput(area, 'Updated local model description')
    await nextTick()
    await click(q('detail-model-description-save'))
    expect(api.saveModelMetadata).toHaveBeenCalledWith(DETAIL_PATH, { modelDescription: 'Updated local model description' })

    await click(q('detail-notes-edit'))
    expect(q('detail-notes-save').getAttribute('title')).toContain('Ctrl/Cmd + Enter to save')
    expect(textOf(q('detail-notes'))).not.toContain('Ctrl/Cmd + Enter to save')
  })

  it('offers tag suggestions, lowercases only new tags, enforces 30 limits and skips clean Save', async () => {
    await mountReady({ tags: ['StyleOld'] })
    await click(q('detail-add-tag'))
    // Clean Save does not issue an API request.
    await click(q('detail-tags-save'))
    expect(api.saveModelMetadata).not.toHaveBeenCalled()
    expect(qExists('detail-tags-editor')).toBe(false)

    await click(q('detail-add-tag'))
    expect(qa('detail-tag-suggestion').length).toBeGreaterThanOrEqual(3)
    // Existing tag suggestion is disabled with ✓.
    const styleSuggestion = qa('detail-tag-suggestion').find((el) => el.getAttribute('data-tag') === 'style')!
    expect(styleSuggestion).toBeDefined()

    // Add custom suggestion.
    const customSug = qa('detail-tag-suggestion').find((el) => el.getAttribute('data-tag') === 'extra')!
    await click(customSug)
    // New manual mixed-case tag is lowercased; existing StyleOld untouched.
    const tagInput = q<HTMLInputElement>('detail-tag-input')
    setInput(tagInput, 'MyNewTag')
    await nextTick()
    key(tagInput, 'Enter')
    await nextTick()
    // Move buttons removed; drag 'extra' handle left of 'StyleOld' midpoint to reorder.
    expect(qa('detail-tag-move-prev')).toHaveLength(0)
    expect(qa('detail-tag-move-next')).toHaveLength(0)
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-tag-sort-chip')) {
        const src = Number(this.getAttribute('data-source-index'))
        const left = src * 120
        return { left, top: 100, right: left + 100, bottom: 128, width: 100, height: 28, x: left, y: 100, toJSON: () => ({}) } as DOMRect
      }
      return new DOMRect(0, 0, 100, 28)
    })
    try {
      const handle = qa('detail-tag-drag-handle').find((el) => el.closest('[data-source-index]')?.getAttribute('data-source-index') === '1')!
      handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 130, clientY: 110, button: 0 }))
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 120, clientY: 110 }))
      await nextTick()
      expect(qExists('detail-tag-drag-ghost')).toBe(true)
      expect(textOf(q('detail-tag-drag-ghost'))).toContain('extra')
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 15, clientY: 110 }))
      await nextTick()
      expect(qExists('detail-tag-drop-placeholder')).toBe(true)
      document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 15, clientY: 110 }))
      await nextTick()
      expect(qExists('detail-tag-drag-ghost')).toBe(false)
    } finally {
      rectSpy.mockRestore()
    }
    expect(qa('detail-tag-draft-chip').map((el) => textOf(el))).toEqual(['extra', 'StyleOld', 'mynewtag'])
    // Let trailing-click swallow timer expire before clicking Save (mirrors real pointer timing).
    await new Promise((resolve) => setTimeout(resolve, 5))
    await click(q('detail-tags-save'))
    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    expect(api.saveModelMetadata.mock.calls[0]?.[1]).toEqual({ tags: ['extra', 'StyleOld', 'mynewtag'] })
  })

  it('rejects overlong or duplicate tags with explicit validation errors', async () => {
    await mountReady({ tags: ['existing'] })
    await click(q('detail-add-tag'))
    const input = q<HTMLInputElement>('detail-tag-input')
    setInput(input, 'x'.repeat(31))
    await nextTick()
    key(input, 'Enter')
    await settle()
    expect(textOf(q('detail-inline-error'))).toContain('30 characters')

    setInput(input, 'EXISTING')
    await nextTick()
    key(input, 'Enter')
    await settle()
    expect(textOf(q('detail-inline-error'))).toContain('already exists')
  })

  it('splits pasted strength ranges into min/max, saves Usage on Enter, and keeps unparsable legacy range strings', async () => {
    const legacy = { strength_range: 'unparsed-custom-range' }
    expect(usageDraftFromTips({ strength_range: '0.6 ~ 1.2' })).toMatchObject({ strengthMin: '0.6', strengthMax: '1.2' })
    const preserved = buildUsageTipsFromDraft(legacy, usageDraftFromTips(legacy))
    expect(preserved.tips?.strength_range).toBe('unparsed-custom-range')

    await mountReady()
    await click(q('detail-usage-tips-add'))
    const minInput = q<HTMLInputElement>('detail-usage-min')
    setInput(minInput, '0.6~1.2')
    await nextTick()
    expect(q<HTMLInputElement>('detail-usage-min').value).toBe('0.6')
    expect(q<HTMLInputElement>('detail-usage-max').value).toBe('1.2')

    key(q('detail-usage-strength'), 'Enter')
    await settle()
    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    const savedTips = JSON.parse(String(api.saveModelMetadata.mock.calls[0]?.[1]?.usage_tips || '{}'))
    expect(savedTips).toMatchObject({ strength_min: 0.6, strength_max: 1.2 })
  })

  it('supports searchable Base combobox with filename Suggested, keyboard selection and custom value', async () => {
    await mountReady({ file_name: 'pony_lora.safetensors' })
    await click(q('detail-edit-base-model'))
    const input = q<HTMLInputElement>('detail-base-input')
    expect(input.tagName).toBe('INPUT')
    input.focus()
    await settle()
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(textOf(q('detail-base-options'))).toContain('Suggested')
    expect(textOf(q('detail-base-options'))).toContain('Pony')

    key(input, 'ArrowDown')
    key(input, 'Enter')
    await settle()
    expect(input.value).toBe('Pony V7')
    expect(input.getAttribute('aria-expanded')).toBe('false')

    // Custom non-listed value row -> Use "..." option -> Save.
    input.focus()
    await settle()
    setInput(input, 'Custom Base XYZ')
    await nextTick()
    const customOption = qa('detail-base-option').find((el) => el.getAttribute('data-value') === 'Custom Base XYZ')!
    expect(customOption).toBeDefined()
    await click(customOption)
    expect(input.value).toBe('Custom Base XYZ')
    await click(q('detail-base-save'))
    expect(api.saveModelMetadata).toHaveBeenCalledWith(DETAIL_PATH, { base_model: 'Custom Base XYZ' })
  })
})
