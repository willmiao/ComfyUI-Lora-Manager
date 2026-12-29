import { afterEach, describe, expect, it, vi } from 'vitest'
import { http } from '@/api/http'
import {
  buildCreateRecipeFromExamplePayload,
  canExampleCreateRecipe,
  createRecipeFromExample,
  exampleCdnImageId,
  fetchExampleRecipeImageStatuses,
} from '@/features/detail/exampleRecipe'
import { extractExamples, type ModelDetailExample } from '@/features/detail/modelDetail'

function makeExample(overrides: Partial<ModelDetailExample> = {}): ModelDetailExample {
  return {
    key: 'civitai:0',
    source: 'civitai',
    civitaiIndex: 0,
    customId: null,
    url: 'https://image.civitai.com/x/12345.jpeg',
    remoteUrl: 'https://image.civitai.com/x/12345.jpeg',
    localUrl: '/example_images_static/abc/image_0.jpeg',
    localFileName: 'image_0.jpeg',
    thumbUrl: '',
    showcaseThumbUrl: '',
    isVideo: false,
    nsfwLevel: 2,
    meta: {
      prompt: 'portrait',
      negativePrompt: '',
      steps: '',
      sampler: '',
      cfgScale: '',
      seed: '',
      model: '',
      size: '',
      clipSkip: '',
      raw: { prompt: 'portrait' },
    },
    rawMeta: { prompt: 'portrait' },
    hasGenMeta: true,
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('exampleRecipe helpers', () => {
  it('extracts CDN ids and preserves legacy generation-metadata eligibility', () => {
    expect(exampleCdnImageId(makeExample())).toBe('12345')
    expect(
      exampleCdnImageId(makeExample({ remoteUrl: '', url: '/example_images_static/abc/image_0.jpeg' })),
    ).toBe('')
    expect(canExampleCreateRecipe(makeExample(), 'HASH')).toBe(true)
    expect(canExampleCreateRecipe(makeExample(), '')).toBe(false)
    expect(
      canExampleCreateRecipe(
        makeExample({ hasGenMeta: undefined, rawMeta: { resources: [{ name: 'detailer' }] }, meta: null }),
        'HASH',
      ),
    ).toBe(true)
    expect(
      canExampleCreateRecipe(
        makeExample({ hasGenMeta: undefined, rawMeta: {}, meta: null }),
        'HASH',
      ),
    ).toBe(false)
  })

  it('extracts raw metadata and hasGenMeta from model examples even when display fields are absent', () => {
    const examples = extractExamples({
      images: [
        {
          id: '987',
          url: 'https://image.civitai.com/x/987.png',
          meta: { resources: [{ name: 'detailer', weight: 0.8 }] },
        },
      ],
    })
    expect(examples).toHaveLength(1)
    expect(examples[0]?.imageId).toBe('987')
    expect(examples[0]?.meta).toBeNull()
    expect(examples[0]?.hasGenMeta).toBe(true)
    expect(examples[0]?.rawMeta).toEqual({ resources: [{ name: 'detailer', weight: 0.8 }] })
  })

  it('builds the legacy-compatible create payload with remote URL and local source path', () => {
    const example = makeExample({
      source: 'custom',
      customId: 'custom1',
      imageId: undefined,
    })
    example.rawMeta = { prompt: 'custom prompt', seed: 42 }
    const payload = buildCreateRecipeFromExamplePayload(example, {
      modelHash: 'abc123',
      modelName: 'model.safetensors',
      modelType: 'loras',
    })
    expect(payload).toEqual({
      image_data: {
        meta: { prompt: 'custom prompt', seed: 42 },
        url: 'https://image.civitai.com/x/12345.jpeg',
        nsfwLevel: 2,
        id: 'custom1',
      },
      model_hash: 'abc123',
      model_name: 'model.safetensors',
      model_type: 'loras',
      local_image_path: '/example_images_static/abc/image_0.jpeg',
    })
  })

  it('calls create-from-example and check-image-exists endpoints through http', async () => {
    const post = vi.spyOn(http, 'post').mockResolvedValue({ success: true, recipe_id: 'r1' })
    const get = vi.spyOn(http, 'get').mockResolvedValue({
      success: true,
      results: { '12345': { in_library: true, recipe_id: 'r1' } },
    })
    const payload = buildCreateRecipeFromExamplePayload(makeExample(), {
      modelHash: 'hash',
      modelName: 'model',
      modelType: 'loras',
    })

    await expect(createRecipeFromExample(payload)).resolves.toEqual({ success: true, recipe_id: 'r1' })
    expect(post).toHaveBeenCalledWith('/api/lm/recipes/create-from-example', {
      body: payload,
      signal: undefined,
    })

    await expect(fetchExampleRecipeImageStatuses(['12345', '678'])).resolves.toEqual({
      '12345': { in_library: true, recipe_id: 'r1' },
    })
    expect(get).toHaveBeenCalledWith('/api/lm/recipes/check-image-exists', {
      query: { image_ids: '12345,678' },
      signal: undefined,
    })
    expect(await fetchExampleRecipeImageStatuses([])).toEqual({})

    get.mockResolvedValueOnce({ success: false })
    await expect(fetchExampleRecipeImageStatuses(['12345'])).rejects.toThrow(
      'Failed to check imported example images',
    )
  })
})
