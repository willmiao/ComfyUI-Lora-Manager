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
    createModelFolder: vi.fn(),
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

function maybe(testId: string): HTMLElement | null {
  return document.body.querySelector(`[data-testid="${testId}"]`)
}

function bySelector<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.body.querySelector<T>(selector)
  if (!el) throw new Error(`Missing ${selector}`)
  return el
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function clickId(testId: string): void {
  q<HTMLButtonElement>(testId).click()
}

async function mountOpenWizard(initialUrls: string): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(DownloadWizard, { attachTo: document.body, global: { plugins: [pinia] } })
  wrappers.push(wrapper)
  downloadWizardState.initialUrls = initialUrls
  downloadWizardState.initialFolder = ''
  downloadWizardState.open = true
  await settle()
  return wrapper
}

const baseVersion = {
  id: 101,
  name: 'v1.0',
  baseModel: 'SDXL 1.0',
  type: 'LORA',
  existsLocally: false,
  files: [{ id: 11, name: 'main.safetensors', type: 'Model', sizeKB: 1024, primary: true }],
  model: { name: 'Test LoRA' },
}

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  downloadWizardState.open = false
  downloadWizardState.autoAdvance = ''
  downloadWizardState.skipFileStep = false
  downloadWizardState.initialUrls = ''
  downloadWizardState.initialFolder = ''
  batchSummaryState.open = false
  batchSummaryState.running = false

  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: ['/diskA/loras', '/diskB/loras'] })
  vi.mocked(fetchDownloadRouting).mockReset().mockResolvedValue({ success: true, root_kind: 'lora', resolved_root: '/diskA/loras' })
  vi.mocked(fetchCivitaiVersionsWithSource).mockReset().mockResolvedValue([baseVersion] as never)
  vi.mocked(fetchCivitaiDownloadVersions).mockReset().mockImplementation(async (modelId) => ({
    library: 'loras',
    versions: await vi.mocked(fetchCivitaiVersionsWithSource)(modelId, undefined),
  }))
  vi.mocked(fetchCivitaiVersionById).mockReset().mockResolvedValue({})
  vi.mocked(fetchModelSourceFiles).mockReset().mockResolvedValue([])
  vi.mocked(fetchUnifiedFolderNodes).mockReset().mockResolvedValue([
    { name: 'characters', path: 'characters', children: [] },
    { name: 'styles', path: 'styles', children: [] },
  ] as never)
  vi.mocked(resolveFolderOnDisk).mockReset().mockResolvedValue({ success: true, candidates: [] })
  vi.mocked(runBatchDownloadJobs).mockReset().mockResolvedValue(null)
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  document.body.innerHTML = ''
  downloadWizardState.open = false
  localStorage.clear()
})

