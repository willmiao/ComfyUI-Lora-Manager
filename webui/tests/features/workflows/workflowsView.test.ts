import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import WorkflowsView from '@/features/workflows/WorkflowsView.vue'
import {
  bulkDeleteWorkflows,
  createWorkflow,
  fetchWorkflowBaseModels,
  fetchWorkflowContent,
  fetchWorkflowFolders,
  fetchWorkflowMetadata,
  fetchWorkflowRoots,
  fetchWorkflowTopTags,
  fetchWorkflows,
  saveWorkflowMetadata,
  scanWorkflows,
  sendWorkflowToComfy,
  unexcludeWorkflow,
} from '@/api/workflows'
import type { WorkflowItem } from '@/api/workflows'
import { saveAppSettings } from '@/api/lora'
import { useUiStore } from '@/stores/ui'
import { setupWorkflowI18n } from './testI18n'

vi.mock('@/api/lora', () => ({
  saveAppSettings: vi.fn(),
}))

vi.mock('@/api/workflows', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workflows')>()
  return {
    ...actual,
    fetchWorkflows: vi.fn(),
    fetchWorkflowRoots: vi.fn(),
    fetchWorkflowFolders: vi.fn(),
    fetchWorkflowBaseModels: vi.fn(),
    fetchWorkflowTopTags: vi.fn(),
    scanWorkflows: vi.fn(),
    fetchWorkflowMetadata: vi.fn(),
    fetchWorkflowContent: vi.fn(),
    saveWorkflowMetadata: vi.fn(),
    sendWorkflowToComfy: vi.fn(),
    createWorkflow: vi.fn(),
    bulkDeleteWorkflows: vi.fn(),
    unexcludeWorkflow: vi.fn(),
  }
})

enableAutoUnmount(afterEach)

function makeItem(patch: Partial<WorkflowItem> = {}): WorkflowItem {
  return {
    model_name: 'Workflow One',
    file_name: 'wf_one',
    preview_url: '/media/p1.webp',
    preview_nsfw_level: 0,
    base_model: 'Flux.1',
    folder: '',
    sha256: 'sha-1',
    file_path: '/lib/workflows/wf_one.json',
    file_size: 2048,
    tags: ['portrait'],
    favorite: false,
    workflow_format: 'api',
    node_count: 24,
    ...patch,
  }
}

function lastListParams() {
  const calls = vi.mocked(fetchWorkflows).mock.calls
  return calls[calls.length - 1]?.[0] as Record<string, unknown>
}

