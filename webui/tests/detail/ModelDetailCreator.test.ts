import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import { DETAIL_PATH, makeDetailMetadata, makeListModel, makeSettings } from './sheetFixtures'
import { resetI18n } from '../components/fixtures'
import type { LoraModel } from '@/api/types'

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
  calculateModelHash: vi.fn(),
  fetchBaseModels: vi.fn().mockResolvedValue([]),
  saveModelMetadata: vi.fn(),
  fetchCreators: vi.fn(),
  fetchTrainedWords: vi.fn().mockResolvedValue({ trainedWords: [], classTokens: [] }),
  fetchModelSources: vi.fn().mockResolvedValue([]),
  renameModelFile: vi.fn(),
  relinkModelCivitai: vi.fn(),
  setModelSourceUrl: vi.fn(),
  deleteModelByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
  fetchPriorityTags: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/api/lora', () => api)
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(true) }))

const wrappers: VueWrapper[] = []
const queryClients: QueryClient[] = []
const piniaInstances: Pinia[] = []

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function mountSheet(props: Record<string, unknown> = {}, detailOverrides: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  piniaInstances.push(pinia)
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, gcTime: Infinity },
    },
  })
  queryClients.push(queryClient)

  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata(detailOverrides) })
  const wrapper = mount(ModelDetailSheet, {
    props: {
      open: true,
      filePath: DETAIL_PATH,
      initialModel: makeListModel() as LoraModel,
      settings: makeSettings(),
      ...props,
    },
    global: {
      plugins: [pinia, [VueQueryPlugin, { queryClient }]],
    },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await settle()
  return { wrapper, queryClient }
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const node = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!node) throw new Error(`Missing [data-testid="${testId}"]`)
  return node
}

function maybeQ(testId: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}

beforeEach(() => {
  resetI18n()
  document.body.innerHTML = ''
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchCivitaiVersions.mockResolvedValue({ success: true, data: [] })
  api.fetchLoraUpdateVersionsRecord.mockResolvedValue({ modelId: 667004, shouldIgnore: false, hasUpdate: false, versions: [] })
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchMediaBlob.mockResolvedValue(new Blob())
  api.fetchBaseModels.mockResolvedValue([])
  api.fetchTrainedWords.mockResolvedValue({ trainedWords: [], classTokens: [] })
  api.fetchModelSources.mockResolvedValue([])
  api.fetchPriorityTags.mockResolvedValue([])
  api.saveModelMetadata.mockResolvedValue({ success: true })
  api.fetchCreators.mockResolvedValue({ creators: [], total: 0, libraryTotal: 0 })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  for (const client of queryClients.splice(0)) client.clear()
  piniaInstances.splice(0)
  document.body.innerHTML = ''
})

