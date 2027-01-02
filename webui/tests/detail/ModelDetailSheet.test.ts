import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import {
  DETAIL_PATH,
  makeDetailMetadata,
  makeListModel,
  makeSettings,
  makeVersions,
} from './sheetFixtures'
import { resetI18n } from '../components/fixtures'
import type { AppSettings, LoraDetailsResponse, LoraModel } from '@/api/types'
import { ApiError } from '@/api/http'
import { useToastStore } from '@/stores/toasts'

const api = vi.hoisted(() => ({
  fetchLoraDetails: vi.fn(),
  fetchCivitaiVersions: vi.fn(),
  fetchLoraUpdateVersionsRecord: vi.fn(),
  fetchExampleImageFiles: vi.fn(),
  fetchMediaBlob: vi.fn(),
  setPreviewFromUrl: vi.fn(),
  replacePreview: vi.fn(),
  setExampleNsfwLevel: vi.fn(),
  deleteExampleImage: vi.fn(),
  importExampleImages: vi.fn(),
  openModelFileLocation: vi.fn().mockResolvedValue({ success: true }),
  openModelSidecarLocation: vi.fn().mockResolvedValue({ success: true }),
  calculateModelHash: vi.fn().mockResolvedValue({ success: true, sha256: 'c660c4c5530123456789abcdef8024f9', hash_status: 'completed' }),
  convertLegacyModel: vi.fn().mockResolvedValue({ success: true, new_file_path: '/models/up.safetensors' }),
  fetchBaseModels: vi.fn().mockResolvedValue([]),
  saveModelMetadata: vi.fn().mockResolvedValue({ success: true }),
  fetchCreators: vi.fn().mockResolvedValue({ creators: [], total: 0, libraryTotal: 0 }),
  fetchTrainedWords: vi.fn().mockResolvedValue({ trainedWords: [], classTokens: [] }),
  fetchModelSources: vi.fn().mockResolvedValue([]),
  renameModelFile: vi.fn().mockResolvedValue({ success: true }),
  relinkModelCivitai: vi.fn().mockResolvedValue({ success: true }),
  setModelSourceUrl: vi.fn().mockResolvedValue({ success: true }),
  deleteModelByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
  fetchPriorityTags: vi.fn().mockResolvedValue([]),
}))

const clipboard = vi.hoisted(() => ({
  copyText: vi.fn(),
}))

vi.mock('@/api/lora', () => api)
vi.mock('@/lib/clipboard', () => clipboard)

interface SheetProps {
  open?: boolean
  filePath?: string | null
  initialModel?: LoraModel | null
  favorite?: boolean
  favoritePending?: boolean
  settings?: AppSettings
  hasPrev?: boolean
  hasNext?: boolean
  resourceKind?: 'loras' | 'checkpoints' | 'embeddings' | 'wildcards' | 'workflows' | 'other'
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const wrappers: VueWrapper[] = []
const queryClients: QueryClient[] = []
const toasts: Pinia[] = []

function mountSheet(props: SheetProps = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, gcTime: Infinity },
      mutations: { retry: 0 },
    },
  })
  queryClients.push(queryClient)
  const wrapper = mount(ModelDetailSheet, {
    props: {
      open: true,
      filePath: DETAIL_PATH,
      initialModel: makeListModel(),
      settings: makeSettings(),
      ...props,
    },
    global: {
      plugins: [pinia, [VueQueryPlugin, { queryClient }]],
    },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  toasts.push(pinia)
  return { wrapper, pinia, queryClient, toast: useToastStore(pinia) }
}

async function mountReady(detailOverrides: Record<string, unknown> = {}, props: SheetProps = {}) {
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata(detailOverrides) })
  const mounted = mountSheet({ filePath: DETAIL_PATH, initialModel: makeListModel(), ...props })
  await settle()
  return mounted
}

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const element = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!element) {
    throw new Error(`Missing [data-testid="${testId}"]. Body excerpt: ${document.body.innerHTML.slice(0, 600)}`)
  }
  return element
}

function qa<T extends HTMLElement = HTMLElement>(testId: string): T[] {
  return Array.from(document.body.querySelectorAll<T>(`[data-testid="${testId}"]`))
}

function qExists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

function textOf(element: Element): string {
  return (element.textContent || '').replace(/\s+/g, ' ').trim()
}

async function click(element: Element): Promise<void> {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
  await nextTick()
}

function dispatchKey(target: EventTarget, key: string, init: KeyboardEventInit = {}): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
}

function toastMessages(toast: ReturnType<typeof useToastStore>): string[] {
  return toast.items.map((item) => item.message)
}

beforeEach(() => {
  resetI18n()
  localStorage.removeItem('lora_manager_preview_source_hints')
  api.fetchLoraDetails.mockReset()
  api.fetchCivitaiVersions.mockReset()
  api.fetchLoraUpdateVersionsRecord.mockReset()
  api.fetchExampleImageFiles.mockReset()
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchMediaBlob.mockReset()
  api.fetchMediaBlob.mockResolvedValue(new Blob(['preview-bytes'], { type: 'image/png' }))
  api.setPreviewFromUrl.mockReset()
  api.setPreviewFromUrl.mockResolvedValue({
    success: true,
    preview_url: '/loras_static/images/updated.jpg',
    preview_nsfw_level: 4,
  })
  api.replacePreview.mockReset()
  api.replacePreview.mockResolvedValue({
    success: true,
    preview_url: '/loras_static/images/updated-local.png',
    preview_nsfw_level: 2,
  })
  api.setExampleNsfwLevel.mockReset()
  api.setExampleNsfwLevel.mockResolvedValue({ success: true })
  api.deleteExampleImage.mockReset()
  api.deleteExampleImage.mockResolvedValue({ success: true })
  api.importExampleImages.mockReset()
  api.importExampleImages.mockResolvedValue({ success: true, files: [], errors: [] })
  api.deleteModelByPath.mockReset()
  api.deleteModelByPath.mockResolvedValue({ success: true, batch_id: 'batch-1' })
  api.undoDeleteBatch.mockReset()
  api.undoDeleteBatch.mockResolvedValue({ success: true })
  api.openModelSidecarLocation.mockReset()
  api.openModelSidecarLocation.mockResolvedValue({ success: true })
  clipboard.copyText.mockReset()
  clipboard.copyText.mockResolvedValue(undefined)
  delete (window as unknown as { __detailXss?: boolean }).__detailXss
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) {
    try {
      wrapper.unmount()
    } catch {
      /* already detached */
    }
  }
  for (const client of queryClients.splice(0)) client.clear()
  for (const pinia of toasts.splice(0)) {
    try {
      useToastStore(pinia).clearAll()
    } catch {
      /* ignore */
    }
  }
  document.body.innerHTML = ''
  resetI18n()
  vi.restoreAllMocks()
})

