import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import WorkflowDownloadDialog from '@/features/workflows/components/WorkflowDownloadDialog.vue'
import {
  downloadWorkflowFromCivitai,
  fetchCivitaiWorkflowVersionById,
  fetchCivitaiWorkflowVersions,
  fetchWorkflowDownloadProgress,
} from '@/api/workflows'
import { useUiStore } from '@/stores/ui'
import { setupWorkflowI18n } from './testI18n'

vi.mock('@/api/workflows', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workflows')>()
  return {
    ...actual,
    downloadWorkflowFromCivitai: vi.fn(),
    fetchCivitaiWorkflowVersionById: vi.fn(),
    fetchCivitaiWorkflowVersions: vi.fn(),
    fetchWorkflowDownloadProgress: vi.fn(),
  }
})

enableAutoUnmount(afterEach)

const MODEL_VERSIONS = [
  {
    id: 670,
    modelId: 12345,
    name: 'v1',
    publishedAt: '2025-01-01T00:00:00Z',
    files: [{ id: 801, name: 'old.json', type: 'Config' }],
  },
  {
    id: 678,
    modelId: 12345,
    name: 'v2 latest',
    publishedAt: '2025-03-01T00:00:00Z',
    files: [
      { id: 900, name: 'bundle.zip', type: 'Archive' },
      { id: 901, name: 'workflow.json', type: 'Config', format: 'json' },
      { id: 902, name: 'cover.png', type: 'Image' },
    ],
  },
]

function el<T extends HTMLElement = HTMLElement>(testId: string): DOMWrapper<T> {
  const found = document.body.querySelector(`[data-testid="${testId}"]`) as T | null
  expect(found, `Expected [data-testid="${testId}"]`).toBeTruthy()
  return new DOMWrapper(found!)
}

describe('WorkflowDownloadDialog.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    setupWorkflowI18n()
    useUiStore().setSettings({ workflow_path: '/lib/workflows', enable_workflows: true })
    vi.clearAllMocks()
    vi.mocked(fetchCivitaiWorkflowVersions).mockResolvedValue(MODEL_VERSIONS as never)
    vi.mocked(fetchCivitaiWorkflowVersionById).mockResolvedValue({
      id: 777,
      modelId: 12345,
      name: 'Direct version',
      files: [
        { id: 902, name: 'pack.zip', type: 'Archive' },
        { id: 903, name: 'flow.json', type: 'Config' },
      ],
    })
    vi.mocked(downloadWorkflowFromCivitai).mockResolvedValue({ success: true, download_id: 'dl-ok' })
    vi.mocked(fetchWorkflowDownloadProgress).mockResolvedValue({ success: true, progress: 25 })
  })

  function mountDialog() {
    return mount(WorkflowDownloadDialog, {
      props: { open: true, workflowPath: '/lib/workflows' },
      attachTo: document.body,
    })
  }

  it('parses model URL + modelVersionId, picks Config .json by default, and posts download payload', async () => {
    const wrapper = mountDialog()
    await el('civitai-url-input').setValue('https://civitai.com/models/12345/awesome-flow?modelVersionId=678')
    await el('load-versions-btn').trigger('click')
    await flushPromises()

    expect(fetchCivitaiWorkflowVersions).toHaveBeenCalledWith('12345')
    expect((el<HTMLSelectElement>('download-version-select').element).value).toBe('678')
    expect((el<HTMLSelectElement>('download-file-select').element).value).toBe('1')

    await el('download-subfolder').setValue('packs/flows')
    await el('start-download-btn').trigger('click')
    await flushPromises()

    expect(downloadWorkflowFromCivitai).toHaveBeenCalledTimes(1)
    const payload = vi.mocked(downloadWorkflowFromCivitai).mock.calls[0]![0]
    expect(payload).toMatchObject({
      model_id: 12345,
      model_version_id: 678,
      model_root: '/lib/workflows',
      relative_path: 'packs/flows',
      use_default_paths: false,
      use_save_dir_as_root: false,
      download_id: expect.any(String),
      file_params: expect.objectContaining({ id: 901, type: 'Config' }),
    })
    expect(wrapper.emitted('downloaded')).toBeTruthy()
    expect(wrapper.emitted('close')).toBeTruthy()
  })

  it('supports a direct version ID fetch and sends model_version_id without requiring model_id', async () => {
    const wrapper = mountDialog()
    await el('civitai-url-input').setValue('777')
    await el('civitai-id-kind').setValue('version')
    await el('load-versions-btn').trigger('click')
    await flushPromises()

    expect(fetchCivitaiWorkflowVersionById).toHaveBeenCalledWith('777')
    expect(downloadWorkflowFromCivitai).not.toHaveBeenCalled()

    await el('start-download-btn').trigger('click')
    await flushPromises()

    const payload = vi.mocked(downloadWorkflowFromCivitai).mock.calls[0]![0]
    expect(payload.model_version_id).toBe(777)
    expect(payload.model_id).toBeUndefined()
    expect(payload.file_params?.id).toBe(903)
    expect(wrapper.emitted('downloaded')).toBeTruthy()
  })

  it('falls back to version-by-id lookup when a bare numeric input is a version ID', async () => {
    vi.mocked(fetchCivitaiWorkflowVersions).mockRejectedValueOnce(new Error('Model not found'))
    const wrapper = mountDialog()
    await el('civitai-url-input').setValue('678')
    await el('load-versions-btn').trigger('click')
    await flushPromises()

    expect(fetchCivitaiWorkflowVersions).toHaveBeenCalledWith('678')
    expect(fetchCivitaiWorkflowVersionById).toHaveBeenCalledWith('678')
    expect((el<HTMLSelectElement>('download-version-select').element).value).toBe('777')
    expect(fetchCivitaiWorkflowVersionById).toHaveBeenCalledTimes(1)
  })

  it('does not claim completion or emit downloaded when download fails', async () => {
    vi.mocked(downloadWorkflowFromCivitai).mockRejectedValueOnce(new Error('quota exceeded'))
    const wrapper = mountDialog()
    await el('civitai-url-input').setValue('12345')
    await el('load-versions-btn').trigger('click')
    await flushPromises()

    await el('start-download-btn').trigger('click')
    await flushPromises()

    expect(el('download-error').text()).toContain('quota exceeded')
    expect(wrapper.emitted('downloaded')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})
