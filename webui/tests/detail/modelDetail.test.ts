import { describe, expect, it } from 'vitest'
import {
  EXAMPLE_RATING_OPTIONS,
  extractExamples,
  normalizeModelDetail,
  normalizeModelTypeKey,
  normalizedExampleRating,
  parseExampleMetadata,
} from '@/features/detail/modelDetail'
import type { ExampleImageFile, LoraDetailMetadata, LoraModel } from '@/api/types'

const listModel: LoraModel = {
  file_name: 'elden_style',
  model_name: 'Elden Ring - Yoshitaka Amano',
  file_path: '/models/loras/Flux.1 D/style/elden_style.safetensors',
  folder: 'Flux.1 D/style',
  base_model: 'Flux.1 D',
  sub_type: 'lora',
  file_size: 19256832,
  modified: 1797400000,
  favorite: true,
  usage_count: 12,
  tags: ['style'],
  usage_tips: '{"strength":0.8}',
  preview_url: '/api/lm/previews?path=preview.png',
  preview_nsfw_level: 2,
  civitai: { id: 11, modelId: 22, name: 'V1' },
}

const rawDetails: LoraDetailMetadata = {
  file_path: '/models/loras/Flux.1 D/style/elden_style.safetensors',
  file_name: 'elden_style',
  model_name: 'Elden Ring - Yoshitaka Amano',
  folder: 'Flux.1 D/style',
  base_model: 'Flux.1 D',
  size: 19256832,
  modified: 1797400000,
  sha256: 'abcdef1234567890',
  tags: ['style', 'fantasy', 'style'],
  notes: 'Works best around 0.8.',
  description: '<p>Version notes</p><script>alert(1)</script>',
  modelDescription: '<h2>Model notes</h2>',
  usage_tips: { strength: 0.8, clip_strength: 0.5 },
  civitai: {
    id: 11,
    modelId: 22,
    name: 'V1',
    trainedWords: ['elden ring style', 'yoshitaka amano', 'elden ring style'],
    creator: { username: 'Alicient', image: 'https://image.civitai.com/avatar.jpeg' },
    updatedAt: '2026-12-19T10:00:00.000Z',
    publishedAt: '2026-12-01T10:00:00.000Z',
    images: [
      {
        url: 'https://image.civitai.com/x/1/original=true/11.jpeg',
        nsfwLevel: 1,
        width: 800,
        height: 1200,
        type: 'image',
        hash: 'a',
        meta: {
          prompt: 'A golden king',
          negative_prompt: 'blurry',
          steps: 28,
          sampler: 'DPM++ 2M Karras',
          cfgScale: 4.5,
          seed: 1849203,
          Model: 'Flux.1 D',
          clipSkip: 2,
        },
      },
      { url: 'https://image.civitai.com/x/2/original=true/22.mp4', nsfwLevel: 4, type: 'video', hash: 'b' },
      { url: '', type: 'image' },
      { url: 'https://image.civitai.com/x/3/original=true/33.jpeg', nsfwLevel: 8, type: 'image', hash: 'c' },
    ],
    customImages: [
      { url: '', id: 'abc123', nsfwLevel: 2, width: 1024, height: 1024, type: 'image', meta: null },
      { url: '', id: 'no-file', nsfwLevel: 0, type: 'image', meta: null },
    ],
  },
}

const localFiles: ExampleImageFile[] = [
  { name: 'image_0.jpeg', path: '/example_images_static/models/abc/image_0.jpeg', extension: '.jpeg', is_video: false },
  { name: 'image_3.jpeg', path: '/example_images_static/models/abc/image_3.jpeg', extension: '.jpeg', is_video: false },
  { name: 'custom_abc123.png', path: '/example_images_static/models/abc/custom_abc123.png', extension: '.png', is_video: false },
]