describe('WorkflowsView.vue', () => {
  const writeText = vi.fn().mockResolvedValue(undefined)

  beforeEach(() => {
    setActivePinia(createPinia())
    setupWorkflowI18n()
    vi.clearAllMocks()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    writeText.mockClear()

    vi.mocked(saveAppSettings).mockResolvedValue({ success: true })
    vi.mocked(fetchWorkflows).mockResolvedValue({
      items: [makeItem()],
      total: 1,
      page: 1,
      page_size: 36,
      total_pages: 1,
    })
    vi.mocked(fetchWorkflowRoots).mockResolvedValue(['/lib/workflows'])
    vi.mocked(fetchWorkflowFolders).mockResolvedValue(['anime/sub', 'portraits'])
    vi.mocked(fetchWorkflowBaseModels).mockResolvedValue(['Flux.1', 'SDXL'])
    vi.mocked(fetchWorkflowTopTags).mockResolvedValue(['portrait', 'landscape'])
    vi.mocked(fetchWorkflowMetadata).mockResolvedValue({ model_name: 'Workflow One' })
    vi.mocked(fetchWorkflowContent).mockResolvedValue({ nodes: [{ type: 'KSampler' }] })
    vi.mocked(saveWorkflowMetadata).mockResolvedValue({ success: true })
    vi.mocked(sendWorkflowToComfy).mockResolvedValue({ success: true, sent: true })
    vi.mocked(unexcludeWorkflow).mockResolvedValue({ success: true })
    vi.mocked(bulkDeleteWorkflows).mockResolvedValue({ success: true })
    vi.mocked(scanWorkflows).mockResolvedValue({ status: 'success' })
    vi.mocked(createWorkflow).mockResolvedValue({ success: true })
  })

  function mountView(settings: Record<string, unknown> = {}) {
    const ui = useUiStore()
    ui.setSettings({
      enable_workflows: true,
      workflow_path: '/lib/workflows',
      standalone_mode: false,
      ...settings,
    })
    const wrapper = mount(WorkflowsView, { attachTo: document.body })
    return { wrapper, ui }
  }

  it('default-exports a Vue component', () => {
    expect(WorkflowsView).toBeTruthy()
    expect(typeof WorkflowsView).toBe('object')
  })

  it('shows disabled guide, saves enable_workflows: true, and loads the library', async () => {
    const { wrapper, ui } = mountView({ enable_workflows: false })
    await flushPromises()
    expect(wrapper.find('[data-testid="workflows-disabled-card"]').exists()).toBe(true)
    expect(fetchWorkflows).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="workflows-enable-btn"]').trigger('click')
    await flushPromises()

    expect(saveAppSettings).toHaveBeenCalledWith({ enable_workflows: true })
    expect(ui.settings.enable_workflows).toBe(true)
    expect(fetchWorkflows).toHaveBeenCalled()
    expect(fetchWorkflowRoots).toHaveBeenCalled()
    expect(wrapper.find('[data-testid="workflows-grid"]').exists()).toBe(true)
  })

  it('shows no-path guide and saves workflow_path into store and server settings', async () => {
    const { wrapper, ui } = mountView({ workflow_path: '' })
    await flushPromises()
    expect(wrapper.find('[data-testid="workflows-no-path-card"]').exists()).toBe(true)
    expect(fetchWorkflows).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="workflow-path-input"]').setValue('/data/my-workflows')
    await wrapper.get('[data-testid="workflow-path-save-btn"]').trigger('click')
    await flushPromises()

    expect(saveAppSettings).toHaveBeenCalledWith({ workflow_path: '/data/my-workflows' })
    expect(ui.settings.workflow_path).toBe('/data/my-workflows')
    expect(fetchWorkflows).toHaveBeenCalled()
  })

  it('passes folder, search, sort_by, tag_include, favorites_only and excluded filters', async () => {
    const { wrapper } = mountView()
    await flushPromises()
    expect(lastListParams()).toMatchObject({
      page: 1,
      pageSize: 36,
      sortBy: 'name:asc',
      excluded: false,
    })

    await wrapper.get('[data-testid="folder-item"][data-folder="anime/sub"]').trigger('click')
    await flushPromises()
    expect(lastListParams().folder).toBe('anime/sub')

    await wrapper.get('[data-testid="workflows-sort"]').setValue('date:desc')
    await flushPromises()
    expect(lastListParams().sortBy).toBe('date:desc')

    await wrapper.get('[data-testid="workflows-favorites-btn"]').trigger('click')
    await flushPromises()
    expect(lastListParams().favoritesOnly).toBe(true)

    await wrapper.get('[data-testid="workflow-top-tag"][data-tag="portrait"]').trigger('click')
    await flushPromises()
    expect(lastListParams().tagInclude).toEqual(['portrait'])

    await wrapper.get('[data-testid="workflows-base-model-select"]').setValue('Flux.1')
    await flushPromises()
    expect(lastListParams().baseModel).toEqual(['Flux.1'])

    await wrapper.get('[data-testid="workflows-view-search"]').setValue('portrait render')
    await vi.waitFor(() => {
      expect(lastListParams().search).toBe('portrait render')
    }, { timeout: 1200 })
    expect(lastListParams().page).toBe(1)

    await wrapper.get('[data-testid="workflows-excluded-btn"]').trigger('click')
    await flushPromises()
    expect(lastListParams().excluded).toBe(true)
  })

  it('paginates with Prev and Next and renders page X / Y and total', async () => {
    vi.mocked(fetchWorkflows).mockImplementation(async (params) => {
      const p = params?.page ?? 1
      return {
        items: [makeItem({ file_path: `/lib/workflows/p${p}.json`, model_name: `P${p}` })],
        total: 50,
        page: p,
        page_size: 36,
        total_pages: 2,
      }
    })
    const { wrapper } = mountView()
    await flushPromises()
    expect(wrapper.get('[data-testid="workflows-page-info"]').text()).toContain('Page 1 / 2')

    await wrapper.get('[data-testid="workflows-next"]').trigger('click')
    await flushPromises()
    expect(lastListParams().page).toBe(2)
    expect(wrapper.get('[data-testid="workflows-page-info"]').text()).toContain('Page 2 / 2')

    await wrapper.get('[data-testid="workflows-prev"]').trigger('click')
    await flushPromises()
    expect(lastListParams().page).toBe(1)
  })

  it('renders card badges/nodes/blur, toggles favorite, and respects standalone for Open in ComfyUI', async () => {
    vi.mocked(fetchWorkflows).mockResolvedValue({
      items: [makeItem({ preview_nsfw_level: 6, base_model: 'SDXL', workflow_format: 'api', node_count: 42 })],
      total: 1,
      page: 1,
      page_size: 36,
      total_pages: 1,
    })
    const { wrapper } = mountView()
    await flushPromises()

    const article = wrapper.get('article')
    expect(article.text()).toContain('SDXL')
    expect(article.text()).toContain('API')
    expect(article.text()).toContain('42 nodes')
    expect(wrapper.get('article img').classes()).toContain('blur-xl')

    await wrapper.get('[data-testid="card-favorite"]').trigger('click')
    await flushPromises()
    expect(saveWorkflowMetadata).toHaveBeenCalledWith('/lib/workflows/wf_one.json', { favorite: true })
    expect(fetchWorkflowMetadata).not.toHaveBeenCalled()

    expect(wrapper.find('[data-testid="card-open-comfy"]').exists()).toBe(true)
    await wrapper.get('[data-testid="card-open-comfy"]').trigger('click')
    await flushPromises()
    expect(sendWorkflowToComfy).toHaveBeenCalledWith('/lib/workflows/wf_one.json')
  })

  it('hides Open in ComfyUI on cards and in detail when standalone', async () => {
    const { wrapper } = mountView({ standalone_mode: true })
    await flushPromises()
    expect(wrapper.find('[data-testid="card-open-comfy"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="card-copy"]').exists()).toBe(true)

    await wrapper.get('article').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="detail-open-comfy"]')).toBeNull()
  })

  it('copies JSON via /content and clipboard without opening detail', async () => {
    const { wrapper } = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="card-copy"]').trigger('click')
    await flushPromises()

    expect(fetchWorkflowContent).toHaveBeenCalledWith('/lib/workflows/wf_one.json')
    expect(writeText).toHaveBeenCalledWith(JSON.stringify({ nodes: [{ type: 'KSampler' }] }, null, 2))
    expect(document.body.querySelector('[data-testid="workflow-detail-dialog"]')).toBeNull()
  })

  it('supports Unexclude cards in excluded mode', async () => {
    vi.mocked(fetchWorkflows).mockResolvedValue({
      items: [makeItem()],
      total: 1,
      page: 1,
      page_size: 36,
      total_pages: 1,
    })
    const { wrapper } = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="workflows-excluded-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="card-unexclude"]').exists()).toBe(true)
    await wrapper.get('[data-testid="card-unexclude"]').trigger('click')
    await flushPromises()
    expect(unexcludeWorkflow).toHaveBeenCalledWith('/lib/workflows/wf_one.json')
  })

  it('bulk delete asks for confirmation and calls bulk-delete only after confirm', async () => {
    vi.mocked(fetchWorkflows).mockResolvedValue({
      items: [makeItem(), makeItem({ file_path: '/lib/workflows/wf_two.json', model_name: 'Two' })],
      total: 2,
      page: 1,
      page_size: 36,
      total_pages: 1,
    })
    const { wrapper } = mountView()
    await flushPromises()

    const boxes = wrapper.findAll('[data-testid="card-select"]')
    await boxes[0]!.setValue(true)
    await boxes[1]!.setValue(true)
    await wrapper.get('[data-testid="workflows-bulk-delete-btn"]').trigger('click')
    await flushPromises()

    const cancel = document.body.querySelector('[data-testid="bulk-delete-cancel"]') as HTMLButtonElement
    cancel.click()
    await flushPromises()
    expect(bulkDeleteWorkflows).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="workflows-bulk-delete-btn"]').trigger('click')
    const confirm = document.body.querySelector('[data-testid="bulk-delete-confirm"]') as HTMLButtonElement
    confirm.click()
    await flushPromises()
    expect(bulkDeleteWorkflows).toHaveBeenCalledWith([
      '/lib/workflows/wf_one.json',
      '/lib/workflows/wf_two.json',
    ])
  })

  it('imports local JSON through /create in plugin mode and hints Scan in standalone mode', async () => {
    const { wrapper } = mountView()
    await flushPromises()
    const input = wrapper.get('[data-testid="workflows-import-input"]')
    const file = new File(['{"nodes":[]}'], 'Imported Flow.json', { type: 'application/json' })
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await flushPromises()

    expect(createWorkflow).toHaveBeenCalledWith('Imported Flow', { nodes: [] })

    const standalone = mountView({ standalone_mode: true })
    await flushPromises()
    const importInputEl = standalone.wrapper.get('[data-testid="workflows-import-input"]').element as HTMLInputElement
    const clickSpy = vi.spyOn(importInputEl, 'click')
    await standalone.wrapper.get('[data-testid="workflows-import-btn"]').trigger('click')
    expect(clickSpy).not.toHaveBeenCalled()
    expect(createWorkflow).toHaveBeenCalledTimes(1)
  })

  it('Scan calls GET scan wrapper and refreshes the list', async () => {
    const { wrapper } = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="workflows-scan-btn"]').trigger('click')
    await flushPromises()
    expect(scanWorkflows).toHaveBeenCalledWith(false)
  })
})
