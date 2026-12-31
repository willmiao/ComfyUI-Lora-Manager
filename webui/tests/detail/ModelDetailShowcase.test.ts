import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import { DETAIL_PATH, makeDetailMetadata, makeListModel, makeSettings } from './sheetFixtures'
import { resetI18n } from '../components/fixtures'
import type {
  AppSettings,
  CivitaiImage,
  ExampleImageFile,
  LoraDetailMetadata,
  LoraDetailsResponse,
  LoraModel,
} from '@/api/types'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'

const api = vi.hoisted(() => ({
  fetchLoraDetails: vi.fn(),
  fetchCivitaiVersions: vi.fn(),
  fetchLoraUpdateVersionsRecord: vi.fn().mockResolvedValue({ modelId: 667004, shouldIgnore: false, hasUpdate: false, versions: [] }),
  fetchExampleImageFiles: vi.fn(),
  fetchMediaBlob: vi.fn(),
  setPreviewFromUrl: vi.fn(),
  replacePreview: vi.fn(),
  setExampleNsfwLevel: vi.fn(),
  deleteExampleImage: vi.fn(),
  importExampleImages: vi.fn(),
  openModelFileLocation: vi.fn().mockResolvedValue({ success: true }),
  calculateModelHash: vi.fn().mockResolvedValue({ success: true, sha256: 'c660c4c5530123456789abcdef8024f9', hash_status: 'completed' }),
  fetchBaseModels: vi.fn().mockResolvedValue([]),
  saveModelMetadata: vi.fn().mockResolvedValue({ success: true }),
  renameModelFile: vi.fn().mockResolvedValue({ success: true }),
  relinkModelCivitai: vi.fn().mockResolvedValue({ success: true }),
  setModelSourceUrl: vi.fn().mockResolvedValue({ success: true }),
  deleteModelByPath: vi.fn().mockResolvedValue({ success: true }),
  undoDeleteBatch: vi.fn().mockResolvedValue({ success: true }),
}))
const clipboard = vi.hoisted(() => ({ copyText: vi.fn() }))
const exampleRecipes = vi.hoisted(() => ({
  createRecipeFromExample: vi.fn(),
  fetchExampleRecipeImageStatuses: vi.fn(),
}))

vi.mock('@/api/lora', () => api)
vi.mock('@/lib/clipboard', () => clipboard)
vi.mock('@/features/detail/exampleRecipe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/detail/exampleRecipe')>()
  return {
    ...actual,
    createRecipeFromExample: exampleRecipes.createRecipeFromExample,
    fetchExampleRecipeImageStatuses: exampleRecipes.fetchExampleRecipeImageStatuses,
  }
})

const HASH = 'c660c4c5530123456789abcdef8024f9'
const LOCAL_BASE = `/example_images_static/models/${HASH}`
const PREVIEW = '/loras_static/images/elden.jpg'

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

function mountSheet(props: {
  open?: boolean
  filePath?: string | null
  initialModel?: LoraModel | null
  settings?: AppSettings
  hasPrev?: boolean
  hasNext?: boolean
} = {}) {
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
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  toasts.push(pinia)
  return { wrapper, pinia, queryClient, toast: useToastStore(pinia) }
}

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function mountReady(
  metadata: LoraDetailMetadata = makeDetailMetadata(),
  props: Parameters<typeof mountSheet>[0] = {},
) {
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata })
  const mounted = mountSheet(props)
  await settle()
  return mounted
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const element = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!element) {
    throw new Error(`Missing [data-testid="${testId}"]. Body excerpt: ${document.body.innerHTML.slice(0, 800)}`)
  }
  return element
}

function qa<T extends HTMLElement = HTMLElement>(testId: string): T[] {
  return Array.from(document.body.querySelectorAll<T>(`[data-testid="${testId}"]`))
}

function qExists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