describe('normalizeModelDetail', () => {
  it('returns null without any source', () => {
    expect(normalizeModelDetail(null, null)).toBeNull()
  })

  it('uses raw trainedWords as authoritative over stale list cache and supports clearing all words', () => {
    const staleList: LoraModel = {
      ...listModel,
      civitai: { ...(listModel.civitai || {}), trainedWords: ['removed word', 'keep word'] },
    }
    const rawUpdated: LoraDetailMetadata = {
      ...rawDetails,
      civitai: { ...(rawDetails.civitai || {}), trainedWords: ['keep word', 'new word'] },
    }
    expect(normalizeModelDetail(staleList, rawUpdated)!.triggerWords).toEqual(['keep word', 'new word'])

    const rawCleared: LoraDetailMetadata = {
      ...rawDetails,
      civitai: { ...(rawDetails.civitai || {}), trainedWords: [] },
    }
    expect(normalizeModelDetail(staleList, rawCleared)!.triggerWords).toEqual([])
  })

  it('filters NSFW examples for show_only_sfw and reports the hidden count with original civitaiIndex', () => {
    const data = normalizeModelDetail(listModel, rawDetails, undefined, undefined, true)!
    expect(data.hiddenExampleCount).toBe(2) // level 4 video and level 8 image
    expect(data.examples.every((example) => example.nsfwLevel < 4)).toBe(true)
    const lastCivitaiExample = data.examples.filter((e) => e.source === 'civitai').at(-1)
    // url '' entry at index 2 is skipped; civitai:3 is nsfw 8 (filtered), civitai:0 remains
    expect(lastCivitaiExample?.civitaiIndex).toBe(0)
    const unrestricted = normalizeModelDetail(listModel, rawDetails)!
    expect(unrestricted.hiddenExampleCount).toBe(0)
  })

  it('normalizes raw details and merges list-only fields', () => {
    const data = normalizeModelDetail(listModel, rawDetails)
    expect(data).not.toBeNull()
    expect(data!.title).toBe('Elden Ring - Yoshitaka Amano')
    expect(data!.folder).toBe('Flux.1 D/style')
    expect(data!.location).toBe('/models/loras/Flux.1 D/style/')
    expect(data!.subtype).toBe('lora')
    expect(data!.usageCount).toBe(12)
    expect(data!.favorite).toBe(true)
    expect(data!.fileSize).toBe(19256832)
    expect(data!.sha256).toBe('abcdef1234567890')
    expect(data!.tags).toEqual(['style', 'fantasy'])
    expect(data!.triggerWords).toEqual(['elden ring style', 'yoshitaka amano'])
    expect(data!.usageTips).toEqual({ strength: 0.8, clip_strength: 0.5 })
    expect(data!.creatorName).toBe('Alicient')
    expect(data!.creatorImage).toBe('https://image.civitai.com/avatar.jpeg')
    expect(data!.versionName).toBe('V1')
    expect(data!.versionId).toBe(11)
    expect(data!.modelId).toBe(22)
    expect(data!.civitaiUrl).toBe('https://civitai.com/models/22?modelVersionId=11')
    // Remote examples without local files: regular images + video, then the
    // custom entry that has a backing local file; entries without media are skipped.
    expect(data!.examples.map((image) => image.key)).toEqual(['civitai:0', 'civitai:1', 'civitai:3'])
    expect(data!.examples.map((image) => image.nsfwLevel)).toEqual([1, 4, 8])
    expect(data!.examples.map((image) => image.source)).toEqual(['civitai', 'civitai', 'civitai'])
    expect(data!.examples[0]!.thumbUrl).toBe('https://image.civitai.com/x/1/width=450/11.jpeg')
    expect(data!.examples[0]!.showcaseThumbUrl).toBe('https://image.civitai.com/x/1/width=240/11.jpeg')
    expect(data!.examples[1]!.isVideo).toBe(true)
    expect(data!.examples[2]!.civitaiIndex).toBe(3)
    expect(data!.previewNsfwLevel).toBe(2)
    expect(data!.previewIsVideo).toBe(false)
    expect(data!.modifiedAt).toBe(1797400000)
  })

  it('pairs local example files with downloaded Civitai and custom entries', () => {
    const data = normalizeModelDetail(listModel, rawDetails, undefined, localFiles)!
    expect(data.examples.map((example) => example.key)).toEqual([
      'civitai:0',
      'civitai:1',
      'civitai:3',
      'custom:abc123',
    ])
    const first = data.examples[0]!
    expect(first.url).toBe('/example_images_static/models/abc/image_0.jpeg')
    expect(first.remoteUrl).toBe('https://image.civitai.com/x/1/original=true/11.jpeg')
    expect(first.localUrl).toBe('/example_images_static/models/abc/image_0.jpeg')
    expect(first.localFileName).toBe('image_0.jpeg')
    expect(first.thumbUrl).toBe(first.localUrl)
    expect(first.showcaseThumbUrl).toBe(first.localUrl)

    const third = data.examples[2]!
    expect(third.localUrl).toBe('/example_images_static/models/abc/image_3.jpeg')
    expect(third.civitaiIndex).toBe(3)

    // The custom entry has no remote URL; its local file is the display and
    // original source. The entry without a file is dropped.
    const custom = data.examples[3]!
    expect(custom.source).toBe('custom')
    expect(custom.customId).toBe('abc123')
    expect(custom.civitaiIndex).toBeNull()
    expect(custom.url).toBe('/example_images_static/models/abc/custom_abc123.png')
    expect(custom.remoteUrl).toBe('')
    expect(custom.localFileName).toBe('custom_abc123.png')
  })

  it('pairs regular images by localFile over index and marks archived entries', () => {
    const civitai = {
      ...rawDetails.civitai,
      customImages: [],
      images: [
        { url: 'https://remote/a.jpg', localFile: 'image_3.jpeg' },
        { url: 'https://remote/old.jpg', localFile: 'image_0.jpeg', archivedFromCivitai: true },
        { url: 'https://remote/unbound-arch.jpg', archivedFromCivitai: true },
      ],
    }
    const examples = extractExamples(civitai, localFiles)
    expect(examples).toHaveLength(3)
    expect(examples[0]!.localFileName).toBe('image_3.jpeg')
    expect(examples[0]!.url).toBe('/example_images_static/models/abc/image_3.jpeg')
    expect(examples[0]!.archivedFromCivitai).toBe(false)
    expect(examples[1]!.localFileName).toBe('image_0.jpeg')
    expect(examples[1]!.archivedFromCivitai).toBe(true)
    // Archived entry without a localFile falls back to its own remote URL, never index.
    expect(examples[2]!.localFileName).toBe('')
    expect(examples[2]!.url).toBe('https://remote/unbound-arch.jpg')
  })

  it('parses generation metadata from meta, with size fallbacks', () => {
    const first = normalizeModelDetail(listModel, rawDetails)!.examples[0]!
    expect(first.meta).toMatchObject({
      prompt: 'A golden king',
      negativePrompt: 'blurry',
      steps: '28',
      sampler: 'DPM++ 2M Karras',
      cfgScale: '4.5',
      seed: '1849203',
      model: 'Flux.1 D',
      clipSkip: '2',
      size: '800×1200',
    })
    const video = normalizeModelDetail(listModel, rawDetails)!.examples[1]!
    expect(video.meta).toBeNull()
  })

  it('sanitizes descriptions and builds a plain-text summary', () => {
    const data = normalizeModelDetail(listModel, rawDetails)!
    expect(data.descriptionHtml).toContain('Version notes')
    expect(data.descriptionHtml).not.toContain('script')
    expect(data.modelDescriptionHtml).toContain('Model notes')
    expect(data.descriptionText).toContain('Version notes')
    expect(data.descriptionText).not.toContain('<p>')
  })

  it('honours the legacy model_name_display preference for the title', () => {
    expect(normalizeModelDetail(listModel, rawDetails, 'file_name')!.title).toBe('elden_style')
    expect(normalizeModelDetail(listModel, rawDetails, 'model_name')!.title).toBe('Elden Ring - Yoshitaka Amano')
  })

  it('normalizes model type aliases to canonical subtype keys', () => {
    expect(normalizeModelTypeKey('DoRA')).toBe('dora')
    expect(normalizeModelTypeKey('Diffusion Model')).toBe('diffusion_model')
    expect(normalizeModelTypeKey('DiffusionModel')).toBe('diffusion_model')
    expect(normalizeModelTypeKey('Text Encoder')).toBe('text_encoder')
    expect(normalizeModelTypeKey('TextualInversion')).toBe('embedding')
    expect(normalizeModelTypeKey('LyCORIS')).toBe('locon')
    expect(normalizeModelTypeKey('CustomType')).toBe('CustomType')
    expect(normalizeModelTypeKey('')).toBe('')

    expect(normalizeModelDetail(listModel, { ...rawDetails, sub_type: 'DoRA' })!.subtype).toBe('dora')
    expect(normalizeModelDetail(listModel, { ...rawDetails, sub_type: 'diffusion_model' })!.subtype).toBe('diffusion_model')
    expect(
      normalizeModelDetail(
        { ...listModel, sub_type: '' },
        { ...rawDetails, sub_type: '', model_type: '', civitai: { model: { type: 'VAE' } } },
      )!.subtype,
    ).toBe('vae')
  })

  it('works from raw details alone (deep links) and falls back gracefully', () => {
    const data = normalizeModelDetail(null, rawDetails)!
    expect(data.title).toBe('Elden Ring - Yoshitaka Amano')
    expect(data.subtype).toBe('lora')
    expect(data.fileSize).toBe(19256832)
    expect(data.favorite).toBe(false)
    expect(data.descriptionHtml).toContain('Version notes')
  })

  it('uses list data while details are still loading', () => {
    const data = normalizeModelDetail(listModel, null)!
    expect(data.title).toBe('Elden Ring - Yoshitaka Amano')
    expect(data.versionName).toBe('V1')
    expect(data.tags).toEqual(['style'])
    expect(data.triggerWords).toEqual([])
    expect(data.examples).toEqual([])
    expect(data.civitaiUrl).toBe('https://civitai.com/models/22?modelVersionId=11')
    expect(data.fileSize).toBe(19256832)
  })

  it('falls back to source and Hugging Face links when Civitai ids are absent', () => {
    const source = normalizeModelDetail(
      { ...listModel, civitai: {} },
      { source_url: 'https://huggingface.co/x', source_platform: 'huggingface' },
    )!
    expect(source.civitaiUrl).toBe('https://huggingface.co/x')
    expect(source.sourceLabel).toBe('huggingface')
    const hf = normalizeModelDetail({ ...listModel, civitai: {} }, { hf_url: 'https://hf.co/y' })!
    expect(hf.civitaiUrl).toBe('https://hf.co/y')
    expect(hf.sourceLabel).toBe('Hugging Face')
    expect(normalizeModelDetail({ ...listModel, civitai: {} }, {})!.civitaiUrl).toBeNull()
  })

  it('detects video local previews', () => {
    const data = normalizeModelDetail({ ...listModel, preview_url: '/api/lm/previews?path=clip.mp4' }, null)!
    expect(data.previewIsVideo).toBe(true)
  })
})

