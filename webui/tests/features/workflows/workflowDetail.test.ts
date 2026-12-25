import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import WorkflowDetailDialog from '@/features/workflows/components/WorkflowDetailDialog.vue'
import {
  deleteWorkflow,
  excludeWorkflow,
  fetchWorkflowContent,
  fetchWorkflowMetadata,
  moveWorkflow,
  renameWorkflow,
  replaceWorkflowPreview,
  saveWorkflowContent,
  saveWorkflowMetadata,
  sendWorkflowToComfy,
  unexcludeWorkflow,
} from '@/api/workflows'
import type { WorkflowItem } from '@/api/workflows'
import { useUiStore } from '@/stores/ui'
import { setupWorkflowI18n } from './testI18n'

vi.mock('@/api/workflows', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workflows')>()
  return {
    ...actual,
    fetchWorkflowMetadata: vi.fn(),
    fetchWorkflowContent: vi.fn(),
    saveWorkflowMetadata: vi.fn(),
    saveWorkflowContent: vi.fn(),
    sendWorkflowToComfy: vi.fn(),
    replaceWorkflowPreview: vi.fn(),
    renameWorkflow: vi.fn(),
    moveWorkflow: vi.fn(),
    excludeWorkflow: vi.fn(),
    unexcludeWorkflow: vi.fn(),
    deleteWorkflow: vi.fn(),
  }
})

enableAutoUnmount(afterEach)

const FILE_PATH = '/lib/workflows/detail_one.json'

function makeItem(): WorkflowItem {
  return {
    model_name: 'Detail One',
    file_name: 'detail_one',
    preview_url: '/preview/old.webp',
    preview_nsfw_level: 0,
    base_model: 'Flux.1',
    folder: '',
    sha256: 'sha-123',
    file_path: FILE_PATH,
    file_size: 4096,
    tags: ['one'],
    favorite: false,
    workflow_format: 'ui',
    node_count: 3,
    model_refs: ['fallback.safetensors'],
    civitai_refs: [],
  }
}

function el<T extends HTMLElement = HTMLElement>(testId: string): DOMWrapper<T> {
  const found = document.body.querySelector(`[data-testid="${testId}"]`) as T | null
  expect(found, `Expected element [data-testid="${testId}"]`).toBeTruthy()
  return new DOMWrapper(found!)
}

function maybeEl<T extends HTMLElement = HTMLElement>(testId: string): DOMWrapper<T> | null {
  const found = document.body.querySelector(`[data-testid="${testId}"]`) as T | null
  return found ? new DOMWrapper(found) : null
}

