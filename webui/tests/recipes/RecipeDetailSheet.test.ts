import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { nextTick } from 'vue'
import RecipeDetailSheet from '@/features/recipes/components/RecipeDetailSheet.vue'
import { http } from '@/api/http'
import type { RecipeDetail } from '@/features/recipes/recipeTypes'
import { resetI18n } from '../components/fixtures'

const apiMocks = vi.hoisted(() => ({
  fetchRecipeDetail: vi.fn(),
  updateRecipe: vi.fn().mockResolvedValue(undefined),
  recordRecipeOpen: vi.fn().mockResolvedValue(undefined),
  openModelFileLocation: vi.fn().mockResolvedValue({ success: true, mode: 'explorer' }),
  saveAppSettings: vi.fn().mockResolvedValue({ success: true }),
  fetchWorkflowRegistry: vi.fn(),
  injectPromptTextToNodes: vi.fn(),
  sendWidgetValueToNodes: vi.fn(),
}))

vi.mock('@/features/recipes/recipeApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/recipes/recipeApi')>()),
  fetchRecipeDetail: (...args: unknown[]) => apiMocks.fetchRecipeDetail(...args),
  updateRecipe: (...args: unknown[]) => apiMocks.updateRecipe(...args),
  recordRecipeOpen: (...args: unknown[]) => apiMocks.recordRecipeOpen(...args),
}))

vi.mock('@/api/workflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workflow')>()),
  fetchWorkflowRegistry: (...args: unknown[]) => apiMocks.fetchWorkflowRegistry(...args),
  injectPromptTextToNodes: (...args: unknown[]) => apiMocks.injectPromptTextToNodes(...args),
  sendWidgetValueToNodes: (...args: unknown[]) => apiMocks.sendWidgetValueToNodes(...args),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  openModelFileLocation: (...args: unknown[]) => apiMocks.openModelFileLocation(...args),
  saveAppSettings: (...args: unknown[]) => apiMocks.saveAppSettings(...args),
  fetchBaseModels: vi.fn().mockResolvedValue([{ name: 'Illustrious' }, { name: 'Pony' }]),
}))

function makeRecipe(overrides: Partial<RecipeDetail> = {}): RecipeDetail {
  return {
    id: '7c3b89ce-536c-43a6-b948-eedb59fc39f6',
    title: 'Test Recipe Title',
    file_path: '/home/miao/models/recipes/7c3b89ce.webp',
    recipe_json_path: '/home/miao/models/recipes/meta/7c3b89ce.json',
    file_url: '/api/lm/previews?path=test',
    base_model: 'Illustrious',
    tags: ['anime', 'flat'],
    favorite: false,
    preview_nsfw_level: 1,
    has_workflow: false,
    loras: [],
    modified_formatted: '2026-08-30 17:53:57',
    gen_params: {
      prompt: '<lora:Style:0.8> masterpiece, cyberpunk girl',
      negative_prompt: 'bad anatomy, <lora:NegTag:1> low quality',
      steps: 30,
      cfg_scale: 7,
      sampler: 'euler',
      seed: 42,
    },
    ...overrides,
  }
}

