import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import RecipeImportDialog from '@/features/recipes/components/RecipeImportDialog.vue'
import { http } from '@/api/http'
import { setupRecipesI18n, q, hasEl } from './helpers'

async function selectFileOnInput(file: File): Promise<void> {
  const input = document.querySelector('[data-testid="import-file-input"]') as HTMLInputElement
  Object.defineProperty(input, 'files', {
    value: [file],
    configurable: true,
  })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

beforeEach(() => {
  setupRecipesI18n()
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('RecipeImportDialog two-step analyze -> save', () => {
  it('analyzes dropped/selected file via multipart postForm and saves exact FormData fields', async () => {
    const file = new File(['fake-png-bytes'], 'sample.png', { type: 'image/png' })
    const analyzeResult = {
      gen_params: { prompt: 'one two three four five six seven eight nine ten', negative_prompt: 'bad', seed: 42, steps: 20 },
      loras: [
        { name: 'StyleLora', weight: 0.8, inLibrary: true },
        { name: 'OtherLora', weight: 1, inLibrary: false },
      ],
      base_model: 'SDXL 1.0',
      image_base64: 'QUJD',
      extension: '.png',
      matching_recipes: [{ id: 'existing-1' }],
    }
    const postFormSpy = vi.spyOn(http, 'postForm').mockImplementation(async (path: string) => {
      if (path === '/api/lm/recipes/analyze-image') return analyzeResult
      if (path === '/api/lm/recipes/save') return { success: true, recipe_id: 'new-id' }
      throw new Error(`Unexpected postForm path: ${path}`)
    })

    const wrapper = mount(RecipeImportDialog, { attachTo: document.body })
    await selectFileOnInput(file)

    // Analyze called with multipart field "image"
    expect(postFormSpy).toHaveBeenCalledTimes(1)
    const [analyzePath, analyzeForm] = postFormSpy.mock.calls[0]
    expect(analyzePath).toBe('/api/lm/recipes/analyze-image')
    const analyzedBlob = (analyzeForm as FormData).get('image') as File
    expect(analyzedBlob).toBeInstanceOf(Blob)
    expect(analyzedBlob.size).toBe(file.size)

    // Confirm step renders defaults and duplicate warning
    expect(hasEl('[data-testid="import-name-input"]')).toBe(true)
    expect((q<HTMLInputElement>('[data-testid="import-name-input"]').element).value).toBe(
      'one two three four five six seven eight',
    )
    expect(q('[data-testid="duplicate-warning"]').text()).toContain('1')

    await q<HTMLInputElement>('[data-testid="import-name-input"]').setValue('My Imported Recipe')
    await q<HTMLInputElement>('[data-testid="import-tags-input"]').setValue('anime, cinematic, anime')
    await q('[data-testid="import-save-btn"]').trigger('click')
    await flushPromises()

    const saveCall = postFormSpy.mock.calls.find(([p]) => p === '/api/lm/recipes/save')
    expect(saveCall).toBeDefined()
    const fd = saveCall![1] as FormData
    expect(fd.get('name')).toBe('My Imported Recipe')
    expect(JSON.parse(String(fd.get('tags')))).toEqual(['anime', 'cinematic'])
    expect(JSON.parse(String(fd.get('metadata')))).toEqual({
      base_model: 'SDXL 1.0',
      loras: analyzeResult.loras,
      gen_params: analyzeResult.gen_params,
    })
    const savedBlob = fd.get('image') as File
    expect(savedBlob).toBeInstanceOf(Blob)
    expect(savedBlob.size).toBe(file.size)
    expect(fd.get('extension')).toBe('.png')
    expect(fd.get('image_base64')).toBeNull()

    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('analyzes remote URL via post JSON {url} and saves image_base64 FormData without file', async () => {
    const analyzeResult = {
      gen_params: { prompt: 'url prompt', steps: 15 },
      loras: [{ name: 'NetLora', weight: 0.7, inLibrary: false }],
      base_model: 'Flux',
      image_base64: 'aW1hZ2U=',
      extension: 'webp',
      workflow: { nodes: {} },
    }
    const postSpy = vi.spyOn(http, 'post').mockResolvedValue(analyzeResult)
    const postFormSpy = vi.spyOn(http, 'postForm').mockResolvedValue({ success: true, recipe_id: 'r-new' })

    const wrapper = mount(RecipeImportDialog, { attachTo: document.body })

    await q<HTMLInputElement>('[data-testid="import-url-input"]').setValue('https://civitai.com/images/999.png')
    await q('[data-testid="import-fetch-btn"]').trigger('click')
    await flushPromises()

    expect(postSpy).toHaveBeenCalledWith('/api/lm/recipes/analyze-image', {
      body: { url: 'https://civitai.com/images/999.png' },
    })
    expect(postFormSpy).not.toHaveBeenCalled()
    expect(hasEl('[data-testid="import-save-btn"]')).toBe(true)

    await q<HTMLInputElement>('[data-testid="import-name-input"]').setValue('Remote Recipe')
    await q<HTMLInputElement>('[data-testid="import-tags-input"]').setValue('tagA, tagB')
    await q('[data-testid="import-save-btn"]').trigger('click')
    await flushPromises()

    expect(postFormSpy).toHaveBeenCalledTimes(1)
    const [savePath, saveFdRaw] = postFormSpy.mock.calls[0]
    expect(savePath).toBe('/api/lm/recipes/save')
    const fd = saveFdRaw as FormData
    expect(fd.get('name')).toBe('Remote Recipe')
    expect(fd.get('image_base64')).toBe('aW1hZ2U=')
    expect(fd.get('image')).toBeNull()
    expect(JSON.parse(String(fd.get('tags')))).toEqual(['tagA', 'tagB'])
    const metadata = JSON.parse(String(fd.get('metadata')))
    expect(metadata.base_model).toBe('Flux')
    expect(metadata.gen_params).toEqual({ prompt: 'url prompt', steps: 15 })
    expect(metadata.workflow).toEqual({ nodes: {} })
    expect(fd.get('extension')).toBe('.webp')

    wrapper.unmount()
  })

  it('uses analyze-local-image for non-http local paths', async () => {
    const postSpy = vi.spyOn(http, 'post').mockResolvedValue({
      gen_params: { prompt: 'local prompt' },
      loras: [],
      image_base64: 'bG9jYWw=',
    })

    const wrapper = mount(RecipeImportDialog, { attachTo: document.body })
    await q<HTMLInputElement>('[data-testid="import-url-input"]').setValue('/home/user/pics/photo.png')
    await q('[data-testid="import-fetch-btn"]').trigger('click')
    await flushPromises()

    expect(postSpy).toHaveBeenCalledWith('/api/lm/recipes/analyze-local-image', {
      body: { path: '/home/user/pics/photo.png' },
    })
    expect(hasEl('[data-testid="import-save-btn"]')).toBe(true)
    wrapper.unmount()
  })

  it('allows manual name and save when analyze returns 200 with error plus image/loras', async () => {
    vi.spyOn(http, 'postForm').mockImplementation(async (path: string) => {
      if (path === '/api/lm/recipes/analyze-image') {
        return {
          error: 'Metadata format unsupported',
          image_base64: 'ZmFrZQ==',
          loras: [{ name: 'Fallback', inLibrary: false }],
          gen_params: {},
        }
      }
      return { success: true, recipe_id: 'manual-1' }
    })

    const wrapper = mount(RecipeImportDialog, { attachTo: document.body })
    await selectFileOnInput(new File(['x'], 'manual.png', { type: 'image/png' }))

    expect(hasEl('[data-testid="analyze-warning"]')).toBe(true)
    await q<HTMLInputElement>('[data-testid="import-name-input"]').setValue('Manually Named')
    await q('[data-testid="import-save-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('shows error and stays on input step when analysis network fails, and Esc closes only itself', async () => {
    const postSpy = vi.spyOn(http, 'post').mockRejectedValue(new Error('HTTP 400 download failed'))
    const wrapper = mount(RecipeImportDialog, { attachTo: document.body })

    await q<HTMLInputElement>('[data-testid="import-url-input"]').setValue('https://example.com/bad.png')
    await q('[data-testid="import-fetch-btn"]').trigger('click')
    await flushPromises()

    expect(q('[data-testid="import-error"]').text()).toContain('HTTP 400 download failed')
    expect(hasEl('[data-testid="import-save-btn"]')).toBe(false)

    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    q('[data-testid="recipe-import-dialog"]').element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(outer).not.toHaveBeenCalled()
    document.removeEventListener('keydown', outer)
    wrapper.unmount()
  })
})
