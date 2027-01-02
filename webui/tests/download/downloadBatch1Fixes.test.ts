import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import DownloadWizard from '@/features/download/components/DownloadWizard.vue'
import {
  fetchCivitaiDownloadVersions,
  fetchCivitaiVersionById,
  fetchDownloadRouting,
  fetchLoraRoots,
  startCivitaiDownload,
} from '@/api/lora'
import { fetchRootList } from '@/api/settingsExtras'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { batchSummaryState, downloadWizardState } from '@/features/download/downloadUiState'
import { classifyAndParseDownloadUrl } from '@/features/download/downloadWizard'
import { appQueryClient } from '@/app/queryClient'
import { useToastStore } from '@/stores/toasts'
import { modelListPrefixKey } from '@/api/queryKeys'
import { setI18nMessagesForTests, t } from '@/i18n'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...original,
    fetchCivitaiDownloadVersions: vi.fn(),
    fetchCivitaiVersionById: vi.fn(),
    fetchDownloadRouting: vi.fn(),
    fetchLoraRoots: vi.fn(),
    fetchModelSourceFiles: vi.fn().mockResolvedValue([]),
    fetchUnifiedFolderNodes: vi.fn().mockResolvedValue([]),
    resolveFolderOnDisk: vi.fn().mockResolvedValue({ success: true, candidates: [] }),
    startCivitaiDownload: vi.fn(),
    startExternalSourceDownload: vi.fn(),
    cancelDownloadById: vi.fn().mockResolvedValue({ success: true }),
    fetchDownloadProgressSnapshot: vi.fn().mockResolvedValue(null),
  }
})

vi.mock('@/api/settingsExtras', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/settingsExtras')>()
  return {
    ...original,
    fetchRootList: vi.fn(),
    fetchOtherRootsBySubtype: vi.fn().mockResolvedValue({}),
  }
})

vi.mock('@/features/download/downloadRunner', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/download/downloadRunner')>()
  return {
    ...original,
    defaultOpenDownloadProgress: vi.fn(() => () => {}),
  }
})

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

function setTextarea(el: HTMLTextAreaElement, value: string): void {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

async function mountAndFetchUrl(url: string): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(DownloadWizard, { attachTo: document.body, global: { plugins: [pinia] } })
  wrappers.push(wrapper)
  downloadWizardState.openWithUrls(url, '', undefined, 'loras')
  await settle()
  setTextarea(q<HTMLTextAreaElement>('dl-url-textarea'), url)
  q<HTMLButtonElement>('dl-next').click()
  await settle()
  await settle()
  return wrapper
}

