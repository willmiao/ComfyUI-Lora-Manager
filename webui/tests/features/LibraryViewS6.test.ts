import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import { readLibraryFilters } from '@/features/library/libraryQuery'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchLoraDetails: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchExcludedLoras: vi.fn(),
  setModelExcluded: vi.fn(),
  refreshLoraUpdates: vi.fn(),
  autoOrganizeLoras: vi.fn(),
  relinkModelCivitai: vi.fn(),
  setModelSourceUrl: vi.fn(),
  fetchLoraModelTypes: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/runtime/bridge', () => ({
  openLegacy: vi.fn(), openLegacyDetail: vi.fn(), exitPreviewUrl: vi.fn(() => '/loras?ui=exit'), legacyUrlFor: vi.fn(() => '/loras?ui=legacy'),
}))

const MODEL: LoraModel = {
  model_name: 'Alpha', file_name: 'alpha', file_path: '/m/alpha.safetensors', folder: '',
  sha256: 'a'.repeat(64), preview_nsfw_level: 1, preview_url: '/p/a.jpg', civitai: { modelId: 11, name: 'V1' },
} as LoraModel

let wrapper: VueWrapper | null = null
let router: Router
let queryClient: QueryClient

async function mountLib() {
  const pinia = createPinia()
  setActivePinia(pinia)
  Object.assign(useUiStore().settings, { blur_mature_content: false })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: LibraryView }] })
  await router.push('/loras')
  await router.isReady()
  wrapper = mount(LibraryView, { attachTo: document.body, global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return wrapper
}

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

function bodyQ<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing testid ${testId}`)
  return el
}

async function openMoreAndClick(testId: string): Promise<void> {
  document.querySelector<HTMLElement>('[aria-label="More actions"]')!.click()
  await settle(15)
  bodyQ(testId).click()
  await settle(20)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchLoras.mockReset().mockResolvedValue({ items: [MODEL], total: 1, page: 1, page_size: 60, total_pages: 1 })
  api.fetchLoraDetails.mockReset().mockResolvedValue({ success: true, metadata: {} })
  api.fetchFolderIndex.mockReset().mockResolvedValue({ success: true, root: { count: 1, folders: {} } })
  api.fetchExcludedLoras.mockReset().mockResolvedValue({ items: [MODEL], total: 1 })
  api.setModelExcluded.mockReset().mockResolvedValue({ success: true })
  api.refreshLoraUpdates.mockReset().mockResolvedValue({ success: true, records: [{}], events: [] })
  api.autoOrganizeLoras.mockReset().mockResolvedValue({ success: true, dry_run: true, total: 1, success_count: 1, planned_moves: [{ model: 'Alpha', from: '/m/alpha.safetensors', to: '/m/FLUX.1 D/alpha.safetensors' }] })
  api.relinkModelCivitai.mockReset().mockResolvedValue({ success: true })
  api.setModelSourceUrl.mockReset().mockResolvedValue({ success: true })
  api.fetchLoraModelTypes.mockReset().mockResolvedValue([])
  api.pushLoraActiveFilters.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('LibraryView S6 Excluded, Check updates, Auto-organize and Link model', () => {
  it('opens native Excluded view and Back restores prior library without unexcluding', async () => {
    await mountLib()
    await openMoreAndClick('more-excluded-models')
    expect(document.body.querySelector('[data-testid="excluded-view"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-testid="excluded-card"]')).toHaveLength(1)
    expect(api.fetchExcludedLoras).toHaveBeenCalled()

    bodyQ('excluded-back').click()
    await settle(15)
    expect(document.body.querySelector('[data-testid="excluded-view"]')).toBeNull()
    expect(api.setModelExcluded).not.toHaveBeenCalled()
  })

  it('restoring from Excluded view calls unexclude and exits back to prior library', async () => {
    await mountLib()
    await openMoreAndClick('more-excluded-models')
    bodyQ('excluded-restore').click()
    await settle(25)
    expect(api.setModelExcluded).toHaveBeenCalledWith('/m/alpha.safetensors', false)
    expect(document.body.querySelector('[data-testid="excluded-view"]')).toBeNull()
  })

  it('Check updates for all prompts first-run confirm once, then gate toast Show updates sets updates=1', async () => {
    api.refreshLoraUpdates.mockResolvedValue({
      success: true,
      records: [{ model_id: 11 }],
      events: [{ kind: 'became_free' }],
    })
    await mountLib()
    await openMoreAndClick('more-check-updates-all')
    expect(document.body.querySelector('[data-testid="check-updates-confirm-dialog"]')).not.toBeNull()
    expect(api.refreshLoraUpdates).not.toHaveBeenCalled()

    bodyQ('check-updates-confirm-accept').click()
    await settle(30)
    expect(localStorage.getItem('lora_manager_ack_check_updates_for_all_models')).toBe('true')
    expect(api.refreshLoraUpdates).toHaveBeenCalledWith(expect.objectContaining({ force: false }))

    // Gate toast with Show updates action button.
    const toast = useToastStore()
    const gateToast = toast.items.find((t) => t.actionLabel && t.onAction)
    expect(gateToast).toBeTruthy()
    await gateToast!.onAction!()
    await settle(15)
    expect(readLibraryFilters(router.currentRoute.value.query).updatesOnly).toBe(true)
  })

  it('More menu Auto-organize opens native preview modal without calling API until Preview clicked', async () => {
    await mountLib()
    await openMoreAndClick('more-auto-organize')
    await settle(40)
    expect(document.body.querySelector('[data-testid="auto-organize-dialog"]')).not.toBeNull()
    expect(api.autoOrganizeLoras).not.toHaveBeenCalled()

    bodyQ('auto-organize-preview').click()
    await settle(30)
    expect(api.autoOrganizeLoras).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }))
    expect(document.body.querySelector('[data-testid="auto-organize-move-row"]')?.textContent).toContain('Alpha')
  })

  it('card Link model submenu opens LinkSourceDialog and submits relink for that model', async () => {
    await mountLib()
    const card = document.body.querySelector('[data-testid="model-card"]')!
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(10)
    const parent = bodyQ('card-menu-link-model')
    parent.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }))
    await settle(10)
    const relinkBtn = bodyQ('card-menu-link-civitai')
    relinkBtn.click()
    await settle(10)
    expect(document.body.querySelector('[data-testid="link-source-dialog"]')).not.toBeNull()

    const input = bodyQ<HTMLInputElement>('link-source-url-input')
    input.value = 'https://civitai.com/models/777?modelVersionId=888'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(5)
    bodyQ('link-source-submit').click()
    await settle(20)
    expect(api.relinkModelCivitai).toHaveBeenCalledWith('/m/alpha.safetensors', { modelId: 777, modelVersionId: 888, source: undefined })
  })
})
