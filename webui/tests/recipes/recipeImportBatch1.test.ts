import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { VueQueryPlugin, QueryClient } from '@tanstack/vue-query'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import RecipeImportWizard from '@/features/recipes/components/RecipeImportWizard.vue'
import { saveRecipeFromImport } from '@/features/recipes/recipeApi'
import { buildSaveMetadata } from '@/features/recipes/recipeFormat'
import {
  resolveRecipeSaveExtension,
  runRecipeImportBatch,
} from '@/features/recipes/recipeImportRunner'
import { analyzeImageFromUrl, analyzeUploadedImageFile } from '@/features/recipes/recipeApi'
import { importWizardState, importSummaryState } from '@/features/recipes/recipeImportState'
import { runRecipeImportWithTasks } from '@/features/recipes/recipeImportController'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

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

vi.mock('@/api/lora', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...original,
    fetchLoraRoots: vi.fn().mockResolvedValue({ roots: ['/models/loras'] }),
    fetchUnifiedFolderNodes: vi.fn().mockResolvedValue([]),
  }
})

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

let wrappers: VueWrapper[] = []

async function mountWizard(): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(RecipeImportWizard, {
    attachTo: document.body,
    global: {
      plugins: [pinia, [VueQueryPlugin, { queryClient: new QueryClient() }]],
    },
  })
  wrappers.push(wrapper)
  importWizardState.openWithSource('')
  await settle()
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

const baseMessages = {
  taskTitle: 'Import',
  summaryActionLabel: 'Summary',
  cancellingText: 'Cancelling…',
  saveFailedText: 'Save failed',
}

function fakeTaskStore() {
  return {
    upsert: vi.fn(),
    patch: vi.fn(),
    registerCancelHandler: vi.fn(),
    unregisterCancelHandler: vi.fn(),
    registerActionHandler: vi.fn(),
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  importWizardState.open = false
  importWizardState.initialSourceText = ''
  importSummaryState.close()
  vi.mocked(analyzeImageFromUrl).mockReset()
  vi.mocked(analyzeUploadedImageFile).mockReset()
  vi.mocked(runRecipeImportWithTasks).mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  wrappers = []
  document.body.innerHTML = ''
  importWizardState.close()
  vi.restoreAllMocks()
})