describe('example metadata and rating helpers', () => {
  it('returns null when there is no useful generation metadata', () => {
    expect(parseExampleMetadata(null)).toBeNull()
    expect(parseExampleMetadata({ url: 'x', meta: null })).toBeNull()
    expect(parseExampleMetadata({ url: 'x', meta: {} })).toBeNull()
    expect(parseExampleMetadata({ url: 'x', meta: { width: 512, height: 512 } })).toBeNull()
  })

  it('normalizes size and handles embedded metadata keys', () => {
    expect(
      parseExampleMetadata({
        url: 'x',
        width: 100,
        height: 200,
        meta: { prompt: 'P', negativePrompt: 'N', cfg_scale: 7, clip_skip: 2, size: '1216x832' },
      }),
    ).toMatchObject({
      prompt: 'P',
      negativePrompt: 'N',
      cfgScale: '7',
      clipSkip: '2',
      size: '1216×832',
    })
    expect(parseExampleMetadata({ url: 'x', meta: { Size: '1024x1024', Model: 'SDXL' } })).toMatchObject({
      size: '1024×1024',
      model: 'SDXL',
    })
  })

  it('extracts examples from a raw Civitai object', () => {
    const examples = extractExamples(rawDetails.civitai, [])
    expect(examples).toHaveLength(3)
    expect(examples[0]!.key).toBe('civitai:0')
  })

  it('maps bitmask levels onto the selector options', () => {
    expect(EXAMPLE_RATING_OPTIONS.map((option) => option.level)).toEqual([1, 2, 4, 8, 16])
    expect(normalizedExampleRating(0)).toBe(0)
    expect(normalizedExampleRating(1)).toBe(1)
    expect(normalizedExampleRating(2)).toBe(2)
    expect(normalizedExampleRating(3)).toBe(2)
    expect(normalizedExampleRating(4)).toBe(4)
    expect(normalizedExampleRating(12)).toBe(8)
    expect(normalizedExampleRating(32)).toBe(16)
    expect(normalizedExampleRating(null)).toBe(0)
  })
})
