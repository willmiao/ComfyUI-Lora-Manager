import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { VueQueryPlugin, QueryClient } from '@tanstack/vue-query'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import RecipeImportWizard from '@/features/recipes/components/RecipeImportWizard.vue'
import { analyzeImageFromUrl, analyzeUploadedImageFile } from '@/features/recipes/recipeApi'
import { prepareLorasForSave } from '@/features/recipes/recipeFormat'
import { runRecipeImportWithTasks } from '@/features/recipes/recipeImportController'
import { importWizardState } from '@/features/recipes/recipeImportState'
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
let origCreateObjectURL: typeof URL.createObjectURL | undefined
let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined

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

function setInput(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function firstTitleInput(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('input[data-testid^="import-title-input-"]')!
}

function firstIncludeSwitch(): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>('button[data-testid^="import-include-switch-"]')!
}

async function pickAndAnalyze(files: File[]): Promise<void> {
  const input = q<HTMLInputElement>('import-upload-input')
  Object.defineProperty(input, 'files', { value: files, configurable: true })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  q<HTMLButtonElement>('import-source-next').click()
  await settle()
  await settle()
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  importWizardState.open = false
  importWizardState.initialSourceText = ''
  origCreateObjectURL = URL.createObjectURL
  origRevokeObjectURL = URL.revokeObjectURL
  URL.createObjectURL = vi.fn(() => 'blob:mock-upload-thumb')
  URL.revokeObjectURL = vi.fn()
  vi.mocked(analyzeImageFromUrl).mockReset()
  vi.mocked(analyzeUploadedImageFile).mockReset()
  vi.mocked(runRecipeImportWithTasks).mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  wrappers = []
  document.body.innerHTML = ''
  importWizardState.close()
  URL.createObjectURL = origCreateObjectURL as typeof URL.createObjectURL
  URL.revokeObjectURL = origRevokeObjectURL as typeof URL.revokeObjectURL
  vi.restoreAllMocks()
})