describe('Recipe Import Batch 1 fixes', () => {
  it('R0: passes uploaded File to saveRecipe (no image_base64 from analysis needed) and form appends image field', async () => {
    const file = new File(['binary-png-bytes'], 'pic.png', { type: 'image/png' })
    const saveRecipe = vi.fn().mockResolvedValue('recipe-new')
    await runRecipeImportBatch(
      [{
        candidateKey: 'u1',
        sourceType: 'upload',
        source: 'pic.png',
        uploadFile: file,
        title: 'Uploaded Pic',
        tags: [],
        analysis: { extension: '.png', loras: [], gen_params: { prompt: 'hi' } },
        downloadSelectedLoras: [],
        loraRoot: '',
        loraRelativePath: '',
      }],
      {
        taskStore: fakeTaskStore(),
        saveRecipe,
        runDownloadJobs: vi.fn(),
        onSummaryReady: vi.fn(),
        onBatchSaved: vi.fn(),
        messages: baseMessages,
      },
    )
    expect(saveRecipe).toHaveBeenCalledTimes(1)
    const params = saveRecipe.mock.calls[0]![0]
    expect(params.imageFile).toBe(file)
    expect(params.imageBase64).toBeUndefined()

    const postSpy = vi.spyOn(http, 'postForm').mockResolvedValue({ success: true, recipe_id: 'rid-1' })
    const id = await saveRecipeFromImport({
      name: params.name,
      tags: params.tags,
      metadata: params.metadata,
      imageFile: params.imageFile,
      imageBase64: params.imageBase64,
      extension: params.extension,
    })
    expect(id).toBe('rid-1')
    const form = postSpy.mock.calls[0]![1] as FormData
    expect(form.get('image')).toBe(file)
    expect(form.get('image_base64')).toBeNull()

    // URL/base64 path still uses image_base64 and not image.
    await saveRecipeFromImport({ name: 'u', tags: [], metadata: {}, imageBase64: 'QUJD', extension: '.jpg' })
    const form2 = postSpy.mock.calls[1]![1] as FormData
    expect(form2.get('image_base64')).toBe('QUJD')
    expect(form2.get('image')).toBeNull()
  })

  it('R1: buildSaveMetadata strips image_base64/error/matching_recipes while preserving persisted fields', () => {
    const meta = buildSaveMetadata(
      {
        image_base64: 'HUGE_BASE64_BLOB',
        error: 'should never persist',
        matching_recipes: ['old-id'],
        base_model: 'SDXL 1.0',
        gen_params: { prompt: '1girl', steps: 28, custom_junk: 'drop' },
        raw_metadata: { steps: 28 },
        checkpoint: { name: 'PonyDiffusion', modelId: 1 },
        diagnostics: { channel: 'url' },
        preview_nsfw_level: 4,
        workflow: { nodes: [] },
      },
      [{ name: 'L1' } as never],
      'https://civitai.com/images/55',
    )
    expect(meta.image_base64).toBeUndefined()
    expect(meta.error).toBeUndefined()
    expect(meta.matching_recipes).toBeUndefined()
    expect(meta.base_model).toBe('SDXL 1.0')
    expect(meta.source_path).toBe('https://civitai.com/images/55')
    expect(meta.preview_nsfw_level).toBe(4)
    expect((meta.checkpoint as { name?: string }).name).toBe('PonyDiffusion')
    expect((meta.gen_params as Record<string, unknown>).steps).toBe(28)
    expect((meta.gen_params as Record<string, unknown>).custom_junk).toBeUndefined()
  })

  it('R3: resolveRecipeSaveExtension prefers analysis.extension for video page URLs and runner passes it through', async () => {
    expect(resolveRecipeSaveExtension({ extension: '.mp4' }, 'https://civitai.com/images/123')).toBe('.mp4')
    expect(resolveRecipeSaveExtension({ extension: '.webm' }, 'https://civitai.com/images/123')).toBe('.webm')
    expect(resolveRecipeSaveExtension({ extension: 'webp' }, 'https://civitai.com/images/123')).toBe('.webp')
    expect(resolveRecipeSaveExtension({ extension: '.exe' }, 'https://cdn.example.com/a.mp4')).toBe('.mp4')

    const saveRecipe = vi.fn().mockResolvedValue('vid-1')
    await runRecipeImportBatch(
      [{
        candidateKey: 'v1',
        sourceType: 'url',
        source: 'https://civitai.com/images/123',
        title: 'Video Recipe',
        tags: [],
        analysis: { extension: '.mp4', is_video: true, image_base64: 'AAAA' },
        downloadSelectedLoras: [],
        loraRoot: '',
        loraRelativePath: '',
      }],
      {
        taskStore: fakeTaskStore(),
        saveRecipe,
        runDownloadJobs: vi.fn(),
        onSummaryReady: vi.fn(),
        onBatchSaved: vi.fn(),
        messages: baseMessages,
      },
    )
    expect(saveRecipe.mock.calls[0]![0].extension).toBe('.mp4')
  })

  it('R1 component: upload and URL analyses carrying analysis.error never become review candidates', async () => {
    const badFile = new File(['x'], 'plain.png', { type: 'image/png' })
    vi.mocked(analyzeUploadedImageFile).mockResolvedValue({
      error: 'No metadata found in this image',
      loras: [],
    } as never)

    await mountWizard()
    const input = q<HTMLInputElement>('import-upload-input')
    Object.defineProperty(input, 'files', { value: [badFile], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    expect(qAll('import-source-error').length).toBeGreaterThan(0)
    expect(document.body.textContent).toContain('No metadata found in this image')
    expect(document.querySelector('[data-testid="import-review-step"]')).toBeNull()

    // URL analysis returning HTTP-200 error payload is rejected the same way.
    q<HTMLButtonElement>('import-wizard-close').click()
    importWizardState.openWithSource('https://civitai.com/images/222')
    await mountWizard()
    setTextarea(q<HTMLTextAreaElement>('import-source-textarea'), 'https://civitai.com/images/222')
    vi.mocked(analyzeImageFromUrl).mockResolvedValue({
      error: 'This image does not contain recipe metadata',
      loras: [],
    } as never)
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()
    expect(document.querySelector('[data-testid="import-review-step"]')).toBeNull()
    expect(document.body.textContent).toContain('This image does not contain recipe metadata')
  })

  it('R3 component: video analysis renders a <video> preview instead of broken <img>', async () => {
    vi.mocked(analyzeImageFromUrl).mockResolvedValue({
      is_video: true,
      extension: '.mp4',
      image_base64: 'AAAA',
      base_model: 'Wan 2.1',
      gen_params: { prompt: 'motion' },
      loras: [],
    } as never)
    importWizardState.openWithSource('https://civitai.com/images/777')
    await mountWizard()
    const ta = q<HTMLTextAreaElement>('import-source-textarea')
    ta.value = 'https://civitai.com/images/777'
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    expect(document.querySelector('[data-testid="import-review-step"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="import-review-card"] video')).not.toBeNull()
    expect(document.querySelector('[data-testid="import-review-card"] img')).toBeNull()

    q<HTMLButtonElement>('import-review-primary').click()
    await settle()
    expect(runRecipeImportWithTasks).toHaveBeenCalledTimes(1)
    const jobs = vi.mocked(runRecipeImportWithTasks).mock.calls[0]![0]
    expect(jobs[0]!.analysis.extension).toBe('.mp4')
  })

  it('auto-appends newline on URL paste for consecutive batch pastes like DownloadWizard', async () => {
    await mountWizard()
    const ta = q<HTMLTextAreaElement>('import-source-textarea')
    ta.focus()

    const paste1 = makePasteEvent('https://civitai.com/images/111')
    ta.dispatchEvent(paste1)
    await settle()
    expect(paste1.defaultPrevented).toBe(true)
    expect(ta.value).toBe('https://civitai.com/images/111\n')
    expect(ta.selectionStart).toBe(ta.value.length)
    expect(ta.selectionEnd).toBe(ta.value.length)

    const paste2 = makePasteEvent('  https://civitai.com/images/222\nhttps://civitai.com/images/333  ')
    ta.dispatchEvent(paste2)
    await settle()
    expect(paste2.defaultPrevented).toBe(true)
    expect(ta.value).toBe(
      'https://civitai.com/images/111\nhttps://civitai.com/images/222\nhttps://civitai.com/images/333\n',
    )
    expect(ta.selectionStart).toBe(ta.value.length)

    // Existing line without trailing newline (e.g. from folder pick) is separated cleanly.
    setTextarea(ta, '/data/images/a.png')
    ta.setSelectionRange(ta.value.length, ta.value.length)
    ta.dispatchEvent(makePasteEvent('https://civitai.com/images/444'))
    await settle()
    expect(ta.value).toBe('/data/images/a.png\nhttps://civitai.com/images/444\n')

    // Non-URL text (local path with spaces) falls through to default paste so spaces are preserved.
    ta.setSelectionRange(ta.value.length, ta.value.length)
    const pathPaste = makePasteEvent('C:\\my pics\\img 1.png')
    ta.dispatchEvent(pathPaste)
    expect(pathPaste.defaultPrevented).toBe(false)
  })

  it('Missing step Use default path switch previews raw lora template and passes flag into import jobs', async () => {
    localStorage.clear()
    vi.mocked(analyzeImageFromUrl).mockResolvedValue({
      image_base64: 'AAAA',
      base_model: 'SDXL 1.0',
      gen_params: { prompt: 'test' },
      loras: [{ name: 'MissLora', modelId: 2, modelVersionId: 20, inLibrary: false, strength: 0.6 }],
    } as never)
    await mountWizard()
    useUiStore().settings = {
      default_lora_root: '/models/loras',
      download_path_templates: { lora: '{base_model}/{author}' },
    }
    setTextarea(q<HTMLTextAreaElement>('import-source-textarea'), 'https://civitai.com/images/888')
    await nextTick()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    q<HTMLButtonElement>('import-download-missing-switch').click()
    await settle()
    q<HTMLButtonElement>('import-review-primary').click()
    await settle()

    expect(q('import-missing-step')).not.toBeNull()
    await settle()
    expect(q<HTMLSelectElement>('import-lora-root-select').value).toBe('/models/loras')
    const toggle = q<HTMLButtonElement>('import-use-default-path')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(q('import-location-preview').textContent?.trim()).toBe('/models/loras')

    toggle.click()
    await nextTick()
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(q('import-lora-folder-browser').style.display).toBe('none')
    expect(q('import-location-preview').textContent?.trim()).toBe('/models/loras/{base_model}/{author}')
    expect(localStorage.getItem('lora_manager_use_default_path_loras')).toBe('true')

    q<HTMLButtonElement>('import-missing-submit').click()
    await settle()
    expect(runRecipeImportWithTasks).toHaveBeenCalledTimes(1)
    const jobs = vi.mocked(runRecipeImportWithTasks).mock.calls[0]![0]
    expect(jobs[0]).toMatchObject({ loraRoot: '/models/loras', loraUseDefaultPath: true })
    localStorage.clear()
  })
})

function makePasteEvent(text: string): Event {
  const ev = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(ev, 'clipboardData', { value: { getData: () => text } })
  return ev
}

function setTextarea(el: HTMLTextAreaElement, value: string): void {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
