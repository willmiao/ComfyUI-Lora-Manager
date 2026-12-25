import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import RecipeDetailDialog from '@/features/recipes/components/RecipeDetailDialog.vue'
import * as recipesApi from '@/api/recipes'
import { updateLoraCode } from '@/api/workflow'
import { useUiStore } from '@/stores/ui'
import { makeDetail, makeItem, q, qAll, setupRecipesI18n } from './helpers'

vi.mock('@/api/recipes', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchRecipes: vi.fn(),
  fetchTopTags: vi.fn(),
  fetchBaseModels: vi.fn(),
  fetchFolders: vi.fn(),
  scanRecipes: vi.fn(),
  updateRecipe: vi.fn(),
  deleteRecipe: vi.fn(),
  undoDelete: vi.fn(),
  bulkDeleteRecipes: vi.fn(),
  fetchRecipe: vi.fn(),
  recordRecipeOpened: vi.fn(),
  fetchRecipeSyntax: vi.fn(),
  sendRecipeWorkflow: vi.fn(),
  shareRecipe: vi.fn(),
  analyzeRecipeImageFile: vi.fn(),
  analyzeRecipeImageUrl: vi.fn(),
  analyzeLocalRecipeImage: vi.fn(),
  saveRecipe: vi.fn(),
}))

vi.mock('@/api/workflow', () => ({
  updateLoraCode: vi.fn().mockResolvedValue({ success: true }),
}))

const mockUpdateRecipe = vi.mocked(recipesApi.updateRecipe)
const mockDeleteRecipe = vi.mocked(recipesApi.deleteRecipe)
const mockUndoDelete = vi.mocked(recipesApi.undoDelete)
const mockFetchRecipe = vi.mocked(recipesApi.fetchRecipe)
const mockFetchSyntax = vi.mocked(recipesApi.fetchRecipeSyntax)
const mockSendWorkflow = vi.mocked(recipesApi.sendRecipeWorkflow)

let pinia: Pinia
let wrappers: VueWrapper[] = []

async function mountDialog(overrides: Record<string, unknown> = {}) {
  const item = makeItem('r1', overrides)
  mockFetchRecipe.mockResolvedValue(
    makeDetail('r1', { ...item, ...overrides } as never),
  )
  const wrapper = mount(RecipeDetailDialog, {
    props: { item },
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setupRecipesI18n()
  pinia = createPinia()
  setActivePinia(pinia)
  useUiStore().setSettings({ blur_mature_content: true, standalone_mode: false })
  wrappers = []

  mockUpdateRecipe.mockReset().mockResolvedValue({ success: true })
  mockDeleteRecipe.mockReset().mockResolvedValue({ success: true, batch_id: 'batch-99' })
  mockUndoDelete.mockReset().mockResolvedValue({ success: true })
  mockFetchRecipe.mockReset().mockImplementation(async (id: string) => makeDetail(id))
  mockFetchSyntax.mockReset().mockResolvedValue('<lora:Alpha:0.8> <lora:Beta:0.6>')
  mockSendWorkflow.mockReset().mockResolvedValue({ success: true, sent: true })
  vi.mocked(updateLoraCode).mockReset().mockResolvedValue({ success: true })
  vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
})

afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  document.body.innerHTML = ''
})

