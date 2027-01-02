import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import DownloadWizard from '@/features/download/components/DownloadWizard.vue'
import TaskCenterPanel from '@/components/TaskCenterPanel.vue'
import {
  fetchCivitaiDownloadVersions,
  fetchDownloadRouting,
  fetchLoraRoots,
  fetchModelSourceFiles,
  fetchUnifiedFolderNodes,
  resolveFolderOnDisk,
} from '@/api/lora'
import { fetchOtherRootsBySubtype, fetchRootList } from '@/api/settingsExtras'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { batchSummaryState, downloadWizardState } from '@/features/download/downloadUiState'
import { useUiStore } from '@/stores/ui'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...original,
    fetchCivitaiDownloadVersions: vi.fn(),
    fetchCivitaiVersionById: vi.fn(),
    fetchModelSourceFiles: vi.fn(),
    fetchDownloadRouting: vi.fn(),
    fetchLoraRoots: vi.fn(),
    fetchUnifiedFolderNodes: vi.fn(),
    createModelFolder: vi.fn(),
    resolveFolderOnDisk: vi.fn(),
  }
})

vi.mock('@/api/settingsExtras', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/settingsExtras')>()
  return {
    ...original,
    fetchRootList: vi.fn(),
    fetchOtherRootsBySubtype: vi.fn(),
  }
})

vi.mock('@/features/download/useDownloadController', () => ({
  runBatchDownloadJobs: vi.fn().mockResolvedValue(null),
}))

let wrappers: VueWrapper[] = []

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function maybe(testId: string): HTMLElement | null {
  return document.body.querySelector(`[data-testid="${testId}"]`)
}

function setText(el: HTMLTextAreaElement, value: string): void {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

async function openWizardOnPage(prefix: string, settings: Record<string, unknown> = {}): Promise<void> {
  const pinia = createPinia()
  setActivePinia(pinia)
  useUiStore(pinia).settings = settings
  const wrapper = mount(DownloadWizard, { attachTo: document.body, global: { plugins: [pinia] } })
  wrappers.push(wrapper)
  downloadWizardState.openWithUrls('', '', undefined, prefix)
  await settle()
}

async function submitUrl(url: string): Promise<void> {
  setText(q<HTMLTextAreaElement>('dl-url-textarea'), url)
  q<HTMLButtonElement>('dl-next').click()
  await settle()
  await settle()
}

async function goDestination(): Promise<void> {
  q<HTMLButtonElement>('dl-next').click()
  await settle()
  await settle()
}

const loraVersion = {
  id: 101,
  name: 'lora-v1',
  baseModel: 'SDXL 1.0',
  modelType: 'LORA',
  existsLocally: false,
  files: [{ id: 11, name: 'lora.safetensors', type: 'Model', sizeKB: 50, primary: true }],
  model: { name: 'Test LoRA', type: 'LORA' },
}

const checkpointVersion = {
  id: 501,
  name: 'ckpt-v1',
  baseModel: 'SDXL 1.0',
  modelType: 'Checkpoint',
  existsLocally: false,
  files: [{ id: 11, name: 'model.safetensors', type: 'Model', sizeKB: 1024, primary: true }],
  model: { name: 'Test Checkpoint', type: 'Checkpoint' },
}

const embeddingVersion = {
  id: 601,
  name: 'emb-v1',
  baseModel: 'SD 1.5',
  modelType: 'TextualInversion',
  existsLocally: false,
  files: [{ id: 12, name: 'emb.safetensors', type: 'Model', sizeKB: 10, primary: true }],
  model: { name: 'Test Embedding', type: 'TextualInversion' },
}

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  downloadWizardState.open = false
  downloadWizardState.close()
  batchSummaryState.open = false
  batchSummaryState.running = false

  vi.mocked(fetchLoraRoots).mockReset().mockImplementation(async (_c, prefix = 'loras') => ({
    roots: [`/roots/${prefix}`],
  }))
  vi.mocked(fetchRootList).mockReset().mockImplementation(async (kind) => {
    if (kind === 'unet') return ['/unet-a', '/unet-b']
    if (kind === 'checkpoints') return ['/ckpt-a', '/ckpt-b']
    return [`/roots/${kind}`]
  })
  vi.mocked(fetchOtherRootsBySubtype).mockReset().mockResolvedValue({
    vae: ['/vae-a', '/vae-b'],
    controlnet: ['/cn-a'],
  })
  vi.mocked(fetchDownloadRouting).mockReset().mockImplementation(async (payload) => {
    if (payload.model_type === 'checkpoint') {
      return { success: true, root_kind: 'checkpoint', is_diffusion_model: false, resolved_root: '' } as never
    }
    return { success: true, root_kind: 'lora', resolved_root: '' } as never
  })
  vi.mocked(fetchCivitaiDownloadVersions).mockReset().mockResolvedValue({
    library: 'checkpoints',
    modelType: 'Checkpoint',
    versions: [checkpointVersion],
  } as never)
  vi.mocked(fetchModelSourceFiles).mockReset().mockResolvedValue([
    { filename: 'hf-model.safetensors', size: 1024 },
  ])
  vi.mocked(fetchUnifiedFolderNodes).mockReset().mockResolvedValue([])
  vi.mocked(resolveFolderOnDisk).mockReset().mockResolvedValue({ success: true, candidates: [] })
  vi.mocked(runBatchDownloadJobs).mockReset().mockResolvedValue(null)
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  document.body.innerHTML = ''
  downloadWizardState.close()
  localStorage.clear()
})