describe('Recipe import Review alignment with Classic & Download wizard', () => {
  it('upload candidate renders local blob thumbnail, revokes on unmount, and names from prompt snippet', async () => {
    vi.mocked(analyzeUploadedImageFile).mockResolvedValue({
      base_model: 'Anima',
      gen_params: { prompt: 'cinematic portrait of a woman in neon light with extra trailing words here' },
      loras: [{ name: 'L1', inLibrary: true, strength: 1 }],
      extension: '.jpg',
    } as never)
    const file = new File(['png'], '2026-12-27-153237-amanatsuV1-631333504189565-0001.png', { type: 'image/png' })
    const wrapper = await mountWizard()
    await pickAndAnalyze([file])

    expect(document.querySelector('[data-testid="import-review-thumb"]')?.getAttribute('src')).toBe('blob:mock-upload-thumb')
    expect(URL.createObjectURL).toHaveBeenCalledWith(file)
    const titleInput = firstTitleInput()
    expect(titleInput.value).toBe('cinematic portrait of a woman in neon light with extra')

    const sw = firstIncludeSwitch()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(sw.parentElement?.textContent || '').not.toContain('Include')
    expect(sw.getAttribute('title')).toBe('Include')
    expect(document.querySelector(`label[for="${titleInput.id}"]`)?.textContent).toBe('Recipe Name')

    wrapper.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-upload-thumb')
  })

  it('LoRA rows show status badges without exclude checkboxes; in-library badge and count label match Classic', async () => {
    vi.mocked(analyzeUploadedImageFile).mockResolvedValue({
      base_model: 'Anima',
      gen_params: { prompt: 'status check prompt' },
      loras: [
        { name: 'LocalLora', inLibrary: true, localPath: '/models/loras/local.safetensors', strength: 0.8 },
        { name: 'MissLora', inLibrary: false, strength: 0.6 },
        { name: 'GoneLora', inLibrary: false, isDeleted: true, strength: 1 },
      ],
    } as never)
    await mountWizard()
    await pickAndAnalyze([new File(['a'], 'status.png', { type: 'image/png' })])

    expect(document.querySelectorAll('[data-testid^="import-lora-include-"]').length).toBe(0)
    const badges = document.querySelectorAll('[data-testid^="import-lora-row-"] .lm-badge-library')
    expect(badges.length).toBe(1)
    expect(badges[0]!.textContent?.trim()).toBe('In Library')
    expect(badges[0]!.getAttribute('title')).toBe('/models/loras/local.safetensors')
    expect(q('import-review-step').textContent).toContain('(1/3 in library)')
    expect(q('import-review-step').textContent).toContain('0.8')

    const prepared = prepareLorasForSave([
      { name: 'LocalLora', inLibrary: true },
      { name: 'GoneLora', isDeleted: true },
    ])
    expect(prepared[0]!.exclude).toBe(false)
    expect(prepared[1]!.exclude).toBe(true)
  })

  it('Duplicate candidates stay enabled by default and expand matching library recipes on demand', async () => {
    vi.mocked(analyzeImageFromUrl).mockResolvedValue({
      base_model: 'SDXL',
      gen_params: { prompt: 'dup prompt' },
      loras: [{ name: 'L1', inLibrary: true }],
      matching_recipes: [
        { id: 'rec-existing-1', title: 'Existing Recipe A', file_url: '/preview-a.webp', modified: 1735000000, lora_count: 2 },
      ],
    } as never)
    await mountWizard()
    setInput(q<HTMLTextAreaElement>('import-source-textarea'), 'https://civitai.com/images/901')
    await nextTick()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    expect(q('import-review-card').getAttribute('data-enabled')).toBe('true')
    const dupToggle = document.querySelector<HTMLButtonElement>('button[data-testid^="import-duplicate-toggle-"]')!
    expect(dupToggle.getAttribute('aria-expanded')).toBe('false')
    expect(dupToggle.getAttribute('title')).toBe('These recipes contain the same LoRAs with identical weights.')

    dupToggle.click()
    await settle()
    expect(dupToggle.getAttribute('aria-expanded')).toBe('true')
    const items = document.querySelectorAll<HTMLAnchorElement>('a[data-testid^="import-duplicate-item-"]')
    expect(items.length).toBe(1)
    expect(items[0]!.textContent).toContain('Existing Recipe A')
    expect(items[0]!.getAttribute('href')).toContain('model=rec-existing-1')

    // Import proceeds normally without toggling Include back on (Classic parity).
    q<HTMLButtonElement>('import-review-primary').click()
    await settle()
    expect(runRecipeImportWithTasks).toHaveBeenCalledTimes(1)
    expect(vi.mocked(runRecipeImportWithTasks).mock.calls[0]![0]).toHaveLength(1)
  })

  it('partial analysis failures are surfaced on Review when other images succeed', async () => {
    vi.mocked(analyzeUploadedImageFile).mockImplementation(async (file: File) => {
      if (file.name === 'bad.png') return { error: 'No metadata found in this image', loras: [] } as never
      return { base_model: 'SDXL', gen_params: { prompt: 'ok image' }, loras: [] } as never
    })
    await mountWizard()
    await pickAndAnalyze([
      new File(['a'], 'good.png', { type: 'image/png' }),
      new File(['b'], 'bad.png', { type: 'image/png' }),
    ])

    expect(q('import-review-step')).not.toBeNull()
    expect(document.querySelectorAll('[data-testid="import-review-card"]').length).toBe(1)
    const errBox = q('import-review-errors')
    expect(errBox.textContent).toContain('bad.png')
    expect(errBox.textContent).toContain('No metadata found in this image')
    expect(document.querySelectorAll('[data-testid="import-source-error"]').length).toBe(0)
  })

  it('Back to Source then Next preserves edited title and Include state; Step 2 has no tag editor', async () => {
    vi.mocked(analyzeImageFromUrl).mockResolvedValue({
      base_model: 'SDXL',
      gen_params: { prompt: 'initial prompt name' },
      loras: [],
    } as never)
    await mountWizard()
    setInput(q<HTMLInputElement>('import-shared-tags-input'), 'BatchTag, keepME')
    setInput(q<HTMLTextAreaElement>('import-source-textarea'), 'https://civitai.com/images/902')
    await nextTick()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    expect(document.querySelectorAll('[data-testid^="import-tag-input-"], [data-testid^="import-tag-add-"], [data-testid^="import-tag-remove-"]').length).toBe(0)
    expect(q('import-review-card').textContent).not.toContain('BatchTag')

    setInput(firstTitleInput(), 'Edited Recipe Name')
    firstIncludeSwitch().click()
    await settle()

    expect(firstIncludeSwitch().getAttribute('aria-checked')).toBe('false')
    q<HTMLButtonElement>('import-review-back').click()
    await settle()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    expect(firstTitleInput().value).toBe('Edited Recipe Name')
    expect(firstIncludeSwitch().getAttribute('aria-checked')).toBe('false')

    firstIncludeSwitch().click()
    await settle()
    q<HTMLButtonElement>('import-review-primary').click()
    await settle()
    expect(runRecipeImportWithTasks).toHaveBeenCalledTimes(1)
    expect(vi.mocked(runRecipeImportWithTasks).mock.calls[0]![0][0]!.tags).toEqual(['BatchTag', 'keepME'])
  })

  it('embedded recipe tags on cards are read-only and merge with Step 1 shared tags on submit', async () => {
    vi.mocked(analyzeImageFromUrl).mockResolvedValue({
      base_model: 'SDXL',
      tags: ['EmbeddedTag'],
      gen_params: { prompt: 'tag prompt' },
      loras: [],
    } as never)
    await mountWizard()
    setInput(q<HTMLInputElement>('import-shared-tags-input'), 'SharedTag, keepME')
    setInput(q<HTMLTextAreaElement>('import-source-textarea'), 'https://civitai.com/images/903')
    await nextTick()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    expect(q('import-review-card').textContent).toContain('EmbeddedTag')
    expect(document.querySelectorAll('button[data-testid^="import-tag-remove-"]').length).toBe(0)

    q<HTMLButtonElement>('import-review-primary').click()
    await settle()
    expect(runRecipeImportWithTasks).toHaveBeenCalledTimes(1)
    const jobs = vi.mocked(runRecipeImportWithTasks).mock.calls[0]![0]
    expect(jobs[0]!.tags).toEqual(['EmbeddedTag', 'SharedTag', 'keepME'])
  })

  it('cards with zero LoRAs omit 0/0, dash, and prompt preview panel in compact single column', async () => {
    vi.mocked(analyzeUploadedImageFile).mockResolvedValue({
      base_model: '',
      loras: [],
      gen_params: { prompt: 'solo prompt text for identifying this zero-lora image' },
    } as never)
    await mountWizard()
    await pickAndAnalyze([new File(['a'], 'Krea2_turbo_00103_.png', { type: 'image/png' })])

    const card = q('import-review-card')
    expect(card.textContent).not.toContain('0/0')
    expect(card.textContent).not.toContain('—')
    expect(document.querySelector('[data-testid^="import-prompt-preview-"]')).toBeNull()
    expect(card.querySelector('.grid')?.className || '').not.toContain('md:grid-cols-')
  })

  it('empty title shows no premature error; clicking primary validates and blocks import until fixed', async () => {
    vi.mocked(analyzeImageFromUrl).mockResolvedValue({
      base_model: 'SDXL',
      gen_params: { prompt: 'name me' },
      loras: [],
    } as never)
    await mountWizard()
    setInput(q<HTMLTextAreaElement>('import-source-textarea'), 'https://civitai.com/images/904')
    await nextTick()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    setInput(firstTitleInput(), '   ')
    await nextTick()
    expect(document.querySelectorAll('[data-testid^="import-title-error-"]').length).toBe(0)
    const primary = q<HTMLButtonElement>('import-review-primary')
    expect(primary.disabled).toBe(false)
    primary.click()
    await settle()
    expect(document.querySelectorAll('[data-testid^="import-title-error-"]').length).toBe(1)
    expect(runRecipeImportWithTasks).not.toHaveBeenCalled()

    setInput(firstTitleInput(), 'Valid Name')
    await nextTick()
    expect(document.querySelectorAll('[data-testid^="import-title-error-"]').length).toBe(0)
  })

  it('unresolvable missing LoRAs are disabled on Step 3 and excluded from download counts and jobs', async () => {
    vi.mocked(analyzeImageFromUrl).mockResolvedValue({
      base_model: 'SDXL',
      gen_params: { prompt: 'missing loras' },
      loras: [
        { name: 'GoodMissing', inLibrary: false, modelId: 10, modelVersionId: 20, strength: 1 },
        { name: 'HashOnlyMissing', inLibrary: false, hash: 'abc123hash', strength: 1 },
      ],
    } as never)
    await mountWizard()
    setInput(q<HTMLTextAreaElement>('import-source-textarea'), 'https://civitai.com/images/905')
    await nextTick()
    q<HTMLButtonElement>('import-source-next').click()
    await settle()
    await settle()

    const dlSwitch = q<HTMLButtonElement>('import-download-missing-switch')
    expect(dlSwitch.disabled).toBe(false)
    expect(dlSwitch.parentElement?.textContent).toContain('(1)')
    dlSwitch.click()
    await settle()
    q<HTMLButtonElement>('import-review-primary').click()
    await settle()
    await settle()

    expect(q('import-missing-step')).not.toBeNull()
    const boxes = Array.from(q('import-missing-list').querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
    expect(boxes.length).toBe(2)
    expect(boxes[0]!.disabled).toBe(false)
    expect(boxes[0]!.checked).toBe(true)
    expect(boxes[1]!.disabled).toBe(true)
    expect(boxes[1]!.checked).toBe(false)
    expect(q('import-missing-list').textContent).toContain('Unresolvable Hash')
    expect(q('import-missing-step').textContent).toContain('1 selected to download')

    await settle()
    q<HTMLButtonElement>('import-missing-submit').click()
    await settle()
    expect(runRecipeImportWithTasks).toHaveBeenCalledTimes(1)
    const jobs = vi.mocked(runRecipeImportWithTasks).mock.calls[0]![0]
    expect(jobs[0]!.downloadSelectedLoras.length).toBe(1)
    expect(jobs[0]!.downloadSelectedLoras[0]!.name).toBe('GoodMissing')
  })
})
