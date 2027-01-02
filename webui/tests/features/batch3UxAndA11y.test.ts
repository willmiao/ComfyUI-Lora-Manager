import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { VueQueryPlugin, QueryClient } from '@tanstack/vue-query'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import DownloadWizard from '@/features/download/components/DownloadWizard.vue'
import RecipeImportWizard from '@/features/recipes/components/RecipeImportWizard.vue'
import { trapDialogTab } from '@/lib/dialogFocus'
import { classifyAndParseDownloadUrl } from '@/features/download/downloadWizard'
import { fetchCivitaiDownloadVersions, fetchDownloadRouting, fetchLoraRoots } from '@/api/lora'
import { analyzeImageFromUrl } from '@/features/recipes/recipeApi'
import { downloadWizardState } from '@/features/download/downloadUiState'
import { importWizardState } from '@/features/recipes/recipeImportState'
import { useUiStore } from '@/stores/ui'
import { runRecipeImportWithTasks } from '@/features/recipes/recipeImportController'
import { setI18nMessagesForTests } from '@/i18n'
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
  }
})

vi.mock('@/api/settingsExtras', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/settingsExtras')>()
  return {
    ...original,
    fetchRootList: vi.fn().mockResolvedValue(['/ckpt']),
    fetchOtherRootsBySubtype: vi.fn().mockResolvedValue({}),
  }
})

vi.mock('@/features/download/useDownloadController', () => ({
  runBatchDownloadJobs: vi.fn().mockResolvedValue(null),
}))

vi.mock('@/features/recipes/recipeApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/recipes/recipeApi')>()
  return {
    ...original,
    analyzeImageFromUrl: vi.fn(),
    analyzeLocalImagePath: vi.fn(),
    analyzeUploadedImageFile: vi.fn(),
  }
})

vi.mock('@/features/recipes/recipeImportController', () => ({
  runRecipeImportWithTasks: vi.fn().mockResolvedValue(undefined),
  retryRecipeImportJobs: vi.fn().mockResolvedValue(undefined),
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

function dispatchEsc(el: Element): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  downloadWizardState.close()
  importWizardState.close()
  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: ['/loras-a', '/loras-b'] })
  vi.mocked(fetchDownloadRouting).mockReset().mockResolvedValue({ success: true, resolved_root: '/loras-a' } as never)
  vi.mocked(fetchCivitaiDownloadVersions).mockReset().mockResolvedValue({
    library: 'loras',
    modelType: 'LORA',
    versions: [
      { id: 101, name: 'v1', baseModel: 'SDXL 1.0', existsLocally: false, files: [{ id: 11, name: 'a.safetensors', type: 'Model', primary: true, sizeKB: 100 }], model: { name: 'Demo' } },
      { id: 102, name: 'v2', baseModel: 'SDXL 1.0', existsLocally: false, files: [{ id: 12, name: 'b.safetensors', type: 'Model', primary: true, sizeKB: 100 }], model: { name: 'Demo' } },
    ],
  } as never)
  vi.mocked(analyzeImageFromUrl).mockReset()
  vi.mocked(runRecipeImportWithTasks).mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  wrappers = []
  document.body.innerHTML = ''
  downloadWizardState.close()
  importWizardState.close()
  localStorage.clear()
})