describe('ModelDetailSheet creator editing', () => {
  it('renders profile link plus edit pencil, with Manual badge tooltip when manual', async () => {
    await mountSheet({}, {
      civitai: {
        ...makeDetailMetadata().civitai,
        creator: { username: 'ManualArtist', image: null, source: 'manual' },
      },
    })

    expect(q('detail-creator-name').textContent?.trim()).toBe('ManualArtist')
    expect(q('detail-creator-link').getAttribute('href')).toContain('/user/ManualArtist')
    const editBtn = q('detail-edit-creator')
    expect(editBtn.getAttribute('aria-label')).toBe('Edit creator')
    expect(editBtn.getAttribute('aria-haspopup')).toBe('dialog')
    expect(editBtn.getAttribute('aria-expanded')).toBe('false')
    expect(maybeQ('detail-add-creator')).toBeNull()

    const badge = q('detail-creator-manual')
    expect(badge.textContent?.trim()).toBe('Manual')
    expect(badge.getAttribute('title')).toContain("Metadata refresh won't overwrite")
  })

  it('renders an Add creator chip when creator is missing', async () => {
    const baseCivitai = { ...makeDetailMetadata().civitai }
    delete (baseCivitai as Record<string, unknown>).creator
    await mountSheet({}, { civitai: baseCivitai })

    expect(maybeQ('detail-creator-link')).toBeNull()
    expect(q('detail-add-creator').textContent).toContain('Add creator')
  })

  it('allows creator viewing and editing for workflows with the edit pencil and add chip', async () => {
    await mountSheet({ resourceKind: 'workflows' })
    expect(q('detail-creator-link').getAttribute('href')).toContain('/user/Alicient')
    expect(q('detail-edit-creator')).toBeTruthy()
    expect(maybeQ('detail-add-creator')).toBeNull()

    q('detail-edit-creator').click()
    await settle()
    expect(maybeQ('creator-picker-popover')).toBeTruthy()
  })

  it('toggles picker from pencil, and Escape closes only the picker before closing the sheet', async () => {
    const { wrapper } = await mountSheet()
    const editBtn = q('detail-edit-creator')

    editBtn.click()
    await settle()
    expect(q('detail-edit-creator').getAttribute('aria-expanded')).toBe('true')
    expect(maybeQ('creator-picker-popover')).toBeTruthy()

    // Clicking the same trigger again closes it
    q('detail-edit-creator').click()
    await settle()
    expect(maybeQ('creator-picker-popover')).toBeNull()
    expect(q('detail-edit-creator').getAttribute('aria-expanded')).toBe('false')

    // Reopen, then press Escape on input
    q('detail-edit-creator').click()
    await settle()
    const input = q<HTMLInputElement>('creator-picker-input')
    expect(document.activeElement).toBe(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()

    expect(maybeQ('creator-picker-popover')).toBeNull()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(document.activeElement?.getAttribute('data-testid')).toBe('detail-edit-creator')

    // Second Escape now reaches the sheet and closes it
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('selecting a library creator saves payload and updates chip with Manual badge', async () => {
    api.fetchCreators.mockResolvedValue({
      creators: [{ username: 'Lykon', model_count: 7, image: 'https://img/lykon.png' }],
      total: 1,
      libraryTotal: 10,
    })
    api.saveModelMetadata.mockImplementation(async () => {
      const nextCivitai = {
        ...makeDetailMetadata().civitai,
        creator: { username: 'Lykon', image: 'https://img/lykon.png', source: 'manual' },
      }
      api.fetchLoraDetails.mockResolvedValue({
        success: true,
        metadata: makeDetailMetadata({ civitai: nextCivitai }),
      })
      return { success: true }
    })
    await mountSheet()
    expect(q('detail-creator-name').textContent?.trim()).toBe('Alicient')

    q('detail-edit-creator').click()
    await settle()

    const option = document.body.querySelector<HTMLElement>('[role="option"][data-index="0"]')!
    expect(option.textContent).toContain('Lykon')
    option.click()
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledWith(
      DETAIL_PATH,
      { civitai: { creator: { username: 'Lykon', image: 'https://img/lykon.png', source: 'manual' } } },
      'loras',
    )
    expect(maybeQ('creator-picker-popover')).toBeNull()
    expect(q('detail-creator-name').textContent?.trim()).toBe('Lykon')
    expect(q('detail-creator-avatar').getAttribute('src')).toBe('https://img/lykon.png')
    expect(q('detail-creator-manual').textContent?.trim()).toBe('Manual')
    expect(q('detail-creator-link').getAttribute('href')).toContain('/user/Lykon')
  })

  it('removing creator saves null and replaces chip with Add creator', async () => {
    const noCreatorCivitai = { ...makeDetailMetadata().civitai }
    delete (noCreatorCivitai as Record<string, unknown>).creator
    // Simulate server returning the updated sidecar after removal.
    api.saveModelMetadata.mockImplementation(async () => {
      api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata({ civitai: noCreatorCivitai }) })
      return { success: true }
    })

    await mountSheet()
    q('detail-edit-creator').click()
    await settle()
    q('detail-creator-remove').click()
    await settle()
    await settle()

    expect(api.saveModelMetadata).toHaveBeenCalledWith(
      DETAIL_PATH,
      { civitai: { creator: null } },
      'loras',
    )
    expect(maybeQ('detail-creator-link')).toBeNull()
    expect(q('detail-add-creator').textContent).toContain('Add creator')
  })
})
