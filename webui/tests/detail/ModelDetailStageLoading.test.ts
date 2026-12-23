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
  it('shows non-blocking loading indicator and dims previous image when switching media, clears on load', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    w = mount(ModelDetailSheet, {
      props: { open: true, filePath: FILE, initialModel: makeListModel(), settings: makeSettings() },
      global: { plugins: [pinia, [VueQueryPlugin, { queryClient: qc }]] },
      attachTo: document.body,
    })
    await settle()
    // Simulate initial cover image load completed
    const hero0 = q<HTMLImageElement>('detail-hero-image')
    hero0.dispatchEvent(new Event('load'))
    await settle()
    expect(qOptional('detail-stage-loading')).toBeNull()

    // Click a non-video filmstrip thumb -> remote fetch pending -> indicator visible before load fires
    const thumbs = document.body.querySelectorAll<HTMLElement>('[data-testid="detail-showcase-thumb"]')
    expect(thumbs.length).toBeGreaterThanOrEqual(2)
    let picked = false
    for (let i = 1; i < thumbs.length; i++) {
      thumbs[i]!.click()
      await settle()
      if (qOptional('detail-hero-image')) { picked = true; break }
    }
    expect(picked).toBe(true)

    const overlay = qOptional('detail-stage-loading')
    expect(overlay).not.toBeNull()
    const hero1 = q<HTMLImageElement>('detail-hero-image')
    expect(hero1.className).toContain('opacity-60')
    expect(overlay!.className).toContain('pointer-events-none')

    // Image finishes loading -> indicator cleared immediately
    hero1.dispatchEvent(new Event('load'))
    await settle()
    expect(qOptional('detail-stage-loading')).toBeNull()
    expect(q<HTMLImageElement>('detail-hero-image').className).not.toContain('opacity-60')

    // Rapid switch to another image thumb -> loading reappears for latest target until latest load
    const beforeKey = q('detail-hero').getAttribute('data-active-key')
    let switched = false
    const thumbsAfter = document.body.querySelectorAll<HTMLElement>('[data-testid="detail-showcase-thumb"]')
    for (let i = 0; i < thumbsAfter.length; i++) {
      thumbsAfter[i]!.click()
      await settle()
      if (qOptional('detail-hero-image') && q('detail-hero').getAttribute('data-active-key') !== beforeKey) { switched = true; break }
    }
    expect(switched).toBe(true)
    expect(qOptional('detail-stage-loading')).not.toBeNull()
    const latestSrc = q<HTMLImageElement>('detail-hero-image').getAttribute('src')
    q<HTMLImageElement>('detail-hero-image').dispatchEvent(new Event('load'))
    await settle()
    expect(qOptional('detail-stage-loading')).toBeNull()
    expect(q<HTMLImageElement>('detail-hero-image').getAttribute('src')).toBe(latestSrc)
  })
})
