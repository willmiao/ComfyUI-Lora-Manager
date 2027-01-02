import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import DownloadWizard from '@/features/download/components/DownloadWizard.vue'
import {
  fetchCivitaiDownloadVersions,
  fetchCivitaiVersionsWithSource,
  fetchDownloadRouting,
  fetchLoraRoots,
} from '@/api/lora'
import {
  buildCivitaiDownloadBody,
  parseDownloadBatchUrls,
  classifyAndParseDownloadUrl,
} from '@/features/download/downloadWizard'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { batchSummaryState, downloadWizardState } from '@/features/download/downloadUiState'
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
    fetchUnifiedFolderNodes: vi.fn().mockResolvedValue([]),
    createModelFolder: vi.fn(),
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
  if (!el) throw new Error(`Missing testid ${testId}`)
  return el
}
function qa(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}
function clickId(testId: string): void {
  q<HTMLButtonElement>(testId).click()
}
async function mountWizard(): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(DownloadWizard, { attachTo: document.body, global: { plugins: [pinia] } })
  wrappers.push(w)
  await settle()
  return w
}
async function openAndStart(urls: string, target: '' | 'review' | 'files' | 'destination' = ''): Promise<void> {
  downloadWizardState.initialUrls = urls
  downloadWizardState.autoAdvance = target
  downloadWizardState.open = true
  await settle()
  await settle()
}

const baseModelFile = { id: 21, name: 'fp16-main.safetensors', type: 'Model', sizeKB: 100 * 1024, primary: true, metadata: { format: 'SafeTensor', fp: 'fp16', size: 'full' } }

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  downloadWizardState.open = false
  downloadWizardState.autoAdvance = ''
  downloadWizardState.skipFileStep = false
  downloadWizardState.initialUrls = ''
  downloadWizardState.initialFolder = ''
  downloadWizardState.initialModelName = ''
  batchSummaryState.open = false
  batchSummaryState.running = false

  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: ['/models/loras', '/models/loras2'] })
  vi.mocked(fetchDownloadRouting).mockReset().mockResolvedValue({ success: true, root_kind: 'lora', resolved_root: '/models/loras' })
  vi.mocked(fetchCivitaiVersionsWithSource).mockReset()
  vi.mocked(fetchCivitaiDownloadVersions).mockReset().mockImplementation(async (modelId) => ({
    library: 'loras',
    versions: await vi.mocked(fetchCivitaiVersionsWithSource)(modelId, undefined),
  }))
  vi.mocked(runBatchDownloadJobs).mockReset().mockResolvedValue(null)
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  document.body.innerHTML = ''
  downloadWizardState.open = false
  localStorage.clear()
})

describe('S8 pure URL & payload rules', () => {
  it('strips www., distinguishes ModelScope .ai from .cn, parses resolve file URLs', () => {
    expect(classifyAndParseDownloadUrl('https://www.civitai.com/models/123?modelVersionId=456')).toMatchObject({ ok: true, value: { modelId: '123', modelVersionId: '456' } })
    const msAi = classifyAndParseDownloadUrl('https://www.modelscope.ai/models/org/repo')
    expect(msAi).toMatchObject({ ok: true, value: { platform: 'modelscope-ai', repo: 'org/repo' } })
    const msCnResolve = classifyAndParseDownloadUrl('https://modelscope.cn/models/org/repo/resolve/master/sub/weights.safetensors')
    expect(msCnResolve).toMatchObject({ ok: true, value: { platform: 'modelscope', revision: 'master', preselectFilename: 'sub/weights.safetensors' } })
  })

  it('does not split URLs on commas and dedups mirrors canonically while keeping distinct fileIds', () => {
    const text = [
      'https://civitai.com/models/42?modelVersionId=101&tags=a,b',
      'https://civitai.red/models/42?modelVersionId=101&foo=bar', // canonical dup of 42:101
      'https://civitai.com/models/42?modelVersionId=102',
      'bad-line',
    ].join('\n')
    const res = parseDownloadBatchUrls(text)
    expect(res.items).toHaveLength(2)
    expect(res.errors).toHaveLength(1)
  })

  it('builds classic file_params reading metadata.format, metadata.size and metadata.fp', () => {
    const body = buildCivitaiDownloadBody({
      modelId: 42, modelVersionId: 101, file: baseModelFile, destination: { useDefaultPath: false, rootPath: '/m', subfolder: '' }, downloadId: 'd1',
    })
    expect(body.file_params).toMatchObject({ id: 21, name: 'fp16-main.safetensors', type: 'Model', format: 'SafeTensor', fp: 'fp16', size: 'full' })
  })
})

