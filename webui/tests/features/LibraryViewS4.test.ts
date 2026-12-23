import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchFolderIndex: vi.fn(),
  openExampleImagesFolder: vi.fn(),
  startExampleImagesDownload: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  fetchLoraModelTypes: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/runtime/bridge', () => ({
  openLegacy: vi.fn(), openLegacyDetail: vi.fn(), exitPreviewUrl: vi.fn(() => '/loras?ui=exit'), legacyUrlFor: vi.fn(() => '/loras?ui=legacy'),
}))

const M = {
  model_name: 'Footer Model', file_name: 'footer_model', file_path: '/m/footer_model.safetensors',
  folder: '', sha256: 'f'.repeat(64), preview_nsfw_level: 1, preview_url: '/loras_static/images/f.jpg',
  civitai: { modelId: 777, name: 'V1' },
} as LoraModel

let wrapper: VueWrapper | null = null
let queryClient: QueryClient
let router: Router

async function mountLib(settings: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  Object.assign(useUiStore().settings, { blur_mature_content: false, example_images_path: '/tmp/examples', model_card_footer_action: 'example_images', ...settings })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: LibraryView }] })
  await router.push('/loras')
  await router.isReady()
  wrapper = mount(LibraryView, { attachTo: document.body, global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
}

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  document.body.innerHTML = ''
  api.fetchLoras.mockReset().mockResolvedValue({ items: [M], total: 1, page: 1, page_size: 60, total_pages: 1 })
  api.fetchFolderIndex.mockReset().mockResolvedValue({ success: true, root: { count: 1, folders: {} } })
  api.openExampleImagesFolder.mockReset().mockResolvedValue({ success: true })
  api.startExampleImagesDownload.mockReset().mockResolvedValue({ success: true })
  api.pushLoraActiveFilters.mockReset().mockResolvedValue(undefined)
  api.fetchLoraModelTypes.mockReset().mockResolvedValue([{ type: 'lora', count: 1 }])
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ has_images: false }) }))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Card menu example-images & replace-preview actions (no bottom footer button)', () => {
  async function clickCardMenuItem(testId: string): Promise<void> {
    const card = document.body.querySelector<HTMLElement>('[data-testid="model-card"]')!
    expect(card.querySelector('[data-testid="card-footer-action"]')).toBeNull()
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(20)
    const item = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
    expect(item, `menu item ${testId}`).not.toBeNull()
    item!.click()
    await settle(30)
  }

  it('Open example images shows choice dialog when model has no local examples, then Download starts download', async () => {
    await mountLib()
    await clickCardMenuItem('card-menu-open-example-images')
    const dialog = document.body.querySelector('[data-testid="example-access-dialog"]')
    expect(dialog).not.toBeNull()
    expect(api.openExampleImagesFolder).not.toHaveBeenCalled()
    ;(document.body.querySelector('[data-testid="example-access-download"]') as HTMLElement).click()
    await settle(20)
    expect(api.startExampleImagesDownload).toHaveBeenCalledWith(['f'.repeat(64)], false)
    expect(document.body.querySelector('[data-testid="example-access-dialog"]')).toBeNull()
  })

  it('Open example images opens folder directly when has-example-images reports images', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ has_images: true }) }))
    await mountLib()
    await clickCardMenuItem('card-menu-open-example-images')
    await settle(20)
    expect(api.openExampleImagesFolder).toHaveBeenCalledWith('f'.repeat(64))
    expect(document.body.querySelector('[data-testid="example-access-dialog"]')).toBeNull()
  })

  it('Replace preview… menu item triggers local preview file input', async () => {
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    try {
      await mountLib({ model_card_footer_action: 'replace_preview' })
      await clickCardMenuItem('card-menu-replace-preview')
      expect(clickSpy).toHaveBeenCalled()
      expect(document.body.querySelector('[data-testid="example-access-dialog"]')).toBeNull()
    } finally {
      clickSpy.mockRestore()
    }
  })})