async function previewSourceTileKey(): Promise<string | null> {
  const opened = Boolean(document.body.querySelector('[data-testid="detail-examples"]'))
  const btn = document.body.querySelector<HTMLButtonElement>('[data-testid="detail-gallery-open"]')
  if (!opened && btn) { btn.click(); await nextTick() }
  const badge = document.body.querySelector('[data-testid="detail-example-preview-badge"]')
  const key = badge?.closest('[data-example-key]')?.getAttribute('data-example-key') ?? null
  if (!opened && btn) { btn.click(); await nextTick() }
  return key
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

function toastMessages(toast: ReturnType<typeof useToastStore>): string[] {
  return toast.items.map((item) => item.message)
}

const LOCAL_FILES: ExampleImageFile[] = [
  {
    name: 'image_0.jpeg',
    path: `${LOCAL_BASE}/image_0.jpeg`,
    extension: '.jpeg',
    is_video: false,
  },
  {
    name: 'image_2.jpeg',
    path: `${LOCAL_BASE}/image_2.jpeg`,
    extension: '.jpeg',
    is_video: false,
  },
  {
    name: 'custom_abc.png',
    path: `${LOCAL_BASE}/custom_abc.png`,
    extension: '.png',
    is_video: false,
  },
]

const LOCAL_SETTINGS = makeSettings({ example_images_path: '/tmp/lm-webui-examples' })

const CUSTOM_IMAGE: CivitaiImage = {
  url: '',
  id: 'abc',
  nsfwLevel: 2,
  width: 768,
  height: 1024,
  type: 'image',
  meta: {
    prompt: 'My custom still life',
    negative_prompt: 'lowres',
    steps: 20,
    sampler: 'Euler',
    cfg_scale: 7,
    seed: 7,
    Size: '768x1024',
  },
}

const META_IMAGE: CivitaiImage = {
  url: 'https://image.civitai.com/x/10/original=true/10.jpeg',
  nsfwLevel: 1,
  width: 896,
  height: 1152,
  type: 'image',
  hash: 'meta',
  meta: {
    prompt: 'A golden king on a ruined throne',
    negative_prompt: 'blurry, low detail',
    steps: 28,
    sampler: 'DPM++ 2M Karras',
    cfg_scale: 4.5,
    seed: 1849203,
    Model: 'Flux.1 D',
    clip_skip: 2,
  },
}

function buildMetadata(options: {
  images?: CivitaiImage[]
  customImages?: CivitaiImage[]
  preview_url?: string | null
  preview_nsfw_level?: number
  preview_source?: LoraDetailMetadata['preview_source']
} = {}): LoraDetailMetadata {
  const base = makeDetailMetadata()
  const images = options.images ?? base.civitai?.images ?? []
  return makeDetailMetadata({
    preview_url: options.preview_url === undefined ? PREVIEW : options.preview_url,
    preview_nsfw_level: options.preview_nsfw_level ?? (Number(images[0]?.nsfwLevel ?? 1) || 1),
    ...(options.preview_source !== undefined ? { preview_source: options.preview_source } : {}),
    civitai: {
      ...(base.civitai || {}),
      images,
      customImages: options.customImages ?? [],
    },
  })
}

beforeEach(() => {
  resetI18n()
  localStorage.removeItem('lora_manager_preview_source_hints')
  localStorage.removeItem('lora_manager_detail_stage_fit')
  api.fetchLoraDetails.mockReset()
  api.fetchCivitaiVersions.mockReset()
  api.fetchExampleImageFiles.mockReset()
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchMediaBlob.mockReset()
  api.fetchMediaBlob.mockResolvedValue(new Blob(['image-bytes'], { type: 'image/png' }))
  api.setPreviewFromUrl.mockReset()
  api.setPreviewFromUrl.mockResolvedValue({
    success: true,
    preview_url: '/loras_static/images/updated.jpg',
    preview_nsfw_level: 8,
  })
  api.replacePreview.mockReset()
  api.replacePreview.mockResolvedValue({
    success: true,
    preview_url: '/loras_static/images/updated-local.png',
    preview_nsfw_level: 8,
  })
  api.setExampleNsfwLevel.mockReset()
  api.setExampleNsfwLevel.mockResolvedValue({ success: true })
  api.deleteExampleImage.mockReset()
  api.deleteExampleImage.mockResolvedValue({ success: true })
  api.importExampleImages.mockReset()
  api.importExampleImages.mockResolvedValue({ success: true, files: [], errors: [] })
  clipboard.copyText.mockReset()
  clipboard.copyText.mockResolvedValue(undefined)
  exampleRecipes.createRecipeFromExample.mockReset()
  exampleRecipes.createRecipeFromExample.mockResolvedValue({ success: true, recipe_id: 'recipe-new' })
  exampleRecipes.fetchExampleRecipeImageStatuses.mockReset()
  exampleRecipes.fetchExampleRecipeImageStatuses.mockResolvedValue({})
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

describe('ModelDetailSheet — example metadata and local files', () => {
  it('keeps the preview stage but hides the filmstrip in the empty gallery, with a Civitai exit', async () => {
    await mountReady(buildMetadata({ images: [], customImages: [] }))
    await click(q('detail-gallery-open'))

    expect(qExists('detail-examples-empty')).toBe(true)
    expect(qExists('detail-showcase-thumbs')).toBe(false)
    expect(qExists('detail-showcase-add')).toBe(false)
    expect(qExists('detail-showcase-caption')).toBe(false)
    expect(qExists('detail-examples-count')).toBe(false)
    const civitai = q<HTMLAnchorElement>('detail-empty-civitai')
    expect(civitai.getAttribute('href')).toBe('https://civitai.com/models/667004?modelVersionId=746484')
    expect(civitai.getAttribute('target')).toBe('_blank')
    expect(qExists('detail-empty-settings')).toBe(true)
    expect(textOf(q('detail-examples-empty'))).toContain('No examples yet')
    expect(textOf(q('detail-examples-empty'))).not.toContain('The model preview still shows in the Showcase stage.')
    expect(qExists('detail-empty-import')).toBe(true)
  })

  it('shows generation metadata, copies prompts and links the original', async () => {
    await mountReady(buildMetadata({ images: [META_IMAGE], preview_url: null }), {
      initialModel: makeListModel({ preview_url: null }),
    })

    // No local preview: the example is available directly in the filmstrip.
    expect(qa('detail-showcase-thumb')).toHaveLength(2)
    expect(qExists('detail-example-meta')).toBe(false)
    await click(qa('detail-showcase-thumb')[1])

    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:0')
    expect(textOf(q('detail-example-meta'))).toContain('Example 01')
    expect(qExists('detail-the-look')).toBe(false)
    expect(qExists('detail-example-meta')).toBe(true)

    const params = qa('detail-example-param')
    expect(params.map((param) => param.getAttribute('data-param'))).toEqual([
      'steps',
      'sampler',
      'cfg',
      'seed',
      'size',
      'clipSkip',
      'model',
    ])
    expect(params.map((param) => textOf(param))).toEqual([
      'Steps: 28',
      'Sampler: DPM++ 2M Karras',
      'CFG: 4.5',
      'Seed: 1849203',
      'Size: 896×1152',
      'CLIP SKIP: 2',
      'MODEL: Flux.1 D',
    ])
    expect(q('detail-example-params').getAttribute('title')).toBe(
      [
        'Steps: 28',
        'Sampler: DPM++ 2M Karras',
        'CFG: 4.5',
        'Seed: 1849203',
        'Size: 896×1152',
        'CLIP SKIP: 2',
        'MODEL: Flux.1 D',
      ].join('\n'),
    )
    // Child titles would override the row-level full params tooltip.
    expect(q('detail-example-params').querySelectorAll('[title]')).toHaveLength(0)

    // Params strip converts vertical wheel into horizontal scroll when overflowing.
    const paramsStrip = q('detail-example-params')
    Object.defineProperty(paramsStrip, 'clientWidth', { value: 200, configurable: true })
    Object.defineProperty(paramsStrip, 'scrollWidth', { value: 600, configurable: true })
    paramsStrip.scrollLeft = 0
    paramsStrip.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(paramsStrip.getAttribute('data-overflow-right')).toBe('true')
    expect(paramsStrip.getAttribute('data-overflow-left')).toBeNull()
    const wheelEvent = new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true })
    paramsStrip.dispatchEvent(wheelEvent)
    expect(wheelEvent.defaultPrevented).toBe(true)
    expect(paramsStrip.scrollLeft).toBe(80)
    expect(textOf(q('detail-example-prompt'))).toContain('A golden king on a ruined throne')
    expect(textOf(q('detail-example-negative'))).toContain('blurry, low detail')
    expect(textOf(q('detail-rating'))).toContain('Content rating PG')

    await click(q('detail-copy-prompt'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('A golden king on a ruined throne')
    await click(q('detail-copy-negative'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('blurry, low detail')

    const source = q<HTMLAnchorElement>('detail-example-source')
    expect(source.getAttribute('href')).toBe(META_IMAGE.url)
    expect(source.getAttribute('target')).toBe('_blank')
    expect(source.getAttribute('rel')).toBe('noopener noreferrer')
    expect(textOf(source)).toBe('Open original')
  })

  it('opens the exact same original media from Showcase and the Examples menu Open original', async () => {
    const secondImage: CivitaiImage = {
      ...META_IMAGE,
      url: 'https://image.civitai.com/x/11/original=true/11.jpeg',
      hash: 'meta2',
    }
    api.fetchExampleImageFiles.mockResolvedValue([
      { name: 'image_1.jpeg', path: `${LOCAL_BASE}/image_1.jpeg`, extension: '.jpeg', is_video: false },
    ])
    await mountReady(
      buildMetadata({
        images: [META_IMAGE, secondImage],
        preview_source: { type: 'civitai', index: 0, url: META_IMAGE.url },
      }),
      { settings: LOCAL_SETTINGS },
    )

    await click(qAExampleThumb('civitai:1'))
    const link = q<HTMLAnchorElement>('detail-example-source')
    expect(link.getAttribute('href')).toBe(secondImage.url)
    expect(textOf(link)).toBe('Open original')

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      await click(q('detail-gallery-open'))
      await click(moreButton('civitai:1'))
      await click(q('example-menu-open-original'))
      expect(openSpy).toHaveBeenCalledTimes(1)
      expect(openSpy).toHaveBeenCalledWith(link.getAttribute('href'), '_blank', 'noopener,noreferrer')
    } finally {
      openSpy.mockRestore()
    }
  })

  it('expands and collapses long example prompts and negative prompts inline', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(80)
    await mountReady(buildMetadata({ images: [META_IMAGE], preview_url: null }), {
      initialModel: makeListModel({ preview_url: null }),
    })
    await click(qa('detail-showcase-thumb')[1])

    const prompt = q('detail-example-prompt-text')
    const negative = q('detail-example-negative-text')
    expect(prompt.classList.contains('clamp-2')).toBe(true)
    expect(negative.classList.contains('clamp-2')).toBe(true)
    expect(textOf(prompt)).toBe('A golden king on a ruined throne')
    expect(textOf(negative)).toBe('blurry, low detail')

    const promptToggle = q('detail-prompt-toggle')
    const negativeToggle = q('detail-negative-prompt-toggle')
    expect(promptToggle.getAttribute('aria-expanded')).toBe('false')
    expect(negativeToggle.getAttribute('aria-expanded')).toBe('false')

    await click(promptToggle)
    expect(prompt.classList.contains('clamp-2')).toBe(false)
    expect(q('detail-prompt-toggle').getAttribute('aria-expanded')).toBe('true')
    expect(negative.classList.contains('clamp-2')).toBe(true)

    await click(q('detail-negative-prompt-toggle'))
    expect(negative.classList.contains('clamp-2')).toBe(false)
    expect(q('detail-negative-prompt-toggle').getAttribute('aria-expanded')).toBe('true')
  })

  it('shows source generation metadata for Preview without the redundant View example button', async () => {
    await mountReady(
      buildMetadata({
        images: [META_IMAGE],
        preview_source: { type: 'civitai', index: 0, url: META_IMAGE.url },
      }),
    )

    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
    expect(qExists('detail-preview-meta')).toBe(true)
    expect(qExists('detail-example-meta')).toBe(false)
    expect(qExists('detail-set-preview')).toBe(false)
    expect(qExists('detail-preview-no-meta')).toBe(false)
    expect(qa('detail-example-param').map((param) => param.getAttribute('data-param'))).toContain('seed')
    expect(textOf(q('detail-example-prompt'))).toContain('A golden king on a ruined throne')

    await click(q('detail-copy-prompt'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('A golden king on a ruined throne')
    await click(q('detail-copy-negative'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('blurry, low detail')

    expect(qExists('detail-preview-context-source')).toBe(false)
    expect(await previewSourceTileKey()).toBe('civitai:0')
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
  })

  it('renders an explicit Preview metadata fallback for an independent uploaded preview', async () => {
    await mountReady(
      buildMetadata({
        images: [META_IMAGE],
        preview_source: { type: 'upload' },
      }),
    )

    expect(qExists('detail-preview-meta')).toBe(true)
    expect(qExists('detail-preview-no-meta')).toBe(true)
    expect(textOf(q('detail-preview-no-meta'))).toBe('No generation metadata found for this preview.')
    expect(qExists('detail-preview-rating')).toBe(true)
    expect(qExists('detail-set-preview')).toBe(false)
    expect(q<HTMLAnchorElement>('detail-example-source').getAttribute('href')).toContain(PREVIEW)
  })

  it('does not show the missing-metadata notice when an example only has numeric params', async () => {
    const paramsOnly: CivitaiImage = {
      url: 'https://image.civitai.com/x/99/original=true/99.jpeg',
      nsfwLevel: 1,
      type: 'image',
      meta: { steps: 24, seed: 12345, sampler: 'Euler a' },
    }
    await mountReady(
      buildMetadata({ images: [paramsOnly], preview_source: { type: 'upload' } }),
    )
    await click(qAExampleThumb('civitai:0'))

    expect(qExists('detail-example-meta')).toBe(true)
    expect(qExists('detail-example-params')).toBe(true)
    expect(qExists('detail-example-no-meta')).toBe(false)
  })

  it('pairs local files with Civitai and custom examples, counts them and filters the grid', async () => {
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    await mountReady(buildMetadata({ customImages: [CUSTOM_IMAGE] }), { settings: LOCAL_SETTINGS })

    expect(api.fetchExampleImageFiles).toHaveBeenCalledWith(HASH, undefined, expect.any(Object))
    expect(textOf(q('detail-examples-count'))).toBe('4 examples · 1 custom')
    expect(await previewSourceTileKey()).toBe('civitai:0')
    // Preview role + 3 non-source examples (source civitai:0 deduplicated).
    expect(qa('detail-showcase-thumb')).toHaveLength(4)
    expect(qa('detail-showcase-thumb')[0].getAttribute('data-preview')).toBe('true')

    await click(q('detail-gallery-open'))
    expect(qa('detail-example-tile')).toHaveLength(4)
    expect(qa('detail-example-image')).toHaveLength(3)
    expect(qa('detail-example-video')).toHaveLength(1)
    expect(q('detail-example-video').getAttribute('src')).toBe('https://image.civitai.com/2.mp4#t=0.001')
    // Local files win over remote URLs for downloaded Civitai entries and custom imports.
    const localImages = qa<HTMLImageElement>('detail-example-image').map((image) => image.getAttribute('src'))
    expect(localImages).toEqual([
      `${LOCAL_BASE}/image_0.jpeg`,
      `${LOCAL_BASE}/image_2.jpeg`,
      `${LOCAL_BASE}/custom_abc.png`,
    ])
    expect(qa('detail-example-preview-badge')).toHaveLength(1)
    expect(qa('detail-example-source-badge').map((badge) => badge.getAttribute('data-source'))).toEqual([
      'civitai',
      'civitai',
      'civitai',
      'custom',
    ])

    // Filter chips narrow the gallery without changing the underlying set.
    await click(q('detail-examples-filter-custom'))
    expect(qa('detail-example-tile')).toHaveLength(1)
    expect(
      qa('detail-example-tile')[0].closest('[data-example-key]')?.getAttribute('data-example-key'),
    ).toBe('custom:abc')
    expect(textOf(q('detail-example-source-badge'))).toBe('CUSTOM')
    await click(q('detail-examples-filter-civitai'))
    expect(qa('detail-example-tile')).toHaveLength(3)
    await click(q('detail-examples-filter-all'))
    expect(qa('detail-example-tile')).toHaveLength(4)
  })

  it('shows the custom badge, metadata and local original when a custom example is selected', async () => {
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    await mountReady(buildMetadata({ customImages: [CUSTOM_IMAGE] }), { settings: LOCAL_SETTINGS })

    await click(q('detail-gallery-open'))
    const customTile = qa('detail-example-tile').find(
      (tile) => tile.closest('[data-example-key]')?.getAttribute('data-example-key') === 'custom:abc',
    )
    expect(customTile).toBeTruthy()
    await click(customTile as HTMLElement)

    expect(q('detail-hero').getAttribute('data-active-key')).toBe('custom:abc')
    expect(textOf(q('detail-example-meta'))).toContain('Example 04')
    expect(textOf(q('detail-example-meta'))).toContain('Custom')
    expect(qa('detail-example-param').map((param) => textOf(param))).toEqual([
      'Steps: 20',
      'Sampler: Euler',
      'CFG: 7',
      'Seed: 7',
      'Size: 768×1024',
    ])
    expect(textOf(q('detail-example-prompt'))).toContain('My custom still life')
    const source = q<HTMLAnchorElement>('detail-example-source')
    expect(source.getAttribute('href')).toBe(`${LOCAL_BASE}/custom_abc.png`)
    expect(textOf(source)).toContain('Open original')
    expect(textOf(q('detail-rating'))).toContain('PG13')
  })

  it('shows a filter empty state when no custom examples exist yet', async () => {
    await mountReady(buildMetadata())
    await click(q('detail-gallery-open'))
    await click(q('detail-examples-filter-custom'))

    expect(qExists('detail-examples-filter-empty')).toBe(true)
    expect(textOf(q('detail-examples-filter-empty'))).toContain('No custom examples yet.')
    expect(qExists('detail-examples-grid')).toBe(false)
    await click(q('detail-filter-clear'))
    expect(qa('detail-example-tile')).toHaveLength(3)
  })
})

describe('ModelDetailSheet — set as preview', () => {
  it('uses set-preview-from-url for a remote Civitai example, stays on it and updates its PREVIEW state', async () => {
    const remoteExample: CivitaiImage = {
      url: 'https://image.civitai.com/x/20/original=true/20.jpeg',
      nsfwLevel: 8,
      type: 'image',
      hash: 'remote',
    }
    const mounted = await mountReady(buildMetadata({ images: [META_IMAGE, remoteExample] }))
    const toast = mounted.toast
    await click(q('detail-gallery-open'))
    await click(exampleTile('civitai:1'))
    await click(q('detail-set-preview'))

    expect(api.setPreviewFromUrl).toHaveBeenCalledWith(
      DETAIL_PATH,
      'https://image.civitai.com/x/20/original=true/20.jpeg',
      8,
      undefined,
      { type: 'civitai', index: 1, url: 'https://image.civitai.com/x/20/original=true/20.jpeg' },
    )
    expect(api.replacePreview).not.toHaveBeenCalled()
    // Stay on the promoted example; button becomes Current preview.
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')
    const currentButton = q<HTMLButtonElement>('detail-set-preview')
    expect(currentButton.disabled).toBe(true)
    expect(textOf(currentButton)).toBe('Current preview')
    expect(await previewSourceTileKey()).toBe('civitai:1')
    // Example 02 is now the Preview source and is represented by the Preview tile.
    expect(qa('detail-showcase-thumb').map((thumb) => thumb.getAttribute('data-example-key'))).toEqual([
      'preview',
      'civitai:0',
    ])
    expect(mounted.queryClient.getQueryData<LoraDetailsResponse>(['lora', 'detail', DETAIL_PATH])?.metadata.preview_url).toBe(
      '/loras_static/images/updated.jpg',
    )

    // Caption jump link is removed; Preview thumb opens Preview role, filmstrip switches examples.
    expect(qExists('detail-preview-source')).toBe(false)
    await click(qa('detail-showcase-thumb')[0])
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
    expect(q('detail-hero-image').getAttribute('src')).toBe('/loras_static/images/updated.jpg')
    await click(qa('detail-showcase-thumb').find((el) => el.getAttribute('data-example-key') === 'civitai:0')!)
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:0')

    // PREVIEW badge follows Example 02 in the grid while Example 01 stays first.
    expect(qa('detail-example-preview-badge')).toHaveLength(1)
    const badgeTile = qa('detail-example-preview-badge')[0].closest('[data-example-key]')
    expect(badgeTile?.getAttribute('data-example-key')).toBe('civitai:1')
    expect(toastMessages(toast)).toContain('Preview updated successfully')
    expect(mounted.wrapper.emitted('close')).toBeUndefined()
  })

  it('uploads local example bytes with replace-preview for a downloaded/custom example', async () => {
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    const { toast } = await mountReady(buildMetadata({ customImages: [CUSTOM_IMAGE] }), { settings: LOCAL_SETTINGS })
    await click(q('detail-gallery-open'))
    await click(exampleTile('civitai:2'))
    await click(q('detail-set-preview'))

    expect(api.fetchMediaBlob).toHaveBeenCalledWith(`${LOCAL_BASE}/image_2.jpeg`)
    expect(api.replacePreview).toHaveBeenCalledWith(
      DETAIL_PATH,
      expect.any(Blob),
      8,
      'image_2.jpeg',
      undefined,
      expect.objectContaining({ type: 'civitai', index: 2 }),
    )
    expect(api.setPreviewFromUrl).not.toHaveBeenCalled()
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:2')
    expect(textOf(q('detail-set-preview'))).toBe('Current preview')
    expect(await previewSourceTileKey()).toBe('civitai:2')
    await click(qa('detail-showcase-thumb')[0])
    expect(q('detail-hero-image').getAttribute('src')).toBe('/loras_static/images/updated-local.png')
    expect(toastMessages(toast)).toContain('Preview updated successfully')
  })

  it('restores a persisted preview_source from detail metadata after a remount', async () => {
    const remoteExample: CivitaiImage = {
      url: 'https://image.civitai.com/x/20/original=true/20.jpeg',
      nsfwLevel: 8,
      type: 'image',
      hash: 'remote',
    }
    const first = await mountReady(buildMetadata({ images: [META_IMAGE, remoteExample] }))
    await click(q('detail-gallery-open'))
    await click(exampleTile('civitai:1'))
    await click(q('detail-set-preview'))
    await settle()
    expect(await previewSourceTileKey()).toBe('civitai:1')

    // Simulate a reload: backend returns the updated preview and persisted source.
    first.wrapper.unmount()
    document.body.innerHTML = ''
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: buildMetadata({
        images: [META_IMAGE, remoteExample],
        preview_url: '/loras_static/images/updated.jpg',
        preview_nsfw_level: 8,
        preview_source: {
          type: 'civitai',
          index: 1,
          url: 'https://image.civitai.com/x/20/original=true/20.jpeg',
        },
      }),
    })
    mountSheet()
    await settle()

    expect(await previewSourceTileKey()).toBe('civitai:1')
    expect(qa('detail-showcase-thumb').map((thumb) => thumb.getAttribute('data-example-key'))).toEqual([
      'preview',
      'civitai:0',
    ])
    await click(q('detail-gallery-open'))
    const tiles = qa('detail-example-tile')
    expect(tiles[1].closest('[data-example-key]')?.getAttribute('data-example-key')).toBe('civitai:1')
    expect(
      tiles[1].parentElement?.querySelector('[data-testid="detail-example-preview-badge"]'),
    ).not.toBeNull()
    expect(qa('detail-example-source-badge')).toHaveLength(2)
  })

  it('treats explicit upload/external sources as independent cover (no source badge) and ignores legacy localStorage hints', async () => {
    localStorage.setItem(
      'lora_manager_preview_source_hints',
      JSON.stringify({ [HASH]: { key: 'civitai:1', previewUrl: PREVIEW } }),
    )
    const remoteExample: CivitaiImage = {
      url: 'https://image.civitai.com/x/20/original=true/20.jpeg',
      nsfwLevel: 8,
      type: 'image',
      hash: 'remote',
    }
    await mountReady(
      buildMetadata({
        images: [META_IMAGE, remoteExample],
        preview_url: '/loras_static/images/uploaded.jpg',
        preview_nsfw_level: 1,
        preview_source: { type: 'upload' },
      }),
    )
    expect(await previewSourceTileKey()).toBeNull()
    expect(qa('detail-showcase-thumb').map((thumb) => thumb.getAttribute('data-example-key'))).toEqual([
      'preview',
      'civitai:0',
      'civitai:1',
    ])
    await click(q('detail-gallery-open'))
    expect(qa('detail-example-preview-badge')).toHaveLength(0)
  })

  it('auto-matches legacy previews with blur-aware selection and rejects NSFW-level mismatches', async () => {
    const nsfwFirst: CivitaiImage = {
      url: 'https://image.civitai.com/x/0/nsfw.jpeg',
      nsfwLevel: 8,
      type: 'image',
      hash: 'nsfw',
    }
    const sfwSecond: CivitaiImage = {
      url: 'https://image.civitai.com/x/1/sfw.jpeg',
      nsfwLevel: 1,
      type: 'image',
      hash: 'sfw',
    }
    const settings = makeSettings({ blur_mature_content: true, mature_blur_level: 'R' })
    const first = await mountReady(
      buildMetadata({ images: [nsfwFirst, sfwSecond], preview_nsfw_level: 1 }),
      { settings },
    )
    // Legacy model (no preview_source): preview matches the first safe example, not images[0];
    // that source example is deduplicated into the Preview filmstrip tile.
    expect(await previewSourceTileKey()).toBe('civitai:1')
    expect(qa('detail-showcase-thumb')).toHaveLength(2)

    // If the preview's NSFW level disagrees, treat it as an independent Local preview.
    first.wrapper.unmount()
    document.body.innerHTML = ''
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: buildMetadata({
        images: [nsfwFirst, sfwSecond],
        preview_url: '/loras_static/images/manual-swap.webp',
        preview_nsfw_level: 8,
      }),
    })
    mountSheet({ settings })
    await settle()
    expect(await previewSourceTileKey()).toBeNull()
  })

  it('disables the control while pending and reports a failed preview update', async () => {
    const deferred = createDeferred<{ success: boolean; preview_url?: string; preview_nsfw_level?: number }>()
    api.setPreviewFromUrl.mockReturnValueOnce(deferred.promise)
    const remoteExample: CivitaiImage = {
      url: 'https://image.civitai.com/x/20/original=true/20.jpeg',
      nsfwLevel: 4,
      type: 'image',
      hash: 'remote',
    }
    const { toast } = await mountReady(buildMetadata({ images: [META_IMAGE, remoteExample] }))
    await click(q('detail-gallery-open'))
    const remoteTile = qa('detail-example-tile').find(
      (tile) => tile.closest('[data-example-key]')?.getAttribute('data-example-key') === 'civitai:1',
    )
    await click(remoteTile as HTMLElement)
    await click(q('detail-set-preview'))

    const button = q<HTMLButtonElement>('detail-set-preview')
    expect(button.disabled).toBe(true)
    expect(textOf(button)).toContain('Setting')
    expect(api.setPreviewFromUrl).toHaveBeenCalledTimes(1)

    deferred.reject(new Error('Civitai download failed'))
    await settle()
    const retryButton = q<HTMLButtonElement>('detail-set-preview')
    expect(retryButton.disabled).toBe(false)
    expect(textOf(retryButton)).toContain('Set as preview')
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')
    expect(await previewSourceTileKey()).toBe('civitai:0')
    expect(toastMessages(toast).some((message) => message.includes('Civitai download failed'))).toBe(true)
  })
})

describe('ModelDetailSheet — content rating, menus and deletion', () => {
  it('sets a Civitai example rating from the metadata panel and updates blur state', async () => {
    const { toast } = await mountReady(buildMetadata())
    // Select the R-rated video example from the filmstrip.
    await click(qAExampleThumb('civitai:1'))
    expect(qExists('detail-nsfw-overlay')).toBe(true)
    expect(textOf(q('detail-rating'))).toContain('Content rating R')

    await click(q('detail-rating'))
    expect(qExists('example-actions-menu')).toBe(true)
    expect(qExists('example-menu-back')).toBe(false)
    const current = q('example-rating-option-4')
    expect(current.getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(current)

    await click(q('example-rating-option-1'))
    expect(api.setExampleNsfwLevel).toHaveBeenCalledWith({
      modelHash: HASH,
      nsfwLevel: 1,
      source: 'civitai',
      index: 1,
    })
    expect(qExists('example-actions-menu')).toBe(false)
    expect(textOf(q('detail-rating'))).toContain('Content rating PG')
    expect(qExists('detail-nsfw-overlay')).toBe(false)
    expect(toastMessages(toast)).toContain('Content rating set to PG')
  })

  it('sets a custom example rating with its short id and links the grid overflow menu', async () => {
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    await mountReady(buildMetadata({ customImages: [CUSTOM_IMAGE] }), { settings: LOCAL_SETTINGS })
    await click(q('detail-gallery-open'))

    const customMore = moreButton('custom:abc')
    await click(customMore)
    expect(qExists('example-actions-menu')).toBe(true)
    expect(qExists('example-menu-delete')).toBe(true)
    expect(qExists('example-menu-set-preview')).toBe(true)
    expect(qExists('example-menu-copy-prompt')).toBe(true)
    expect(document.activeElement).toBe(q('example-menu-send-image'))

    // Copy prompt directly from the overflow menu.
    await click(q('example-menu-copy-prompt'))
    expect(clipboard.copyText).toHaveBeenLastCalledWith('My custom still life')
    expect(qExists('example-actions-menu')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)

    // Reopen the overflow menu and pick R.
    await click(customMore)
    await click(q('example-menu-rating'))
    expect(qExists('example-menu-back')).toBe(true)
    expect(q('example-rating-option-2').getAttribute('aria-checked')).toBe('true')
    await click(q('example-rating-option-4'))
    expect(api.setExampleNsfwLevel).toHaveBeenCalledWith({
      modelHash: HASH,
      nsfwLevel: 4,
      source: 'custom',
      id: 'abc',
    })
    // The tile now carries the new R rating and is blurred in the grid.
    expect(qExists('example-actions-menu')).toBe(false)
    const customImage = qa('detail-example-image')[1]
    expect(customImage.classList.contains('is-blurred')).toBe(true)
  })

  it('reports a failed rating update without changing the label', async () => {
    api.setExampleNsfwLevel.mockRejectedValueOnce(new Error('sidecar is read-only'))
    const { toast } = await mountReady(buildMetadata())
    await click(qAExampleThumb('civitai:1'))
    await click(q('detail-rating'))
    await click(q('example-rating-option-1'))

    expect(textOf(q('detail-rating'))).toContain('Content rating R')
    expect(toastMessages(toast).some((message) => message.includes('sidecar is read-only'))).toBe(true)
  })

  it('confirms and cancels custom example deletion, then removes the example', async () => {
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    const { toast } = await mountReady(buildMetadata({ customImages: [CUSTOM_IMAGE] }), { settings: LOCAL_SETTINGS })
    await click(q('detail-gallery-open'))
    await click(exampleTile('custom:abc'))

    // Selecting the custom example and opening its overflow menu.
    await click(moreButton('custom:abc'))
    await click(q('example-menu-delete'))
    expect(qExists('example-delete-dialog')).toBe(true)
    expect(textOf(q('example-delete-dialog'))).toContain('custom_abc.png')
    expect(document.activeElement).toBe(q('example-delete-cancel'))

    // Cancel keeps everything.
    await click(q('example-delete-cancel'))
    expect(qExists('example-delete-dialog')).toBe(false)
    expect(document.activeElement).toBe(moreButton('custom:abc'))
    expect(api.deleteExampleImage).not.toHaveBeenCalled()
    expect(qa('detail-example-tile')).toHaveLength(4)

    // Confirm deletes the custom example and resets the active showcase to preview.
    await click(exampleTile('custom:abc'))
    await click(moreButton('custom:abc'))
    await click(q('example-menu-delete'))
    // The backend would no longer return the deleted custom entry on refresh.
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: buildMetadata({ customImages: [] }),
    })
    api.fetchExampleImageFiles.mockResolvedValue(
      LOCAL_FILES.filter((file) => !file.name.startsWith('custom_')),
    )
    await click(q('example-delete-confirm'))
    await settle()
    expect(api.deleteExampleImage).toHaveBeenCalledWith(HASH, 'abc')
    expect(qExists('example-delete-dialog')).toBe(false)
    expect(qa('detail-example-tile')).toHaveLength(3)
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
    expect(textOf(q('detail-examples-count'))).toBe('3 examples')
    expect(toastMessages(toast)).toContain('Example deleted')
  })

  it('shows archived examples in showcase with History badge and deletes them on confirm', async () => {
    const activeImage: CivitaiImage = {
      url: 'https://image.civitai.com/active/1.jpeg',
      localFile: 'image_0.jpeg',
      nsfwLevel: 1,
      type: 'image',
    }
    const archivedUrl = 'https://image.civitai.com/removed/9.jpeg'
    const archivedImage: CivitaiImage = {
      url: archivedUrl,
      localFile: 'image_2.jpeg',
      archivedFromCivitai: true,
      nsfwLevel: 1,
      type: 'image',
    }
    const filesWithoutArchived = LOCAL_FILES.filter((file) => file.name !== 'image_2.jpeg')
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    const { toast } = await mountReady(buildMetadata({ images: [activeImage, archivedImage] }), {
      settings: LOCAL_SETTINGS,
    })

    await click(q('detail-gallery-open'))

    // Select the archived tile and verify pairing/badge.
    await click(exampleTile('civitai:1'))

    const archivedBadge = qa('detail-example-source-badge').find(
      (el) => el.getAttribute('data-archived') === 'true',
    )
    expect(archivedBadge).toBeTruthy()
    expect(textOf(archivedBadge!)).toBe('HISTORY')
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')
    expect(textOf(q('detail-example-meta'))).toContain('History')

    await click(moreButton('civitai:1'))
    expect(qExists('example-menu-delete')).toBe(true)
    await click(q('example-menu-delete'))
    expect(qExists('example-delete-dialog')).toBe(true)
    expect(textOf(q('example-delete-dialog'))).toContain('image_2.jpeg')
    expect(textOf(q('example-delete-dialog'))).toContain('Delete this historical example?')

    api.deleteExampleImage.mockResolvedValueOnce({
      success: true,
      regular_images: [activeImage],
      custom_images: [],
    })
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: buildMetadata({ images: [activeImage] }),
    })
    api.fetchExampleImageFiles.mockResolvedValue(filesWithoutArchived)
    await click(q('example-delete-confirm'))
    await settle()

    expect(api.deleteExampleImage).toHaveBeenCalledWith(
      HASH,
      null,
      expect.anything(),
      { localFile: 'image_2.jpeg', url: archivedUrl },
    )
    expect(qExists('example-delete-dialog')).toBe(false)
    expect(qa('detail-example-tile')).toHaveLength(1)
    expect(toastMessages(toast)).toContain('Example deleted')

    // Remaining active civitai image still has no delete menu item.
    await click(moreButton('civitai:0'))
    expect(qExists('example-menu-delete')).toBe(false)
  })

  it('keeps the local preview independent (no source tile) when its custom source is deleted', async () => {
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    const first = await mountReady(buildMetadata({ customImages: [CUSTOM_IMAGE] }), {
      settings: LOCAL_SETTINGS,
    })
    await click(q('detail-gallery-open'))
    await click(exampleTile('custom:abc'))
    await click(q('detail-set-preview'))
    await settle()
    expect(await previewSourceTileKey()).toBe('custom:abc')
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('custom:abc')

    await click(moreButton('custom:abc'))
    await click(q('example-menu-delete'))
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: buildMetadata({
        customImages: [],
        // Sidecar still references the deleted custom id until next preview change;
        // resolver drops dangling explicit sources to Local preview.
        preview_source: { type: 'custom', id: 'abc' },
      }),
    })
    api.fetchExampleImageFiles.mockResolvedValue(
      LOCAL_FILES.filter((file) => !file.name.startsWith('custom_')),
    )
    await click(q('example-delete-confirm'))
    await settle()

    // The preview image itself remains; it simply no longer maps to an example,
    // so all remaining Civitai examples return to the filmstrip.
    expect(await previewSourceTileKey()).toBeNull()
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
    expect(qa('detail-example-tile')).toHaveLength(3)
    expect(qa('detail-showcase-thumb')).toHaveLength(4)
    expect(qExists('detail-the-look')).toBe(false)

    // A reload still pointing at the deleted custom id also stays Local preview.
    first.wrapper.unmount()
    document.body.innerHTML = ''
    api.fetchLoraDetails.mockResolvedValue({
      success: true,
      metadata: buildMetadata({
        customImages: [],
        preview_url: '/loras_static/images/updated-local.png',
        preview_nsfw_level: 8,
        preview_source: { type: 'custom', id: 'abc' },
      }),
    })
    api.fetchExampleImageFiles.mockResolvedValue(
      LOCAL_FILES.filter((file) => !file.name.startsWith('custom_')),
    )
    mountSheet({ settings: LOCAL_SETTINGS })
    await settle()
    expect(await previewSourceTileKey()).toBeNull()
    expect(qa('detail-showcase-thumb')).toHaveLength(4)
  })

  it('keeps the delete dialog open with an inline error when deletion fails', async () => {
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    api.deleteExampleImage.mockRejectedValueOnce(new Error('Example file is locked'))
    await mountReady(buildMetadata({ customImages: [CUSTOM_IMAGE] }), { settings: LOCAL_SETTINGS })
    await click(q('detail-gallery-open'))
    await click(moreButton('custom:abc'))
    await click(q('example-menu-delete'))
    api.fetchExampleImageFiles.mockResolvedValue(
      LOCAL_FILES.filter((file) => !file.name.startsWith('custom_')),
    )
    await click(q('example-delete-confirm'))
    await settle()

    expect(qExists('example-delete-dialog')).toBe(true)
    expect(textOf(q('example-delete-error'))).toContain('Example file is locked')
    expect(qExists('detail-sheet')).toBe(true)
    await click(q('example-delete-cancel'))
    expect(qExists('example-delete-dialog')).toBe(false)
    expect(qa('detail-example-tile')).toHaveLength(4)
  })
})

