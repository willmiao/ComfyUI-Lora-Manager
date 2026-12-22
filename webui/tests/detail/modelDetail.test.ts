import { describe, expect, it } from 'vitest'
import { normalizeModelDetail } from '@/features/detail/modelDetail'
import type { LoraDetailMetadata, LoraModel } from '@/api/types'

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
      { url: 'https://image.civitai.com/1.jpeg', nsfwLevel: 1, width: 800, height: 1200, type: 'image', hash: 'a' },
      { url: 'https://image.civitai.com/2.mp4', nsfwLevel: 4, type: 'video', hash: 'b' },
      { url: '', type: 'image' },
      { url: 'https://image.civitai.com/3.jpeg', nsfwLevel: 8, type: 'image', hash: 'c' },
    ],
  },
}

describe('normalizeModelDetail', () => {
  it('returns null without any source', () => {
    expect(normalizeModelDetail(null, null)).toBeNull()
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
    expect(data!.examples.map((image) => image.url)).toEqual([
      'https://image.civitai.com/1.jpeg',
      'https://image.civitai.com/3.jpeg',
    ])
    expect(data!.examples.map((image) => image.nsfwLevel)).toEqual([1, 8])
    expect(data!.examples[0]!.thumbUrl).toBe('https://image.civitai.com/1.jpeg')
    expect(data!.previewNsfwLevel).toBe(2)
    expect(data!.previewIsVideo).toBe(false)
    expect(data!.modifiedAt).toBe(1797400000)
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

  it('falls back to source and Hugging Face links when CivitAI ids are absent', () => {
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
