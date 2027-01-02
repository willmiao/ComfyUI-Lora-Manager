import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import DownloadWizard from '@/features/download/components/DownloadWizard.vue'
import {
  fetchCivitaiDownloadVersions,
  fetchCivitaiVersionById,
  fetchCivitaiVersionsWithSource,
  fetchDownloadRouting,
  fetchLoraRoots,
  fetchModelSourceFiles,
  fetchUnifiedFolderNodes,
  resolveFolderOnDisk,
} from '@/api/lora'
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
    fetchCivitaiVersionsWithSource: vi.fn(),
    fetchCivitaiVersionById: vi.fn(),
    fetchModelSourceFiles: vi.fn(),
    fetchDownloadRouting: vi.fn(),
    fetchLoraRoots: vi.fn(),
    fetchUnifiedFolderNodes: vi.fn(),
    resolveFolderOnDisk: vi.fn(),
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

function bySelector<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.body.querySelector<T>(selector)
  if (!el) throw new Error(`Missing ${selector}`)
  return el
}

function maybe(testId: string): HTMLElement | null {
  return document.body.querySelector(`[data-testid="${testId}"]`)
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function setText(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function setCheckbox(el: HTMLInputElement, checked: boolean): void {
  el.checked = checked
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

function clickTestId(testId: string): void {
  q<HTMLButtonElement>(testId).click()
}

async function mountOpenWizard(initialUrls = ''): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(DownloadWizard, {
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  wrappers.push(wrapper)
  downloadWizardState.initialUrls = initialUrls
  downloadWizardState.initialFolder = ''
  downloadWizardState.open = true
  await settle()
  return wrapper
}

const singleFileVersion = {
  id: 101,
  name: 'v1.0',
  baseModel: 'SDXL 1.0',
  type: 'LORA',
  modelTags: ['anime'],
  modelSizeKB: 200 * 1024,
  existsLocally: true,
  files: [
    { id: 11, name: 'main.safetensors', type: 'Model', sizeKB: 200 * 1024, primary: true },
    { id: 90, name: 'preview.png', type: 'Image', primary: false },
  ],
  model: { name: 'Test LoRA' },
}

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  downloadWizardState.open = false
  downloadWizardState.initialUrls = ''
  downloadWizardState.initialFolder = ''
  batchSummaryState.open = false
  batchSummaryState.running = false

  vi.mocked(fetchLoraRoots).mockResolvedValue({ roots: ['/models/loras', '/models/loras2'] })
  vi.mocked(fetchDownloadRouting).mockResolvedValue({
    success: true,
    root_kind: 'lora',
    resolved_root: '/models/loras',
  })
  vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([singleFileVersion] as never)
  vi.mocked(fetchCivitaiDownloadVersions).mockReset().mockImplementation(async (modelId) => ({
    library: 'loras',
    versions: await vi.mocked(fetchCivitaiVersionsWithSource)(modelId, undefined),
  }))
  vi.mocked(fetchCivitaiVersionById).mockResolvedValue({})
  vi.mocked(fetchModelSourceFiles).mockResolvedValue([])
  vi.mocked(runBatchDownloadJobs).mockResolvedValue(null)
  vi.mocked(fetchUnifiedFolderNodes).mockReset().mockResolvedValue([])
  vi.mocked(resolveFolderOnDisk).mockReset().mockResolvedValue({ success: true, candidates: [] })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  downloadWizardState.open = false
  localStorage.clear()
})

describe('DownloadWizard', () => {
  it('shows errors for invalid URLs and mixed families and stays on step 1', async () => {
    await mountOpenWizard('not-a-url')
    clickTestId('dl-next')
    await settle()

    expect(maybe('dl-url-textarea')).not.toBeNull()
    expect(qAll('dl-url-error').length).toBeGreaterThan(0)
    expect(q('dl-url-error').textContent).toContain('not-a-url')
    expect(q('dl-url-textarea').className).toContain('border-danger/60')
    expect(maybe('dl-review-item')).toBeNull()

    setText(q<HTMLTextAreaElement>('dl-url-textarea'), 'https://civitai.com/models/1\nhttps://huggingface.co/owner/repo')
    clickTestId('dl-next')
    await settle()

    expect(maybe('dl-url-textarea')).not.toBeNull()
    expect(qAll('dl-url-error').some((el) => el.textContent?.includes('Cannot mix Civitai'))).toBe(true)
  })

  it('loads versions on Review, renders badges and does not auto-select an On-site only modelVersionId', async () => {
    const versions = [
      { ...singleFileVersion, downloadedFiles: [] },
      {
        ...singleFileVersion,
        id: 202,
        name: 'v2.0 Early Access',
        isEarlyAccess: true,
        isPaid: true,
        usageControl: 'OnSite',
        existsLocally: false,
      },
    ]
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue(versions as never)

    await mountOpenWizard('https://civitai.com/models/42?modelVersionId=202')
    clickTestId('dl-next')
    await settle()

    expect(fetchCivitaiVersionsWithSource).toHaveBeenCalledWith('42', undefined)
    expect(maybe('dl-review-item')).not.toBeNull()
    expect(qAll('dl-version-card')).toHaveLength(2)
    // On-site only target version is not auto-selected and its card is disabled.
    expect(bySelector('[data-version-id="202"]').getAttribute('aria-pressed')).toBe('false')
    expect(bySelector('[data-version-id="202"]').getAttribute('data-disabled')).toBe('true')
    expect(bySelector<HTMLInputElement>('[data-testid="dl-version-checkbox"][data-checkbox-version-id="202"]').disabled).toBe(true)
    expect(bySelector('[data-version-id="101"]').getAttribute('aria-pressed')).toBe('false')
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)

    // User can pick another downloadable version instead.
    ;(bySelector('[data-version-id="101"]') as HTMLButtonElement).click()
    await nextTick()
    expect(bySelector('[data-version-id="101"]').getAttribute('aria-pressed')).toBe('true')
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)

    expect(maybe('dl-badge-library')).not.toBeNull()
    expect(maybe('dl-badge-ea')).not.toBeNull()
    expect(maybe('dl-badge-paid')).not.toBeNull()
    expect(maybe('dl-badge-onsite')).not.toBeNull()
  })

  it('disables Next when all review items are deselected', async () => {
    await mountOpenWizard('https://civitai.com/models/42')
    clickTestId('dl-next')
    await settle()

    const next = q<HTMLButtonElement>('dl-next')
    expect(next.disabled).toBe(false)

    setCheckbox(q<HTMLInputElement>('dl-item-enabled'), false)
    await nextTick()
    expect(next.disabled).toBe(true)

    setCheckbox(q<HTMLInputElement>('dl-item-enabled'), true)
    await nextTick()
    expect(next.disabled).toBe(false)
  })

  it('expands multi-file variants inline on Review and uses the chosen files in payload', async () => {
    const multiFileVersion = {
      ...singleFileVersion,
      id: 200,
      existsLocally: false,
      files: [
        { id: 21, name: 'first.safetensors', type: 'Model', sizeKB: 1000, primary: true },
        { id: 22, name: 'second.safetensors', type: 'Model', sizeKB: 2000, primary: false },
        { id: 23, name: 'lora-train.zip', type: 'Training Data', primary: false },
      ],
    }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([multiFileVersion] as never)

    await mountOpenWizard('https://civitai.com/models/42?modelVersionId=200')
    clickTestId('dl-next') // URLs -> Review
    await settle()

    expect(maybe('dl-step-files')).toBeNull()
    expect(maybe('dl-version-files-panel')).toBeNull()

    document.querySelector<HTMLButtonElement>('[data-testid="dl-version-files-toggle"]')!.click()
    await nextTick()

    expect(bySelector('[data-testid="dl-version-card"][data-version-id="200"]').getAttribute('aria-pressed')).toBe('true')
    expect(qAll('dl-file-card')).toHaveLength(2)
    expect(bySelector('[data-file-id="21"]').getAttribute('data-selected')).toBe('true')
    expect(maybe('dl-root-select')).toBeNull()

    bySelector('[data-file-id="22"]').click()
    await nextTick()
    expect(bySelector('[data-file-id="21"]').getAttribute('data-selected')).toBe('true')
    expect(bySelector('[data-file-id="22"]').getAttribute('data-selected')).toBe('true')
    expect(qAll('dl-file-group')[0]?.textContent).toContain('Model')

    clickTestId('dl-next') // Review -> directly to Destination
    await settle()
    expect(maybe('dl-root-select')).not.toBeNull()
    expect(maybe('dl-next')).toBeNull()
    expect(maybe('dl-confirm-list')).toBeNull()
    expect(maybe('dl-step-summary')).toBeNull()
    expect(qAll('dl-target-path-item')).toHaveLength(1)
    expect(q('dl-target-preview').textContent).toContain('/models/loras/')
    expect(q('dl-target-preview').textContent).not.toContain('safetensors')

    clickTestId('dl-start-downloads')
    await settle()

    expect(runBatchDownloadJobs).toHaveBeenCalledTimes(1)
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs).toHaveLength(2)
    expect(jobs[0]!.endpoint).toBe('civitai')
    expect(jobs.map((j) => (j.body.file_params as { id: number }).id)).toEqual([21, 22])
    expect(jobs[0]!.body).toMatchObject({
      model_id: 42,
      model_version_id: 200,
      model_root: '/models/loras',
      relative_path: '',
    })
    expect(downloadWizardState.open).toBe(false)
  })

  it('skips File step directly to Destination for a single Model weight file', async () => {
    await mountOpenWizard('https://civitai.com/models/42')
    clickTestId('dl-next')
    await settle()

    clickTestId('dl-next') // Review -> Destination
    await settle()

    expect(maybe('dl-root-select')).not.toBeNull()
    expect(maybe('dl-file-card')).toBeNull()
    expect(maybe('dl-confirm-list')).toBeNull()
    expect(maybe('dl-start-downloads')).not.toBeNull()
    expect(maybe('dl-destination-summary')).not.toBeNull()
  })

  it('runs download routing and updates target preview with default vs custom subfolder', async () => {
    await mountOpenWizard('https://civitai.com/models/42')
    vi.mocked(fetchUnifiedFolderNodes).mockResolvedValueOnce([
      { name: 'style', path: 'style', count: 0, children: [{ name: 'test', path: 'style/test', count: 0, children: [] }] },
    ] as never)
    clickTestId('dl-next')
    await settle()
    clickTestId('dl-next') // -> Destination
    await settle()

    expect(fetchDownloadRouting).toHaveBeenCalledWith(
      expect.objectContaining({
        model_type: 'lora',
        base_model: 'SDXL 1.0',
        file_types: ['Model'],
      }),
    )
    expect(maybe('dl-routing-kind')).toBeNull()
    expect(q('dl-target-preview').textContent).toContain('/models/loras')
    expect(maybe('dl-subfolder-input')).toBeNull()
    expect(document.body.querySelector('[data-testid="dl-tree-folder"][data-rel="style/test"]')).toBeNull()

    bySelector<HTMLButtonElement>('[data-testid="dl-tree-expand"][data-path="style"]').click()
    await nextTick()
    bySelector<HTMLButtonElement>('[data-testid="dl-tree-folder"][data-rel="style/test"]').click()
    await settle()
    expect(q('dl-target-preview').textContent).toContain('/models/loras/style/test')

    const defaultSwitch = q<HTMLButtonElement>('dl-use-default')
    expect(defaultSwitch.getAttribute('role')).toBe('switch')
    expect(defaultSwitch.getAttribute('aria-checked')).toBe('false')

    defaultSwitch.click()
    await nextTick()
    expect(defaultSwitch.getAttribute('aria-checked')).toBe('true')
    expect(q('dl-target-preview').textContent).not.toContain('(default rules)')
    // F10: Root stays selectable even when Use default download path is on.
    expect(q<HTMLSelectElement>('dl-root-select').disabled).toBe(false)
    expect(q('dl-folder-browser').style.display).toBe('none')
    const rootSelectDefaultOn = q<HTMLSelectElement>('dl-root-select')
    rootSelectDefaultOn.value = '/models/loras2'
    rootSelectDefaultOn.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(q('dl-target-preview').textContent).toContain('/models/loras2')

    defaultSwitch.click()
    await nextTick()
    expect(defaultSwitch.getAttribute('aria-checked')).toBe('false')
    expect(q('dl-target-preview').textContent).toContain('/models/loras2/style/test')
    expect(q('dl-folder-browser').style.display).not.toBe('none')
    expect(q<HTMLSelectElement>('dl-root-select').disabled).toBe(false)
  })

  it('previews raw root + template pattern for default paths across multiple items with one routing call', async () => {
    vi.mocked(fetchCivitaiDownloadVersions).mockImplementation(async (modelId) => ({
      library: 'loras',
      versions: [
        { ...singleFileVersion, id: modelId === '42' ? 101 : 102, existsLocally: false, baseModel: modelId === '42' ? 'SDXL 1.0' : 'Pony' },
      ],
    }) as never)

    await mountOpenWizard('https://civitai.com/models/42\nhttps://civitai.com/models/43')
    useUiStore().settings = {
      default_lora_root: '/models/loras',
      download_path_templates: { lora: '{base_model}/{author}' },
    }
    clickTestId('dl-next') // URLs -> Review
    await settle()
    clickTestId('dl-next') // Review -> Destination
    await settle()

    // Manual mode initially (default switch off), then switch to default path preview.
    expect(q<HTMLButtonElement>('dl-use-default').getAttribute('aria-checked')).toBe('false')
    clickTestId('dl-use-default')
    await nextTick()
    // One pattern row (no fake per-item resolved subfolders), raw placeholders kept.
    expect(qAll('dl-target-path-item')).toHaveLength(1)
    expect(q('dl-target-preview').textContent.trim()).toBe('/models/loras/{base_model}/{author}/')
    // Routing is only fetched once for root/diffusion context, without version_info for path expansion.
    expect(vi.mocked(fetchDownloadRouting).mock.calls.length).toBe(1)
    expect(vi.mocked(fetchDownloadRouting).mock.calls[0]![0]).not.toHaveProperty('version_info')

    const rootSelect = q<HTMLSelectElement>('dl-root-select')
    rootSelect.value = '/models/loras2'
    rootSelect.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(q('dl-target-preview').textContent.trim()).toBe('/models/loras2/{base_model}/{author}/')

    clickTestId('dl-start-downloads')
    await settle()
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs).toHaveLength(2)
    for (const job of jobs) {
      expect(job.body).toMatchObject({
        use_default_paths: true,
        model_root: '/models/loras2',
        use_save_dir_as_root: true,
      })
      expect(job.body).not.toHaveProperty('relative_path')
    }
  })

  it('falls back to root-only preview for flat (empty) default template', async () => {
    vi.mocked(fetchLoraRoots).mockResolvedValue({ roots: ['/models/loras'] })
    await mountOpenWizard('https://civitai.com/models/42')
    useUiStore().settings = {
      default_lora_root: '/models/loras',
      download_path_templates: { lora: '' },
    }
    clickTestId('dl-next')
    await settle()
    clickTestId('dl-next')
    await settle()

    clickTestId('dl-use-default')
    await nextTick()
    expect(q('dl-target-preview').textContent.trim()).toBe('/models/loras/')
  })

  it('submits custom root and subfolder fields and closes wizard immediately on start', async () => {
    await mountOpenWizard('https://civitai.com/models/42')
    vi.mocked(fetchUnifiedFolderNodes).mockResolvedValueOnce([
      { name: 'Flux', path: 'Flux', count: 0, children: [{ name: 'style', path: 'Flux/style', count: 0, children: [] }] },
    ] as never)
    clickTestId('dl-next')
    await settle()
    clickTestId('dl-next') // -> Destination
    await settle()

    const rootSelect = q<HTMLSelectElement>('dl-root-select')
    rootSelect.value = '/models/loras2'
    rootSelect.dispatchEvent(new Event('change', { bubbles: true }))
    bySelector<HTMLButtonElement>('[data-testid="dl-tree-expand"][data-path="Flux"]').click()
    await nextTick()
    bySelector<HTMLButtonElement>('[data-testid="dl-tree-folder"][data-rel="Flux/style"]').click()
    await settle()

    expect(q('dl-target-preview').textContent).toContain('/models/loras2/Flux/style/')
    expect(q('dl-target-preview').textContent).not.toContain('main.safetensors')

    clickTestId('dl-start-downloads')
    await nextTick()

    expect(downloadWizardState.open).toBe(false)
    expect(runBatchDownloadJobs).toHaveBeenCalledTimes(1)
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs[0]!.body).toMatchObject({
      model_id: 42,
      model_version_id: 101,
      model_root: '/models/loras2',
      relative_path: 'Flux/style',
      file_params: expect.objectContaining({ id: 11 }),
    })
  })

  it('resolves direct Civitai download URLs via version endpoint', async () => {
    vi.mocked(fetchCivitaiVersionById).mockResolvedValue({
      ...singleFileVersion,
      id: 777,
      modelId: 55,
      name: 'v3.0',
    })

    await mountOpenWizard('https://civitai.com/api/download/models/777')
    clickTestId('dl-next')
    await settle()

    expect(fetchCivitaiVersionById).toHaveBeenCalledWith('777')
    expect(q('dl-version-card').getAttribute('data-version-id')).toBe('777')

    clickTestId('dl-next') // -> Destination (linked/single file skips File)
    await settle()
    clickTestId('dl-start-downloads')
    await settle()

    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs[0]!.body).toMatchObject({ model_id: 55, model_version_id: 777 })
  })

  it('supports external repository URLs, inline file multi-select on Review and source endpoint payload', async () => {
    vi.mocked(fetchModelSourceFiles).mockResolvedValue([
      { filename: 'model-a.safetensors', size: 1024 * 1024 },
      { filename: 'model-b.safetensors', size: 2048 * 1024 },
    ])

    await mountOpenWizard('https://huggingface.co/owner/repo')
    clickTestId('dl-next')
    await settle()

    expect(fetchModelSourceFiles).toHaveBeenCalledWith('huggingface', 'owner/repo', '')
    expect(maybe('dl-step-files')).toBeNull()
    expect(qAll('dl-file-card')).toHaveLength(2)
    bySelector('[data-file="model-b.safetensors"]').click()
    await nextTick()

    expect(bySelector('[data-file="model-a.safetensors"]').getAttribute('data-selected')).toBe('true')
    expect(bySelector('[data-file="model-b.safetensors"]').getAttribute('data-selected')).toBe('true')

    clickTestId('dl-next') // Review -> Destination directly
    await settle()
    expect(maybe('dl-root-select')).not.toBeNull()
    clickTestId('dl-start-downloads')
    await settle()

    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs).toHaveLength(2)
    expect(jobs.every((j) => j.endpoint === 'source')).toBe(true)
    expect(jobs.map((j) => j.body.filename)).toEqual(['model-a.safetensors', 'model-b.safetensors'])
    expect(jobs[0]!.body).toMatchObject({ platform: 'huggingface', repo: 'owner/repo' })
    expect(downloadWizardState.open).toBe(false)
  })

  it('closes on Escape while open and shows error state when version loading fails', async () => {
    vi.mocked(fetchCivitaiVersionsWithSource).mockRejectedValue(new Error('Civitai unavailable'))
    await mountOpenWizard('https://civitai.com/models/42')
    clickTestId('dl-next')
    await settle()

    expect(q('dl-review-error').textContent).toContain('Civitai unavailable')
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(downloadWizardState.open).toBe(false)
    expect(maybe('download-wizard')).toBeNull()
  })

  it('Destination summary strip Change button returns to Review and stepper omits Summary', async () => {
    await mountOpenWizard('https://civitai.com/models/42')
    clickTestId('dl-next') // URLs -> Review
    await settle()
    expect(q('dl-step-review').textContent).toContain('Review')
    clickTestId('dl-next') // Review -> Destination
    await settle()

    expect(maybe('dl-step-summary')).toBeNull()
    expect(q('dl-step-review').textContent).not.toContain('Summary')
    expect(q('dl-destination-summary').textContent).toContain('1 file selected')
    // F10: footer summary only on Review/Files (not Destination), never mentions sequential download.
    expect(maybe('dl-footer-summary')).toBeNull()

    clickTestId('dl-destination-change')
    await settle()
    expect(maybe('dl-review-item')).not.toBeNull()
    expect(maybe('dl-destination-summary')).toBeNull()
  })
})