describe('ModelDetailSheet — import examples integration', () => {
  it('blocks imports when example_images_path is not set and opens Settings', async () => {
    await mountReady(buildMetadata({ images: [], customImages: [] }))
    await click(q('detail-gallery-open'))
    expect(qExists('detail-empty-import')).toBe(true)
    expect(qExists('detail-empty-settings')).toBe(true)
    await click(q('detail-empty-import'))
    await settle()

    expect(qExists('example-import-dialog')).toBe(true)
    expect(qExists('example-import-blocked')).toBe(true)
    expect(qExists('example-import-file-input')).toBe(false)
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    await click(q('example-import-settings'))
    expect(openSpy).not.toHaveBeenCalled()
    openSpy.mockRestore()
    const uiStore = useUiStore()
    expect(uiStore.settingsDialogOpen).toBe(true)
    expect(uiStore.settingsNavRequest.section).toBe('library')
    expect(uiStore.settingsNavRequest.fieldId).toBe('example_images_path')
    expect(qExists('example-import-dialog')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(q('detail-tab-examples').getAttribute('aria-selected')).toBe('true')
  })

  it('shows the example_images_path banner on Examples even when Civitai examples exist', async () => {
    await mountReady(buildMetadata())
    await click(q('detail-tab-examples'))
    expect(qa('detail-example-tile')).toHaveLength(3)
    expect(qExists('detail-examples-empty')).toBe(false)
    expect(qExists('detail-examples-path-banner')).toBe(true)
    expect(qExists('detail-empty-path-hint')).toBe(true)
    expect(textOf(q('detail-empty-path-hint'))).not.toContain('example_images_path')
    expect(qExists('detail-empty-settings')).toBe(true)
  })

  it('imports selected files, closes the dialog, switches to Examples and refreshes data', async () => {
    const { toast } = await mountReady(
      buildMetadata({ images: [], customImages: [] }),
      { settings: makeSettings({ example_images_path: '/tmp/lm-webui-examples' }) },
    )
    await click(q('detail-gallery-open'))
    expect(qExists('detail-empty-settings')).toBe(false)
    expect(qExists('detail-empty-path-hint')).toBe(false)
    await click(q('detail-empty-import'))
    await settle()

    expect(qExists('example-import-dialog')).toBe(true)
    expect(textOf(q('example-import-destination'))).toContain('/tmp/lm-webui-examples')
    const input = q<HTMLInputElement>('example-import-file-input')
    const file = new File(['image-bytes'], 'new-example.png', { type: 'image/png' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    expect(qa('example-import-row')).toHaveLength(1)

    const detailsBefore = api.fetchLoraDetails.mock.calls.length
    const filesBefore = api.fetchExampleImageFiles.mock.calls.length
    await click(q('example-import-submit'))
    await settle()

    expect(api.importExampleImages).toHaveBeenCalledWith({
      modelHash: HASH,
      modelPath: DETAIL_PATH,
      files: [file],
    })
    expect(qExists('example-import-dialog')).toBe(false)
    expect(qExists('detail-examples')).toBe(true)
    expect(api.fetchLoraDetails.mock.calls.length).toBeGreaterThan(detailsBefore)
    expect(api.fetchExampleImageFiles.mock.calls.length).toBeGreaterThan(filesBefore)
    expect(toastMessages(toast)).toContain('1 example imported')
    expect(qExists('detail-sheet')).toBe(true)
  })

  it('opens the import dialog from the filmstrip add tile', async () => {
    await mountReady(
      buildMetadata(),
      { settings: makeSettings({ example_images_path: '/tmp/lm-webui-examples' }) },
    )
    await click(q('detail-showcase-add'))
    expect(qExists('example-import-dialog')).toBe(true)
    expect(qExists('example-import-blocked')).toBe(false)
  })
})

describe('ModelDetailSheet — overlay keyboard and pointer isolation', () => {
  it('closes the example menu on Escape and backdrop without closing the sheet', async () => {
    const { wrapper } = await mountReady(buildMetadata())
    await click(q('detail-gallery-open'))
    await click(moreButton('civitai:1'))
    expect(qExists('example-actions-menu')).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('example-actions-menu')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    await click(moreButton('civitai:1'))
    q('example-actions-backdrop').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    await settle()
    expect(qExists('example-actions-menu')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('closes a delete dialog on Escape without closing the sheet', async () => {
    api.fetchExampleImageFiles.mockResolvedValue(LOCAL_FILES)
    const { wrapper } = await mountReady(buildMetadata({ customImages: [CUSTOM_IMAGE] }), { settings: LOCAL_SETTINGS })
    await click(q('detail-gallery-open'))
    await click(moreButton('custom:abc'))
    await click(q('example-menu-delete'))
    expect(qExists('example-delete-dialog')).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('example-delete-dialog')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(api.deleteExampleImage).not.toHaveBeenCalled()
  })

  it('closes the blocked import dialog on Escape without closing the sheet', async () => {
    const { wrapper } = await mountReady(buildMetadata({ images: [] }))
    await click(q('detail-gallery-open'))
    await click(q('detail-empty-import'))
    expect(qExists('example-import-dialog')).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('example-import-dialog')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('closes the sheet on Escape once no child overlay is open', async () => {
    const { wrapper } = await mountReady(buildMetadata())
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toEqual([[]])
  })
})

describe('ModelDetailSheet — fixed stage, Fit/Fill, keyboard and lightbox', () => {
  it('uses a fixed context slot and cover stage by default, with persistent Fit/Fill and safe backdrop', async () => {
    await mountReady(buildMetadata())

    const contextSlot = q('detail-context-slot')
    expect(contextSlot.className).toContain('lg:h-[256px]')
    const previewHero = q('detail-hero-image')
    expect(previewHero.classList.contains('is-fill')).toBe(true)
    expect(document.body.querySelector('.lm-stage-backdrop')).not.toBeNull()

    await click(q('detail-stage-fit'))
    expect(q('detail-hero-image').classList.contains('is-contain')).toBe(true)
    expect(localStorage.getItem('lora_manager_detail_stage_fit')).toBe('contain')
    await click(q('detail-stage-fit'))
    expect(q('detail-hero-image').classList.contains('is-fill')).toBe(true)
    expect(localStorage.getItem('lora_manager_detail_stage_fit')).toBe('cover')

    // Select an NSFW-blurred example: fixed context slot stays, ambient backdrop is suppressed.
    await click(qAExampleThumb('civitai:2'))
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:2')
    expect(q('detail-context-slot').className).toContain('lg:h-[256px]')
    expect(qExists('detail-example-meta')).toBe(true)
    expect(qExists('detail-nsfw-overlay')).toBe(true)
    expect(document.body.querySelector('.lm-stage-backdrop')).toBeNull()
    expect(textOf(q('detail-set-preview'))).toBe('Set as preview')

    await click(q('detail-nsfw-show'))
    expect(qExists('detail-nsfw-overlay')).toBe(false)
    expect(document.body.querySelector('.lm-stage-backdrop')).not.toBeNull()
  })

  it('D3 splits ArrowLeft/Right by context: body steps models, stage focus steps media, tablist keeps roving tabs', async () => {
    const { wrapper } = await mountReady(buildMetadata(), { hasPrev: true, hasNext: true })

    // Focus outside stage (document.body): prev/next model events emitted, stage untouched.
    document.body.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('next')).toHaveLength(1)
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('prev')).toHaveLength(1)

    // Focus inside stage: ArrowLeft/Right step media.
    q('detail-hero').setAttribute('tabindex', '0')
    q('detail-hero').focus()
    q('detail-hero').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await settle()
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')
    q('detail-hero').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await settle()
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:2')

    const overviewTab = q('detail-tab-overview')
    overviewTab.focus()
    overviewTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await settle()
    expect(q('detail-tab-examples').getAttribute('aria-selected')).toBe('true')
    // Stage selection was not moved by the tablist's arrow key.
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:2')
  })

  it('opens the lightbox from the stage, navigates and closes lightbox on Escape before closing the sheet', async () => {
    const { wrapper } = await mountReady(buildMetadata())

    await click(q('detail-stage-expand'))
    expect(qExists('detail-lightbox')).toBe(true)
    expect(textOf(q('detail-lightbox-count'))).toBe('01 / 03')
    expect(document.activeElement).toBe(q('detail-lightbox-close'))

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await settle()
    expect(textOf(q('detail-lightbox-count'))).toBe('02 / 03')
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')

    // First Escape closes only the lightbox.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(qExists('detail-lightbox')).toBe(false)
    expect(qExists('detail-sheet')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')

    // Blurred example opened in lightbox shares reveal state with the stage.
    await click(qAExampleThumb('civitai:2'))
    await click(q('detail-stage-expand'))
    expect(qExists('detail-lightbox-show')).toBe(true)
    await click(q('detail-lightbox-show'))
    expect(qExists('detail-lightbox-show')).toBe(false)
    expect(qExists('detail-nsfw-overlay')).toBe(false)
  })
})


function moreButton(key: string): HTMLButtonElement {
  const button = qa<HTMLButtonElement>('detail-example-more').find(
    (candidate) => candidate.getAttribute('data-example-key') === key,
  )
  if (!button) throw new Error(`Missing overflow menu button for ${key}`)
  return button
}

function exampleTile(key: string): HTMLElement {
  const tile = qa('detail-example-tile').find(
    (candidate) => candidate.closest('[data-example-key]')?.getAttribute('data-example-key') === key,
  )
  if (!tile) throw new Error(`Missing example tile for ${key}`)
  return tile
}

function qAExampleThumb(key: string): HTMLElement {
  const thumb = qa('detail-showcase-thumb').find(
    (candidate) => candidate.getAttribute('data-example-key') === key,
  )
  if (!thumb) throw new Error(`Missing filmstrip thumb for ${key}`)
  return thumb
}

describe('ModelDetailSheet — Preview rating and SFW-only example filtering', () => {
  it('shows the cover preview_nsfw_level on Preview and edits it via saveModelMetadata', async () => {
    api.saveModelMetadata.mockClear()
    await mountReady(
      buildMetadata({
        images: [{ ...META_IMAGE, nsfwLevel: 8 }],
        preview_nsfw_level: 1,
        preview_source: { type: 'civitai', index: 0, url: META_IMAGE.url },
      }),
    )

    // Source example is level 8 (X), cover is level 1 (PG): must display the cover's level.
    expect(textOf(q('detail-preview-rating'))).toContain('PG')
    await click(q('detail-preview-rating'))
    // Uses the exact same teleported menu + rating radio options as examples (never clipped by context).
    expect(qExists('example-actions-menu')).toBe(true)
    expect(q('detail-context-slot').contains(q('example-actions-menu'))).toBe(false)
    expect(q('example-rating-option-1').getAttribute('aria-checked')).toBe('true')
    expect(qExists('example-menu-back')).toBe(false)
    expect(qExists('example-menu-set-preview')).toBe(false)
    await click(q('example-rating-option-8'))

    expect(api.saveModelMetadata).toHaveBeenCalledWith(DETAIL_PATH, { preview_nsfw_level: 8 })
    expect(qExists('example-actions-menu')).toBe(false)
    expect(textOf(q('detail-preview-rating'))).not.toContain('PG')
  })

  it('does not re-insert the source example into filmstrip when Preview rating changes on legacy models', async () => {
    // Default fixture has no explicit preview_source and preview_nsfw_level=1 matching images[0].
    await mountReady()
    const initialKeys = () => qa('detail-showcase-thumb').map((el) => el.getAttribute('data-example-key'))
    expect(initialKeys()).toEqual(['preview', 'civitai:1', 'civitai:2'])

    await click(q('detail-preview-rating'))
    await click(q('example-rating-option-4'))
    expect(initialKeys()).toEqual(['preview', 'civitai:1', 'civitai:2'])
    expect(textOf(q('detail-preview-rating'))).not.toContain('PG13')

    await click(q('detail-preview-rating'))
    await click(q('example-rating-option-1'))
    expect(initialKeys()).toEqual(['preview', 'civitai:1', 'civitai:2'])
  })

  it('hides NSFW examples in Detail when show_only_sfw is enabled and shows the hidden count', async () => {
    await mountReady(
      buildMetadata({
        images: [
          META_IMAGE,
          { url: 'https://image.civitai.com/x/2/original=true/2.mp4', nsfwLevel: 4, type: 'video' },
          { url: 'https://image.civitai.com/x/3/original=true/3.jpeg', nsfwLevel: 8, type: 'image' },
        ],
        preview_nsfw_level: 1,
      }),
      { settings: makeSettings({ show_only_sfw: true, blur_mature_content: false }) },
    )

    const thumbKeys = qa('detail-showcase-thumb').map((el) => el.getAttribute('data-example-key'))
    expect(thumbKeys).toEqual(['preview'])
    await click(q('detail-tab-examples'))
    expect(textOf(q('detail-sfw-hidden-notice'))).toBe('2 hidden by SFW-only setting')
  })
})

describe('ModelDetailSheet — Create Recipe from example', () => {
  const IMAGE_20: CivitaiImage = {
    ...META_IMAGE,
    url: 'https://image.civitai.com/x/20/original=true/20.jpeg',
  }
  const IMAGE_30: CivitaiImage = {
    ...META_IMAGE,
    url: 'https://image.civitai.com/x/30/original=true/30.jpeg',
  }

  it('creates from the stage, disables duplicates on stage/menu/lightbox, and honours existing recipe status', async () => {
    api.fetchExampleImageFiles.mockResolvedValue([
      ...LOCAL_FILES,
      {
        name: 'image_1.png',
        path: `${LOCAL_BASE}/image_1.png`,
        extension: '.png',
        is_video: false,
      },
    ])
    exampleRecipes.fetchExampleRecipeImageStatuses.mockResolvedValue({
      '30': { in_library: true, recipe_id: 'recipe-existing' },
    })
    const { toast } = await mountReady(
      buildMetadata({ images: [META_IMAGE, IMAGE_20, IMAGE_30], customImages: [] }),
      { settings: LOCAL_SETTINGS },
    )

    await click(qAExampleThumb('civitai:1'))
    const createButton = q<HTMLButtonElement>('detail-stage-create-recipe')
    expect(createButton.disabled).toBe(false)
    expect(createButton.getAttribute('title')).toBe('Create as Recipe')
    await click(createButton)

    expect(exampleRecipes.createRecipeFromExample).toHaveBeenCalledTimes(1)
    const payload = exampleRecipes.createRecipeFromExample.mock.calls[0]?.[0]
    expect(payload).toMatchObject({
      model_hash: HASH,
      model_name: 'elden_style.safetensors',
      model_type: 'loras',
      local_image_path: `${LOCAL_BASE}/image_1.png`,
      image_data: {
        url: IMAGE_20.url,
        nsfwLevel: 1,
        meta: IMAGE_20.meta,
      },
    })
    expect(toastMessages(toast)).toContain('Recipe created successfully')
    expect(q<HTMLButtonElement>('detail-stage-create-recipe').disabled).toBe(true)
    expect(q('detail-stage-create-recipe').getAttribute('title')).toBe('Recipe imported')

    await click(q('detail-example-more'))
    const menuCreate = q<HTMLButtonElement>('example-menu-create-recipe')
    expect(menuCreate.disabled).toBe(true)
    expect(textOf(menuCreate)).toBe('Recipe imported')
    await click(q('example-actions-backdrop'))

    await click(qAExampleThumb('civitai:2'))
    expect(q<HTMLButtonElement>('detail-stage-create-recipe').disabled).toBe(true)
    await click(q('detail-stage-expand'))
    const lightboxCreate = q<HTMLButtonElement>('lightbox-create-recipe')
    expect(lightboxCreate.disabled).toBe(true)
    expect(lightboxCreate.getAttribute('title')).toBe('Recipe imported')
  })

  it('keeps the button available and reports a toast when creation fails', async () => {
    exampleRecipes.createRecipeFromExample.mockRejectedValueOnce(new Error('network down'))
    const { toast } = await mountReady(
      buildMetadata({ images: [META_IMAGE, IMAGE_20], customImages: [] }),
    )

    await click(qAExampleThumb('civitai:1'))
    await click(q('detail-stage-create-recipe'))
    expect(toastMessages(toast).some((message) => message.includes('network down'))).toBe(true)
    expect(q<HTMLButtonElement>('detail-stage-create-recipe').disabled).toBe(false)
  })
})
