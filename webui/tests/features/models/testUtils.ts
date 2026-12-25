import { DOMWrapper } from '@vue/test-utils'
import { setI18nMessagesForTests, type MessageTree } from '@/i18n'
import enCatalog from '../../../../locales/en.json'
import type { ModelItem } from '@/api/modelModules'

export function setupMergedI18n(): void {
  const merged = enCatalog as unknown as MessageTree
  setI18nMessagesForTests('en', merged, merged)
}

export function makeItem(overrides: Partial<ModelItem> = {}): ModelItem {
  return {
    model_name: 'Sample Model',
    file_name: 'sample_model.safetensors',
    file_path: '/models/sample_model.safetensors',
    preview_url: '/api/lm/previews/sample.png',
    preview_nsfw_level: 1,
    base_model: 'SDXL 1.0',
    folder: 'char',
    sha256: '',
    hash_status: 'done',
    file_size: 2048,
    tags: ['realistic', 'photo'],
    favorite: false,
    exclude: false,
    sub_type: 'checkpoint',
    version_count: 3,
    ...overrides,
  }
}

export function bodyByTestId(testId: string): DOMWrapper<Element> {
  const el = document.body.querySelector(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Expected teleported element [data-testid="${testId}"] in document.body`)
  return new DOMWrapper(el)
}

export function bodyQuery(testId: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}