describe('ModelDetailSheet — overview with initial model and details', () => {
  it('renders the title, tags, trigger words, usage tips, notes, descriptions and creator', async () => {
    const { wrapper } = await mountReady({ update_available: true }, { favorite: true })

    expect(qExists('detail-sheet')).toBe(true)
    expect(qExists('detail-loading')).toBe(false)
    expect(api.fetchLoraDetails.mock.calls[0][0]).toBe(DETAIL_PATH)

    const title = q('detail-title')
    expect(textOf(title)).toBe('Elden Ring - Yoshitaka Amano')
    expect(title.tagName).toBe('H1')
    expect(title.classList.contains('font-semibold')).toBe(true)

    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(dialog?.getAttribute('aria-labelledby')).toBe(title.id)

    // Breadcrumb is the single type kicker; Base model lives in context rows.
    expect(textOf(q('detail-breadcrumb'))).toBe('LoRA')
    expect(textOf(q('detail-breadcrumb'))).not.toContain('Flux.1 D')

    // Creator row: avatar, name and updated date; Update badge lives only on Versions tab.
    expect(q('detail-creator-name').textContent?.trim()).toBe('Alicient')
    expect(q('detail-creator-avatar').getAttribute('src')).toBe('https://image.civitai.com/avatar.jpeg')
    expect(q('detail-updated').textContent?.trim()).toMatch(/^Updated /)
    expect(qExists('detail-update-chip')).toBe(false)
    expect(textOf(q('detail-versions-update-badge'))).toBe('Update')

    // Tags: base chip + first 12 tags.
    expect(textOf(q('detail-base-chip'))).toBe('Flux.1 D')
    expect(q('detail-tags').contains(q('detail-base-chip'))).toBe(false)
    expect(qa('detail-tag').map((tag) => tag.textContent?.trim())).toEqual(['style', 'fantasy', 'painting'])

    // Trigger words.
    expect(qa('detail-trigger-word').map((word) => textOf(word))).toEqual(['elden ring style', 'yoshitaka amano'])
    expect(qa('detail-trigger-word')[0]!.getAttribute('title')).toBe('elden ring style')
    expect(textOf(q('detail-trigger-words-card'))).not.toContain('Click any word to copy it.')

    // Usage tips.
    const tips = qa('detail-usage-tip').map((tip) => textOf(tip))
    expect(tips.some((tip) => tip.includes('0.8'))).toBe(true)
    expect(tips.some((tip) => tip.includes('0.5'))).toBe(true)
    expect(tips.some((tip) => tip.includes('Clip Skip 2'))).toBe(true)
    // Inter (not mono uppercase) section headings.
    expect(q('detail-trigger-words-card').querySelector('h2')?.classList.contains('font-sans')).toBe(true)

    // Notes.
    expect(textOf(q('detail-notes'))).toContain('Works best around 0.8 weight')

    // Sanitized descriptions: markup survives, scripts are stripped.
    const description = q('detail-description')
    expect(description.innerHTML).toContain('Version notes')
    expect(description.innerHTML).toContain('<strong>bold</strong>')
    expect(description.innerHTML.toLowerCase()).not.toContain('<script')
    expect(document.body.innerHTML).not.toContain('__detailXss')
    expect((window as unknown as { __detailXss?: boolean }).__detailXss).toBeUndefined()
    expect(textOf(q('detail-model-description'))).toContain('Model notes')
    expect(textOf(q('detail-model-description'))).toContain('Full model description.')

    // Favorite uses the effective parent override.
    const favorite = q('detail-favorite')
    expect(favorite.getAttribute('aria-pressed')).toBe('true')
    expect(favorite.getAttribute('aria-label')).toBe('Remove from favorites')
    expect(favorite.classList.contains('text-gold')).toBe(true)
    expect(favorite.querySelector('svg')?.getAttribute('fill')).toBe('currentColor')

    // Source link targets Civitai in a new tab.
    const source = q('detail-source-link')
    expect(source.tagName).toBe('A')
    expect(source.getAttribute('href')).toBe('https://civitai.com/models/667004?modelVersionId=746484')
    expect(source.getAttribute('target')).toBe('_blank')
    expect(source.getAttribute('rel')).toBe('noopener noreferrer')
    expect(textOf(source)).toContain('View on Civitai')
  })

  it('renders every trigger word in full with the word itself as the chip tooltip', async () => {
    const words = [
      'elden ring style',
      'a deliberately long trigger phrase that must wrap instead of being cut off with an ellipsis',
      ...Array.from({ length: 18 }, (_, index) => `trigger-${index + 1}`),
    ]
    await mountReady({ civitai: { ...makeDetailMetadata().civitai, trainedWords: words } })

    const chips = qa('detail-trigger-word')
    expect(chips.map((chip) => textOf(chip))).toEqual(words)
    expect(chips.every((chip) => chip.getAttribute('title') === textOf(chip))).toBe(true)
    expect(chips.every((chip) => chip.querySelector('.truncate') === null)).toBe(true)
    expect(chips[1]!.getAttribute('aria-label')).toContain(words[1]!)
    expect(qExists('detail-triggers-expand')).toBe(false)
  })

  it('only paints the collapse fade over Notes and About when their collapsed text overflows', async () => {
    await mountReady()

    // Short notes/description fit the 4-line clamp: no gradient overlay over the last line.
    const notesHost = q('detail-notes-text').parentElement as HTMLElement
    const aboutHost = q('detail-description').parentElement as HTMLElement
    expect(notesHost.classList.contains('is-clamped')).toBe(false)
    expect(aboutHost.classList.contains('is-clamped')).toBe(false)
    expect(qExists('detail-notes-toggle')).toBe(false)
    expect(qExists('detail-about-toggle')).toBe(false)
  })

  it('shows the collapse fade and Show more only when collapsed Notes or About overflow', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(80)
    await mountReady()

    expect((q('detail-notes-text').parentElement as HTMLElement).classList.contains('is-clamped')).toBe(true)
    expect((q('detail-description').parentElement as HTMLElement).classList.contains('is-clamped')).toBe(true)
    expect(q('detail-notes-toggle').getAttribute('aria-expanded')).toBe('false')
    expect(q('detail-about-toggle').getAttribute('aria-expanded')).toBe('false')
  })

  it('renders compact context rows and a quiet copyable hash/ID footnote without In-library filler', async () => {
    await mountReady()

    expect(textOf(q('detail-meta-file'))).toBe('elden_style')
    expect(q('detail-meta-file').getAttribute('title')).toBe('elden_style.safetensors')
    expect(textOf(q('detail-meta-size'))).toBe('18.4 MB')
    expect(textOf(q('detail-meta-location'))).toBe('/models/loras/Flux.1 D/style/')
    expect(q('detail-meta-location').getAttribute('title')).toBe('/models/loras/Flux.1 D/style/')
    expect(textOf(q('detail-meta-base'))).toBe('Flux.1 D')
    // Plain accent text (no padded chip) so Base model aligns with File name / Location.
    expect(q('detail-base-chip').className).not.toContain('px-')
    expect(q('detail-base-chip').className).not.toContain('bg-accent-soft')
    expect(q('detail-base-chip').className).toContain('text-accent')
    expect(qExists('detail-type-row')).toBe(false)
    expect(qExists('detail-model-type')).toBe(false)

    expect(textOf(q('detail-meta-sha'))).toBe('c660c4c5…8024f9')
    expect(q('detail-meta-sha').getAttribute('title')).toBe('c660c4c5530123456789abcdef8024f9')
    expect(textOf(q('detail-meta-version-id'))).toBe('746484')
    expect(textOf(q('detail-meta-model-id'))).toBe('667004')
    expect(q('detail-id-footer').contains(q('detail-meta-model-id'))).toBe(true)
    expect(q('detail-hash-footer').querySelectorAll('.lm-hash-group')).toHaveLength(2)
    // Sentence-case sans labels and translated Model ID / Version ID labels.
    expect(Array.from(q('detail-file-info').querySelectorAll('.lm-context-label')).map((el) => el.textContent?.trim())).toEqual([
      'File name',
      'Location',
      'Base model',
    ])
    const hashKinds = Array.from(q('detail-hash-footer').querySelectorAll('.lm-hash-kind')).map((el) => el.textContent?.trim())
    expect(hashKinds).toContain('Model ID')
    expect(hashKinds).toContain('Version ID')
    expect(qExists('detail-in-library')).toBe(false)
    expect(qExists('detail-generated-with')).toBe(false)
    expect(qExists('detail-the-look')).toBe(false)
    expect(q('detail-file-info').querySelectorAll('.lm-context-row')).toHaveLength(3)

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog.className).toContain('lg:w-[min(1264px,calc(100vw-64px))]')
    expect(dialog.className).toContain('lg:h-[min(884px,calc(100dvh-48px))]')
    expect(dialog.className).toContain('md:bottom-4')
    expect(q('detail-showcase').className).toContain('lg:w-[clamp(440px,44vw,580px)]')
  })

  it('keeps H1 on model_name while card model_name_display prefers file_name', async () => {
    await mountReady({}, { settings: makeSettings({ model_name_display: 'file_name' }) })
    expect(textOf(q('detail-title'))).toBe('Elden Ring - Yoshitaka Amano')
    expect(textOf(q('detail-meta-file'))).toBe('elden_style')
  })

  it.each([
    ['dora', 'loras', 'DoRA'],
    ['diffusion_model', 'checkpoints', 'Diffusion Model'],
    ['vae', 'other', 'VAE'],
    ['text_encoder', 'other', 'Text Encoder'],
  ] as const)('shows the full model type %s only in the header kicker', async (subType, resourceKind, expected) => {
    const { wrapper } = await mountReady(
      { sub_type: subType },
      { resourceKind, initialModel: makeListModel({ sub_type: subType }) },
    )
    expect(textOf(q('detail-breadcrumb'))).toBe(expected)
    expect(qExists('detail-type-row')).toBe(false)
    wrapper.unmount()
  })

  it('falls back to the creator initial when there is no avatar image', async () => {
    const base = makeDetailMetadata()
    const civitai = { ...(base.civitai || {}), creator: { username: 'Alicient' } }
    await mountReady({ civitai })

    expect(textOf(q('detail-creator-name'))).toBe('Alicient')
    expect(textOf(q('detail-creator-avatar'))).toBe('A')
    expect(q('detail-creator-avatar').tagName).toBe('SPAN')
  })

  it('shows initial list data immediately while details load, then enriches it', async () => {
    const deferred = createDeferred<LoraDetailsResponse>()
    api.fetchLoraDetails.mockReturnValue(deferred.promise)
    const { wrapper } = mountSheet({ filePath: DETAIL_PATH, initialModel: makeListModel() })
    await settle()

    // List data paints immediately: no skeleton, only the list tags, and the
    // Examples tab is present with an empty count until details arrive.
    expect(qExists('detail-loading')).toBe(false)
    expect(textOf(q('detail-title'))).toBe('Elden Ring - Yoshitaka Amano')
    expect(qExists('detail-tab-examples')).toBe(true)
    expect(textOf(q('detail-tab-examples'))).toContain('0')
    expect(qa('detail-tag').map((tag) => textOf(tag))).toEqual(['style'])
    expect(textOf(q('detail-meta-size'))).toBe('18.4 MB')

    deferred.resolve({ success: true, metadata: makeDetailMetadata() })
    await settle()

    expect(qExists('detail-tab-examples')).toBe(true)
    expect(qa('detail-trigger-word')).toHaveLength(2)
    expect(qa('detail-tag')).toHaveLength(3)
    expect(qExists('detail-warning')).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('counts image and video examples on the tab', async () => {
    await mountReady()

    expect(textOf(q('detail-tab-examples'))).toContain('Examples')
    const count = q('detail-tab-examples').querySelector('[data-testid="detail-tab-count"]')
    expect(textOf(count as Element)).toBe('3')
    expect(qExists('detail-tab-versions')).toBe(true)
    expect(qa('detail-example-image')).toHaveLength(0)
  })

  it('caps tags at 4 on one compact row and appends a +N chip', async () => {
    const tags = Array.from({ length: 15 }, (_, index) => `tag-${index + 1}`)
    await mountReady({ tags })
    expect(qa('detail-tag').map((tag) => textOf(tag))).toEqual(tags.slice(0, 4))
    expect(textOf(q('detail-tags-more'))).toBe('+11')
    expect(q('detail-tags-more').getAttribute('title')).toBe(tags.slice(4).join(', '))
  })

  it('renders muted empty states and an empty Examples gallery when unsupported', async () => {
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: makeDetailMetadata({
        base_model: 'Unknown',
        civitai: null,
        tags: [],
        notes: '',
        description: '',
        modelDescription: '',
        usage_tips: {},
        sha256: '',
        preview_url: null,
        preview_nsfw_level: 0,
      }),
    })
    const { wrapper } = mountSheet({
      filePath: DETAIL_PATH,
      initialModel: makeListModel({ base_model: 'Unknown', civitai: null, tags: [], preview_url: null, update_available: false }),
    })
    await settle()

    expect(qExists('detail-tab-overview')).toBe(true)
    expect(qExists('detail-tab-examples')).toBe(true)
    expect(qExists('detail-tab-versions')).toBe(false)
    expect(api.fetchCivitaiVersions).not.toHaveBeenCalled()
    expect(qExists('detail-source-link')).toBe(false)

    expect(textOf(q('detail-no-trigger-words'))).toBe('No trigger word needed')
    expect(qExists('detail-copy-all-trigger-words')).toBe(false)
    expect(qExists('detail-usage-add-param')).toBe(false)
    expect(qExists('detail-edit-tags')).toBe(false)
    expect(textOf(q('detail-meta-base'))).toBe('Unknown')
    expect(q('detail-base-chip').classList.contains('text-muted')).toBe(true)
    expect(q('detail-base-chip').classList.contains('text-accent')).toBe(false)
    expect(textOf(q('detail-no-usage-tips'))).toBe('—')
    expect(q('detail-no-usage-tips').tagName).toBe('SPAN')
    expect(q('detail-usage-tips-card').classList.contains('lm-ov-usage--empty')).toBe(true)
    expect(qExists('detail-usage-editor')).toBe(false)
    expect(qExists('detail-usage-tips-add')).toBe(true)
    await click(q('detail-usage-tips-add'))
    expect(qExists('detail-usage-editor')).toBe(true)
    expect(qExists('detail-notes')).toBe(true)
    expect(q('detail-notes-edit').querySelector('svg')).not.toBeNull()
    expect(qExists('detail-no-description')).toBe(false)
    expect(qExists('detail-description')).toBe(false)
    expect(qExists('detail-model-description')).toBe(false)

    // No examples → the showcase keeps the preview stage but hides the
    // filmstrip, add tile, count caption and empty-state explanation.
    expect(qExists('detail-showcase-thumbs')).toBe(false)
    expect(qExists('detail-showcase-add')).toBe(false)
    expect(qExists('detail-showcase-caption')).toBe(false)
    expect(qExists('detail-examples-count')).toBe(false)
    const gallery = q<HTMLButtonElement>('detail-gallery-open')
    expect(gallery.disabled).toBe(false)
    await click(gallery)
    expect(qExists('detail-examples')).toBe(true)
    expect(q('detail-tab-examples').getAttribute('aria-selected')).toBe('true')
    expect(qExists('detail-examples-empty')).toBe(true)
    expect(qExists('detail-examples-grid')).toBe(false)
    expect(qExists('detail-empty-settings')).toBe(true)
    await click(q('detail-gallery-open'))
    expect(q('detail-tab-overview').getAttribute('aria-selected')).toBe('true')

    // Missing preview falls back to the placeholder and missing ids show a dash.
    expect(q('detail-hero-image').tagName).not.toBe('IMG')
    expect(q('detail-hero-image').getAttribute('data-fallback')).toBe('true')
    expect(textOf(q('detail-meta-sha'))).toBe('—')
    expect(qExists('detail-copy-hash')).toBe(false)
    expect(qExists('detail-meta-version-id')).toBe(false)
    expect(qExists('detail-meta-model-id')).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})