describe('S8 DownloadWizard multi-file, multi-version & navigation guards', () => {
  it('File step enforces routing lock and In library disable, fanning out selected variants into multiple jobs', async () => {
    const v = {
      id: 200, name: 'v1.8 Multi', baseModel: 'Flux.1 D', existsLocally: true, model: { name: 'Flux Studio' },
      downloadedFiles: [{ fileId: 21 }],
      files: [
        baseModelFile, // id 21 already local -> disabled
        { id: 22, name: 'pruned.safetensors', type: 'Model', sizeKB: 80 * 1024, metadata: { format: 'SafeTensor', fp: 'fp16' } },
        { id: 23, name: 'bf16.safetensors', type: 'Model', sizeKB: 120 * 1024, metadata: { format: 'SafeTensor', fp: 'bf16' } },
        { id: 24, name: 'diffusion-q8.gguf', type: 'Diffusion Model', sizeKB: 400 * 1024, metadata: { format: 'GGUF', fp: 'q8_0' } },
        { id: 25, name: 'vae.safetensors', type: 'VAE' },
      ],
    }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([v] as never)

    await mountWizard()
    await openAndStart('https://civitai.com/models/42?modelVersionId=200', 'files')
    await settle(); await settle()

    // Lands directly on File step for openForVersion target files
    expect(qa('dl-file-card')).toHaveLength(4) // VAE omitted (4 weight files)
    expect(qa('dl-file-in-library')).toHaveLength(1)
    const card21 = document.body.querySelector<HTMLButtonElement>('[data-file-id="21"]')!
    const card22 = document.body.querySelector<HTMLButtonElement>('[data-file-id="22"]')!
    const card24 = document.body.querySelector<HTMLButtonElement>('[data-file-id="24"]')!
    expect(card21.disabled).toBe(true) // in-library disabled
    // Default selected remaining primary: file 22 is first remaining (id 21 already local)
    expect(card22.getAttribute('aria-pressed')).toBe('true')
    // Diffusion file 24 locked because Model group (file 22) active
    expect(card24.disabled).toBe(true)
    expect(card24.getAttribute('aria-pressed')).toBe('false')

    // Select all remaining in active group -> picks files 22 & 23
    clickId('dl-select-all-group')
    await nextTick()
    expect(card22.getAttribute('aria-pressed')).toBe('true')
    expect(document.body.querySelector('[data-file-id="23"]')!.getAttribute('aria-pressed')).toBe('true')

    clickId('dl-next') // File -> Destination
    await settle()
    expect(qa('dl-confirm-item')).toHaveLength(0)
    expect(qa('dl-target-path-item')).toHaveLength(1)
    expect(q('dl-target-preview').textContent).toContain('/models/loras/')
    expect(q('dl-target-preview').textContent).not.toContain('.safetensors')

    clickId('dl-start-downloads')
    await nextTick()
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs.map((j) => (j.body.file_params as { id: number }).id)).toEqual([22, 23])
    expect(jobs[0]!.sourceUrl).toContain('modelVersionId=200')
  })

  it('multi-version select in Review skips File step and runs one batch across versions with shared destination', async () => {
    const versions = [
      { id: 301, name: 'v3.0', baseModel: 'Flux.1 D', existsLocally: false, model: { name: 'Shared Studio' }, files: [{ id: 31, name: 'a.safetensors', type: 'Model', primary: true }] },
      { id: 302, name: 'v2.0', baseModel: 'Flux.1 D', existsLocally: false, model: { name: 'Shared Studio' }, files: [{ id: 32, name: 'b.safetensors', type: 'Model', primary: true }] },
      { id: 303, name: 'v1.0-local', baseModel: 'Flux.1 D', existsLocally: true, downloadedFiles: [{ fileId: 33 }], model: { name: 'Shared Studio' }, files: [{ id: 33, name: 'c.safetensors', type: 'Model', primary: true }] },
    ]
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue(versions as never)

    await mountWizard()
    await openAndStart('https://civitai.com/models/42')
    clickId('dl-next') // URL -> Review
    await settle()

    // Default chosen is first selectable non-local version 301
    expect(document.querySelector<HTMLInputElement>('[data-testid="dl-version-checkbox"][data-checkbox-version-id="301"]')!.checked).toBe(true)
    expect(document.querySelector<HTMLInputElement>('[data-testid="dl-version-checkbox"][data-checkbox-version-id="303"]')!.disabled).toBe(true)

    clickId('dl-select-all-versions') // selects 301 & 302 (skips local 303)
    await nextTick()
    clickId('dl-next') // Review -> Destination directly (multi-version skips File step)
    await settle()

    expect(document.querySelector('[data-testid="dl-root-select"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="dl-file-card"]')).toBeNull()

    expect(qa('dl-confirm-item')).toHaveLength(0)
    expect(qa('dl-target-path-item')).toHaveLength(1)

    clickId('dl-start-downloads')
    await nextTick()
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs.map((j) => j.body.model_version_id)).toEqual([301, 302])
    expect(runBatchDownloadJobs).toHaveBeenCalledTimes(1) // single batch for all versions!
  })

  it('detail openMultiVersions jumps straight to Destination with initialFolder pre-applied; Back shows batch items and Next skips files', async () => {
    const versions = [
      { id: 401, name: 'v2.0', baseModel: 'Flux.1 D', existsLocally: false, model: { name: 'Multi Ver' }, files: [{ id: 41, name: 'x.safetensors', type: 'Model' }, { id: 42, name: 'y.safetensors', type: 'Model' }] },
      { id: 402, name: 'v1.5', baseModel: 'Flux.1 D', existsLocally: false, model: { name: 'Multi Ver' }, files: [{ id: 43, name: 'z.safetensors', type: 'Model' }, { id: 44, name: 'w.safetensors', type: 'Model' }] },
    ]
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue(versions as never)

    await mountWizard()
    downloadWizardState.openMultiVersions(
      ['https://civitai.com/models/42?modelVersionId=401', 'https://civitai.com/models/42?modelVersionId=402'],
      'Flux.1 D/style',
      'Multi Ver',
    )
    await settle(); await settle()

    // Straight to Destination, subfolder pre-applied from initialFolder, custom folder mode on
    expect(q('dl-target-preview').textContent).toContain('Flux.1 D/style')
    expect(q('dl-use-default').getAttribute('role')).toBe('switch')
    expect(q('dl-use-default').getAttribute('aria-checked')).toBe('false')

    // Back -> Review with 2 items (batch URLs each carrying modelVersionId)
    clickId('dl-back')
    await settle()
    expect(qa('dl-review-item')).toHaveLength(2)

    // Next skips File step because multi-version batch skipFileStep flag set
    clickId('dl-next')
    await settle()
    expect(q('dl-target-preview').textContent).toContain('Flux.1 D/style')
  })

  it('ignores double-click second event (event.detail=2) on Next so steps cannot be skipped', async () => {
    const v = { id: 501, name: 'v1', baseModel: 'Flux', existsLocally: false, files: [{ id: 51, name: 'a', type: 'Model' }, { id: 52, name: 'b', type: 'Model' }] }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([v] as never)
    await mountWizard()
    await openAndStart('https://civitai.com/models/42')
    clickId('dl-next') // URL -> Review
    await settle()
    expect(qa('dl-review-item')).toHaveLength(1)

    const nextBtn = q('dl-next')
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    nextBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
    await nextTick()
    // First normal click advanced Review -> Files; detail=2 double click did NOT advance Files -> Destination
    expect(qa('dl-file-card')).toHaveLength(2)
    expect(document.querySelector('[data-testid="dl-root-select"]')).toBeNull()
  })

  it('disables Next with Already in library label when selected version is fully local', async () => {
    const v = { id: 601, name: 'v1', baseModel: 'Flux', existsLocally: true, downloadedFiles: [{ fileId: 61 }], files: [{ id: 61, name: 'have.safetensors', type: 'Model', primary: true }] }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([v] as never)
    await mountWizard()
    await openAndStart('https://civitai.com/models/42')
    clickId('dl-next')
    await settle()
    const nextBtn = q<HTMLButtonElement>('dl-next')
    expect(nextBtn.disabled).toBe(true)
    expect(nextBtn.textContent?.toLowerCase()).toContain('already in library')
  })
})
