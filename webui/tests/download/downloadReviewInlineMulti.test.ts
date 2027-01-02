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

describe('DownloadWizard Review inline multi-select', () => {
  it('row click and checkbox click share multi-select semantics and allow zero selected', async () => {
    const v101 = { ...baseVersion, id: 101, existsLocally: false }
    const v102 = {
      ...baseVersion,
      id: 102,
      name: 'v2.0',
      existsLocally: false,
      files: [{ id: 21, name: 'v2.safetensors', type: 'Model', sizeKB: 2048, primary: true }],
    }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([v101, v102] as never)
    await mountOpenWizard('https://civitai.com/models/42')
    clickId('dl-next')
    await settle()

    expect(maybe('dl-step-files')).toBeNull()
    expect(q('dl-step-destination')).toBeTruthy()
    const cb101 = () => document.querySelector<HTMLInputElement>('input[data-checkbox-version-id="101"]')!
    const cb102 = () => document.querySelector<HTMLInputElement>('input[data-checkbox-version-id="102"]')!
    const card101 = () => bySelector<HTMLElement>('[data-testid="dl-version-card"][data-version-id="101"]')
    const card102 = () => bySelector<HTMLElement>('[data-testid="dl-version-card"][data-version-id="102"]')

    expect(cb101().checked).toBe(true)
    expect(cb102().checked).toBe(false)

    card102().click()
    await nextTick()
    expect(cb101().checked).toBe(true)
    expect(cb102().checked).toBe(true)

    cb102().click()
    await nextTick()
    expect(cb101().checked).toBe(true)
    expect(cb102().checked).toBe(false)

    card101().click()
    await nextTick()
    expect(cb101().checked).toBe(false)
    expect(maybe('dl-select-version-hint')).not.toBeNull()
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)

    cb101().click()
    await nextTick()
    expect(cb101().checked).toBe(true)
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)
  })

  it('fans out per-version custom file selections across versions and preserves them across version toggle', async () => {
    const a = {
      ...baseVersion,
      id: 101,
      name: 'vA',
      existsLocally: false,
      files: [
        { id: 11, name: 'a-fp16.safetensors', type: 'Model', sizeKB: 2048, primary: true },
        { id: 12, name: 'a-fp8.safetensors', type: 'Model', sizeKB: 1024 },
      ],
    }
    const b = {
      ...baseVersion,
      id: 102,
      name: 'vB',
      existsLocally: false,
      files: [
        { id: 21, name: 'b-bf16.safetensors', type: 'Model', sizeKB: 4096, primary: true },
        { id: 22, name: 'b-fp8.safetensors', type: 'Model', sizeKB: 1024 },
      ],
    }
    vi.mocked(fetchCivitaiVersionsWithSource).mockResolvedValue([a, b] as never)
    await mountOpenWizard('https://civitai.com/models/42')
    clickId('dl-next')
    await settle()

    bySelector<HTMLElement>('[data-testid="dl-version-card"][data-version-id="102"]').click()
    await nextTick()
    bySelector<HTMLButtonElement>('[data-version-files-toggle="101"]').click()
    bySelector<HTMLButtonElement>('[data-version-files-toggle="102"]').click()
    await nextTick()

    bySelector<HTMLElement>('[data-file-id="11"]').click()
    await nextTick()
    expect(maybe('dl-version-files-empty-hint')).not.toBeNull()
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)

    bySelector<HTMLElement>('[data-file-id="12"]').click()
    await nextTick()
    expect(maybe('dl-version-files-empty-hint')).toBeNull()
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)

    bySelector<HTMLElement>('[data-file-id="22"]').click()
    await nextTick()
    expect(q('dl-footer-summary').textContent).toContain('3 files')

    bySelector<HTMLElement>('[data-testid="dl-version-card"][data-version-id="101"]').click()
    await nextTick()
    bySelector<HTMLElement>('[data-testid="dl-version-card"][data-version-id="101"]').click()
    await nextTick()
    expect(bySelector('[data-file-id="11"]').getAttribute('data-selected')).toBe('false')
    expect(bySelector('[data-file-id="12"]').getAttribute('data-selected')).toBe('true')
    expect(bySelector('[data-file-id="21"]').getAttribute('data-selected')).toBe('true')
    expect(bySelector('[data-file-id="22"]').getAttribute('data-selected')).toBe('true')

    clickId('dl-next')
    await settle()
    expect(maybe('dl-step-files')).toBeNull()
    expect(q('dl-root-select')).toBeTruthy()
    clickId('dl-start-downloads')
    await nextTick()

    const jobs = vi.mocked(runBatchDownloadJobs).mock.calls[0]![0]
    expect(jobs.map((j) => (j.body.file_params as { id: number }).id)).toEqual([12, 21, 22])
  })

  // NEXT_TEST
})