describe('ModelDetailSheet — actions and emits', () => {
  it('emits toggle-favorite with the target path and the next state', async () => {
    const { wrapper } = await mountReady({}, { favorite: undefined, initialModel: makeListModel({ favorite: true }) })

    const favorite = q('detail-favorite')
    expect(favorite.getAttribute('aria-pressed')).toBe('true')
    expect(favorite.getAttribute('aria-label')).toBe('Remove from favorites')

    await click(favorite)
    expect(wrapper.emitted('toggle-favorite')).toEqual([[DETAIL_PATH, false]])

    // An explicit parent override wins over the normalized cached value.
    await wrapper.setProps({ favorite: false })
    await settle()
    const unfavorited = q('detail-favorite')
    expect(unfavorited.getAttribute('aria-pressed')).toBe('false')
    expect(unfavorited.getAttribute('aria-label')).toBe('Add to favorites')
    expect(unfavorited.classList.contains('text-gold')).toBe(false)

    await click(unfavorited)
    expect(wrapper.emitted('toggle-favorite')).toEqual([
      [DETAIL_PATH, false],
      [DETAIL_PATH, true],
    ])
  })

  it('disables the favorite button while pending and never emits', async () => {
    const { wrapper } = await mountReady({}, { favorite: false, favoritePending: true })

    const favorite = q<HTMLButtonElement>('detail-favorite')
    expect(favorite.disabled).toBe(true)
    expect(favorite.getAttribute('aria-pressed')).toBe('false')
    expect(favorite.getAttribute('aria-busy')).toBe('true')
    expect(favorite.querySelector('svg')).not.toBeNull()

    await click(favorite)
    expect(wrapper.emitted('toggle-favorite')).toBeUndefined()

    await wrapper.setProps({ favoritePending: false })
    await settle()
    await click(q('detail-favorite'))
    expect(wrapper.emitted('toggle-favorite')).toEqual([[DETAIL_PATH, true]])
  })

  it('removes Copy syntax, full Edit metadata and the More copy menu from detail header', async () => {
    await mountReady()
    expect(qExists('detail-copy-syntax')).toBe(false)
    expect(qExists('detail-more')).toBe(false)
    expect(qExists('detail-edit')).toBe(false)
    const del = q('detail-delete-model')
    expect(del.classList.contains('bg-danger/10')).toBe(false)
    expect(del.parentElement?.classList.contains('ml-auto')).toBe(true)
  })

  it('copies trigger words, SHA256 and each ID directly from their field rows without a Copy location button', async () => {
    const { toast } = await mountReady()
    await click(qa('detail-trigger-word')[0])
    // Single-click copy waits 220ms so double-click can cancel it.
    expect(clipboard.copyText).not.toHaveBeenCalledWith('elden ring style')
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('elden ring style')
    expect(toastMessages(toast).at(-1)).toBe('Copied to clipboard')
    expect(toastMessages(toast).at(-1)).not.toContain('elden ring style')
    expect(qExists('detail-copy-all-trigger-words')).toBe(false)

    expect(qExists('detail-copy-location')).toBe(false)
    await click(q('detail-copy-hash'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('c660c4c5530123456789abcdef8024f9')
    await click(q('detail-copy-model-id'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('667004')
    await click(q('detail-copy-version-id'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('746484')

    clipboard.copyText.mockRejectedValueOnce(new Error('denied'))
    await click(q('detail-copy-hash'))
    expect(toast.items.at(-1)).toMatchObject({ kind: 'error' })
  })

  it('shows Open metadata location only in centralized sidecar mode with stable row columns', async () => {
    const { wrapper } = await mountReady(
      {},
      { settings: { ...makeSettings(), sidecar_storage_mode: 'centralized' } },
    )
    expect(qExists('detail-copy-location')).toBe(false)
    const sidecarBtn = q('detail-open-sidecar-location')
    expect(sidecarBtn.getAttribute('title')).toBe('Open metadata location')
    expect(sidecarBtn.getAttribute('aria-label')).toBe('Open metadata location')
    const row = sidecarBtn.parentElement!
    expect(row.classList.contains('lm-context-row--three')).toBe(false)
    expect(row.children).toHaveLength(4)
    expect(row.lastElementChild).toBe(q('detail-open-location'))
    wrapper.unmount()
    document.body.innerHTML = ''

    await mountReady({}, { settings: { ...makeSettings(), sidecar_storage_mode: 'alongside' } })
    expect(qExists('detail-open-sidecar-location')).toBe(false)
    const locationRow = q('detail-meta-location').parentElement!
    expect(locationRow.classList.contains('lm-context-row--three')).toBe(true)
    expect(locationRow.children).toHaveLength(3)
  })

  it('opens sidecar location for the full model file path with clipboard fallback and error toast', async () => {
    const { toast } = await mountReady(
      {},
      { settings: { ...makeSettings(), sidecar_storage_mode: 'centralized' } },
    )
    await click(q('detail-open-sidecar-location'))
    expect(api.openModelSidecarLocation).toHaveBeenCalledTimes(1)
    expect(api.openModelSidecarLocation).toHaveBeenCalledWith(DETAIL_PATH)
    expect(toastMessages(toast)).toContain('Metadata location opened successfully')

    api.openModelSidecarLocation.mockResolvedValueOnce({
      success: true,
      mode: 'clipboard',
      path: '/sidecars/loras-abcd1234/Flux.1 D/model.metadata.json',
    })
    await click(q('detail-open-sidecar-location'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith(
      '/sidecars/loras-abcd1234/Flux.1 D/model.metadata.json',
    )
    expect(toastMessages(toast)).toContain(
      'Path copied to clipboard: /sidecars/loras-abcd1234/Flux.1 D/model.metadata.json',
    )

    api.openModelSidecarLocation.mockRejectedValueOnce(new Error('Sidecar does not exist yet'))
    await click(q('detail-open-sidecar-location'))
    expect(toast.items.at(-1)).toMatchObject({ kind: 'error', message: 'Failed to open metadata location' })
  })

  it('edits Model name and Version name in place with field-only payloads and Escape isolation', async () => {
    const { wrapper } = await mountReady()
    await click(q('detail-edit-model-name'))
    expect(qExists('edit-metadata-modal')).toBe(false)
    const nameInput = q<HTMLInputElement>('detail-model-name-input')
    nameInput.value = 'Renamed Model Only'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-model-name-save'))
    expect(api.saveModelMetadata).toHaveBeenLastCalledWith(DETAIL_PATH, { model_name: 'Renamed Model Only' })

    await click(q('detail-edit-version-name'))
    const verInput = q<HTMLInputElement>('detail-version-input')
    verInput.value = 'Discarded version'
    verInput.dispatchEvent(new Event('input', { bubbles: true }))
    verInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('detail-version-input')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('edits Trigger Words in chip edit mode preserving internal commas and supports add/remove/Cancel', async () => {
    await mountReady()
    await click(q('detail-edit-triggers'))
    const chipInputs = qa<HTMLInputElement>('detail-trigger-chip-input')
    expect(chipInputs.length).toBe(2)
    chipInputs[0].value = 'rim lighting, neon glow'
    chipInputs[0].dispatchEvent(new Event('input', { bubbles: true }))
    const addInput = q<HTMLInputElement>('detail-trigger-add-input')
    addInput.value = 'new phrase'
    addInput.dispatchEvent(new Event('input', { bubbles: true }))
    await click(q('detail-trigger-add-btn'))
    await click(qa('detail-trigger-remove')[1]) // remove original second phrase
    await click(q('detail-triggers-save'))
    expect(api.saveModelMetadata).toHaveBeenLastCalledWith(DETAIL_PATH, {
      civitai: { trainedWords: ['rim lighting, neon glow', 'new phrase'] },
    })

    // Cancel/Escape does not call API again and does not close the sheet.
    const callsBefore = api.saveModelMetadata.mock.calls.length
    await click(q('detail-edit-triggers'))
    q<HTMLInputElement>('detail-trigger-add-input').value = 'discard me'
    await click(q('detail-triggers-cancel'))
    expect(api.saveModelMetadata.mock.calls.length).toBe(callsBefore)
    expect(qExists('detail-sheet')).toBe(true)
  })

  it('edits Usage Tips inline with numeric validation and no full form modal', async () => {
    await mountReady()
    await click(q('detail-usage-tips-add'))
    expect(qExists('detail-usage-editor')).toBe(true)
    expect(qExists('edit-metadata-modal')).toBe(false)
    const strength = q<HTMLInputElement>('detail-usage-strength')
    strength.value = 'abc'
    strength.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-usage-save'))
    expect(textOf(q('detail-inline-error'))).toContain('must be a number')

    strength.value = '0.65'
    strength.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-usage-save'))
    const patch = api.saveModelMetadata.mock.calls.at(-1)?.[1] as { usage_tips: string }
    expect(JSON.parse(patch.usage_tips)).toMatchObject({ strength: 0.65 })
  })

  it('renames the filename stem inline through the dedicated rename API and emits new path', async () => {
    const { wrapper } = await mountReady()
    api.renameModelFile.mockResolvedValueOnce({ success: true, new_file_path: '/models/loras/Flux.1 D/style/renamed_stem.safetensors' })
    await click(q('detail-edit-file-name'))
    const input = q<HTMLInputElement>('detail-file-name-input')
    expect(input.value).toBe('elden_style')
    input.value = 'renamed_stem'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-file-name-save'))
    expect(api.renameModelFile).toHaveBeenCalledWith(DETAIL_PATH, 'renamed_stem')
    expect(wrapper.emitted('path-changed')).toEqual([[ '/models/loras/Flux.1 D/style/renamed_stem.safetensors' ]])
  })

  it('shows on-demand Calculate action for lazy-hash entries and replaces it with copyable hash', async () => {
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: makeDetailMetadata({ sha256: '', hash_status: 'pending' }),
    })
    const { wrapper } = mountSheet({
      filePath: DETAIL_PATH,
      initialModel: makeListModel({ sha256: '', hash_status: 'pending' }),
    })
    await settle()
    expect(qExists('detail-calc-hash')).toBe(true)
    await click(q('detail-calc-hash'))
    expect(api.calculateModelHash).toHaveBeenCalledWith(DETAIL_PATH, 'loras')
    expect(q('detail-copy-hash').getAttribute('title')).toBe('c660c4c5530123456789abcdef8024f9')
    expect(qExists('detail-calc-hash')).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('converts a legacy checkpoint and follows it to the new path', async () => {
    const { wrapper } = mountSheet({
      filePath: DETAIL_PATH,
      initialModel: makeListModel({ legacy_format: true }),
    })
    await settle()
    await click(q('detail-convert-legacy'))
    expect(api.convertLegacyModel).toHaveBeenCalledWith(DETAIL_PATH, 'loras')
    expect(wrapper.emitted('path-changed')).toEqual([['/models/up.safetensors']])
  })

  it('offers no conversion for current formats', async () => {
    await mountReady()
    expect(qExists('detail-legacy-notice')).toBe(false)
  })

  it('emits close from the close button, focuses it on open and honors prev/next availability', async () => {
    const { wrapper } = await mountReady({}, { hasPrev: false, hasNext: false })

    expect(document.activeElement).toBe(q('detail-close'))
    expect(document.body.style.overflow).toBe('hidden')

    const prev = q<HTMLButtonElement>('detail-prev')
    const next = q<HTMLButtonElement>('detail-next')
    expect(prev.disabled).toBe(true)
    expect(next.disabled).toBe(true)
    await click(prev)
    await click(next)
    expect(wrapper.emitted('prev')).toBeUndefined()
    expect(wrapper.emitted('next')).toBeUndefined()

    await wrapper.setProps({ hasPrev: true, hasNext: true })
    await settle()
    expect((q<HTMLButtonElement>('detail-prev')).disabled).toBe(false)
    expect((q<HTMLButtonElement>('detail-next')).disabled).toBe(false)

    await click(q('detail-prev'))
    await click(q('detail-next'))
    expect(wrapper.emitted('prev')).toEqual([[]])
    expect(wrapper.emitted('next')).toEqual([[]])

    await click(q('detail-close'))
    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('emits close on Escape (window dispatch through the dialog and document dispatch)', async () => {
    const first = await mountReady()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(first.wrapper.emitted('close')).toEqual([[]])
    first.wrapper.unmount()

    const second = await mountReady()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settle()
    expect(second.wrapper.emitted('close')).toEqual([[]])
  })

  it('emits close when the overlay is pressed', async () => {
    const first = await mountReady()
    // Non-bubbling pointerdown, as a scripted backdrop event may be dispatched.
    q('detail-overlay').dispatchEvent(new Event('pointerdown', { cancelable: true }))
    await settle()
    expect(first.wrapper.emitted('close')).toEqual([[]])
    first.wrapper.unmount()
    document.body.innerHTML = ''

    const { wrapper } = await mountReady()
    const overlay = q('detail-overlay')
    overlay.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    await settle()
    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('emits close on a scripted overlay click without double-emitting for pointerdown + click', async () => {
    const first = await mountReady()
    q('detail-overlay').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await settle()
    expect(first.wrapper.emitted('close')).toEqual([[]])
    first.wrapper.unmount()
    document.body.innerHTML = ''

    const second = await mountReady()
    const overlay = q('detail-overlay')
    overlay.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await settle()
    expect(second.wrapper.emitted('close')).toEqual([[]])
  })

  it('does not render or fetch while closed', async () => {
    api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata() })
    const { wrapper } = mountSheet({ open: false, filePath: DETAIL_PATH, initialModel: makeListModel() })
    await settle()

    expect(qExists('detail-sheet')).toBe(false)
    expect(api.fetchLoraDetails).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(document.body.style.overflow).toBe('')
  })
})

describe('ModelDetailSheet — tabs, examples and NSFW', () => {
  it('switches tabs, opens the gallery, renders image and video examples and loads versions lazily', async () => {
    api.fetchCivitaiVersions.mockResolvedValue(makeVersions())
    const { wrapper } = await mountReady()

    expect(qExists('detail-overview')).toBe(true)
    expect(qExists('detail-examples')).toBe(false)
    expect(api.fetchCivitaiVersions).not.toHaveBeenCalled()

    // The gallery button switches to Examples.
    await click(q('detail-gallery-open'))
    expect(qExists('detail-examples')).toBe(true)
    expect(qExists('detail-overview')).toBe(false)
    expect(q('detail-tab-examples').getAttribute('aria-selected')).toBe('true')
    expect(q('detail-tab-overview').getAttribute('aria-selected')).toBe('false')

    const tiles = qa('detail-example-tile')
    expect(tiles).toHaveLength(3)
    expect(tiles.every((tile) => tile.tagName === 'BUTTON')).toBe(true)
    expect(tiles[0].getAttribute('aria-pressed')).toBe('true')
    expect(tiles[1].getAttribute('aria-pressed')).toBe('false')
    expect(qa('detail-example-image')).toHaveLength(2)
    expect(qa('detail-example-video')).toHaveLength(1)
    const images = qa<HTMLImageElement>('detail-example-image')
    expect(images.every((image) => image.getAttribute('loading') === 'lazy')).toBe(true)
    expect(images.every((image) => image.getAttribute('src')?.startsWith('https://image.civitai.com/'))).toBe(true)
    // The local preview reflects images[0]: that tile is the Preview role,
    // marked with a PREVIEW badge and a check for the default selection.
    expect(qa('detail-example-preview-badge')).toHaveLength(1)
    expect(textOf(q('detail-example-preview-badge'))).toBe('PREVIEW')
    expect(qa('detail-example-active')).toHaveLength(1)
    expect(q('detail-examples-grid').classList.contains('@lg:grid-cols-3')).toBe(true)
    expect(tiles[0].parentElement?.classList.contains('aspect-square')).toBe(true)
    expect(q('detail-tab-examples').getAttribute('aria-selected')).toBe('true')

    // Rich Versions panel loads only once the tab is active.
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue({
      modelId: 667004, shouldIgnore: false, hasUpdate: true,
      versions: [
        { versionId: 746484, name: 'V1', baseModel: 'FLUX.1 D', isInLibrary: true, shouldIgnore: false, fileCount: 1, filePath: '/m/v1.safetensors' },
        { versionId: 800000, name: 'V2', baseModel: 'FLUX.1 D', isInLibrary: false, shouldIgnore: false, fileCount: 2 },
      ],
    })
    await click(q('detail-tab-versions'))
    await settle()
    expect(qExists('detail-versions')).toBe(true)
    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenCalledWith(667004, false)
    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenCalledTimes(1)
    expect(qa('rich-version-row')).toHaveLength(2)
    expect(qExists('detail-examples')).toBe(false)

    // Arrow keys move between tabs.
    await click(q('detail-tab-overview'))
    await settle()
    const overviewTab = q('detail-tab-overview')
    overviewTab.focus()
    dispatchKey(overviewTab, 'ArrowRight')
    await settle()
    expect(qExists('detail-examples')).toBe(true)
    expect(document.activeElement).toBe(q('detail-tab-examples'))
    expect(qExists('detail-overview')).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('steps through filmstrip examples, switches the stage metadata and resets after closing', async () => {
    const { wrapper } = await mountReady()

    // Preview role + remaining examples (source example civitai:0 deduplicated into Preview).
    const thumbs = qa('detail-showcase-thumb')
    expect(thumbs).toHaveLength(3)
    expect(thumbs[0].getAttribute('data-preview')).toBe('true')
    expect(thumbs.map((thumb) => thumb.getAttribute('data-example-key'))).toEqual([
      'preview',
      'civitai:1',
      'civitai:2',
    ])
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
    expect(qExists('detail-stage-badge')).toBe(false)
    expect(qExists('detail-the-look')).toBe(false)
    expect(qExists('detail-example-meta')).toBe(false)
    expect((q<HTMLButtonElement>('detail-stage-prev')).disabled).toBe(true)
    expect((q<HTMLButtonElement>('detail-stage-next')).disabled).toBe(false)

    // Selecting the video example shows it in the stage with its metadata panel.
    await click(thumbs[1])
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')
    expect(textOf(q('detail-example-meta'))).toContain('Example 02')
    expect(qExists('detail-example-meta')).toBe(true)
    expect(qExists('detail-the-look')).toBe(false)
    expect(qExists('detail-example-no-meta')).toBe(true)
    expect(q('detail-hero-video').getAttribute('src')).toBe('https://image.civitai.com/2.mp4#t=0.001')
    expect(textOf(q('detail-rating'))).toContain('R')
    expect((q<HTMLButtonElement>('detail-stage-prev')).disabled).toBe(false)

    // Arrow controls move between filmstrip entries.
    await click(q('detail-stage-next'))
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:2')
    expect(textOf(q('detail-example-meta'))).toContain('Example 03')
    expect((q<HTMLButtonElement>('detail-stage-next')).disabled).toBe(true)
    await click(q('detail-stage-prev'))
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')

    // The footer button toggles to the Examples management grid.
    await click(q('detail-gallery-open'))
    expect(qExists('detail-examples')).toBe(true)
    expect(q('detail-tab-examples').getAttribute('aria-selected')).toBe('true')
    expect(textOf(q('detail-gallery-open'))).toBe('Back to overview')
    expect(qa('detail-example-active')).toHaveLength(1)
    expect(q('detail-example-active').closest('[data-example-key]')?.getAttribute('data-example-key')).toBe('civitai:1')

    // Closing and reopening resets the tab and stage selection.
    await wrapper.setProps({ open: false })
    await settle()
    expect(qExists('detail-sheet')).toBe(false)
    await wrapper.setProps({ open: true, filePath: DETAIL_PATH, initialModel: makeListModel() })
    await settle()
    expect(qExists('detail-overview')).toBe(true)
    expect(qExists('detail-examples')).toBe(false)
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
  })

  it('resets to Overview and resets media reveal when switching models while open', async () => {
    const { wrapper } = await mountReady({ preview_nsfw_level: 8 })

    await click(q('detail-tab-examples'))
    await settle()
    expect(qExists('detail-examples')).toBe(true)
    await click(q('detail-nsfw-show'))
    expect(qExists('detail-nsfw-overlay')).toBe(false)

    const nextPath = '/models/loras/SDXL/next_model.safetensors'
    const base = makeDetailMetadata()
    const nextDetail = makeDetailMetadata({
      file_path: nextPath,
      file_name: 'next_model.safetensors',
      model_name: 'Next Model',
      folder: 'SDXL',
      base_model: 'SDXL 1.0',
      preview_url: '/loras_static/images/next.jpg',
      preview_nsfw_level: 8,
      civitai: { ...(base.civitai || {}), images: base.civitai?.images },
    })
    api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: nextDetail })
    await wrapper.setProps({
      filePath: nextPath,
      initialModel: makeListModel({
        file_path: nextPath,
        file_name: 'next_model.safetensors',
        model_name: 'Next Model',
        folder: 'SDXL',
        base_model: 'SDXL 1.0',
        preview_url: '/loras_static/images/next.jpg',
        preview_nsfw_level: 8,
      }),
    })
    await settle()

    expect(api.fetchLoraDetails.mock.calls.at(-1)?.[0]).toBe(nextPath)
    expect(textOf(q('detail-title'))).toBe('Next Model')
    expect(qExists('detail-overview')).toBe(true)
    expect(qExists('detail-examples')).toBe(false)
    expect(q('detail-tab-overview').getAttribute('aria-selected')).toBe('true')
    expect(qExists('detail-nsfw-overlay')).toBe(true)
    expect(q('detail-hero-image').getAttribute('src')).toBe('/loras_static/images/next.jpg')
  })

  it('reveals a blurred hero preview and resets the reveal when reopened', async () => {
    const { wrapper } = await mountReady({ preview_nsfw_level: 8 })

    expect(qExists('detail-nsfw-overlay')).toBe(true)
    expect(textOf(q('detail-nsfw-overlay'))).toContain('X-rated Content')
    const reveal = q('detail-nsfw-show')
    expect(textOf(reveal)).toBe('Show')

    const hero = q('detail-hero-image')
    expect(hero.classList.contains('is-blurred')).toBe(true)
    expect(hero.getAttribute('data-blurred')).toBe('true')
    expect(hero.style.getPropertyValue('--lm-blur-px')).toBe('20px')

    await click(reveal)
    expect(qExists('detail-nsfw-overlay')).toBe(false)
    const revealedHero = q('detail-hero-image')
    expect(revealedHero.classList.contains('is-blurred')).toBe(false)
    expect(revealedHero.getAttribute('data-blurred')).toBeNull()

    // Reopen: transient reveal state must reset.
    await wrapper.setProps({ open: false })
    await settle()
    await wrapper.setProps({ open: true, filePath: DETAIL_PATH, initialModel: makeListModel() })
    await settle()
    expect(qExists('detail-nsfw-overlay')).toBe(true)
    expect(q('detail-hero-image').classList.contains('is-blurred')).toBe(true)
  })

  it('does not blur when mature-content blur is disabled', async () => {
    await mountReady({ preview_nsfw_level: 16 }, { settings: makeSettings({ blur_mature_content: false }) })

    expect(qExists('detail-nsfw-overlay')).toBe(false)
    expect(q('detail-hero-image').classList.contains('is-blurred')).toBe(false)
    expect(q('detail-hero-image').getAttribute('data-blurred')).toBeNull()
  })

  it('blurs mature example tiles and reveals them from the Examples tab', async () => {
    await mountReady()

    await click(q('detail-gallery-open'))
    await settle()
    const images = qa('detail-example-image')
    const video = q('detail-example-video')
    expect(images).toHaveLength(2)
    expect(images[0].classList.contains('is-blurred')).toBe(false)
    expect(images[1].classList.contains('is-blurred')).toBe(true)
    expect(video.classList.contains('is-blurred')).toBe(true)
    expect(video.getAttribute('src')).toBe('https://image.civitai.com/2.mp4#t=0.001')
    // R-rated video and X-rated image both cross the default R threshold.
    expect(qa('detail-example-nsfw-overlay')).toHaveLength(2)
    expect(textOf(qa('detail-example-nsfw-overlay')[1])).toContain('X-rated Content')

    await click(qa('detail-example-nsfw-show')[1])
    expect(qa('detail-example-nsfw-overlay')).toHaveLength(1)
    expect(qa('detail-example-image')[1].classList.contains('is-blurred')).toBe(false)
    expect(qa('detail-example-image')[0].classList.contains('is-blurred')).toBe(false)
    await click(qa('detail-example-nsfw-show')[0])
    expect(qa('detail-example-nsfw-overlay')).toHaveLength(0)
    expect(q('detail-example-video').classList.contains('is-blurred')).toBe(false)
  })

  it('dedupes the preview source in filmstrip while keeping its PREVIEW badge in grid', async () => {
    await mountReady()

    const thumbs = qa('detail-showcase-thumb')
    expect(thumbs).toHaveLength(3)
    expect(thumbs.map((thumb) => thumb.getAttribute('data-example-key'))).toEqual([
      'preview',
      'civitai:1',
      'civitai:2',
    ])
    expect(q('detail-stage-count').textContent?.trim()).toBe('01 / 03')
    expect(thumbs.every((thumb) => thumb.querySelector('img, video'))).toBe(true)
    expect(thumbs[0].querySelector('img')?.getAttribute('src')).toBe('/loras_static/images/elden.jpg')
    expect(textOf(q('detail-examples-count'))).toContain('3 examples')
    expect(qExists('detail-preview-source')).toBe(false)

    await click(q('detail-gallery-open'))
    expect(
      document.body.querySelector('[data-testid="detail-example-preview-badge"]')?.closest('[data-example-key]')?.getAttribute('data-example-key'),
    ).toBe('civitai:0')
    const tiles = qa('detail-example-tile')
    expect(tiles).toHaveLength(3)
    expect(qa('detail-example-preview-badge')).toHaveLength(1)
    expect(
      tiles[0].parentElement?.querySelector('[data-testid="detail-example-preview-badge"]'),
    ).not.toBeNull()
    expect(qa('detail-example-source-badge').map((badge) => badge.getAttribute('data-source'))).toEqual([
      'civitai',
      'civitai',
      'civitai',
    ])
  })

  it('keeps the primary example in the showcase when there is no local preview', async () => {
    await mountReady(
      { preview_url: null },
      { initialModel: makeListModel({ preview_url: null }) },
    )

    const thumbs = qa('detail-showcase-thumb')
    expect(thumbs).toHaveLength(4)
    expect(thumbs.map((thumb) => thumb.getAttribute('data-example-key'))).toEqual([
      'preview',
      'civitai:0',
      'civitai:1',
      'civitai:2',
    ])
    expect(thumbs[1].querySelector('img')?.getAttribute('src')).toBe('https://image.civitai.com/1.jpeg')
    expect(qExists('detail-preview-source')).toBe(false)
  })

  it('blurs mature side thumbnails and reveals them without leaving Overview', async () => {
    await mountReady()

    // Preview is safe; Example 01 is deduped into Preview, so filmstrip holds
    // Preview + R-rated video + X-rated image (two blurred thumbs with Show).
    expect(qa('detail-showcase-thumb')).toHaveLength(3)
    const thumbShows = qa('detail-showcase-thumb-show')
    expect(thumbShows).toHaveLength(2)
    expect(thumbShows.map((button) => textOf(button))).toEqual(['Show', 'Show'])
    const images = Array.from(q('detail-showcase-thumbs').querySelectorAll<HTMLImageElement>('img'))
    expect(images).toHaveLength(2)
    expect(images[0].classList.contains('is-blurred')).toBe(false)
    expect(images[1].classList.contains('is-blurred')).toBe(true)

    await click(thumbShows[1])
    // Revealing the thumbnail does not switch tabs.
    expect(qExists('detail-overview')).toBe(true)
    expect(qa('detail-showcase-thumb-show')).toHaveLength(1)
    expect(qExists('detail-showcase-thumbs')).toBe(true)

    // The reveal is shared with the Examples tab; the R-rated video stays
    // blurred until it is also revealed there.
    await click(q('detail-tab-examples'))
    await settle()
    const tiles = qa('detail-example-image')
    expect(tiles).toHaveLength(2)
    expect(tiles[0].classList.contains('is-blurred')).toBe(false)
    expect(tiles[1].classList.contains('is-blurred')).toBe(false)
    expect(qa('detail-example-nsfw-overlay')).toHaveLength(1)
    expect(q('detail-example-video').classList.contains('is-blurred')).toBe(true)
    await click(q('detail-example-nsfw-show'))
    expect(qa('detail-example-nsfw-overlay')).toHaveLength(0)
    expect(q('detail-example-video').classList.contains('is-blurred')).toBe(false)
  })

  it('renders a video preview, respects autoplay and falls back to the placeholder on error', async () => {
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: makeDetailMetadata({ preview_url: '/loras_static/videos/elden.mp4' }),
    })
    const { wrapper } = mountSheet({ filePath: DETAIL_PATH, initialModel: makeListModel() })
    await settle()

    const video = q<HTMLVideoElement>('detail-hero-video')
    expect(video.tagName).toBe('VIDEO')
    expect(qExists('detail-hero-image')).toBe(false)
    expect(video.getAttribute('src')).toBe('/loras_static/videos/elden.mp4#t=0.001')
    expect(video.hasAttribute('controls')).toBe(true)
    expect(video.hasAttribute('loop')).toBe(true)
    expect(video.hasAttribute('playsinline')).toBe(true)
    expect(video.muted || video.hasAttribute('muted')).toBe(true)
    expect(video.autoplay || video.hasAttribute('autoplay')).toBe(false)

    video.dispatchEvent(new Event('error'))
    await settle()
    expect(qExists('detail-hero-video')).toBe(false)
    const fallback = q('detail-hero-image')
    expect(fallback.tagName).not.toBe('IMG')
    expect(fallback.getAttribute('data-fallback')).toBe('true')

    await wrapper.setProps({ settings: makeSettings({ autoplay_video_previews: true }) })
    await settle()
    // The failed video stays on the fallback; a fresh mount exercises autoplay.
    wrapper.unmount()
    document.body.innerHTML = ''
    const auto = mountSheet({
      filePath: DETAIL_PATH,
      initialModel: makeListModel({ preview_url: '/loras_static/videos/elden.mp4' }),
      settings: makeSettings({ autoplay_video_previews: true }),
    })
    await settle()
    const autoplayVideo = q<HTMLVideoElement>('detail-hero-video')
    expect(autoplayVideo.getAttribute('src')).toBe('/loras_static/videos/elden.mp4')
    expect(autoplayVideo.autoplay || autoplayVideo.hasAttribute('autoplay')).toBe(true)
    expect(auto.wrapper.emitted('close')).toBeUndefined()
  })
})

describe('ModelDetailSheet — deep links, errors and versions', () => {
  it('shows a loading skeleton for a deep link, keeps close available, then renders content', async () => {
    const deferred = createDeferred<LoraDetailsResponse>()
    api.fetchLoraDetails.mockReturnValue(deferred.promise)
    const { wrapper } = mountSheet({ filePath: DETAIL_PATH, initialModel: null })
    await settle()

    expect(qExists('detail-loading')).toBe(true)
    expect(qExists('detail-title')).toBe(false)
    expect(qExists('detail-showcase-skeleton')).toBe(true)
    expect(document.activeElement).toBe(q('detail-close'))

    await click(q('detail-close'))
    expect(wrapper.emitted('close')).toEqual([[]])

    deferred.resolve({ success: true, metadata: makeDetailMetadata() })
    await settle()

    expect(qExists('detail-loading')).toBe(false)
    expect(textOf(q('detail-title'))).toBe('Elden Ring - Yoshitaka Amano')
    expect(qExists('detail-tab-examples')).toBe(true)
  })

  it('shows a missing-model error with Back to library for a failed deep link', async () => {
    api.fetchLoraDetails.mockRejectedValueOnce(new ApiError('LoRA not found in the local library', 404))
    api.fetchLoraDetails.mockResolvedValueOnce({ success: true, metadata: makeDetailMetadata() })
    const { wrapper } = mountSheet({ filePath: DETAIL_PATH, initialModel: null })
    await settle()

    expect(qExists('detail-error')).toBe(true)
    expect(qExists('detail-loading')).toBe(false)
    expect(qExists('detail-title')).toBe(false)
    expect(textOf(q('detail-error'))).toContain('Model not found')
    expect(textOf(q('detail-error'))).toContain('moved, renamed, or deleted')
    expect(textOf(q('detail-error'))).not.toContain('classic UI')
    expect(textOf(q('detail-error-message'))).toContain('LoRA not found in the local library')
    expect(qExists('detail-retry')).toBe(true)

    expect(qExists('detail-open-classic')).toBe(false)
    const backButton = q('detail-back-to-library')
    expect(textOf(backButton)).toContain('Back to library')
    await click(backButton)
    expect(wrapper.emitted('close')).toEqual([[]])

    await click(q('detail-retry'))
    await settle()
    expect(api.fetchLoraDetails).toHaveBeenCalledTimes(2)
    expect(qExists('detail-error')).toBe(false)
    expect(textOf(q('detail-title'))).toBe('Elden Ring - Yoshitaka Amano')
  })

  it('shows the generic retry error for a transient detail failure', async () => {
    api.fetchLoraDetails.mockRejectedValueOnce(new Error('Network offline'))
    mountSheet({ filePath: DETAIL_PATH, initialModel: null })
    await settle()

    expect(qExists('detail-error')).toBe(true)
    expect(textOf(q('detail-error'))).toContain('Could not load model details')
    expect(textOf(q('detail-error'))).toContain('Check your connection and try again.')
    expect(textOf(q('detail-error'))).not.toContain('classic UI')
    expect(qExists('detail-retry')).toBe(true)
    expect(qExists('detail-back-to-library')).toBe(false)
  })

  it('uses the raw favorite state for deep links and emits the next state', async () => {
    api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata({ favorite: true }) })
    const { wrapper } = mountSheet({ filePath: DETAIL_PATH, initialModel: null })
    await settle()

    const favorite = q('detail-favorite')
    expect(favorite.getAttribute('aria-pressed')).toBe('true')
    expect(favorite.getAttribute('aria-label')).toBe('Remove from favorites')

    await click(favorite)
    expect(wrapper.emitted('toggle-favorite')).toEqual([[DETAIL_PATH, false]])
  })

  it('keeps initial model content and shows a warning when the details refresh fails', async () => {
    api.fetchLoraDetails.mockRejectedValueOnce(new Error('Network offline'))
    api.fetchLoraDetails.mockResolvedValueOnce({ success: true, metadata: makeDetailMetadata() })
    const { wrapper } = mountSheet({ filePath: DETAIL_PATH, initialModel: makeListModel() })
    await settle()

    expect(qExists('detail-error')).toBe(false)
    expect(qExists('detail-loading')).toBe(false)
    expect(textOf(q('detail-title'))).toBe('Elden Ring - Yoshitaka Amano')
    expect(qExists('detail-warning')).toBe(true)
    expect(textOf(q('detail-warning'))).toContain('Could not refresh details')
    expect(qExists('detail-tab-examples')).toBe(true)
    expect(textOf(q('detail-tab-examples'))).toContain('0')

    await click(q('detail-retry'))
    await settle()
    expect(qExists('detail-warning')).toBe(false)
    expect(qExists('detail-tab-examples')).toBe(true)
    expect(qa('detail-trigger-word')).toHaveLength(2)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('lazy-loads rich versions: skeleton, rows and current highlight', async () => {
    const deferred = createDeferred<Record<string, unknown>>()
    api.fetchLoraUpdateVersionsRecord.mockReturnValue(deferred.promise)
    await mountReady()

    expect(api.fetchLoraUpdateVersionsRecord).not.toHaveBeenCalled()
    await click(q('detail-tab-versions'))
    await nextTick()
    expect(qExists('rich-versions-loading')).toBe(true)
    expect(qa('rich-version-row')).toHaveLength(0)

    deferred.resolve({
      modelId: 667004, shouldIgnore: false, hasUpdate: false,
      versions: [
        { versionId: 746484, name: 'V1', baseModel: 'FLUX.1 D', isInLibrary: true, shouldIgnore: false, fileCount: 1 },
        { versionId: 800000, name: 'V2 Full Name', baseModel: 'SDXL 1.0', isInLibrary: false, shouldIgnore: false, fileCount: 2 },
      ],
    })
    await settle()

    expect(qExists('rich-versions-loading')).toBe(false)
    // Default filter is Same base (F02); switch to All to see the SDXL version too.
    expect(qa('rich-version-row')).toHaveLength(1)
    await click(q('versions-filter-all'))
    const rows = qa('rich-version-row')
    expect(rows).toHaveLength(2)
    expect(textOf(rows[0])).toContain('V2 Full Name')
    expect(textOf(rows[1])).toContain('V1')
    expect(textOf(rows[1])).toContain('FLUX.1 D')
    expect(rows[1].getAttribute('data-current')).toBe('true')
    expect(rows[0].getAttribute('data-current')).toBe('false')
  })

  it('shows a rich versions error with retry, then recovers', async () => {
    api.fetchLoraUpdateVersionsRecord.mockRejectedValueOnce(new Error('Update provider offline'))
    api.fetchLoraUpdateVersionsRecord.mockResolvedValueOnce({
      modelId: 667004, shouldIgnore: false, hasUpdate: false,
      versions: [
        { versionId: 746484, name: 'V1', baseModel: 'FLUX.1 D', isInLibrary: true, shouldIgnore: false },
        { versionId: 800000, name: 'V2', baseModel: 'FLUX.1 D', isInLibrary: false, shouldIgnore: false },
      ],
    })
    await mountReady()

    await click(q('detail-tab-versions'))
    await settle()

    expect(qExists('rich-versions-error')).toBe(true)
    expect(textOf(q('rich-versions-error'))).toContain('Update provider offline')

    await click(q('rich-versions-retry'))
    await settle()
    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenCalledTimes(2)
    expect(qExists('rich-versions-error')).toBe(false)
    expect(qa('rich-version-row')).toHaveLength(2)
  })

  it('shows zero rows when rich versions list is empty', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue({ modelId: 667004, shouldIgnore: false, hasUpdate: false, versions: [] })
    await mountReady()

    await click(q('detail-tab-versions'))
    await settle()

    expect(qExists('rich-versions-error')).toBe(false)
    expect(qa('rich-version-row')).toHaveLength(0)
  })
})

describe('ModelDetailSheet — F01 header actions, Notes and Overview grid', () => {
  it('opens inline tag and Usage editors from Add tag / Usage pencil instead of the full modal', async () => {
    await mountReady({ tags: [] }, { initialModel: makeListModel({ tags: [] }) })
    expect(qa('detail-tag')).toHaveLength(0)
    await click(q('detail-add-tag'))
    expect(qExists('detail-tags-editor')).toBe(true)
    expect(qExists('edit-metadata-modal')).toBe(false)
    const input = q<HTMLInputElement>('detail-tag-input')
    input.value = 'brandtag'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    await click(q('detail-tags-save'))
    expect(api.saveModelMetadata).toHaveBeenCalledWith(DETAIL_PATH, { tags: ['brandtag'] })

    await click(q('detail-usage-tips-add'))
    expect(qExists('detail-usage-editor')).toBe(true)
    expect(qExists('edit-metadata-modal')).toBe(false)
  })

  it('shows extensionless stem in context and keeps real extension in tooltip', async () => {
    const path = '/models/loras/custom_style.gguf'
    await mountReady(
      { file_path: path, file_name: 'custom_style' },
      { filePath: path, initialModel: makeListModel({ file_path: path, file_name: 'custom_style' }) },
    )
    expect(textOf(q('detail-meta-file'))).toBe('custom_style')
    expect(q('detail-meta-file').getAttribute('title')).toBe('custom_style.gguf')
  })

  it('keeps dotted filename stems intact in the context row and rename editor', async () => {
    const path = '/models/loras/KreaTurbo/kreaturbo.em4f.safetensors'
    api.renameModelFile.mockResolvedValueOnce({ success: true, new_file_path: path })
    await mountReady(
      { file_path: path, file_name: 'kreaturbo.em4f' },
      { filePath: path, initialModel: makeListModel({ file_path: path, file_name: 'kreaturbo.em4f' }) },
    )
    expect(textOf(q('detail-meta-file'))).toBe('kreaturbo.em4f')
    expect(q('detail-meta-file').getAttribute('title')).toBe('kreaturbo.em4f.safetensors')

    await click(q('detail-edit-file-name'))
    const input = q<HTMLInputElement>('detail-file-name-input')
    expect(input.value).toBe('kreaturbo.em4f')
    await click(q('detail-file-name-save'))
    await settle()
    expect(api.renameModelFile).toHaveBeenLastCalledWith(path, 'kreaturbo.em4f')
  })

  it('edits Notes inline, saves immediately and cancels Escape without closing the sheet', async () => {
    const { wrapper, toast } = await mountReady()
    await click(q('detail-notes-edit'))
    const input = q<HTMLTextAreaElement>('detail-notes-input')
    expect(input.value).toBe('Works best around 0.8 weight with soft light.')

    // First Escape only cancels the inline editor.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('detail-notes-input')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    await click(q('detail-notes-edit'))
    expect(q('detail-notes-save').getAttribute('title')).toContain('Ctrl/Cmd + Enter to save')
    expect(textOf(q('detail-notes'))).not.toContain('Ctrl/Cmd + Enter to save')
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: makeDetailMetadata({ notes: 'Updated inline note' }),
    })
    const nextInput = q<HTMLTextAreaElement>('detail-notes-input')
    nextInput.value = 'Updated inline note'
    nextInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-notes-save'))

    expect(api.saveModelMetadata).toHaveBeenLastCalledWith(DETAIL_PATH, { notes: 'Updated inline note' })
    expect(qExists('detail-notes-input')).toBe(false)
    expect(textOf(q('detail-notes-text'))).toBe('Updated inline note')
    expect(toastMessages(toast)).toContain('Metadata saved')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('keeps Notes draft open with inline error when inline save fails', async () => {
    api.saveModelMetadata.mockRejectedValueOnce(new Error('Disk full'))
    await mountReady()
    await click(q('detail-notes-edit'))
    await click(q('detail-notes-save'))
    expect(qExists('detail-notes-input')).toBe(true)
    expect(textOf(q('detail-notes-error'))).toContain('Disk full')
  })

  it('confirms Delete model via ModelConfirmDialog, closes sheet and supports 10s Undo', async () => {
    const { wrapper, toast } = await mountReady()
    const deleteBtn = q('detail-delete-model')
    expect(deleteBtn.parentElement?.classList.contains('ml-auto')).toBe(true)
    expect(deleteBtn.classList.contains('bg-danger/10')).toBe(false)
    await click(deleteBtn)
    expect(qExists('model-confirm-dialog')).toBe(true)

    await click(q('model-confirm-accept'))
    expect(api.deleteModelByPath).toHaveBeenCalledWith(DETAIL_PATH)
    expect(qExists('model-confirm-dialog')).toBe(false)
    expect(wrapper.emitted('close')).toEqual([[]])

    const undoItem = toast.items.find((item) => item.actionLabel)
    expect(undoItem).toBeTruthy()
    expect(undoItem?.duration).toBe(10000)
    expect(undoItem?.fixedDeadline).toBe(true)
    await undoItem?.onAction?.()
    expect(api.undoDeleteBatch).toHaveBeenCalledWith('batch-1')
  })

  it('sizes the delete Undo toast from undo_expires_in_ms with fixedDeadline', async () => {
    api.deleteModelByPath.mockResolvedValueOnce({
      success: true,
      batch_id: 'batch-1',
      undo_expires_in_ms: 8250,
    })
    const { toast } = await mountReady()
    await click(q('detail-delete-model'))
    await click(q('model-confirm-accept'))

    const undoItem = toast.items.find((item) => item.actionLabel)
    expect(undoItem?.duration).toBe(8250)
    expect(undoItem?.fixedDeadline).toBe(true)
  })

  it('shows inline error in Delete dialog when Delete model fails and Escape closes only dialog', async () => {
    api.deleteModelByPath.mockRejectedValueOnce(new Error('File is locked'))
    const { wrapper } = await mountReady()
    await click(q('detail-delete-model'))
    await click(q('model-confirm-accept'))
    expect(qExists('model-confirm-dialog')).toBe(true)
    expect(textOf(q('model-confirm-error'))).toContain('File is locked')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('model-confirm-dialog')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})

describe('ModelDetailSheet — close focus restoration', () => {
  it('returns focus on close with focusVisible false after mouse-open and true after keyboard-open', async () => {
    api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata() })
    const opener = document.createElement('div')
    opener.tabIndex = 0
    document.body.appendChild(opener)
    opener.focus()
    const matchesSpy = vi.spyOn(opener, 'matches').mockImplementation((selector) => selector === ':focus-visible' ? false : false)
    const focusSpy = vi.spyOn(opener, 'focus')

    const mouseOpened = mountSheet({ open: true })
    await settle()
    focusSpy.mockClear()
    mouseOpened.wrapper.unmount()
    await settle()
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: false })

    matchesSpy.mockImplementation((selector) => selector === ':focus-visible')
    opener.focus()
    const keyboardOpened = mountSheet({ open: true })
    await settle()
    focusSpy.mockClear()
    keyboardOpened.wrapper.unmount()
    await settle()
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: true })

    matchesSpy.mockRestore()
    opener.remove()
  })
})

describe('ModelDetailSheet — single-entry edit, dirty guards and panel persistence', () => {
  it('uses a single tag entry and restores focus to the reopened trigger after Escape cancel', async () => {
    await mountReady()
    expect(qExists('detail-edit-tags')).toBe(false)
    expect(qExists('detail-usage-add-param')).toBe(false)

    await click(q('detail-add-tag'))
    expect(qExists('detail-tags-editor')).toBe(true)
    expect(qExists('detail-add-tag')).toBe(false)
    expect(document.activeElement).toBe(q('detail-tag-input'))

    await click(q('detail-tag-draft-remove'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('detail-tags-editor')).toBe(false)
    expect(qExists('detail-discard-dialog')).toBe(false)
    expect(document.activeElement).toBe(q('detail-add-tag'))
  })

  it('confirms before discarding dirty inline drafts when switching fields or closing', async () => {
    const { wrapper } = await mountReady()
    await click(q('detail-notes-edit'))
    const notesInput = q<HTMLTextAreaElement>('detail-notes-input')
    notesInput.value = 'Unsaved note'
    notesInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    await click(q('detail-edit-model-name'))
    expect(qExists('detail-discard-dialog')).toBe(true)
    expect(qExists('detail-notes-input')).toBe(true)
    expect(q<HTMLTextAreaElement>('detail-notes-input').value).toBe('Unsaved note')
    expect(qExists('detail-model-name-input')).toBe(false)

    await click(q('detail-discard-cancel'))
    expect(qExists('detail-discard-dialog')).toBe(false)
    expect(qExists('detail-notes-input')).toBe(true)

    await click(q('detail-edit-model-name'))
    await click(q('detail-discard-confirm'))
    expect(qExists('detail-discard-dialog')).toBe(false)
    expect(qExists('detail-notes-input')).toBe(false)
    expect(qExists('detail-model-name-input')).toBe(true)

    const nameInput = q<HTMLInputElement>('detail-model-name-input')
    nameInput.value = 'Changed model'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-close'))
    expect(qExists('detail-discard-dialog')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('detail-discard-dialog')).toBe(false)
    expect(qExists('detail-model-name-input')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    await click(q('detail-close'))
    await click(q('detail-discard-confirm'))
    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('handles Escape on non-Overview tabs and guards prev/next navigation on dirty drafts', async () => {
    const { wrapper } = await mountReady({}, { hasPrev: true, hasNext: true })
    await click(q('detail-notes-edit'))
    const notesInput = q<HTMLTextAreaElement>('detail-notes-input')
    notesInput.value = 'Dirty tab note'
    notesInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    await click(q('detail-tab-examples'))
    expect(qExists('detail-notes-input')).toBe(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('detail-discard-dialog')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    await click(q('detail-discard-cancel'))

    await click(q('detail-prev'))
    expect(qExists('detail-discard-dialog')).toBe(true)
    await click(q('detail-discard-confirm'))
    expect(wrapper.emitted('prev')).toEqual([[]])
    expect(wrapper.emitted('close')).toBeUndefined()

    // A clean editor left open on Overview must not swallow Escape on another tab.
    await click(q('detail-tab-overview'))
    await click(q('detail-notes-edit'))
    await click(q('detail-tab-examples'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('detail-discard-dialog')).toBe(false)
    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('edits half-open Usage ranges and validates min/max order and integer clipSkip inline', async () => {
    await mountReady({ usage_tips: { strength_min: 0.6, custom_tip: 'keep' } })
    await click(q('detail-usage-tips-add'))
    expect(q<HTMLInputElement>('detail-usage-min').value).toBe('0.6')
    expect(q<HTMLInputElement>('detail-usage-max').value).toBe('')

    const strength = q<HTMLInputElement>('detail-usage-strength')
    strength.value = '0.7'
    strength.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-usage-save'))
    const patch = api.saveModelMetadata.mock.calls.at(-1)?.[1] as { usage_tips: string }
    expect(JSON.parse(patch.usage_tips)).toEqual({ strength_min: 0.6, strength: 0.7, custom_tip: 'keep' })

    await click(q('detail-usage-tips-add'))
    const minInput = q<HTMLInputElement>('detail-usage-min')
    const maxInput = q<HTMLInputElement>('detail-usage-max')
    minInput.value = '1.2'
    minInput.dispatchEvent(new Event('input', { bubbles: true }))
    maxInput.value = '0.8'
    maxInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const callsBefore = api.saveModelMetadata.mock.calls.length
    await click(q('detail-usage-save'))
    expect(textOf(q('detail-inline-error'))).toContain('less than or equal to max')
    expect(api.saveModelMetadata.mock.calls.length).toBe(callsBefore)

    minInput.value = '0.4'
    minInput.dispatchEvent(new Event('input', { bubbles: true }))
    const clipSkip = q<HTMLInputElement>('detail-usage-clip-skip')
    clipSkip.value = '1.5'
    clipSkip.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-usage-save'))
    expect(textOf(q('detail-inline-error'))).toContain('whole number')
    expect(api.saveModelMetadata.mock.calls.length).toBe(callsBefore)
  })

  it('reorders trigger phrases by dragging chip handle (move buttons removed)', async () => {
    await mountReady()
    await click(q('detail-edit-triggers'))
    expect(qa('detail-trigger-move-prev')).toHaveLength(0)
    expect(qa('detail-trigger-move-next')).toHaveLength(0)

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-trigger-sort-chip')) {
        const src = Number(this.getAttribute('data-source-index'))
        const left = src * 120
        return { left, top: 100, right: left + 100, bottom: 132, width: 100, height: 32, x: left, y: 100, toJSON: () => ({}) } as DOMRect
      }
      return new DOMRect(0, 0, 100, 32)
    })
    try {
      const handle = qa('detail-trigger-drag-handle')[0]!
      handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 110, button: 0 }))
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 30, clientY: 110 }))
      await settle()
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 180, clientY: 110 }))
      await settle()
      document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 180, clientY: 110 }))
      await settle()
      expect(qExists('detail-trigger-drag-ghost')).toBe(false)
    } finally {
      rectSpy.mockRestore()
    }

    const values = qa<HTMLInputElement>('detail-trigger-chip-input').map((input) => input.value)
    expect(values).toEqual(['yoshitaka amano', 'elden ring style'])
    await click(q('detail-triggers-save'))
    expect(api.saveModelMetadata).toHaveBeenLastCalledWith(DETAIL_PATH, {
      civitai: { trainedWords: ['yoshitaka amano', 'elden ring style'] },
    })
  })

  it('keeps Versions filter and loaded list when leaving and returning to the tab', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue({
      modelId: 667004, shouldIgnore: false, hasUpdate: true,
      versions: [
        { versionId: 746484, name: 'V1', baseModel: 'Flux.1 D', isInLibrary: true, shouldIgnore: false, fileCount: 1, filePath: '/m/v1.safetensors' },
        { versionId: 800000, name: 'V2', baseModel: 'SDXL 1.0', isInLibrary: false, shouldIgnore: false, fileCount: 2 },
      ],
    })
    await mountReady()
    await click(q('detail-tab-versions'))
    await settle()
    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenCalledTimes(1)

    await click(q('versions-filter-all'))
    expect(q('versions-filter-all').getAttribute('aria-pressed')).toBe('true')
    await click(q('detail-tab-overview'))
    expect(q('detail-versions').style.display).toBe('none')
    await click(q('detail-tab-versions'))

    expect(q('detail-versions').style.display).not.toBe('none')
    expect(q('versions-filter-all').getAttribute('aria-pressed')).toBe('true')
    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenCalledTimes(1)
  })
})

