import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import CheckpointsView from '@/features/checkpoints/CheckpointsView.vue'
import EmbeddingsView from '@/features/embeddings/EmbeddingsView.vue'
import OtherView from '@/features/other/OtherView.vue'
import { useUiStore } from '@/stores/ui'
import { setupMergedI18n, makeItem } from './testUtils'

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

function lastListCall() {
  const calls = mocks.fetchModelList.mock.calls
  return calls[calls.length - 1] as [string, Record<string, unknown>, boolean]
}

beforeEach(() => {
  setupMergedI18n()
  pinia = createPinia()
  setActivePinia(pinia)
  vi.clearAllMocks()

  mocks.fetchModelList.mockResolvedValue({
    items: [
      makeItem({ model_name: 'Alpha Checkpoint', file_name: 'alpha.safetensors', file_path: '/m/alpha.safetensors' }),
      makeItem({ model_name: 'Beta Checkpoint', file_name: 'beta.safetensors', file_path: '/m/beta.safetensors' }),
    ],
    total: 2,
    page: 1,
    page_size: 40,
    total_pages: 1,
  })
  mocks.fetchModelRoots.mockResolvedValue(['/models'])
  mocks.fetchModelFolders.mockResolvedValue(['char', 'char/sub'])
  mocks.fetchUnifiedFolderTree.mockResolvedValue({ char: { sub: {} }, animal: {} })
  mocks.fetchBaseModels.mockResolvedValue([{ name: 'SDXL 1.0', count: 2 }])
  mocks.fetchModelTypes.mockResolvedValue([{ type: 'vae', count: 2 }, { type: 'upscaler', count: 1 }])
  mocks.fetchTopTags.mockResolvedValue([{ tag: 'realistic', count: 4 }])
  mocks.saveAppSettings.mockResolvedValue({ success: true })
  mocks.setModelExcludedState.mockResolvedValue({ success: true })
  mocks.bulkDeleteModelsForModule.mockResolvedValue({ success: true, batch_id: 'b1' })
  mocks.saveModelMetadata.mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('ModelFamilyView — Checkpoints', () => {
  it('renders title and cards, and switches model_type pills via modelTypes array', async () => {
    wrapper = mount(CheckpointsView, { global: { plugins: [pinia] }, attachTo: document.body })
    await flushPromises()

    expect(wrapper.text()).toContain('Checkpoint Models')
    expect(wrapper.findAll('[data-testid="mf-model-card"]')).toHaveLength(2)
    expect(lastListCall()[0]).toBe('checkpoints')

    await wrapper.find('[data-testid="mf-type-checkpoint"]').trigger('click')
    await flushPromises()
    expect(lastListCall()[1].modelTypes).toEqual(['checkpoint'])

    await wrapper.find('[data-testid="mf-type-diffusion_model"]').trigger('click')
    await flushPromises()
    expect(lastListCall()[1].modelTypes).toEqual(['diffusion_model'])

    await wrapper.find('[data-testid="mf-type-all"]').trigger('click')
    await flushPromises()
    expect(lastListCall()[1].modelTypes).toEqual([])
  })

  it('passes selected folder relative path, recursive flag and favorites_only to list', async () => {
    wrapper = mount(CheckpointsView, { global: { plugins: [pinia] } })
    await flushPromises()

    const folderNode = wrapper.find('[data-testid="mf-folder-node"][data-path="char"]')
    expect(folderNode.exists()).toBe(true)
    await folderNode.trigger('click')
    await flushPromises()
    expect(lastListCall()[1].folder).toBe('char')
    expect(lastListCall()[1].recursive).toBe(false)

    await wrapper.find('[data-testid="mf-recursive-toggle"]').setValue(true)
    await flushPromises()
    expect(lastListCall()[1].recursive).toBe(true)

    await wrapper.find('[data-testid="mf-filter-favorites"]').trigger('click')
    await flushPromises()
    expect(lastListCall()[1].favoritesOnly).toBe(true)
  })

  it('toggles Excluded source to /excluded and calls unexclude on Unexclude button', async () => {
    mocks.fetchModelList.mockResolvedValue({
      items: [makeItem({ exclude: true })],
      total: 1,
      page: 1,
      page_size: 40,
      total_pages: 1,
    })
    wrapper = mount(CheckpointsView, { global: { plugins: [pinia] } })
    await flushPromises()

    await wrapper.find('[data-testid="mf-filter-excluded"]').trigger('click')
    await flushPromises()
    expect(lastListCall()[0]).toBe('checkpoints')
    expect(lastListCall()[2]).toBe(true)

    await wrapper.find('[data-testid="card-unexclude-btn"]').trigger('click')
    await flushPromises()
    expect(mocks.setModelExcludedState).toHaveBeenCalledWith('checkpoints', '/models/sample_model.safetensors', false)
  })

  it('bulk selects 2 items and calls bulk-delete only after confirm, supporting cancel', async () => {
    wrapper = mount(CheckpointsView, { global: { plugins: [pinia] } })
    await flushPromises()

    await wrapper.find('[data-testid="mf-action-bulk"]').trigger('click')
    const cards = wrapper.findAll('[data-testid="mf-model-card"]')
    await cards[0]!.trigger('click')
    await cards[1]!.trigger('click')
    expect(wrapper.find('[data-testid="mf-bulk-count"]').text()).toContain('2')

    await wrapper.find('[data-testid="mf-bulk-delete"]').trigger('click')
    await flushPromises()
    const cancelBtn = document.body.querySelector<HTMLElement>('[data-testid="model-confirm-cancel"]')
    expect(cancelBtn).toBeTruthy()
    cancelBtn!.click()
    await flushPromises()
    expect(mocks.bulkDeleteModelsForModule).not.toHaveBeenCalled()

    await wrapper.find('[data-testid="mf-bulk-delete"]').trigger('click')
    await flushPromises()
    document.body.querySelector<HTMLElement>('[data-testid="model-confirm-accept"]')!.click()
    await flushPromises()
    expect(mocks.bulkDeleteModelsForModule).toHaveBeenCalledWith('checkpoints', ['/m/alpha.safetensors', '/m/beta.safetensors'])
  })
})

describe('ModelFamilyView — Embeddings', () => {
  it('requests embeddings prefix and sends search with fuzzySearch (fuzzy_search on HTTP)', async () => {
    wrapper = mount(EmbeddingsView, { global: { plugins: [pinia] } })
    await flushPromises()
    expect(lastListCall()[0]).toBe('embeddings')
    expect(wrapper.text()).toContain('Embedding Models')

    const input = wrapper.find('[data-testid="mf-embeddings-search"]')
    await input.setValue('anime embedding')
    await new Promise((r) => setTimeout(r, 220))
    await flushPromises()
    const [prefix, query] = lastListCall()
    expect(prefix).toBe('embeddings')
    expect(query.search).toBe('anime embedding')
    expect(query.fuzzySearch).toBe(true)
    expect(query).not.toHaveProperty('fuzzy')
  })
})

describe('OtherView — state guards', () => {
  it('shows disabled card when enable_other_models is false, enables via saveAppSettings and reloads', async () => {
    const ui = useUiStore(pinia)
    ui.setSettings({ enable_other_models: false })
    wrapper = mount(OtherView, { global: { plugins: [pinia] } })
    await flushPromises()

    expect(wrapper.find('[data-testid="mf-other-disabled"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Other Models management is off')
    expect(mocks.fetchModelList).not.toHaveBeenCalled()
    expect(wrapper.findAll('a[href]')).toHaveLength(0)

    mocks.fetchModelRoots.mockResolvedValue(['/models/vae'])
    await wrapper.find('[data-testid="mf-enable-other"]').trigger('click')
    await flushPromises()

    expect(mocks.saveAppSettings).toHaveBeenCalledWith({ enable_other_models: true })
    expect(ui.settings.enable_other_models).toBe(true)
    expect(mocks.fetchModelList).toHaveBeenCalledWith('other', expect.any(Object), false)
    expect(wrapper.find('[data-testid="mf-other-disabled"]').exists()).toBe(false)
  })

  it('shows noPaths card when enabled with empty roots and opens native Settings without legacy links', async () => {
    const ui = useUiStore(pinia)
    ui.setSettings({ enable_other_models: true, standalone_mode: false })
    mocks.fetchModelRoots.mockResolvedValue([])
    wrapper = mount(OtherView, { global: { plugins: [pinia] } })
    await flushPromises()

    const card = wrapper.find('[data-testid="mf-other-no-paths"]')
    expect(card.exists()).toBe(true)
    expect(card.text()).toContain('No other-model folders found')
    expect(wrapper.findAll('a[href]')).toHaveLength(0)

    await wrapper.find('[data-testid="mf-nopaths-open-settings"]').trigger('click')
    expect(ui.settingsDialogOpen).toBe(true)
    expect(ui.settingsNavRequest.section).toBe('library')
  })
})
