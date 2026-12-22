import type { AppSettings, LoraModel } from '@/api/types'
import { setI18nMessagesForTests } from '@/i18n'

/** Deterministic model fixture. Override only what a test cares about. */
export function makeModel(overrides: Partial<LoraModel> = {}): LoraModel {
  return {
    model_name: 'Anime Style LoRA',
    file_name: 'anime_style.safetensors',
    file_path: 'anime/anime_style.safetensors',
    preview_url: '/loras_static/images/preview.jpg',
    preview_nsfw_level: 0,
    base_model: 'SDXL 1.0',
    folder: 'anime',
    file_size: 156 * 1024 * 1024,
    sub_type: 'lora',
    civitai: { id: 99, modelId: 1234, name: 'V2' },
    favorite: false,
    update_available: false,
    ...overrides,
  }
}

/** Deterministic settings fixture. */
export function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    blur_mature_content: true,
    mature_blur_level: 'R',
    show_version_on_card: true,
    ...overrides,
  }
}

/** Empty catalog so `t(key, params, fallback)` returns the component's English fallback. */
export function resetI18n(): void {
  setI18nMessagesForTests('en', {}, {})
}
