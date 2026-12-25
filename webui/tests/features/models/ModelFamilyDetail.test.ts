import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import CheckpointsView from '@/features/checkpoints/CheckpointsView.vue'
import EmbeddingsView from '@/features/embeddings/EmbeddingsView.vue'
import { setupMergedI18n, makeItem, bodyByTestId, bodyQuery } from './testUtils'

const mocks = vi.hoisted(() => ({
  fetchModelList: vi.fn(),
  fetchModelRoots: vi.fn(),
  fetchModelFolders: vi.fn(),
  fetchUnifiedFolderTree: vi.fn(),
  fetchBaseModels: vi.fn(),
  fetchModelTypes: vi.fn(),
  fetchTopTags: vi.fn(),
  scanModelLibrary: vi.fn(),
  fetchModelMetadata: vi.fn(),
  setModelPreviewFromUrl: vi.fn(),
  replaceModelPreview: vi.fn(),
  renameModelFile: vi.fn(),
  moveModelToPath: vi.fn(),
  moveModelsToPathBulk: vi.fn(),
  setModelExcludedState: vi.fn(),
  deleteModelByPathForModule: vi.fn(),
  bulkDeleteModelsForModule: vi.fn(),
  downloadModelVersion: vi.fn(),
  fetchCivitaiVersionsForModel: vi.fn(),
  fetchCivitaiModelByVersionId: vi.fn(),
  fetchCivitaiForFile: vi.fn(),
  saveModelMetadata: vi.fn(),
  calculateModelHash: vi.fn(),
  saveAppSettings: vi.fn(),
  undoDeleteBatch: vi.fn(),
}))

vi.mock('@/api/modelModules', () => ({
  fetchModelList: mocks.fetchModelList,
  fetchModelRoots: mocks.fetchModelRoots,
  fetchModelFolders: mocks.fetchModelFolders,
  fetchUnifiedFolderTree: mocks.fetchUnifiedFolderTree,
  fetchBaseModels: mocks.fetchBaseModels,
  fetchModelTypes: mocks.fetchModelTypes,
  fetchTopTags: mocks.fetchTopTags,
  scanModelLibrary: mocks.scanModelLibrary,
  fetchModelMetadata: mocks.fetchModelMetadata,
  setModelPreviewFromUrl: mocks.setModelPreviewFromUrl,
  replaceModelPreview: mocks.replaceModelPreview,
  renameModelFile: mocks.renameModelFile,
  moveModelToPath: mocks.moveModelToPath,
  moveModelsToPathBulk: mocks.moveModelsToPathBulk,
  setModelExcludedState: mocks.setModelExcludedState,
  deleteModelByPathForModule: mocks.deleteModelByPathForModule,
  bulkDeleteModelsForModule: mocks.bulkDeleteModelsForModule,
  downloadModelVersion: mocks.downloadModelVersion,
  fetchCivitaiVersionsForModel: mocks.fetchCivitaiVersionsForModel,
  fetchCivitaiModelByVersionId: mocks.fetchCivitaiModelByVersionId,
  fetchCivitaiForFile: mocks.fetchCivitaiForFile,
}))

vi.mock('@/api/lora', () => ({
  saveModelMetadata: mocks.saveModelMetadata,
  calculateModelHash: mocks.calculateModelHash,
  saveAppSettings: mocks.saveAppSettings,
  undoDeleteBatch: mocks.undoDeleteBatch,
}))

let pinia: Pinia
let wrapper: VueWrapper | null = null
const FP = '/models/embed/dreambooth.safetensors'