describe('WorkflowDetailDialog.vue', () => {
  const writeText = vi.fn().mockResolvedValue(undefined)

  beforeEach(() => {
    setActivePinia(createPinia())
    setupWorkflowI18n()
    const ui = useUiStore()
    ui.setSettings({ enable_workflows: true, workflow_path: '/lib/workflows', standalone_mode: false })
    vi.clearAllMocks()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    vi.mocked(fetchWorkflowMetadata).mockResolvedValue({
      model_name: 'Detail One',
      tags: ['one', 'two'],
      notes: 'initial notes',
      modelDescription: 'initial description',
      favorite: false,
      workflow_format: 'ui',
      node_count: 3,
      model_refs: ['flux1-dev.safetensors'],
      civitai_refs: ['https://civitai.com/models/999'],
      node_classes: ['KSampler'],
    })
    vi.mocked(fetchWorkflowContent).mockResolvedValue({
      nodes: [{ id: 1, type: 'KSampler' }, { id: 2, type: 'KSampler' }, { id: 3, type: 'CLIPTextEncode' }],
    })
    vi.mocked(saveWorkflowMetadata).mockResolvedValue({ success: true })
    vi.mocked(saveWorkflowContent).mockResolvedValue({ success: true, sha256: 'sha-456' })
    vi.mocked(sendWorkflowToComfy).mockResolvedValue({ success: true, sent: true })
    vi.mocked(replaceWorkflowPreview).mockResolvedValue({ success: true, preview_url: '/preview/new.webp' })
    vi.mocked(renameWorkflow).mockResolvedValue({
      success: true,
      new_file_path: '/lib/workflows/Fancy Graph.json',
    })
    vi.mocked(moveWorkflow).mockResolvedValue({ success: true })
    vi.mocked(excludeWorkflow).mockResolvedValue({ success: true })
    vi.mocked(unexcludeWorkflow).mockResolvedValue({ success: true })
    vi.mocked(deleteWorkflow).mockResolvedValue({ success: true, batch_id: 'b1' })
  })

  function mountDialog(extraProps: Record<string, unknown> = {}, item = makeItem()) {
    return mount(WorkflowDetailDialog, {
      props: {
        open: true,
        item,
        rootPath: '/lib/workflows',
        hasPrev: true,
        hasNext: true,
        ...extraProps,
      },
      attachTo: document.body,
    })
  }

  it('loads metadata on open and /content only when JSON tab is opened', async () => {
    mountDialog()
    await flushPromises()
    expect(fetchWorkflowMetadata).toHaveBeenCalledWith(FILE_PATH)
    expect(fetchWorkflowContent).not.toHaveBeenCalled()

    await el('workflow-tab-json').trigger('click')
    await flushPromises()
    expect(fetchWorkflowContent).toHaveBeenCalledWith(FILE_PATH)
    expect(el('json-preview').text()).toContain('"KSampler"')
  })

  it('edits model_name, tags, notes and modelDescription via save-metadata', async () => {
    mountDialog()
    await flushPromises()

    await el('detail-name-input').setValue('Renamed Display Name')
    await el('detail-name-save').trigger('click')
    await flushPromises()
    expect(saveWorkflowMetadata).toHaveBeenCalledWith(FILE_PATH, { model_name: 'Renamed Display Name' })

    await el('detail-tag-input').setValue('cinematic')
    await el('detail-tag-add').trigger('click')
    await flushPromises()
    expect(saveWorkflowMetadata).toHaveBeenCalledWith(FILE_PATH, { tags: ['one', 'two', 'cinematic'] })

    const removeOne = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[data-testid="detail-tag-remove"]')).find(
      (b) => b.dataset.tag === 'one',
    )
    removeOne!.click()
    await flushPromises()
    expect(saveWorkflowMetadata).toHaveBeenLastCalledWith(FILE_PATH, { tags: ['two', 'cinematic'] })

    await el('detail-notes-input').setValue('updated notes')
    await el('detail-notes-save').trigger('click')
    await flushPromises()
    expect(saveWorkflowMetadata).toHaveBeenLastCalledWith(FILE_PATH, { notes: 'updated notes' })

    await el('detail-description-input').setValue('About this flow')
    await el('detail-description-save').trigger('click')
    await flushPromises()
    expect(saveWorkflowMetadata).toHaveBeenLastCalledWith(FILE_PATH, { modelDescription: 'About this flow' })
  })

  it('Nodes & models tab shows computed node class counts, model refs and civitai refs', async () => {
    mountDialog()
    await flushPromises()
    await el('workflow-tab-nodes').trigger('click')
    await flushPromises()

    expect(el('detail-panel-nodes').text()).toContain('KSampler')
    expect(el('detail-panel-nodes').text()).toContain('×2')
    expect(el('detail-panel-nodes').text()).toContain('flux1-dev.safetensors')
    expect(el('detail-panel-nodes').text()).toContain('https://civitai.com/models/999')
  })

  it('JSON editor blocks invalid JSON, saves valid JSON with sha256, and reports 409 conflict', async () => {
    mountDialog()
    await flushPromises()
    await el('workflow-tab-json').trigger('click')
    await flushPromises()
    await el('json-edit-btn').trigger('click')

    await el('json-editor').setValue('{ not valid json')
    await el('json-save-btn').trigger('click')
    await flushPromises()
    expect(saveWorkflowContent).not.toHaveBeenCalled()
    expect(el('json-error').text()).toContain('Invalid JSON')

    await el('json-editor').setValue('{"nodes":[{"type":"SaveImage"}]}')
    await el('json-save-btn').trigger('click')
    await flushPromises()
    expect(saveWorkflowContent).toHaveBeenCalledWith(
      FILE_PATH,
      { nodes: [{ type: 'SaveImage' }] },
      'sha-123',
    )
    expect(maybeEl('json-editor')).toBeNull()

    await el('json-edit-btn').trigger('click')
    await el('json-editor').setValue('{"nodes":[]}')
    vi.mocked(saveWorkflowContent).mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { status: 409 }),
    )
    await el('json-save-btn').trigger('click')
    await flushPromises()
    expect(el('json-error').text()).toContain('changed on disk')
    expect(maybeEl('json-editor')).not.toBeNull()
  })

  it('Copy JSON fetches /content and writes clipboard', async () => {
    mountDialog()
    await flushPromises()
    await el('detail-copy-json').trigger('click')
    await flushPromises()
    expect(fetchWorkflowContent).toHaveBeenCalledWith(FILE_PATH)
    expect(writeText).toHaveBeenCalled()
  })

  it('Rename strips .json, validates illegal characters, and Move resolves root-absolute target_path', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await el('detail-rename-toggle').trigger('click')
    await el('rename-input').setValue('bad/name.json')
    await el('rename-confirm').trigger('click')
    await flushPromises()
    expect(renameWorkflow).not.toHaveBeenCalled()
    expect(el('rename-error').exists()).toBe(true)

    await el('rename-input').setValue('Fancy Graph.json')
    await el('rename-confirm').trigger('click')
    await flushPromises()
    expect(renameWorkflow).toHaveBeenCalledWith(FILE_PATH, 'Fancy Graph')
    expect(wrapper.emitted('itemUpdated')?.some((args) =>
      args[1] && (args[1] as Record<string, unknown>).file_name === 'Fancy Graph',
    )).toBe(true)

    await el('detail-move-toggle').trigger('click')
    await el('move-input').setValue('../escape')
    await el('move-confirm').trigger('click')
    await flushPromises()
    expect(moveWorkflow).not.toHaveBeenCalled()

    await el('move-input').setValue('packs/2024')
    await el('move-confirm').trigger('click')
    await flushPromises()
    expect(moveWorkflow).toHaveBeenCalledWith(FILE_PATH, '/lib/workflows/packs/2024')
  })

  it('Replace preview calls replaceWorkflowPreview and refreshes preview with _ts cache buster', async () => {
    mountDialog()
    await flushPromises()
    const input = el<HTMLInputElement>('detail-preview-input')
    const file = new File(['png'], 'new.png', { type: 'image/png' })
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await flushPromises()

    expect(replaceWorkflowPreview).toHaveBeenCalledTimes(1)
    const args = vi.mocked(replaceWorkflowPreview).mock.calls[0]!
    expect(args[0]).toBe(FILE_PATH)
    expect(args[1]).toBe(file)
    expect(el<HTMLImageElement>('detail-preview-img').attributes('src')).toContain('_ts=')
  })

  it('Delete confirmation Cancel sends nothing, Confirm calls delete, and there is no Undo button', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await el('detail-delete-btn').trigger('click')
    expect(maybeEl('detail-delete-confirm-box')).not.toBeNull()
    const allButtons = Array.from(document.body.querySelectorAll('button')).map((b) => b.textContent || '')
    expect(allButtons.some((text) => text.includes('Undo'))).toBe(false)

    await el('detail-delete-cancel').trigger('click')
    await flushPromises()
    expect(deleteWorkflow).not.toHaveBeenCalled()
    expect(maybeEl('detail-delete-confirm-box')).toBeNull()

    await el('detail-delete-btn').trigger('click')
    await el('detail-delete-confirm').trigger('click')
    await flushPromises()
    expect(deleteWorkflow).toHaveBeenCalledWith(FILE_PATH)
    expect(wrapper.emitted('removed')).toBeTruthy()
    expect(wrapper.emitted('close')).toBeTruthy()
  })

  it('supports Esc close with stopPropagation and ArrowLeft/Right navigation outside inputs', async () => {
    const wrapper = mountDialog()
    await flushPromises()
    const outside = vi.fn()
    window.addEventListener('keydown', outside)

    try {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
      )
      expect(wrapper.emitted('navigate')).toEqual([[1]])

      const input = document.body.querySelector('[data-testid="detail-name-input"]') as HTMLInputElement
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
      )
      expect(wrapper.emitted('navigate')).toHaveLength(1)

      outside.mockClear()
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
      expect(wrapper.emitted('close')).toBeTruthy()
      expect(outside).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', outside)
    }
  })
})