describe('DownloadWizard smart target library (方案一)', () => {
  it('uses library-agnostic version endpoint on Checkpoints tab for Checkpoint links', async () => {
    await openWizardOnPage('checkpoints', { default_checkpoint_root: '/ckpt-b' })
    await submitUrl('https://civitai.com/models/123')

    expect(fetchCivitaiDownloadVersions).toHaveBeenCalledWith('123')
    expect(maybe('dl-review-error')).toBeNull()
    expect(maybe('dl-target-library-badge')).toBeNull()

    await goDestination()
    expect(fetchRootList).toHaveBeenCalledWith('checkpoints')
    expect(fetchDownloadRouting).toHaveBeenCalledWith(expect.objectContaining({ model_type: 'checkpoint' }))
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/ckpt-b')
    expect(maybe('dl-routing-checkpoint')).not.toBeNull()
  })

  it('auto-routes a LoRA link pasted on Checkpoints tab to the LoRA library', async () => {
    vi.mocked(fetchCivitaiDownloadVersions).mockResolvedValue({
      library: 'loras',
      modelType: 'LORA',
      versions: [loraVersion],
    } as never)

    await openWizardOnPage('checkpoints', { default_lora_root: '/roots/loras' })
    await submitUrl('https://civitai.com/models/777')

    expect(maybe('dl-review-error')).toBeNull()
    expect(q('dl-target-library-badge').textContent).toBe('LoRA')

    await goDestination()
    expect(fetchLoraRoots).toHaveBeenCalled()
    expect(fetchDownloadRouting).toHaveBeenCalledWith(expect.objectContaining({ model_type: 'lora' }))
    expect(maybe('dl-routing-checkpoint')).toBeNull()
    expect(q('dl-target-preview').textContent).toContain('/roots/loras')

    q<HTMLButtonElement>('dl-start-downloads').click()
    await settle()
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.body).toMatchObject({ model_id: 777, model_version_id: 101, model_root: '/roots/loras' })
  })

  it('auto-routes a Checkpoint link pasted on LoRA tab to the Checkpoints library', async () => {
    await openWizardOnPage('loras', { default_checkpoint_root: '/ckpt-a' })
    await submitUrl('https://civitai.com/models/123')

    expect(q('dl-target-library-badge').textContent).toBe('Checkpoint')
    await goDestination()
    expect(fetchRootList).toHaveBeenCalledWith('checkpoints')
    expect(fetchDownloadRouting).toHaveBeenCalledWith(expect.objectContaining({ model_type: 'checkpoint' }))
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/ckpt-a')
    expect(maybe('dl-routing-checkpoint')).not.toBeNull()
  })

  it('auto-routes TextualInversion to embeddings roots/tree/routing and its own default-path key', async () => {
    vi.mocked(fetchCivitaiDownloadVersions).mockResolvedValue({
      library: 'embeddings',
      modelType: 'TextualInversion',
      versions: [embeddingVersion],
    } as never)
    localStorage.setItem('lora_manager_use_default_path_embeddings', 'true')

    await openWizardOnPage('loras', { default_embedding_root: '/roots/embeddings' })
    await submitUrl('https://civitai.com/models/456')

    expect(q('dl-target-library-badge').textContent).toBe('Embedding')
    await goDestination()

    expect(fetchDownloadRouting).toHaveBeenCalledWith(expect.objectContaining({ model_type: 'embedding' }))
    expect(fetchLoraRoots).toHaveBeenCalledWith(undefined, 'embeddings')
    expect(fetchUnifiedFolderNodes).toHaveBeenCalledWith(undefined, 'embeddings')
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/roots/embeddings')
    expect(q('dl-use-default').getAttribute('aria-checked')).toBe('true')

    q<HTMLButtonElement>('dl-use-default').click()
    await nextTick()
    expect(localStorage.getItem('lora_manager_use_default_path_embeddings')).toBe('false')
    expect(localStorage.getItem('lora_manager_use_default_path_loras')).toBeNull()
  })

  it('routes diffusion-like checkpoints to unet roots and supports override without persisting default-path off', async () => {
    vi.mocked(fetchDownloadRouting).mockResolvedValue({
      success: true,
      root_kind: 'unet',
      is_diffusion_model: true,
      resolved_root: '/unet-b',
    } as never)

    await openWizardOnPage('loras', { default_checkpoint_root: '/ckpt-a', default_unet_root: '/unet-a' })
    await submitUrl('https://civitai.com/models/123')
    await goDestination()

    expect(fetchRootList).toHaveBeenLastCalledWith('unet')
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/unet-b')
    expect(q('dl-routing-diffusion').getAttribute('aria-pressed')).toBe('true')
    expect(Array.from(q<HTMLSelectElement>('dl-root-select').options).map((o) => o.value)).toEqual(['/unet-a', '/unet-b'])

    q<HTMLButtonElement>('dl-use-default').click()
    await nextTick()
    expect(localStorage.getItem('lora_manager_use_default_path_checkpoints')).toBe('true')

    q<HTMLButtonElement>('dl-routing-checkpoint').click()
    await settle()
    await settle()

    expect(fetchRootList).toHaveBeenLastCalledWith('checkpoints')
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/ckpt-a')
    expect(Array.from(q<HTMLSelectElement>('dl-root-select').options).map((o) => o.value)).toEqual(['/ckpt-a', '/ckpt-b'])
    expect(q('dl-use-default').getAttribute('aria-checked')).toBe('false')
    expect(localStorage.getItem('lora_manager_use_default_path_checkpoints')).toBe('true')
  })

  it('routes Other library types through sub_type roots and default_other_roots', async () => {
    vi.mocked(fetchCivitaiDownloadVersions).mockResolvedValue({
      library: 'other',
      modelType: 'VAE',
      versions: [{ ...checkpointVersion, id: 701, modelType: 'VAE', model: { name: 'VAE Model', type: 'VAE' } }],
    } as never)
    vi.mocked(fetchDownloadRouting).mockResolvedValue({
      success: true,
      root_kind: 'other',
      sub_type: 'vae',
    } as never)

    await openWizardOnPage('loras', { default_other_roots: { vae: '/vae-b' } })
    await submitUrl('https://civitai.com/models/789')
    await goDestination()

    expect(fetchDownloadRouting).toHaveBeenCalledWith(expect.objectContaining({ model_type: 'other' }))
    const rootSelect = q<HTMLSelectElement>('dl-root-select')
    expect(Array.from(rootSelect.options).map((o) => o.value)).toEqual(['/vae-a', '/vae-b'])
    expect(rootSelect.value).toBe('/vae-b')
  })

  it('keeps batch on the first item library regardless of response order and flags foreign-library items', async () => {
    vi.mocked(fetchCivitaiDownloadVersions).mockImplementation(async (id) => {
      if (String(id) === '111') {
        await new Promise((r) => setTimeout(r, 20))
        return { library: 'loras', modelType: 'LORA', versions: [{ ...loraVersion, id: 901 }] } as never
      }
      return { library: 'checkpoints', modelType: 'Checkpoint', versions: [{ ...checkpointVersion, id: 902 }] } as never
    })

    await openWizardOnPage('loras')
    setText(q<HTMLTextAreaElement>('dl-url-textarea'), 'https://civitai.com/models/111\nhttps://civitai.com/models/222')
    q<HTMLButtonElement>('dl-next').click()
    await settle()
    await settle()
    await new Promise((r) => setTimeout(r, 40))
    await settle()

    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="dl-review-item"]'))
    expect(cards).toHaveLength(2)
    expect(cards[0]!.querySelector('[data-testid="dl-review-error"]')).toBeNull()
    expect(cards[1]!.dataset.enabled).toBe('false')
    expect(cards[1]!.querySelector('[data-testid="dl-review-error"]')).toBeNull()
    expect(cards[1]!.querySelector('[data-testid="dl-excluded-reason"]')?.textContent).toBe(
      'Targets the Checkpoint library. Download it in a separate batch.',
    )
    const includeToggle = cards[1]!.querySelector<HTMLInputElement>('[data-testid="dl-item-enabled"]')!
    expect(includeToggle.disabled).toBe(true)
    expect(includeToggle.checked).toBe(false)
    expect(cards[1]!.querySelectorAll<HTMLInputElement>('[data-testid="dl-version-checkbox"]:checked')).toHaveLength(0)
    // First library's item is still downloadable (Next enabled).
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)

    // Proceed to Destination and verify ONLY the first library's item becomes a download job.
    q<HTMLButtonElement>('dl-next').click()
    await settle()
    await settle()
    q<HTMLButtonElement>('dl-start-downloads').click()
    await settle()
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.body.model_id).toBe(111)
  })

  it('keeps external-only URLs on the opening page library', async () => {
    await openWizardOnPage('checkpoints', { default_checkpoint_root: '/ckpt-b' })
    await submitUrl('https://huggingface.co/owner/repo')

    expect(fetchCivitaiDownloadVersions).not.toHaveBeenCalled()
    // External repo with 1 file goes to Files or Destination depending on needsFileStep; click Next until Destination.
    q<HTMLButtonElement>('dl-next').click()
    await settle()
    if (maybe('dl-file-card')) {
      q<HTMLButtonElement>('dl-next').click()
      await settle()
    }
    await settle()
    expect(fetchRootList).toHaveBeenCalledWith('checkpoints')
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/ckpt-b')
  })

  it('passes current page prefix from wizard state helpers and TaskCenterPanel route', () => {
    downloadWizardState.openForVersion('https://civitai.com/models/1', '', 'review', 'M', 'checkpoints')
    expect(downloadWizardState.apiPrefix).toBe('checkpoints')
    downloadWizardState.close()
    expect(downloadWizardState.apiPrefix).toBe('loras')

    downloadWizardState.openMultiVersions(['https://civitai.com/models/1'], '', 'M', 'embeddings')
    expect(downloadWizardState.apiPrefix).toBe('embeddings')
    downloadWizardState.close()

    const prevPath = window.location.pathname
    try {
      window.history.pushState({}, '', '/checkpoints')
      const wrapper = mount(TaskCenterPanel, {
        attachTo: document.body,
        props: { open: true },
        global: { plugins: [createPinia()] },
      })
      wrappers.push(wrapper)
      wrapper.find<HTMLButtonElement>('[data-testid="task-center-open-download-wizard"]').element.click()
      expect(downloadWizardState.open).toBe(true)
      expect(downloadWizardState.apiPrefix).toBe('checkpoints')
    } finally {
      window.history.pushState({}, '', prevPath)
    }
  })
})