describe('ModelDetailSheet — Batch 1 Trigger UX, usage chips and shortcuts', () => {
  it('double-click edits one trigger chip in place without firing the single-click copy', async () => {
    const { toast } = await mountReady()
    const chip = qa('detail-trigger-word')[1]
    chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    chip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    await settle()

    expect(qExists('detail-triggers-save')).toBe(true)
    const inputs = qa<HTMLInputElement>('detail-trigger-chip-input')
    expect(inputs).toHaveLength(2)
    expect(document.activeElement).toBe(inputs[1])
    expect(inputs[1]!.selectionStart).toBe(0)
    expect(inputs[1]!.selectionEnd).toBe('yoshitaka amano'.length)

    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(clipboard.copyText).not.toHaveBeenCalledWith('yoshitaka amano')
    expect(toastMessages(toast)).not.toContain('yoshitaka amano copied')
  })

  it('supports chip Enter focus advance and per-chip Escape restore before field-level Escape', async () => {
    await mountReady()
    await click(q('detail-edit-triggers'))
    const chips = qa<HTMLInputElement>('detail-trigger-chip-input')
    chips[0]!.focus()
    await settle()

    chips[0]!.value = 'temporary edit'
    chips[0]!.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    dispatchKey(chips[0]!, 'Escape')
    await settle()
    expect(qa('detail-trigger-chip-input')).toHaveLength(2)
    expect(qa<HTMLInputElement>('detail-trigger-chip-input')[0]!.value).toBe('elden ring style')

    dispatchKey(qa('detail-trigger-chip-input')[0]!, 'Enter')
    await settle()
    expect(document.activeElement).toBe(qa('detail-trigger-chip-input')[1])
    dispatchKey(document.activeElement!, 'Enter')
    await settle()
    expect(document.activeElement).toBe(q('detail-trigger-add-input'))

    // Handle-only drag: chip container is not draggable, grip handle is.
    const editChip = document.body.querySelector<HTMLElement>('.lm-trig-edit-chip')!
    expect(editChip.draggable).toBe(false)
    expect(qa('detail-trigger-drag-handle')).toHaveLength(2)

    // Second Escape on an unmodified chip falls back to cancelling the field editor.
    qa('detail-trigger-chip-input')[0]!.focus()
    await settle()
    dispatchKey(qa('detail-trigger-chip-input')[0]!, 'Escape')
    await settle()
    expect(qa('detail-trigger-chip-input')).toHaveLength(0)
  })

  it('rejects duplicate and empty trigger edits explicitly instead of silently dropping words', async () => {
    await mountReady()
    await click(q('detail-edit-triggers'))
    const addInput = q<HTMLInputElement>('detail-trigger-add-input')
    addInput.value = 'elden ring style'
    addInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-trigger-add-btn'))
    expect(textOf(q('detail-inline-error'))).toContain('Duplicate trigger phrase')
    expect(qa('detail-trigger-chip-input')).toHaveLength(2)
    expect(q<HTMLInputElement>('detail-trigger-add-input').value).toBe('elden ring style')

    addInput.value = ''
    addInput.dispatchEvent(new Event('input', { bubbles: true }))
    const second = qa<HTMLInputElement>('detail-trigger-chip-input')[1]!
    second.value = 'elden ring style'
    second.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-triggers-save'))
    expect(api.saveModelMetadata).not.toHaveBeenCalled()
    expect(textOf(q('detail-inline-error'))).toContain('Duplicate trigger phrase')

    second.value = 'yoshitaka amano'
    second.dispatchEvent(new Event('input', { bubbles: true }))
    const first = qa<HTMLInputElement>('detail-trigger-chip-input')[0]!
    first.value = '   '
    first.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-triggers-save'))
    expect(api.saveModelMetadata).not.toHaveBeenCalled()
    expect(textOf(q('detail-inline-error'))).toContain('#1')
    expect(textOf(q('detail-inline-error'))).toContain('is empty')
  })

  it('renders rich suggestions with class token, frequencies, Show all and persistent ✓ state', async () => {
    api.fetchTrainedWords.mockResolvedValueOnce({
      classTokens: ['girl'],
      trainedWords: [
        ['elden ring style', 200],
        ...Array.from({ length: 20 }, (_, i) => [`suggested ${i}`, 150 - i] as [string, number]),
      ],
    })
    await mountReady()
    await click(q('detail-edit-triggers'))
    await settle()

    expect(qExists('detail-trigger-suggestions-loading')).toBe(false)
    expect(textOf(q('detail-trigger-suggestions-header'))).toBe('Suggestions (22)')
    expect(textOf(q('detail-trigger-suggestions'))).not.toContain('Word Suggestions')
    expect(textOf(q('detail-trigger-suggestions'))).not.toContain('words found')
    expect(qa('detail-trigger-suggestion')).toHaveLength(16)
    expect(qa('detail-trigger-suggestion')[0]!.getAttribute('data-class-token')).toBe('true')
    expect(textOf(qa('detail-trigger-suggestion')[0]!)).toContain('Class token')
    expect(qa('detail-trigger-suggestion-freq').length).toBeGreaterThan(0)

    const existingSuggestion = qa<HTMLButtonElement>('detail-trigger-suggestion').find(
      (el) => el.getAttribute('data-word') === 'elden ring style',
    )!
    expect(existingSuggestion.disabled).toBe(true)

    await click(q('detail-trigger-suggestions-toggle'))
    expect(qa('detail-trigger-suggestion')).toHaveLength(22)

    const targetSuggestion = qa<HTMLButtonElement>('detail-trigger-suggestion').find(
      (el) => el.getAttribute('data-word') === 'suggested 1',
    )!
    await click(targetSuggestion)
    expect(qa('detail-trigger-chip-input')).toHaveLength(3)
    // Suggestion stays visible (now disabled with ✓) and focus moves to stable add input.
    const stillThere = qa<HTMLButtonElement>('detail-trigger-suggestion').find(
      (el) => el.getAttribute('data-word') === 'suggested 1',
    )
    expect(stillThere?.disabled).toBe(true)
    expect(document.activeElement).toBe(q('detail-trigger-add-input'))
  })

  it('handles Delete and [ / ] shortcuts and leaves native select Escape alone', async () => {
    await mountReady()
    // [ / ] cycles media even when focus is outside stage.
    q('detail-notes-edit').focus()
    dispatchKey(document, ']')
    await settle()
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')
    dispatchKey(document, '[')
    await settle()
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')

    // Delete opens model delete dialog, Escape closes only the dialog.
    dispatchKey(document, 'Delete')
    await settle()
    expect(qExists('model-confirm-dialog')).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('model-confirm-dialog')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)

    // Delete inside an input must not open the dialog.
    await click(q('detail-notes-edit'))
    dispatchKey(q('detail-notes-input'), 'Delete')
    await settle()
    expect(qExists('model-confirm-dialog')).toBe(false)
    await click(q('detail-notes-cancel'))

    // Escape on an open Base combobox closes only the dropdown first; second Escape cancels the field.
    await click(q('detail-edit-base-model'))
    const baseInput = q<HTMLInputElement>('detail-base-input')
    // Guarantee the combobox is open before first Escape so it cannot bubble into cancelling the field.
    if (baseInput.getAttribute('aria-expanded') !== 'true') {
      baseInput.dispatchEvent(new FocusEvent('focus'))
      await settle()
    }
    expect(baseInput.getAttribute('aria-expanded')).toBe('true')
    dispatchKey(baseInput, 'Escape')
    await settle()
    expect(baseInput.isConnected).toBe(true)
    expect(baseInput.getAttribute('aria-expanded')).toBe('false')
    dispatchKey(baseInput, 'Escape')
    await settle()
    expect(qExists('detail-base-input')).toBe(false)
  })

  it('opens Base combobox listbox on inline edit entry even when Vue ignores the native focus event', async () => {
    await mountReady({ base_model: 'Wan Video 2.2 I2V-A14B' })
    // Simulate Vue's createInvoker seeing an e._vts timestamp <= invoker.attached
    // (e.g. ancestor DismissableLayer onFocusCapture sharing the same Date.now() millisecond).
    const swallowForVueInvoker = (event: Event) => {
      ;(event as Event & { _vts?: number })._vts = 1
    }
    document.addEventListener('focus', swallowForVueInvoker, true)
    try {
      await click(q('detail-edit-base-model'))
      const baseInput = q<HTMLInputElement>('detail-base-input')
      expect(document.activeElement).toBe(baseInput)
      expect(baseInput.getAttribute('aria-expanded')).toBe('true')
    } finally {
      document.removeEventListener('focus', swallowForVueInvoker, true)
    }
  })

  it('renders single-sided Usage range labels and avoids duplicate Range chips', async () => {
    await mountReady({ usage_tips: { strength_min: 0.6, strength_range: '0.5-0.9' } })
    const tips = qa('detail-usage-tip').map((el) => textOf(el))
    expect(tips).toHaveLength(1)
    expect(tips[0]).toBe('Strength Min 0.6')
  })

  it('shows a live drop placeholder and pointer-following ghost while sorting trigger chips', async () => {
    await mountReady({ civitai: { trainedWords: ['first', 'second', 'third'] } })
    await click(q('detail-edit-triggers'))

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-trigger-sort-chip')) {
        const all = Array.from(document.querySelectorAll('[data-trigger-sort-chip]'))
        const pos = Math.max(0, all.indexOf(this))
        return { left: pos * 120, top: 100, right: pos * 120 + 100, bottom: 132, width: 100, height: 32, x: pos * 120, y: 100, toJSON: () => ({}) } as DOMRect
      }
      return new DOMRect(0, 0, 100, 32)
    })
    try {
      const handle = qa('detail-trigger-drag-handle')[0]!
      handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 110, button: 0 }))
      // Sub-threshold move must not lift the chip.
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 12, clientY: 112 }))
      await settle()
      expect(qExists('detail-trigger-drag-ghost')).toBe(false)

      // Cross threshold and move to the right of the second sibling chip's midpoint.
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 205, clientY: 110 }))
      await settle()
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 180, clientY: 110 }))
      await settle()
      expect(qExists('detail-trigger-drag-ghost')).toBe(true)
      expect(textOf(q('detail-trigger-drag-ghost'))).toContain('first')
      const children = Array.from(document.querySelector('.lm-trig-edit-list')!.children)
      const placeholderIndex = children.findIndex((el) => el.getAttribute('data-testid') === 'detail-trigger-drop-placeholder')
      expect(placeholderIndex).toBe(2)

      document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 205, clientY: 110 }))
      await settle()
      expect(qExists('detail-trigger-drag-ghost')).toBe(false)
      expect(qExists('detail-trigger-drop-placeholder')).toBe(false)
      expect(qa<HTMLInputElement>('detail-trigger-chip-input').map((input) => input.value)).toEqual(['second', 'third', 'first'])

      // A new drag cancelled with Escape restores original order and keeps the editor open.
      qa('detail-trigger-drag-handle')[0]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 110, button: 0 }))
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 205, clientY: 110 }))
      await settle()
      expect(qExists('detail-trigger-drag-ghost')).toBe(true)
      dispatchKey(document, 'Escape')
      await settle()
      expect(qExists('detail-trigger-drag-ghost')).toBe(false)
      expect(qa<HTMLInputElement>('detail-trigger-chip-input').map((input) => input.value)).toEqual(['second', 'third', 'first'])
    } finally {
      rectSpy.mockRestore()
    }
  })

  it('labels external source examples with their ecosystem instead of Civitai', async () => {
    await mountReady({
      source_platform: 'huggingface',
      source_url: 'https://huggingface.co/org/lora',
    })
    const thumb = qa('detail-showcase-thumb').find((el) => el.getAttribute('data-example-key') === 'civitai:1')!
    await click(thumb)
    expect(textOf(q('detail-example-meta'))).toContain('Hugging Face')
    expect(textOf(q('detail-example-meta'))).not.toContain('Civitai')
    expect(q<HTMLAnchorElement>('detail-example-source').getAttribute('href')).toBe('https://huggingface.co/org/lora')
    expect(textOf(q('detail-example-source'))).toContain('Hugging Face')
    await click(q('detail-tab-examples'))
    expect(textOf(q('detail-examples-filter-civitai'))).toContain('Hugging Face')
  })
})