describe('b1 DownloadWizard P1 fixes', () => {
  it('keeps Files step and cards visible with hint + disabled Next when last checked file is unchecked, and recovers', async () => {
    const multiFile = {
      ...baseVersion,
      id: 200,
      files: [
        { id: 21, name: 'first.safetensors', type: 'Model', sizeKB: 1000, primary: true },
        { id: 22, name: 'second.safetensors', type: 'Model', sizeKB: 2000 },
      ],
    }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([multiFile] as never)

    await mountOpenWizard('https://civitai.com/models/42?modelVersionId=200')
    clickId('dl-next') // URLs -> Review
    await settle()
    clickId('dl-next') // Review -> Files
    await settle()

    expect(qAll('dl-file-card')).toHaveLength(2)
    expect(maybe('dl-files-empty-hint')).toBeNull()

    bySelector<HTMLButtonElement>('[data-file-id="21"]').click()
    await nextTick()

    // Cards and step remain visible; Next disabled with inline hint.
    expect(qAll('dl-file-card')).toHaveLength(2)
    expect(maybe('dl-step-files')).not.toBeNull()
    expect(q('dl-files-empty-hint').textContent).toContain('Select at least one file')
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)
    expect(qAll('dl-target-path-item')).toHaveLength(0)

    // Back then Next recovers into Files step (not stuck on Review).
    clickId('dl-back')
    await settle()
    expect(maybe('dl-review-item')).not.toBeNull()
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)
    clickId('dl-next')
    await settle()
    expect(qAll('dl-file-card')).toHaveLength(2)
    expect(q('dl-files-empty-hint')).toBeTruthy()

    // Clicking the already-selected version card on Review also reseeds default selection when empty.
    clickId('dl-back')
    await settle()
    bySelector<HTMLButtonElement>('[data-version-id="200"]').click()
    await nextTick()
    clickId('dl-next')
    await settle()
    expect(bySelector<HTMLButtonElement>('[data-file-id="21"]').getAttribute('aria-pressed')).toBe('true')
    expect(maybe('dl-files-empty-hint')).toBeNull()
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)
  })

  it('blocks On-site card selection and refuses checkbox toggle for On-site versions', async () => {
    const onsite = { ...baseVersion, id: 202, usageControl: 'DownloadOnSiteOnly' }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([onsite, baseVersion] as never)

    await mountOpenWizard('https://civitai.com/models/42')
    clickId('dl-next')
    await settle()

    const card202 = bySelector<HTMLButtonElement>('[data-version-id="202"]')
    const cb202 = document.querySelector<HTMLInputElement>('[data-testid="dl-version-checkbox"][data-checkbox-version-id="202"]')!
    expect(card202.disabled).toBe(true)
    expect(cb202.disabled).toBe(true)

    // Force dispatch change on disabled checkbox to verify handler also guards.
    cb202.checked = true
    cb202.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(card202.getAttribute('aria-pressed')).toBe('false')

    bySelector<HTMLButtonElement>('[data-version-id="101"]').click()
    await nextTick()
    expect(bySelector('[data-version-id="101"]').getAttribute('aria-pressed')).toBe('true')
  })

  it('disables Generation-Only versions and shows the reason inline during Review', async () => {
    const generationOnly = { ...baseVersion, id: 203, usageControl: 'Generation' }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([baseVersion, generationOnly] as never)

    await mountOpenWizard('https://civitai.com/models/42')
    clickId('dl-next')
    await settle()

    const card203 = bySelector<HTMLButtonElement>('[data-version-id="203"]')
    expect(card203.disabled).toBe(true)
    expect(qAll('dl-version-onsite-reason').some((el) => el.textContent?.includes('Generation on Civitai only'))).toBe(true)
    expect(maybe('dl-badge-onsite')).not.toBeNull()
    expect(bySelector('[data-version-id="101"]').getAttribute('aria-pressed')).toBe('true')
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)
  })

  it('does not auto-select On-site direct version download URL and lets user pick another enriched version', async () => {
    const onsite = { ...baseVersion, id: 777, usageControl: 'DownloadOnSiteOnly' }
    vi.mocked(fetchCivitaiVersionById).mockResolvedValue({ ...onsite, modelId: 42 } as never)
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([onsite, baseVersion] as never)

    await mountOpenWizard('https://civitai.com/api/download/models/777')
    clickId('dl-next')
    await settle()

    expect(bySelector('[data-version-id="777"]').getAttribute('aria-pressed')).toBe('false')
    expect(bySelector('[data-version-id="101"]').getAttribute('aria-pressed')).toBe('false')
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)
    expect(maybe('dl-select-version-hint')).not.toBeNull()

    bySelector<HTMLButtonElement>('[data-version-id="101"]').click()
    await nextTick()
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)
    clickId('dl-next')
    await settle()
    clickId('dl-start-downloads')
    await nextTick()
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.body.model_version_id).toBe(101)
  })

  it('supports multi-select external files, fans out one job per file, and blocks empty selection', async () => {
    vi.mocked(fetchModelSourceFiles).mockResolvedValue([
      { filename: 'a.safetensors', size: 100 },
      { filename: 'b.safetensors', size: 200 },
      { filename: 'sub/c.safetensors', size: 300 },
    ])

    await mountOpenWizard('https://huggingface.co/owner/repo')
    clickId('dl-next')
    await settle()
    clickId('dl-next') // Review -> Files
    await settle()

    expect(bySelector('[data-file="a.safetensors"]').getAttribute('aria-pressed')).toBe('true')
    bySelector<HTMLButtonElement>('[data-file="sub/c.safetensors"]').click()
    await nextTick()
    bySelector<HTMLButtonElement>('[data-file="b.safetensors"]').click()
    await nextTick()
    expect(q('dl-files-selected-count').textContent).toContain('3')

    // Uncheck all -> external step stays with hint and disabled Next.
    bySelector<HTMLButtonElement>('[data-file="a.safetensors"]').click()
    bySelector<HTMLButtonElement>('[data-file="b.safetensors"]').click()
    bySelector<HTMLButtonElement>('[data-file="sub/c.safetensors"]').click()
    await nextTick()
    expect(qAll('dl-file-card')).toHaveLength(3)
    expect(q('dl-files-empty-hint').textContent).toContain('Select at least one file')
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)

    // Re-check c and b in reverse order -> deterministic repo order [b, c].
    bySelector<HTMLButtonElement>('[data-file="sub/c.safetensors"]').click()
    bySelector<HTMLButtonElement>('[data-file="b.safetensors"]').click()
    await nextTick()
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)
    clickId('dl-next') // Files -> Destination
    await settle()
    clickId('dl-start-downloads')
    await nextTick()

    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs).toHaveLength(2)
    expect(jobs.map((j) => j.body)).toEqual([
      expect.objectContaining({ platform: 'huggingface', repo: 'owner/repo', filename: 'b.safetensors' }),
      expect.objectContaining({ platform: 'huggingface', repo: 'owner/repo', filename: 'sub/c.safetensors' }),
    ])
  })

  it('supports OpenModelDB URLs and bare HF owner/repo shorthand end-to-end through source downloads', async () => {
    vi.mocked(fetchModelSourceFiles).mockResolvedValue([
      { filename: '4x-UltraSharp.pth', size: 100 },
      { filename: '4x-UltraSharp.safetensors', size: 200 },
    ])

    await mountOpenWizard('https://openmodeldb.info/models/4x-UltraSharp')
    clickId('dl-next')
    await settle()
    expect(fetchModelSourceFiles).toHaveBeenCalledWith('openmodeldb', '4x-UltraSharp', '')
    clickId('dl-next') // -> Files
    await settle()
    bySelector<HTMLButtonElement>('[data-file="4x-UltraSharp.safetensors"]').click()
    await nextTick()
    clickId('dl-next') // -> Destination
    await settle()
    clickId('dl-start-downloads')
    await nextTick()

    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs.map((j) => j.body)).toEqual([
      expect.objectContaining({ platform: 'openmodeldb', repo: '4x-UltraSharp', filename: '4x-UltraSharp.pth' }),
      expect.objectContaining({ platform: 'openmodeldb', repo: '4x-UltraSharp', filename: '4x-UltraSharp.safetensors' }),
    ])
    expect(jobs.every((j) => j.endpoint === 'source')).toBe(true)
  })

  it('supports bare HF owner/repo shorthand in wizard batch', async () => {
    vi.mocked(fetchModelSourceFiles).mockResolvedValue([{ filename: 'w.safetensors', size: 10 }])
    await mountOpenWizard('my-org/cool-lora')
    clickId('dl-next')
    await settle()
    expect(fetchModelSourceFiles).toHaveBeenCalledWith('huggingface', 'my-org/cool-lora', '')
    expect(maybe('dl-review-error')).toBeNull()
  })

  it('resolves tree folder across model roots, prefers current root non-symlink, and guards races', async () => {
    await mountOpenWizard('https://civitai.com/models/42')
    clickId('dl-next') // URLs -> Review
    await settle()
    clickId('dl-next') // Review -> Destination
    await settle()
    expect(qAll('dl-tree-folder')).toHaveLength(2)

    // Only non-symlink candidate is on /diskB/loras -> switch root and keep subfolder.
    vi.mocked(resolveFolderOnDisk).mockResolvedValueOnce({
      success: true,
      candidates: [
        { folder_path: '/diskA/loras/characters', root: '/diskA/loras', is_symlink: true },
        { folder_path: '/diskB/loras/characters', root: '/diskB/loras', is_symlink: false },
      ],
    })
    bySelector<HTMLButtonElement>('[data-testid="dl-tree-folder"][data-rel="characters"]').click()
    await settle()
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/diskB/loras')
    expect(bySelector<HTMLElement>('[data-testid="dl-tree-folder"][data-rel="characters"]').getAttribute('aria-pressed')).toBe('true')
    expect(q('dl-target-preview').textContent).toContain('/diskB/loras/characters/')
    expect(q('dl-target-preview').textContent).not.toContain('main.safetensors')

    // Current root (/diskB/loras) candidate preferred over first candidate on /diskA/loras.
    vi.mocked(resolveFolderOnDisk).mockResolvedValueOnce({
      success: true,
      candidates: [
        { folder_path: '/diskA/loras/styles', root: '/diskA/loras', is_symlink: false },
        { folder_path: '/diskB/loras/styles', root: '/diskB/loras', is_symlink: false },
      ],
    })
    bySelector<HTMLButtonElement>('[data-testid="dl-tree-folder"][data-rel="styles"]').click()
    await settle()
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/diskB/loras')
    expect(bySelector<HTMLElement>('[data-testid="dl-tree-folder"][data-rel="styles"]').getAttribute('aria-pressed')).toBe('true')

    // Rapid clicks: stale slower first response must not overwrite newer second response.
    type ResolveResult = Awaited<ReturnType<typeof resolveFolderOnDisk>>
    let resolveFirst!: (value: ResolveResult) => void
    let resolveSecond!: (value: ResolveResult) => void
    vi.mocked(resolveFolderOnDisk)
      .mockImplementationOnce(() => new Promise<ResolveResult>((res) => { resolveFirst = res }))
      .mockImplementationOnce(() => new Promise<ResolveResult>((res) => { resolveSecond = res }))
    bySelector<HTMLButtonElement>('[data-testid="dl-tree-folder"][data-rel="characters"]').click()
    bySelector<HTMLButtonElement>('[data-testid="dl-tree-folder"][data-rel="styles"]').click()
    resolveSecond({
      success: true,
      candidates: [{ folder_path: '/diskA/loras/styles', root: '/diskA/loras', is_symlink: false }],
    })
    await settle()
    resolveFirst({
      success: true,
      candidates: [{ folder_path: '/diskB/loras/characters', root: '/diskB/loras', is_symlink: false }],
    })
    await settle()
    expect(q<HTMLSelectElement>('dl-root-select').value).toBe('/diskA/loras')
    expect(bySelector<HTMLElement>('[data-testid="dl-tree-folder"][data-rel="styles"]').getAttribute('aria-pressed')).toBe('true')

    // Verify final job body uses resolved root + relative subfolder (not stale default root).
    clickId('dl-start-downloads')
    await nextTick()
    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs[0]!.body).toMatchObject({ model_root: '/diskA/loras', relative_path: 'styles', use_default_paths: false })

    // Reopen and test silent API failure fallback.
    downloadWizardState.open = true
    await settle()
    await settle()
    clickId('dl-next')
    await settle()
    clickId('dl-next')
    await settle()
    vi.mocked(resolveFolderOnDisk).mockRejectedValueOnce(new Error('network down'))
    bySelector<HTMLButtonElement>('[data-testid="dl-tree-folder"][data-rel="characters"]').click()
    await settle()
    expect(bySelector<HTMLElement>('[data-testid="dl-tree-folder"][data-rel="characters"]').getAttribute('aria-pressed')).toBe('true')
  })

  it('styles review-step skipped-line error box in danger red with wrapping text', async () => {
    await mountOpenWizard('https://civitai.com/models/42\nhttps://unknown.example/bad')
    clickId('dl-next')
    await settle()

    const box = q('dl-review-url-errors')
    expect(box.className).toContain('border-danger/40')
    expect(box.className).toContain('bg-danger/10')
    expect(box.className).toContain('text-danger')
    expect(box.className).not.toContain('amber')
    const lines = box.querySelectorAll('p')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines[1]!.className).not.toContain('truncate')
    expect(lines[1]!.className).toContain('break-words')
  })
})
