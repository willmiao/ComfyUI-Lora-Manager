import { DOMWrapper } from '@vue/test-utils'
import enCatalog from '../../../../locales/en.json'
import { setI18nMessagesForTests } from '@/i18n'
import type { RecipeDetail, RecipeSummary } from '@/api/recipes'

export function setupRecipesI18n(): void {
  const merged = enCatalog as Record<string, unknown>
  setI18nMessagesForTests('en', merged, merged)
}

export function makeItem(id: string, overrides: Partial<RecipeSummary> = {}): RecipeSummary {
  return {
    id,
    title: `Recipe ${id}`,
    file_url: `/loras_static/images/${id}.webp`,
    file_path: `/data/recipes/${id}.webp`,
    base_model: 'SDXL 1.0',
    loras: [
      { name: 'Alpha', file_name: 'alpha.safetensors', weight: 0.8, inLibrary: true },
      { name: 'Beta', file_name: 'beta.safetensors', weight: 0.6, inLibrary: true, modelVersionId: 4242 },
      { name: 'Gamma', file_name: 'gamma.safetensors', weight: 1, inLibrary: false },
    ],
    gen_params: {
      prompt: '<lora:Alpha:0.8> cinematic lighting, portrait',
      negative_prompt: 'blurry, lowres',
      steps: 28,
      cfg_scale: 7,
      seed: 123456,
      sampler: 'euler_ancestral',
      size: '1024x1024',
      clip_skip: 2,
    },
    tags: ['anime', 'style'],
    favorite: false,
    folder: 'anime/sub',
    has_workflow: false,
    preview_nsfw_level: 1,
    ...overrides,
  }
}

export function makeDetail(id: string, overrides: Partial<RecipeDetail> = {}): RecipeDetail {
  return {
    ...makeItem(id),
    recipe_json_path: `/data/recipes/${id}.metadata.json`,
    ...overrides,
  }
}

export function q<T extends Element = Element>(selector: string): DOMWrapper<T> {
  const el = document.querySelector(selector)
  if (!el) throw new Error(`Element not found: ${selector}`)
  return new DOMWrapper(el) as DOMWrapper<T>
}

export function qAll<T extends Element = Element>(selector: string): DOMWrapper<T>[] {
  return Array.from(document.querySelectorAll(selector)).map((el) => new DOMWrapper(el) as DOMWrapper<T>)
}

export function hasEl(selector: string): boolean {
  return document.querySelector(selector) !== null
}