describe('RecipeDetailDialog', () => {
  it('renders prompt, negative prompt, generation params and resources with statuses', async () => {
    const wrapper = await mountDialog()

    expect((q<HTMLTextAreaElement>('[data-testid="positive-prompt"]').element).value).toContain('cinematic lighting')
    expect((q<HTMLTextAreaElement>('[data-testid="negative-prompt"]').element).value).toBe('blurry, lowres')
    expect(q('[data-testid="param-seed"]').text()).toContain('123456')
    expect(q('[data-testid="param-steps"]').text()).toContain('28')
    expect(q('[data-testid="param-sampler"]').text()).toContain('euler_ancestral')
    expect(qAll('[data-testid="detail-lora-row"]')).toHaveLength(3)
    expect(q('[data-testid="missing-lora-banner"]').text()).toContain('1 of 3')
    expect(qAll('[data-testid="lora-status-badge"]')[0].text()).toBe('In Library')
    expect(qAll('[data-testid="lora-status-badge"]')[2].text()).toBe('Not in Library')
    expect(q<HTMLAnchorElement>('[data-testid="lora-civitai-link"]').attributes('href')).toBe(
      'https://civitai.com/model-versions/4242',
    )
    expect(wrapper.emitted()).toBeTruthy()
  })

  it('saves edited positive prompt with full merged gen_params preserving steps, seed and extras', async () => {
    await mountDialog()

    await q<HTMLTextAreaElement>('[data-testid="positive-prompt"]').setValue('brand new prompt')
    await q('[data-testid="save-positive"]').trigger('click')
    await flushPromises()

    expect(mockUpdateRecipe).toHaveBeenCalledTimes(1)
    const [id, body] = mockUpdateRecipe.mock.calls[0]
    expect(id).toBe('r1')
    expect(body.gen_params).toMatchObject({
      prompt: 'brand new prompt',
      negative_prompt: 'blurry, lowres',
      steps: 28,
      cfg_scale: 7,
      seed: 123456,
      sampler: 'euler_ancestral',
      size: '1024x1024',
      clip_skip: 2,
    })
  })

  it('saves edited negative prompt with full gen_params too', async () => {
    await mountDialog()

    await q<HTMLTextAreaElement>('[data-testid="negative-prompt"]').setValue('new negative')
    await q('[data-testid="save-negative"]').trigger('click')
    await flushPromises()

    const body = mockUpdateRecipe.mock.calls[0][1]
    expect(body.gen_params?.negative_prompt).toBe('new negative')
    expect(body.gen_params?.prompt).toContain('cinematic lighting')
    expect(body.gen_params?.steps).toBe(28)
  })

  it('adds and removes tags by saving full tag array', async () => {
    await mountDialog()

    await q<HTMLInputElement>('[data-testid="detail-tag-input"]').setValue('cinematic')
    await q('[data-testid="detail-tag-input"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(mockUpdateRecipe).toHaveBeenLastCalledWith('r1', {
      tags: ['anime', 'style', 'cinematic'],
    })

    const removeButtons = qAll<HTMLButtonElement>('[data-testid="tag-remove-btn"]')
    await removeButtons[0].trigger('click')
    await flushPromises()

    expect(mockUpdateRecipe).toHaveBeenLastCalledWith('r1', {
      tags: ['style', 'cinematic'],
    })
  })

  it('emits prev/next from buttons and arrow keys, ignoring arrows inside inputs', async () => {
    const wrapper = await mountDialog()

    await q('[data-testid="detail-next"]').trigger('click')
    await q('[data-testid="detail-prev"]').trigger('click')
    expect(wrapper.emitted('next')).toHaveLength(1)
    expect(wrapper.emitted('prev')).toHaveLength(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(wrapper.emitted('next')).toHaveLength(2)

    await q<HTMLInputElement>('[data-testid="detail-title-input"]').trigger('keydown', {
      key: 'ArrowLeft',
      bubbles: true,
    })
    expect(wrapper.emitted('prev')).toHaveLength(1)
  })

  it('copies syntax, and copies prompt with Strip lora toggle removing <lora:...> tags', async () => {
    await mountDialog()

    await q('[data-testid="copy-syntax-btn"]').trigger('click')
    await flushPromises()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('<lora:Alpha:0.8> <lora:Beta:0.6>')

    await q<HTMLInputElement>('[data-testid="strip-lora-toggle"]').setValue(true)
    await q('[data-testid="copy-positive"]').trigger('click')
    await flushPromises()
    const lastCall = vi.mocked(navigator.clipboard.writeText).mock.calls.at(-1)?.[0]
    expect(lastCall).toBe('cinematic lighting, portrait')
    expect(lastCall).not.toContain('<lora:')

    await q<HTMLInputElement>('[data-testid="strip-lora-toggle"]').setValue(false)
    await q('[data-testid="copy-positive"]').trigger('click')
    await flushPromises()
    expect(vi.mocked(navigator.clipboard.writeText).mock.calls.at(-1)?.[0]).toContain('<lora:Alpha:0.8>')
  })

  it('sends syntax in append mode and replace mode with shift click', async () => {
    await mountDialog()

    await q('[data-testid="send-recipe-btn"]').trigger('click')
    await flushPromises()
    expect(updateLoraCode).toHaveBeenLastCalledWith({
      lora_code: '<lora:Alpha:0.8> <lora:Beta:0.6>',
      mode: 'append',
    })

    await q('[data-testid="send-recipe-btn"]').trigger('click', { shiftKey: true })
    await flushPromises()
    expect(updateLoraCode).toHaveBeenLastCalledWith({
      lora_code: '<lora:Alpha:0.8> <lora:Beta:0.6>',
      mode: 'replace',
    })
  })

  it('only shows Send workflow when has_workflow and calls workflow endpoint on click', async () => {
    const first = await mountDialog({ has_workflow: false })
    expect(document.querySelector('[data-testid="send-workflow-btn"]')).toBeNull()
    first.unmount()

    await mountDialog({ has_workflow: true })
    await q('[data-testid="send-workflow-btn"]').trigger('click')
    await flushPromises()
    expect(mockSendWorkflow).toHaveBeenCalledWith('r1')
  })

  it('requires delete confirmation (Cancel aborts, Confirm deletes) and supports Undo', async () => {
    await mountDialog()

    await q('[data-testid="delete-btn"]').trigger('click')
    expect(document.querySelector('[data-testid="delete-confirm-box"]')).not.toBeNull()

    await q('[data-testid="delete-cancel"]').trigger('click')
    expect(mockDeleteRecipe).not.toHaveBeenCalled()

    await q('[data-testid="delete-btn"]').trigger('click')
    await q('[data-testid="delete-confirm"]').trigger('click')
    await flushPromises()

    expect(mockDeleteRecipe).toHaveBeenCalledTimes(1)
    expect(mockDeleteRecipe).toHaveBeenCalledWith('r1')
    expect(document.querySelector('[data-testid="undo-banner"]')).not.toBeNull()

    await q('[data-testid="undo-delete"]').trigger('click')
    await flushPromises()
    expect(mockUndoDelete).toHaveBeenCalledWith('batch-99')
    expect(document.querySelector('[data-testid="undo-banner"]')).toBeNull()
  })

  it('closes on Esc with stopPropagation so outer listeners are unaffected', async () => {
    const wrapper = await mountDialog()
    const outerListener = vi.fn()
    document.addEventListener('keydown', outerListener)
    window.addEventListener('keydown', outerListener)

    const dialogEl = document.querySelector('[data-testid="recipe-detail-dialog"]')!
    dialogEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(outerListener).not.toHaveBeenCalled()
    document.removeEventListener('keydown', outerListener)
    window.removeEventListener('keydown', outerListener)
  })
})
