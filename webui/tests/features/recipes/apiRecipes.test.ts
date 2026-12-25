import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchRecipes,
  updateRecipe,
  deleteRecipe,
  undoDelete,
  saveRecipe,
} from '@/api/recipes'
import { http } from '@/api/http'
import { runtime } from '@/runtime/adapter'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('api/recipes client contract', () => {
  it('serializes list query params including repeated tag_include and favorite=true', async () => {
    const getSpy = vi.spyOn(http, 'get').mockResolvedValue({
      items: [], total: 0, page: 2, page_size: 40, total_pages: 1,
    })

    await fetchRecipes({
      page: 2,
      page_size: 40,
      sort_by: 'loras_count:desc',
      search: 'forest',
      base_models: 'SDXL,Pony',
      favorite: true,
      tag_include: ['anime', 'landscape'],
      tag_exclude: ['nsfw'],
      lora_availability: 'missing',
      has_workflow: true,
      folder: 'anime',
    })

    const [path, opts] = getSpy.mock.calls[0]
    expect(path).toBe('/api/lm/recipes')
    const url = runtime.url('/api/lm/recipes', opts?.query)
    expect(url).toContain('page=2')
    expect(url).toContain('favorite=true')
    expect(url).toContain('tag_include=anime')
    expect(url).toContain('tag_include=landscape')
    expect(url).toContain('tag_exclude=nsfw')
    expect(url).toContain('base_models=SDXL%2CPony')
    expect(url).toContain('has_workflow=true')
  })

  it('sends PUT to /update and DELETE with credentials then checks error field', async () => {
    const putSpy = vi.spyOn(http, 'put').mockResolvedValue({ success: true })
    await updateRecipe('abc', { favorite: true })
    expect(putSpy).toHaveBeenCalledWith('/api/lm/recipe/abc/update', { body: { favorite: true } })

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, batch_id: 'b-1' }), { status: 200 }),
    )
    const result = await deleteRecipe('abc')
    expect(result.batch_id).toBe('b-1')
    expect(fetchMock.mock.calls[0][0]).toContain('/api/lm/recipe/abc')
    expect(fetchMock.mock.calls[0][1]?.method).toBe('DELETE')
    expect(fetchMock.mock.calls[0][1]?.credentials).toBe('same-origin')

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'locked' }), { status: 200 }),
    )
    await expect(deleteRecipe('abc')).rejects.toThrow('locked')
  })

  it('posts undo-delete and builds JSON-string tags and metadata FormData on save', async () => {
    const postSpy = vi.spyOn(http, 'post').mockResolvedValue({ success: true })
    await undoDelete('batch-x')
    expect(postSpy).toHaveBeenCalledWith('/api/lm/undo-delete', { body: { batch_id: 'batch-x' } })

    const postFormSpy = vi.spyOn(http, 'postForm').mockResolvedValue({ success: true, recipe_id: '1' })
    await saveRecipe({
      imageBase64: 'QUJD',
      name: 'N',
      metadata: { base_model: 'SDXL', loras: [], gen_params: { steps: 10 } },
      tags: ['a', 'b'],
      extension: '.png',
    })
    const [path, fd] = postFormSpy.mock.calls[0]
    expect(path).toBe('/api/lm/recipes/save')
    expect(fd.get('tags')).toBe('["a","b"]')
    expect(JSON.parse(String(fd.get('metadata')))).toEqual({
      base_model: 'SDXL', loras: [], gen_params: { steps: 10 },
    })
    expect(fd.get('image_base64')).toBe('QUJD')
  })
})