async function mountSheet(
  overrides: Partial<RecipeDetail> = {},
  props: Record<string, unknown> = {},
): Promise<VueWrapper> {
  apiMocks.fetchRecipeDetail.mockResolvedValue(makeRecipe(overrides))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = mount(RecipeDetailSheet, {
    props: { recipeId: '7c3b89ce-536c-43a6-b948-eedb59fc39f6', ...props },
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  // Provide explicit QueryClient via mount global.provide for deterministic cache
  await flushAll()
  return wrapper
}

async function flushAll(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const q = (testid: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`missing [data-testid="${testid}"]`)
  return el
}

const textOf = (el: Element): string => (el.textContent ?? '').trim()

describe('RecipeDetailSheet layout and behavior contracts', () => {
  beforeEach(() => {
    resetI18n()
    setActivePinia(createPinia())
    localStorage.clear()
    document.body.innerHTML = ''
    vi.clearAllMocks()
    apiMocks.fetchWorkflowRegistry.mockResolvedValue({
      '10': { id: 10, title: 'Prompt', comfy_class: 'CLIPTextEncode', mode: 0, marker_role: 'send_prompt_target', capabilities: { has_text_widget: true } },
    })
    apiMocks.injectPromptTextToNodes.mockResolvedValue({ success: true, partialFailure: false })
    apiMocks.sendWidgetValueToNodes.mockResolvedValue({ success: true })
  })

  it('shows only Base model in context card, clean meta footer with location link & ID copy, and no timestamp', async () => {
    const wrapper = await mountSheet()
    await flushAll()
    expect(textOf(q('recipe-detail-breadcrumb'))).toBe('Recipe')

    const contextCard = q('recipe-detail-context-panel')
    expect(contextCard.textContent).toContain('Base model')
    expect(contextCard.textContent).not.toContain('File name')
    expect(contextCard.textContent).not.toContain('Location')

    const footer = q('recipe-detail-footer')
    expect(footer.textContent).not.toContain('2026-08-30')
    expect(document.querySelector('[data-testid="recipe-detail-more"]')).toBeNull()
    expect(q('recipe-detail-delete').className).toContain('ml-auto')

    // Location click opens file location via shared API (prefers recipe_json_path like classic)
    await q('recipe-open-location').click()
    await flushAll()
    expect(apiMocks.openModelFileLocation).toHaveBeenCalledWith('/home/miao/models/recipes/meta/7c3b89ce.json')

    // Copy ID copies full ID
    ;(navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mockClear()
    await q('recipe-copy-id').click()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('7c3b89ce-536c-43a6-b948-eedb59fc39f6')

    // Params, Prompt, Negative are flat sibling sections (no outer container card) in order Params -> Prompt -> Negative
    const paramsEl = q('recipe-detail-params')
    const promptEl = q('recipe-detail-prompt-section')
    const negEl = q('recipe-detail-negative-section')
    expect(paramsEl.parentElement).toBe(promptEl.parentElement)
    expect(promptEl.parentElement).toBe(negEl.parentElement)
    expect(paramsEl.classList.contains('lm-ov-text-block')).toBe(true)
    expect(promptEl.classList.contains('lm-ov-text-block')).toBe(true)
    expect(negEl.classList.contains('lm-ov-text-block')).toBe(true)
    expect(paramsEl.textContent).toContain('Params')
    expect(paramsEl.compareDocumentPosition(promptEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(promptEl.compareDocumentPosition(negEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.body.textContent).not.toContain('Generation parameters')

    wrapper.unmount()
  })

  it('Strip <lora:> menu checkbox keeps display raw, strips on copy, and persists globally', async () => {
    const wrapper = await mountSheet()
    await flushAll()

    // Menu is closed initially; switch is not inside Prompt header
    expect(q('recipe-detail-prompt-section').querySelector('[data-testid="recipe-strip-lora-switch"]')).toBeNull()
    await q('recipe-detail-copy-menu').click()
    await flushAll()

    const item = document.querySelector<HTMLElement>('[data-testid="recipe-strip-lora-menu-toggle"]')!
    expect(item).toBeTruthy()
    expect(item.textContent).toContain('Strip <lora:> on copy')
    item.click()
    await flushAll()

    // Checkbox toggles once and persists globally; display stays raw
    expect(localStorage.getItem('lora_manager_strip_lora_on_copy')).toBe('true')
    expect(apiMocks.saveAppSettings).toHaveBeenCalledWith({ strip_lora_on_copy: true })
    expect(q('recipe-prompt-text').textContent).toContain('<lora:Style:0.8>')

    // Prompt and Negative copy both strip <lora:>
    ;(navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mockClear()
    await q('recipe-prompt-copy').click()
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('masterpiece, cyberpunk girl')
    await q('recipe-negative-copy').click()
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('bad anatomy, low quality')

    // Menu also offers prompt/negative copy shortcuts
    await q('recipe-detail-copy-menu').click()
    await flushAll()
    const menuPromptBtn = document.querySelector<HTMLElement>('[data-testid="recipe-copy-menu-prompt"]')!
    expect(menuPromptBtn).toBeTruthy()
    menuPromptBtn.click()
    await flushAll()
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('masterpiece, cyberpunk girl')

    wrapper.unmount()
  })

  it('sends positive/negative prompts to ComfyUI via ModelDetail replace pipeline (single target direct, multi target selector)', async () => {
    const posNode = { id: 10, title: 'Positive Prompt', comfy_class: 'CLIPTextEncode', mode: 0, capabilities: { has_text_widget: true } }
    const negNode = { id: 11, title: 'Negative Prompt', comfy_class: 'CLIPTextEncode', mode: 0, capabilities: { has_text_widget: true }, marker_role: 'negative_prompt_target' }
    apiMocks.fetchWorkflowRegistry.mockResolvedValue({ '10': posNode, '11': negNode })
    apiMocks.injectPromptTextToNodes.mockResolvedValue({ success: true, partialFailure: false })

    const wrapper = await mountSheet()
    await flushAll()

    // Positive prompt -> targets resolve, single vs multi handled: 2 allKeys but pos not marked -> keys includes both? Let's force single via marked positive node.
    apiMocks.fetchWorkflowRegistry.mockResolvedValue({ '10': { ...posNode, marker_role: 'send_prompt_target' }, '11': negNode })

    await q('recipe-prompt-send').click()
    await flushAll()
    expect(apiMocks.injectPromptTextToNodes).toHaveBeenLastCalledWith('<lora:Style:0.8> masterpiece, cyberpunk girl', [{ node_id: 10, graph_id: null }], 'replace')

    // Negative prompt -> negative target node 11 via replace
    await q('recipe-negative-send').click()
    await flushAll()
    expect(apiMocks.injectPromptTextToNodes).toHaveBeenLastCalledWith('bad anatomy, <lora:NegTag:1> low quality', [{ node_id: 11, graph_id: null }], 'replace')

    // Multi positive targets -> opens NodeSelectorPopover with Replace mode, does not send until selection
    apiMocks.injectPromptTextToNodes.mockClear()
    apiMocks.fetchWorkflowRegistry.mockResolvedValue({
      '10': { ...posNode, marker_role: 'send_prompt_target' },
      '12': { id: 12, title: 'Second Prompt', comfy_class: 'CLIPTextEncode', mode: 0, capabilities: { has_text_widget: true }, marker_role: 'send_prompt_target' },
    })
    await q('recipe-prompt-send').click()
    await flushAll()
    expect(apiMocks.injectPromptTextToNodes).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="node-selector"]')).toBeTruthy()

    const sendAll = document.querySelector<HTMLElement>('[data-testid="node-selector-send-all"]')
    expect(sendAll).toBeTruthy()
    sendAll!.click()
    await flushAll()
    expect(apiMocks.injectPromptTextToNodes).toHaveBeenCalledTimes(1)
    const call = apiMocks.injectPromptTextToNodes.mock.calls[0] as unknown as [string, Array<{ node_id: number }>, string]
    expect(call[2]).toBe('replace')
    expect(call[1].map((r) => r.node_id).sort()).toEqual([10, 12])

    wrapper.unmount()
  })

  it('Params row Send button sends gen params to send_gen_params marked nodes and supports multi-node selector', async () => {
    const ksNode = (id: number) => ({ id, title: `KSampler ${id}`, comfy_class: 'KSampler', mode: 0, marker_role: 'send_gen_params', widget_names: ['seed', 'steps', 'cfg', 'sampler_name'] })
    apiMocks.fetchWorkflowRegistry.mockResolvedValue({ '30': ksNode(30) })

    const wrapper = await mountSheet()
    await flushAll()

    expect(q('recipe-params-send')).toBeTruthy()
    await q('recipe-params-send').click()
    await flushAll()
    expect(apiMocks.sendWidgetValueToNodes).toHaveBeenCalledWith('steps', 30, [{ node_id: 30, graph_id: null }])
    expect(apiMocks.sendWidgetValueToNodes).toHaveBeenCalledWith('seed', 42, [{ node_id: 30, graph_id: null }])
    expect(apiMocks.sendWidgetValueToNodes).toHaveBeenCalledWith('sampler_name', 'euler', [{ node_id: 30, graph_id: null }])

    // Multi-target opens node selector before sending
    apiMocks.sendWidgetValueToNodes.mockClear()
    apiMocks.fetchWorkflowRegistry.mockResolvedValue({ '30': ksNode(30), '31': ksNode(31) })
    await q('recipe-params-send').click()
    await flushAll()
    expect(apiMocks.sendWidgetValueToNodes).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="node-selector"]')).toBeTruthy()
    const sendAll = document.querySelector<HTMLElement>('[data-testid="node-selector-send-all"]')!
    sendAll.click()
    await flushAll()
    expect(apiMocks.sendWidgetValueToNodes).toHaveBeenCalledWith('steps', 30, [{ node_id: 30, graph_id: null }])
    expect(apiMocks.sendWidgetValueToNodes).toHaveBeenCalledWith('steps', 30, [{ node_id: 31, graph_id: null }])

    wrapper.unmount()
  })

  it('Base model inline edit uses recipe base-models endpoint via shared combobox and saves base_model', async () => {
    const origGet = http.get.bind(http)
    const getSpy = vi.spyOn(http, 'get').mockImplementation(((url: string, ...rest: unknown[]) =>
      String(url).includes('/recipes/base-models')
        ? Promise.resolve({ base_models: [{ name: 'Illustrious' }, { name: 'Pony' }] })
        : (origGet as (...a: unknown[]) => Promise<unknown>)(url, ...rest)) as typeof http.get)
    const wrapper = await mountSheet()
    await flushAll()

    await q('recipe-edit-base-btn').click()
    await flushAll()
    const input = document.querySelector<HTMLInputElement>('[data-testid="recipe-inline-editor-input"]')!
    expect(input.getAttribute('role')).toBe('combobox')
    input.focus()
    input.dispatchEvent(new FocusEvent('focus'))
    await flushAll()
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(q('recipe-base-options').textContent).toContain('Illustrious')

    const opts = [...document.querySelectorAll<HTMLElement>('[data-testid="recipe-base-option"]')]
    const pony = opts.find((el) => el.getAttribute('data-value') === 'Pony')!
    pony.click()
    await flushAll()
    expect(input.value).toBe('Pony')
    expect(input.getAttribute('aria-expanded')).toBe('false')

    await q('recipe-inline-save').click()
    await flushAll()
    expect(apiMocks.updateRecipe).toHaveBeenCalledWith('7c3b89ce-536c-43a6-b948-eedb59fc39f6', { base_model: 'Pony' })
    expect(getSpy).toHaveBeenCalledWith('/api/lm/recipes/base-models', expect.anything())
    expect(getSpy).not.toHaveBeenCalledWith('/api/lm/loras/base-models', expect.anything())
    getSpy.mockRestore()
    wrapper.unmount()
  })

  it('shows Unknown for a missing base model and keeps the pencil as the edit trigger', async () => {
    const wrapper = await mountSheet({ base_model: 'Unknown' })
    await flushAll()

    const unknown = q('recipe-base-unknown')
    expect(textOf(unknown)).toBe('Unknown')
    expect(unknown.tagName).toBe('SPAN')
    expect(unknown.classList.contains('text-muted')).toBe(true)
    expect(unknown.classList.contains('text-accent')).toBe(false)
    await q('recipe-edit-base-btn').click()
    await flushAll()
    expect(document.querySelector('[data-testid="recipe-inline-base"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="recipe-inline-editor-input"]')).not.toBeNull()
    wrapper.unmount()

    document.body.innerHTML = ''
    const populated = await mountSheet()
    await flushAll()
    expect(q('recipe-base-chip').tagName).toBe('SPAN')
    expect(q('recipe-base-chip').classList.contains('text-accent')).toBe(true)
    expect(q('recipe-base-chip').classList.contains('bg-accent-soft')).toBe(false)
    await q('recipe-edit-base-btn').click()
    await flushAll()
    expect(document.querySelector('[data-testid="recipe-inline-base"]')).not.toBeNull()
    populated.unmount()
  })

  it('renders empty prompt and negative prompts as non-interactive em dashes', async () => {
    const base = makeRecipe()
    const emptyGenParams = { ...base.gen_params, prompt: '', negative_prompt: '' }

    const wrapper = await mountSheet({ gen_params: emptyGenParams })
    await flushAll()
    const promptDash = q('recipe-prompt-text')
    const negativeDash = q('recipe-negative-text')
    expect(textOf(promptDash)).toBe('—')
    expect(textOf(negativeDash)).toBe('—')
    expect(promptDash.tagName).toBe('P')
    expect(negativeDash.tagName).toBe('P')
    expect(promptDash.classList.contains('cursor-pointer')).toBe(false)
    expect(negativeDash.classList.contains('cursor-pointer')).toBe(false)
    await q('recipe-edit-negative-btn').click()
    await flushAll()
    expect(q('recipe-inline-negative')).not.toBeNull()
    wrapper.unmount()
  })

  it('renders prev/next controls and emits navigation from buttons and arrow keys', async () => {
    const wrapper = await mountSheet({}, { hasPrev: true, hasNext: true })
    await flushAll()

    const prev = q('recipe-detail-prev') as HTMLButtonElement
    const next = q('recipe-detail-next') as HTMLButtonElement
    expect(prev.disabled).toBe(false)
    expect(next.disabled).toBe(false)

    prev.click()
    next.click()
    await nextTick()
    expect(wrapper.emitted('prev')).toEqual([[]])
    expect(wrapper.emitted('next')).toEqual([[]])

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await nextTick()
    expect(wrapper.emitted('prev')).toEqual([[], []])
    expect(wrapper.emitted('next')).toEqual([[], []])

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    await nextTick()
    expect(wrapper.emitted('prev')).toEqual([[], []])
    input.remove()
    wrapper.unmount()
  })

  it('disables navigation at the ends and guards dirty navigation behind discard confirmation', async () => {
    const wrapper = await mountSheet({}, { hasPrev: false, hasNext: true })
    await flushAll()

    const prev = q('recipe-detail-prev') as HTMLButtonElement
    const next = q('recipe-detail-next') as HTMLButtonElement
    expect(prev.disabled).toBe(true)
    expect(next.disabled).toBe(false)
    prev.click()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    await nextTick()
    expect(wrapper.emitted('prev')).toBeUndefined()

    await q('recipe-edit-title-btn').click()
    await flushAll()
    const input = document.querySelector<HTMLInputElement>('[data-testid="recipe-inline-editor-input"]')!
    input.value = 'Dirty title'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await nextTick()
    expect(document.querySelector('[data-testid="recipe-discard-alert"]')).toBeTruthy()
    expect(wrapper.emitted('next')).toBeUndefined()

    q('recipe-discard-confirm').click()
    await flushAll()
    expect(wrapper.emitted('next')).toEqual([[]])
    wrapper.unmount()
  })
})

describe('RecipeDetailSheet preview fallback', () => {
  beforeEach(() => {
    resetI18n()
    setActivePinia(createPinia())
    localStorage.clear()
    document.body.innerHTML = ''
    vi.clearAllMocks()
    apiMocks.fetchWorkflowRegistry.mockResolvedValue({})
    apiMocks.injectPromptTextToNodes.mockResolvedValue({ success: true, partialFailure: false })
    apiMocks.sendWidgetValueToNodes.mockResolvedValue({ success: true })
  })

  it('falls back when the recipe source image fails to load', async () => {
    const wrapper = await mountSheet({ file_url: '/api/lm/previews?path=missing.png' })
    await flushAll()
    const img = q('recipe-detail-image')
    expect(document.querySelector('[data-testid="recipe-detail-fallback"]')).toBeNull()

    img.dispatchEvent(new Event('error'))
    await flushAll()

    expect(document.querySelector('[data-testid="recipe-detail-image"]')).toBeNull()
    expect(document.querySelector('[data-testid="recipe-detail-fallback"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="recipe-stage-expand"]')).toBeNull()
    expect(document.querySelector('[data-testid="recipe-stage-fit"]')).toBeNull()
    wrapper.unmount()
  })

  it('shows the fallback without requesting a preview when the source is missing', async () => {
    const wrapper = await mountSheet({ file_url: '/loras_static/images/no-preview.png' })
    await flushAll()

    expect(document.querySelector('[data-testid="recipe-detail-image"]')).toBeNull()
    expect(document.querySelector('[data-testid="recipe-detail-fallback"]')).not.toBeNull()
    wrapper.unmount()
  })
})

describe('RecipeDetailSheet standalone send state', () => {
  beforeEach(() => {
    resetI18n()
    setActivePinia(createPinia())
    localStorage.clear()
    document.body.innerHTML = ''
    vi.clearAllMocks()
    apiMocks.fetchWorkflowRegistry.mockResolvedValue({})
    apiMocks.injectPromptTextToNodes.mockResolvedValue({ success: true, partialFailure: false })
    apiMocks.sendWidgetValueToNodes.mockResolvedValue({ success: true })
  })

  it('disables every Send-to-ComfyUI action with the standalone tooltip', async () => {
    const { useUiStore } = await import('@/stores/ui')
    useUiStore().settings.standalone_mode = true
    const wrapper = await mountSheet({
      loras: [{ name: 'LocalLora', inLibrary: true, localPath: '/models/loras/l.safetensors', modelVersionId: 10, strength: 1 }],
      checkpoint: {
        name: 'MyCkpt',
        inLibrary: true,
        localPath: '/models/checkpoints/myCkpt.safetensors',
        modelVersionId: 555,
        modelId: 22,
      },
    })
    await flushAll()

    for (const id of [
      'recipe-detail-send-primary',
      'recipe-detail-send-caret',
      'recipe-params-send',
      'recipe-prompt-send',
      'recipe-negative-send',
      'recipe-checkpoint-send',
      'recipe-lora-row-send',
    ]) {
      const button = document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
      expect(button, id).not.toBeNull()
      expect(button!.disabled).toBe(true)
      expect(button!.title).toBe('Unavailable in standalone mode')
    }
    wrapper.unmount()
  })
})