const v101 = {
  id: 101,
  name: 'v1.0',
  baseModel: 'SDXL 1.0',
  modelType: 'LORA',
  existsLocally: false,
  files: [{ id: 11, name: 'm.safetensors', type: 'Model', sizeKB: 100, primary: true }],
  model: { name: 'Demo LoRA', type: 'LORA' },
}

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  downloadWizardState.close()
  batchSummaryState.open = false
  batchSummaryState.running = false
  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: ['/r1', '/r2'] })
  vi.mocked(fetchRootList).mockReset().mockResolvedValue(['/ckpt'])
  vi.mocked(fetchDownloadRouting).mockReset().mockResolvedValue({ success: true, resolved_root: '' } as never)
  vi.mocked(fetchCivitaiDownloadVersions).mockReset().mockResolvedValue({
    library: 'loras',
    modelType: 'LORA',
    versions: [v101],
  } as never)
  vi.mocked(fetchCivitaiVersionById).mockReset()
  vi.mocked(startCivitaiDownload).mockReset().mockResolvedValue({ success: true })
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  wrappers = []
  document.body.innerHTML = ''
  downloadWizardState.close()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('Download Batch 1 correctness fixes', () => {
  it('D2: Start is disabled and cannot launch jobs while routing/root resolution is still loading', async () => {
    let releaseRouting!: (v: unknown) => void
    vi.mocked(fetchDownloadRouting).mockImplementation(
      () => new Promise((resolve) => { releaseRouting = resolve }) as never,
    )
    await mountAndFetchUrl('https://civitai.com/models/42')
    q<HTMLButtonElement>('dl-next').click() // -> Destination
    await nextTick()
    await nextTick()

    const startBtn = q<HTMLButtonElement>('dl-start-downloads')
    expect(startBtn.disabled).toBe(true)
    // Force click handler dispatch directly to verify guard also holds inside startDownloads.
    startBtn.click()
    await settle()
    expect(batchSummaryState.running).toBe(false)

    releaseRouting({ success: true, resolved_root: '' })
    await settle()
    await settle()
    expect(startBtn.disabled).toBe(false)
  })

  it('D7: non-numeric modelVersionId is rejected at URL parse step', () => {
    expect(classifyAndParseDownloadUrl('https://civitai.com/models/42?modelVersionId=abc').ok).toBe(false)
    expect(classifyAndParseDownloadUrl('https://civitaiarchive.com/models/42?modelVersionId=').ok).toBe(false)
    expect(classifyAndParseDownloadUrl('https://civitai.com/models/42?modelVersionId=101').ok).toBe(true)
  })

  it('D7: missing explicit modelVersionId does not silently download another version; user can explicitly pick one', async () => {
    await mountAndFetchUrl('https://civitai.com/models/42?modelVersionId=999')

    // Nothing auto-selected; hint explains requested version unavailable; Next blocked.
    expect(document.querySelector('[data-testid="dl-version-checkbox"]:checked')).toBeNull()
    expect(q('dl-select-version-hint').textContent).toBe(
      "Requested version isn't available. Select another version below to continue.",
    )
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)

    // User explicitly chooses version 101 from the list -> becomes downloadable.
    q<HTMLButtonElement>('dl-version-card').click()
    await settle()
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(false)
  })

  it('D9: /api/download/models/<vid> merges enriched local-library state instead of dropping it', async () => {
    vi.mocked(fetchCivitaiVersionById).mockResolvedValue({
      id: 777,
      modelId: 42,
      name: 'v3',
      baseModel: 'SDXL 1.0',
      files: [{ id: 11, name: 'm.safetensors', type: 'Model', sizeKB: 100, primary: true }],
      model: { name: 'Demo LoRA', type: 'LORA' },
    } as never)
    vi.mocked(fetchCivitaiDownloadVersions).mockResolvedValue({
      library: 'loras',
      modelType: 'LORA',
      versions: [{ ...v101, id: 777, name: 'v3', existsLocally: true, downloadedFiles: [{ fileId: 11 }] }],
    } as never)

    await mountAndFetchUrl('https://civitai.com/api/download/models/777')
    // Merged version carries existsLocally=true -> model-version selection is recognized as in library.
    expect(q<HTMLButtonElement>('dl-next').disabled).toBe(true)
    expect(q('dl-next').textContent).toContain('Already in Library')
  })

  it('D6: runBatchDownloadJobs while running emits busy toast instead of returning silently', async () => {
    batchSummaryState.running = true
    const toast = useToastStore()
    const infoSpy = vi.spyOn(toast, 'info')
    const result = await runBatchDownloadJobs([
      { key: 'j1', label: 'J1', endpoint: 'civitai', body: { model_version_id: 1 } },
    ])
    expect(result).toBeNull()
    expect(infoSpy).toHaveBeenCalledTimes(1)
    expect(infoSpy.mock.calls[0]![0]).toBe(t('webui.download.batchAlreadyRunning', {}))
  })

  it('D1: fully successful batch invalidates model list queries and bumps completedTick (no failure modal needed)', async () => {
    batchSummaryState.open = false
    const beforeTick = batchSummaryState.completedTick
    const invSpy = vi.spyOn(appQueryClient, 'invalidateQueries').mockResolvedValue(undefined as never)
    const summary = await runBatchDownloadJobs([
      { key: 'j1', label: 'J1', endpoint: 'civitai', body: { model_version_id: 101 } },
    ])
    expect(summary?.succeeded).toBe(1)
    expect(summary?.failed).toBe(0)
    expect(batchSummaryState.open).toBe(false)
    expect(batchSummaryState.completedTick).toBeGreaterThan(beforeTick)
    const invalidatedKeys = invSpy.mock.calls.map((c) =>
      JSON.stringify((c[0] as { queryKey?: unknown } | undefined)?.queryKey),
    )
    expect(invalidatedKeys).toContain(JSON.stringify(modelListPrefixKey('loras')))
    expect(invalidatedKeys).toContain(JSON.stringify(modelListPrefixKey('checkpoints')))
  })
})