describe('Batch 3 dialog accessibility & i18n', () => {
  it('trapDialogTab skips buttons inside display:none v-show containers', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <button id="b1">One</button>
      <div style="display: none"><button id="hiddenBtn">Hidden</button></div>
      <button id="b2">Two</button>
    `
    document.body.appendChild(root)
    const b1 = root.querySelector<HTMLButtonElement>('#b1')!
    const b2 = root.querySelector<HTMLButtonElement>('#b2')!
    b2.focus()
    trapDialogTab(root, new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    // Last visible button is b2 (hiddenBtn skipped), so forward Tab wraps to b1.
    expect(document.activeElement).toBe(b1)
    root.remove()
  })

  it('DownloadWizard: FolderTree new-folder Escape closes row only; next Escape closes wizard and restores trigger focus', async () => {
    const trigger = document.createElement('button')
    trigger.dataset.testid = 'toolbar-download'
    document.body.appendChild(trigger)
    trigger.focus()

    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(DownloadWizard, { attachTo: document.body, global: { plugins: [pinia] } })
    wrappers.push(wrapper)
    downloadWizardState.openWithUrls('https://civitai.com/models/42', '', undefined, 'loras')
    await settle()
    q<HTMLButtonElement>('dl-next').click() // URLs -> Review
    await settle()
    await settle()
    q<HTMLButtonElement>('dl-next').click() // Review -> Destination
    await settle()
    await settle()

    q<HTMLButtonElement>('dl-new-folder-toggle').click()
    await settle()
    const folderInput = document.querySelector('[data-folder-tree-new-input]') as HTMLElement
    expect(folderInput).not.toBeNull()
    folderInput.focus()
    dispatchEsc(folderInput)
    await settle()
    expect(maybe('download-wizard')).not.toBeNull()
    expect(document.querySelector('[data-folder-tree-new-input]')).toBeNull()

    // Second Escape (on body) closes wizard and restores focus to trigger button.
    dispatchEsc(document.body)
    await settle()
    expect(maybe('download-wizard')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('DownloadWizard: URL and linkedFile errors localize via t() and linkedFileError clears on reselect in French', async () => {
    setI18nMessagesForTests('fr', {
      modals: {
        download: {
          errors: {
            invalidUrl: 'URL invalide',
            linkedFileNotFound: 'Fichier introuvable dans cette version',
            linkedFileNotWeightFile: 'Ce fichier non poids ne peut etre telecharge',
          },
        },
      },
    }, enCatalog as Record<string, unknown>)

    const badUrl = classifyAndParseDownloadUrl('not-a-url')
    expect(badUrl.ok).toBe(false)
    if (!badUrl.ok) expect(badUrl.error).toBe('URL invalide')

    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(DownloadWizard, { attachTo: document.body, global: { plugins: [pinia] } })
    wrappers.push(wrapper)
    downloadWizardState.openWithUrls('https://civitai.com/models/42?fileId=99999', '', undefined, 'loras')
    await settle()
    q<HTMLButtonElement>('dl-next').click()
    await settle()
    await settle()

    expect(q('dl-review-error').textContent).toContain('Fichier introuvable')
    // Clicking version card clears linked-file error without English startsWith('File ')/('Linked file').
    q<HTMLButtonElement>('dl-version-card').click()
    await settle()
    expect(maybe('dl-review-error')).toBeNull()
  })
})

describe('Batch 3 Recipe Review resource review & NSFW', () => {
  async function mountRecipeWithAnalysis(analysis: Record<string, unknown>): Promise<VueWrapper> {
    vi.mocked(analyzeImageFromUrl).mockResolvedValue(structuredClone(analysis) as never)
    const pinia = createPinia()
    setActivePinia(pinia)
    useUiStore(pinia).settings = { blur_mature_content: true, mature_blur_level: 'R' }
    const wrapper = mount(RecipeImportWizard, {
      attachTo: document.body,
      global: { plugins: [pinia, [VueQueryPlugin, { queryClient: new QueryClient() }]] },
    })
    wrappers.push(wrapper)
    importWizardState.openWithSource('https://civitai.com/images/55')
    await settle()
    const ta = q<HTMLTextAreaElement>('import-source-textarea')
    ta.value = 'https://civitai.com/images/55'
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()
    return wrapper
  }

  const sampleAnalysis = {
    image_base64: 'AAAA',
    preview_nsfw_level: 16,
    base_model: 'SDXL 1.0',
    checkpoint: { name: 'PonyXL.safetensors', inLibrary: true },
    loras: [
      { name: 'LocalLora', modelId: 1, modelVersionId: 10, inLibrary: true, strength: 0.8 },
      { name: 'MissLora', modelId: 2, modelVersionId: 20, inLibrary: false, strength: 0.6 },
    ],
    gen_params: { prompt: 'test' },
  }

  it('shows checkpoint/LoRA local status rows without lora.exclude UI controls (Classic parity)', async () => {
    await mountRecipeWithAnalysis(sampleAnalysis)
    // Review list is single-column full width (no half-empty right track for single item).
    expect(q('import-review-list').className).toContain('grid-cols-1')
    expect(q('import-review-list').className).not.toContain('sm:grid-cols-2')
    // Checkpoint is persisted in analysis but not listed in Review (Classic parity); Open source icon omitted.
    expect(maybe('import-resource-checkpoint')).toBeNull()
    expect(q('import-review-step').textContent).not.toContain('PonyXL')
    expect(q('import-review-step').querySelector('a[href^="https://civitai.com/images/"]')).toBeNull()
    expect(document.querySelectorAll('[data-testid^="import-lora-row-"] .lm-badge-library').length).toBe(1)
    // NSFW blur applied on review thumbnail.
    const thumb = q('import-review-thumb')
    expect(thumb.style.getPropertyValue('filter') || thumb.getAttribute('style') || '').toContain('blur(6px)')

    // Classic UI has no per-LoRA exclude checkboxes; status is shown with badges/labels instead.
    expect(document.querySelectorAll('[data-testid^="import-lora-include-"]').length).toBe(0)
    expect(document.body.textContent).toContain('LocalLora')
    expect(document.body.textContent).toContain('MissLora')

    q<HTMLButtonElement>('import-review-primary').click() // pure Import (no missing switch on)
    await settle()
    expect(runRecipeImportWithTasks).toHaveBeenCalledTimes(1)
    const jobs = vi.mocked(runRecipeImportWithTasks).mock.calls[0]![0]
    expect(jobs[0]!.analysis.loras![1]!.exclude).toBeFalsy()
    expect(jobs[0]!.analysis.loras![0]!.exclude).toBeFalsy()
    expect(jobs[0]!.analysis.checkpoint?.name).toBe('PonyXL.safetensors')
  })

  it('Missing step with 0 selected LoRAs allows pure import; Escape in new-folder row does not close wizard', async () => {
    await mountRecipeWithAnalysis(sampleAnalysis)
    const sw = q<HTMLButtonElement>('import-download-missing-switch')
    expect(sw.disabled).toBe(false)
    sw.click()
    await settle()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    const nextBtn = q<HTMLButtonElement>('import-review-primary')
    expect(nextBtn.disabled).toBe(false)
    nextBtn.click() // -> Missing step
    await settle()
    expect(maybe('import-missing-step')).not.toBeNull()

    // Toggle all off (all auto-checked initially -> clicking select-all unchecks all).
    q<HTMLButtonElement>('import-select-all-missing').click()
    await settle()
    const submit = q<HTMLButtonElement>('import-missing-submit')
    expect(submit.disabled).toBe(false)
    expect(submit.textContent?.trim()).toBe('Import recipe')

    // New folder row Escape does not close wizard.
    q<HTMLButtonElement>('import-lora-new-folder-toggle').click()
    await settle()
    expect(document.querySelector('[data-folder-tree-new-input]')).not.toBeNull()
    dispatchEsc(document.body)
    await settle()
    expect(maybe('import-missing-step')).not.toBeNull()
    expect(document.querySelector('[data-folder-tree-new-input]')).toBeNull()

    submit.click()
    await settle()
    expect(runRecipeImportWithTasks).toHaveBeenCalledTimes(1)
    const jobs = vi.mocked(runRecipeImportWithTasks).mock.calls[0]![0]
    expect(jobs[0]!.downloadSelectedLoras).toEqual([])
  })
})
