import type { CivitaiVersion, LoraDetailMetadata, LoraModel } from '@/api/types'
import { makeModel, makeSettings } from '../components/fixtures'

export const DETAIL_PATH = '/models/loras/Flux.1 D/style/elden_style.safetensors'
export const FALLBACK_PREVIEW = '/loras_static/images/no-preview.png'

export function makeListModel(overrides: Partial<LoraModel> = {}): LoraModel {
  return makeModel({
    model_name: 'Elden Ring - Yoshitaka Amano',
    file_name: 'elden_style.safetensors',
    file_path: DETAIL_PATH,
    folder: 'Flux.1 D/style',
    base_model: 'Flux.1 D',
    file_size: 19256832,
    modified: 1797400000,
    preview_url: '/loras_static/images/elden.jpg',
    preview_nsfw_level: 2,
    favorite: false,
    update_available: false,
    tags: ['style'],
    civitai: { id: 746484, modelId: 667004, name: 'V1' },
    ...overrides,
  })
}

export function makeDetailMetadata(overrides: Partial<LoraDetailMetadata> = {}): LoraDetailMetadata {
  return {
    file_path: DETAIL_PATH,
    file_name: 'elden_style.safetensors',
    model_name: 'Elden Ring - Yoshitaka Amano',
    folder: 'Flux.1 D/style',
    base_model: 'Flux.1 D',
    size: 19256832,
    modified: 1797400000,
    sha256: 'c660c4c5530123456789abcdef8024f9',
    tags: ['style', 'fantasy', 'painting'],
    notes: 'Works best around 0.8 weight with soft light.',
    description: '<p>Version notes <strong>bold</strong>.</p><script>window.__detailXss = true</script>',
    modelDescription: '<h2>Model notes</h2><p>Full model description.</p>',
    usage_tips: { strength: 0.8, clip_strength: 0.5, clip_skip: 2 },
    preview_url: '/loras_static/images/elden.jpg',
    preview_nsfw_level: 2,
    civitai: {
      id: 746484,
      modelId: 667004,
      name: 'V1',
      trainedWords: ['elden ring style', 'yoshitaka amano'],
      creator: { username: 'Alicient', image: 'https://image.civitai.com/avatar.jpeg' },
      updatedAt: '2026-12-19T10:00:00.000Z',
      publishedAt: '2026-12-01T10:00:00.000Z',
      images: [
        { url: 'https://image.civitai.com/1.jpeg', nsfwLevel: 1, width: 800, height: 1200, type: 'image', hash: 'a' },
        { url: 'https://image.civitai.com/2.mp4', nsfwLevel: 4, type: 'video', hash: 'b' },
        { url: 'https://image.civitai.com/3.jpeg', nsfwLevel: 8, type: 'image', hash: 'c' },
      ],
    },
    ...overrides,
  }
}

export function makeVersions(): CivitaiVersion[] {
  return [
    {
      id: 746484,
      modelId: 667004,
      name: 'V1',
      baseModel: 'Flux.1 D',
      publishedAt: '2026-12-01T10:00:00.000Z',
      stats: { downloadCount: 12345, thumbsUpCount: 88 },
    },
    {
      id: 800000,
      modelId: 667004,
      name: '',
      baseModel: 'SDXL 1.0',
      createdAt: '2026-10-05T10:00:00.000Z',
      stats: { downloadCount: 42 },
    },
  ]
}

export { makeSettings }
