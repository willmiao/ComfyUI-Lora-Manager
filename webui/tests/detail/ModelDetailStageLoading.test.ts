import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import { makeDetailMetadata, makeListModel, makeSettings } from './sheetFixtures'
import { resetI18n } from '../components/fixtures'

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
  fetchBaseModels: vi.fn(),
  saveModelMetadata: vi.fn(),
  renameModelFile: vi.fn(),
  relinkModelCivitai: vi.fn(),
  setModelSourceUrl: vi.fn(),
  deleteModelByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
}))
vi.mock('@/api/lora', () => api)
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const FILE = '/m/test.safetensors'
let w: VueWrapper | null = null
let qc: QueryClient

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await new Promise((r) => setTimeout(r, 10))
  await flushPromises()
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

function qOptional(testId: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}

beforeEach(() => {
  resetI18n()
  document.body.innerHTML = ''
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata() })
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchLoraUpdateVersionsRecord.mockResolvedValue({ modelId: 667004, shouldIgnore: false, hasUpdate: false, versions: [] })
})

afterEach(() => {
  w?.unmount()
  w = null
  qc?.clear()
  document.body.innerHTML = ''
})

describe('Detail showcase stage loading feedback', () => {
  it('shows the target thumbnail immediately while the full image loads, then reveals the full image', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const baseDetail = makeDetailMetadata()
    const remoteDetail = makeDetailMetadata({
      civitai: {
        ...(baseDetail.civitai ?? {}),
        images: [
          {
            url: 'https://image.civitai.com/x/1/original=true/1.jpeg',
            nsfwLevel: 1,
            width: 800,
            height: 1200,
            type: 'image',
            hash: 'a',
          },
          {
            url: 'https://image.civitai.com/x/2/original=true/2.jpeg',
            nsfwLevel: 1,
            width: 800,
            height: 1200,
            type: 'image',
            hash: 'b',
          },
          {
            url: 'https://image.civitai.com/x/3/original=true/3.jpeg',
            nsfwLevel: 8,
            width: 800,
            height: 1200,
            type: 'image',
            hash: 'c',
          },
        ],
      },
    })
    api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: remoteDetail })
    w = mount(ModelDetailSheet, {
      props: { open: true, filePath: FILE, initialModel: makeListModel(), settings: makeSettings() },
      global: { plugins: [pinia, [VueQueryPlugin, { queryClient: qc }]] },
      attachTo: document.body,
    })
    await settle()

    // Simulate initial cover image load completed.
    q<HTMLImageElement>('detail-hero-image').dispatchEvent(new Event('load'))
    await settle()
    expect(qOptional('detail-stage-loading')).toBeNull()

    // Selecting a remote image immediately shows its already-loaded filmstrip thumbnail.
    const firstThumb = document.body.querySelector<HTMLElement>(
      '[data-testid="detail-showcase-thumb"][data-example-key="civitai:1"]',
    )
    expect(firstThumb).not.toBeNull()
    firstThumb!.click()
    await settle()

    const placeholder = q<HTMLImageElement>('detail-hero-placeholder')
    expect(placeholder.getAttribute('src')).toBe('https://image.civitai.com/x/2/width=240/2.jpeg')
    expect(placeholder.classList.contains('is-fill')).toBe(true)
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:1')
    const overlay = qOptional('detail-stage-loading')
    expect(overlay).not.toBeNull()
    expect(overlay!.className).toContain('pointer-events-none')
    expect(qOptional('detail-stage-loading-compact')).not.toBeNull()

    const fullImage = q<HTMLImageElement>('detail-hero-image')
    expect(fullImage.getAttribute('src')).toBe('https://image.civitai.com/x/2/original=true/2.jpeg')
    expect(fullImage.className).toContain('opacity-0')
    expect(fullImage.className).not.toContain('opacity-60')

    // Full image finishes -> compact loading clears and the high-res layer fades in over the thumb.
    fullImage.dispatchEvent(new Event('load'))
    await settle()
    expect(qOptional('detail-stage-loading')).toBeNull()
    expect(fullImage.className).not.toContain('opacity-0')

    // Switching to an NSFW image swaps in its target thumbnail immediately and keeps mature blur on both layers.
    const secondThumb = document.body.querySelector<HTMLElement>(
      '[data-testid="detail-showcase-thumb"][data-example-key="civitai:2"]',
    )
    expect(secondThumb).not.toBeNull()
    secondThumb!.click()
    await settle()

    expect(q('detail-hero').getAttribute('data-active-key')).toBe('civitai:2')
    const nsfwPlaceholder = q<HTMLImageElement>('detail-hero-placeholder')
    expect(nsfwPlaceholder.getAttribute('src')).toBe('https://image.civitai.com/x/3/width=240/3.jpeg')
    expect(nsfwPlaceholder.classList.contains('is-blurred')).toBe(true)
    expect(nsfwPlaceholder.getAttribute('data-blurred')).toBe('true')
    const nsfwFull = q<HTMLImageElement>('detail-hero-image')
    expect(nsfwFull.getAttribute('src')).toBe('https://image.civitai.com/x/3/original=true/3.jpeg')
    expect(nsfwFull.className).toContain('opacity-0')
    expect(nsfwFull.className).toContain('is-blurred')
    expect(qOptional('detail-stage-loading')).not.toBeNull()

    nsfwFull.dispatchEvent(new Event('load'))
    await settle()
    expect(qOptional('detail-stage-loading')).toBeNull()
    expect(nsfwFull.className).not.toContain('opacity-0')
    expect(q<HTMLImageElement>('detail-hero-image').getAttribute('src')).toBe('https://image.civitai.com/x/3/original=true/3.jpeg')
  })

  it('does not add a low-res layer when the thumbnail and full image share the same URL', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    w = mount(ModelDetailSheet, {
      props: { open: true, filePath: FILE, initialModel: makeListModel(), settings: makeSettings() },
      global: { plugins: [pinia, [VueQueryPlugin, { queryClient: qc }]] },
      attachTo: document.body,
    })
    await settle()
    q<HTMLImageElement>('detail-hero-image').dispatchEvent(new Event('load'))
    await settle()

    const thumb = document.body.querySelector<HTMLElement>(
      '[data-testid="detail-showcase-thumb"][data-example-key="civitai:2"]',
    )
    expect(thumb).not.toBeNull()
    thumb!.click()
    await settle()

    expect(qOptional('detail-hero-placeholder')).toBeNull()
    const hero = q<HTMLImageElement>('detail-hero-image')
    expect(hero.getAttribute('src')).toBe('https://image.civitai.com/3.jpeg')
    expect(hero.className).not.toContain('opacity-0')
    expect(hero.className).not.toContain('opacity-60')
    expect(qOptional('detail-stage-loading')).not.toBeNull()
    expect(qOptional('detail-stage-loading-compact')).toBeNull()
  })
})