describe('ModelDetailSheet — back to top', () => {
  it('tracks sheet, inspector and showcase panes and scrolls the active pane back to top', async () => {
    await mountReady()
    const button = q('detail-back-to-top')
    expect(button.classList.contains('invisible')).toBe(true)

    // Right inspector pane (desktop).
    const inspector = q('detail-inspector')
    inspector.scrollTop = 450
    inspector.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(q('detail-back-to-top').classList.contains('visible')).toBe(true)

    await click(q('detail-back-to-top'))
    expect(inspector.scrollTop).toBe(0)
    expect(q('detail-back-to-top').classList.contains('invisible')).toBe(true)

    // Left showcase pane (desktop, scrolls independently).
    const showcase = q('detail-showcase')
    showcase.scrollTop = 380
    showcase.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(q('detail-back-to-top').classList.contains('visible')).toBe(true)

    await click(q('detail-back-to-top'))
    expect(showcase.scrollTop).toBe(0)
    expect(q('detail-back-to-top').classList.contains('invisible')).toBe(true)

    // Whole sheet (mobile / narrow <lg layout).
    const sheet = q('detail-sheet')
    sheet.scrollTop = 640
    sheet.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(q('detail-back-to-top').classList.contains('visible')).toBe(true)

    await click(q('detail-back-to-top'))
    expect(sheet.scrollTop).toBe(0)
    expect(q('detail-back-to-top').classList.contains('invisible')).toBe(true)
  })
})

describe('ModelDetailSheet — hero image click target', () => {
  it('keeps the loaded hero image clickable so a click opens the lightbox', async () => {
    await mountReady()
    const heroImage = q('detail-hero-image')
    expect(heroImage.classList.contains('is-interactive')).toBe(true)
    await click(heroImage)
    expect(qExists('detail-lightbox')).toBe(true)

    // jsdom does not apply stylesheet hit-testing; guard the rule that keeps the
    // image from inheriting pointer-events: none from .lm-detail-media.
    const css = readFileSync('src/styles/detail-sheet.css', 'utf8')
    expect(css).toMatch(/\.lm-detail-hero \.lm-detail-media\.is-interactive \{[^}]*pointer-events: auto;/)
  })

  it('does not make the inert placeholder or fallback image interactive', async () => {
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: makeDetailMetadata({ preview_url: null, civitai: null }),
    })
    mountSheet({
      filePath: DETAIL_PATH,
      initialModel: makeListModel({ preview_url: null, civitai: null }),
    })
    await settle()
    const fallback = q('detail-hero-image')
    expect(fallback.getAttribute('data-fallback')).toBe('true')
    expect(fallback.classList.contains('is-interactive')).toBe(false)
  })
})
