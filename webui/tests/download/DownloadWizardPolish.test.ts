import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import DownloadWizard from '@/features/download/components/DownloadWizard.vue'
import { downloadWizardState } from '@/features/download/downloadUiState'
import { insertPastedUrls, parseDownloadBatchUrls } from '@/features/download/downloadWizard'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

const api = vi.hoisted(() => ({
  fetchLoraRoots: vi.fn(),
  fetchCivitaiDownloadVersions: vi.fn(),
  fetchCivitaiVersionsWithSource: vi.fn(),
  fetchCivitaiVersionById: vi.fn(),
  fetchModelSourceFiles: vi.fn(),
  fetchDownloadRouting: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/features/download/useDownloadController', () => ({
  runBatchDownloadJobs: vi.fn().mockResolvedValue(null),
}))

const VERSIONS = [
  {
    id: 101, name: 'v1', baseModel: 'FLUX.1 D',
    files: [{ id: 1, name: 'a.safetensors', type: 'Model', sizeKB: 100, primary: true }],
  },
  {
    id: 202, name: 'v2', baseModel: 'FLUX.1 D',
    files: [
      { id: 21, name: 'm.safetensors', type: 'Model', sizeKB: 100, primary: true },
      { id: 22, name: 'd.safetensors', type: 'Diffusion Model', sizeKB: 100 },
    ],
  },
]

let wrappers: VueWrapper[] = []

function makePasteEvent(text: string): Event {
  const ev = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(ev, 'clipboardData', { value: { getData: () => text } })
  return ev
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  document.body.innerHTML = ''
  downloadWizardState.open = false
  downloadWizardState.autoAdvance = ''
  downloadWizardState.initialUrls = ''
  api.fetchLoraRoots.mockReset().mockResolvedValue({ roots: ['/models/loras'] })
  api.fetchCivitaiVersionsWithSource.mockReset().mockResolvedValue(VERSIONS)
  api.fetchCivitaiDownloadVersions.mockReset().mockImplementation(async (modelId: string) => ({
    library: 'loras',
    versions: await api.fetchCivitaiVersionsWithSource(modelId, undefined),
  }))
  api.fetchDownloadRouting.mockReset().mockResolvedValue({ success: true, root_kind: 'lora', resolved_root: '/models/loras' })
})

afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  document.body.innerHTML = ''
})

describe('DownloadWizard focus, paste and autoAdvance polish', () => {
  it('auto-focuses the URL textarea on fresh mount when opened via singleton', async () => {
    downloadWizardState.open = true
    downloadWizardState.initialUrls = ''
    setActivePinia(createPinia())
    const w = mount(DownloadWizard, { attachTo: document.body })
    wrappers.push(w)
    await flushPromises()
    await nextTick()
    await flushPromises()
    const ta = document.body.querySelector<HTMLTextAreaElement>('[data-testid="dl-url-textarea"]')!
    expect(document.activeElement).toBe(ta)
  })

  it('normalizes pasted URLs one per line and moves caret to a fresh line for consecutive pastes', async () => {
    downloadWizardState.open = true
    setActivePinia(createPinia())
    const w = mount(DownloadWizard, { attachTo: document.body })
    wrappers.push(w)
    await flushPromises()
    const ta = document.body.querySelector<HTMLTextAreaElement>('[data-testid="dl-url-textarea"]')!

    ta.dispatchEvent(makePasteEvent('https://civitai.com/models/111'))
    await nextTick()
    expect(ta.value).toBe('https://civitai.com/models/111\n')
    expect(ta.selectionStart).toBe(ta.value.length)
    expect(ta.selectionEnd).toBe(ta.value.length)

    ta.dispatchEvent(makePasteEvent('  https://civitai.com/models/222\nhttps://civitai.com/models/333  '))
    await nextTick()
    expect(ta.value).toBe('https://civitai.com/models/111\nhttps://civitai.com/models/222\nhttps://civitai.com/models/333\n')
    expect(ta.selectionStart).toBe(ta.value.length)
    const parsed = parseDownloadBatchUrls(ta.value)
    expect(parsed.items).toHaveLength(3)
    expect(parsed.errors).toHaveLength(0)
  })

  it('insertPastedUrls pure helper keeps mid-text separation and ignores whitespace-only paste', () => {
    const r1 = insertPastedUrls('first', 5, 5, 'second')
    expect(r1.value).toBe('first\nsecond\n')
    expect(r1.caret).toBe(r1.value.length)
    const r2 = insertPastedUrls('a\nb', 2, 2, '   \n ')
    expect(r2.value).toBe('a\nb')
  })

  it('openForVersion autoAdvance review auto-advances on FRESH mount without manual click', async () => {
    downloadWizardState.openForVersion('https://civitai.com/models/667004?modelVersionId=202', '', 'review')
    setActivePinia(createPinia())
    const w = mount(DownloadWizard, { attachTo: document.body })
    wrappers.push(w)
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    expect(document.body.querySelectorAll('[data-testid="dl-version-card"]').length).toBe(2)
    expect(document.body.querySelector('[data-testid="dl-url-textarea"]')).toBeNull()
  })

  it('openForVersion autoAdvance files with multi-file version lands directly on File step', async () => {
    downloadWizardState.openForVersion('https://civitai.com/models/667004?modelVersionId=202', '', 'files')
    setActivePinia(createPinia())
    const w = mount(DownloadWizard, { attachTo: document.body })
    wrappers.push(w)
    await flushPromises()
    await new Promise((r) => setTimeout(r, 30))
    await flushPromises()
    expect(document.body.querySelectorAll('[data-testid="dl-file-card"]').length).toBe(2)
  })
})