beforeEach(() => {
  setupMergedI18n()
  pinia = createPinia()
  setActivePinia(pinia)
  vi.clearAllMocks()

  mocks.fetchModelList.mockResolvedValue({
    items: [
      makeItem({
        model_name: 'Dreambooth Embedding',
        file_name: 'dreambooth.safetensors',
        file_path: FP,
        sha256: '',
        hash_status: 'pending',
        tags: ['realistic'],
        notes: 'initial note',
      }),
      makeItem({ model_name: 'Second Model', file_name: 'second.safetensors', file_path: '/models/second.safetensors' }),
    ],
    total: 2,
    page: 1,
    page_size: 40,
    total_pages: 1,
  })
  mocks.fetchModelRoots.mockResolvedValue(['/models'])
  mocks.fetchModelFolders.mockResolvedValue(['sub'])
  mocks.fetchUnifiedFolderTree.mockResolvedValue({ sub: {} })
  mocks.fetchBaseModels.mockResolvedValue([])
  mocks.fetchModelTypes.mockResolvedValue([])
  mocks.fetchTopTags.mockResolvedValue([])
  mocks.fetchModelMetadata.mockResolvedValue({
    modelDescription: 'Full description from sidecar',
    tags: ['realistic'],
    notes: 'initial note',
    civitai: { id: 9, modelId: 321, images: [{ url: 'https://img.example/1.jpg' }, { url: 'https://img.example/2.jpg' }] },
  })
  mocks.saveModelMetadata.mockResolvedValue({ success: true })
  mocks.calculateModelHash.mockResolvedValue({ success: true, sha256: 'deadbeef1234567890' })
  mocks.setModelPreviewFromUrl.mockResolvedValue({ success: true, preview_url: '/api/lm/previews/new.png' })
  mocks.replaceModelPreview.mockResolvedValue({ success: true, preview_url: '/api/lm/previews/up.png' })
  mocks.renameModelFile.mockResolvedValue({ new_file_path: '/models/embed/renamed.safetensors' })
  mocks.deleteModelByPathForModule.mockResolvedValue({ success: true, batch_id: 'batch-9' })
  mocks.undoDeleteBatch.mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

async function openDetailFor(prefix: 'checkpoints' | 'embeddings') {
  const ViewComp = prefix === 'embeddings' ? EmbeddingsView : CheckpointsView
  wrapper = mount(ViewComp, { global: { plugins: [pinia] } })
  await flushPromises()
  await wrapper.findAll('[data-testid="mf-model-card"]')[0]!.trigger('click')
  await flushPromises()
}

describe('ModelFamilyDetailSheet — prefix-safe metadata operations', () => {
  it('loads /metadata with correct prefix and saves tags/notes/favorite/NSFW via saveModelMetadata(fp, patch, prefix)', async () => {
    await openDetailFor('embeddings')

    expect(mocks.fetchModelMetadata).toHaveBeenCalledWith('embeddings', FP)
    expect(bodyQuery('mf-detail-sheet')).toBeTruthy()
    expect(document.body.textContent).toContain('Full description from sidecar')

    // Tags add → 3rd arg must be 'embeddings' (never default 'loras')
    await bodyByTestId('detail-tag-input').setValue('anime-style')
    const tagInput = document.body.querySelector<HTMLInputElement>('[data-testid="detail-tag-input"]')!
    tagInput.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(mocks.saveModelMetadata).toHaveBeenCalledWith(FP, expect.objectContaining({ tags: expect.arrayContaining(['anime-style']) }), 'embeddings')

    // Tag remove
    await bodyByTestId('detail-tag-remove').trigger('click')
    await flushPromises()
    expect(mocks.saveModelMetadata).toHaveBeenLastCalledWith(FP, { tags: [] }, 'embeddings')

    // Notes save
    await bodyByTestId('detail-notes-input').setValue('new embedding notes')
    await bodyByTestId('detail-save-notes').trigger('click')
    await flushPromises()
    expect(mocks.saveModelMetadata).toHaveBeenCalledWith(FP, { notes: 'new embedding notes' }, 'embeddings')

    // NSFW select
    await bodyByTestId('detail-nsfw-select').setValue('8')
    await flushPromises()
    expect(mocks.saveModelMetadata).toHaveBeenCalledWith(FP, { preview_nsfw_level: 8 }, 'embeddings')

    // Favorite toggle in detail
    await bodyByTestId('detail-favorite').trigger('click')
    await flushPromises()
    expect(mocks.saveModelMetadata).toHaveBeenCalledWith(FP, { favorite: true }, 'embeddings')

    // Card favorite star also uses prefix
    await wrapper!.findAll('[data-testid="card-favorite"]')[0]!.trigger('click')
    await flushPromises()
    expect(mocks.saveModelMetadata).toHaveBeenCalledWith(FP, { favorite: true }, 'embeddings')

    for (const call of mocks.saveModelMetadata.mock.calls) {
      expect(call[2]).toBe('embeddings')
    }
  })

  it('computes lazy hash via calculateModelHash(fp, prefix) when hash_status is pending', async () => {
    await openDetailFor('checkpoints')
    expect(mocks.fetchModelMetadata).toHaveBeenCalledWith('checkpoints', FP)

    await bodyByTestId('detail-calculate-hash').trigger('click')
    await flushPromises()
    expect(mocks.calculateModelHash).toHaveBeenCalledWith(FP, 'checkpoints')
    expect(document.body.querySelector('[data-testid="detail-sha256"]')?.textContent).toContain('deadbeef')
  })

  it('uploads preview file and sets preview from URL through parameterized endpoints', async () => {
    await openDetailFor('checkpoints')
    expect(mocks.fetchModelMetadata).toHaveBeenCalledWith('checkpoints', FP)

    const fileInput = document.body.querySelector<HTMLInputElement>('[data-testid="detail-upload-input"]')!
    const file = new File(['img'], 'custom.png', { type: 'image/png' })
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true })
    fileInput.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(mocks.replaceModelPreview).toHaveBeenCalledWith('checkpoints', FP, file)

    await bodyByTestId('detail-url-toggle').trigger('click')
    await bodyByTestId('detail-preview-url-input').setValue('https://civitai.com/image/abc.png')
    await bodyByTestId('detail-preview-url-apply').trigger('click')
    await flushPromises()
    expect(mocks.setModelPreviewFromUrl).toHaveBeenCalledWith('checkpoints', FP, 'https://civitai.com/image/abc.png')
  })

  it('renames with stripped .safetensors extension and deletes only after ModelConfirmDialog confirm', async () => {
    await openDetailFor('checkpoints')

    await bodyByTestId('detail-rename-input').setValue('My Renamed.safetensors')
    await bodyByTestId('detail-rename-submit').trigger('click')
    await flushPromises()
    expect(mocks.renameModelFile).toHaveBeenCalledWith('checkpoints', FP, 'My Renamed')

    // Cancel does not delete
    await bodyByTestId('detail-delete').trigger('click')
    await flushPromises()
    bodyQuery('model-confirm-cancel')!.click()
    await flushPromises()
    expect(mocks.deleteModelByPathForModule).not.toHaveBeenCalled()

    // Confirm deletes
    await bodyByTestId('detail-delete').trigger('click')
    await flushPromises()
    bodyQuery('model-confirm-accept')!.click()
    await flushPromises()
    expect(mocks.deleteModelByPathForModule).toHaveBeenCalledWith('checkpoints', FP)
  })

  it('unexcludes via detail Exclude/Unexclude button with correct prefix', async () => {
    mocks.fetchModelList.mockImplementation((_prefix: string, _query: unknown, excluded: boolean) =>
      Promise.resolve(
        excluded
          ? { items: [makeItem({ exclude: true, file_path: FP })], total: 1, page: 1, page_size: 40, total_pages: 1 }
          : { items: [makeItem()], total: 1, page: 1, page_size: 40, total_pages: 1 },
      ),
    )
    wrapper = mount(EmbeddingsView, { global: { plugins: [pinia] } })
    await flushPromises()
    await wrapper.find('[data-testid="mf-filter-excluded"]').trigger('click')
    await flushPromises()
    await wrapper.findAll('[data-testid="mf-model-card"]')[0]!.trigger('click')
    await flushPromises()

    mocks.setModelExcludedState.mockResolvedValueOnce({ success: true })
    await bodyByTestId('detail-exclude').trigger('click')
    await flushPromises()
    expect(mocks.setModelExcludedState).toHaveBeenCalledWith('embeddings', FP, false)
  })
})
