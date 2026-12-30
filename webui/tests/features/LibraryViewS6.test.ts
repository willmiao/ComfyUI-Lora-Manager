import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import AppHeader from '@/app/AppHeader.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import { useFetchReportStore } from '@/stores/fetchReport'
import { useTaskStore } from '@/stores/tasks'
import { readLibraryFilters } from '@/features/library/libraryQuery'
import enCatalog from '../../../locales/en.json'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchLoraDetails: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchExcludedLoras: vi.fn(),
  fetchDuplicateGroups: vi.fn(),
  verifyDuplicateHashes: vi.fn(),
  setModelExcluded: vi.fn(),
  refreshLoraUpdates: vi.fn(),
  autoOrganizeLoras: vi.fn(),
  relinkModelCivitai: vi.fn(),
  setModelSourceUrl: vi.fn(),
  fetchLoraModelTypes: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  fetchAllCivitaiMetadata: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))

const MODEL: LoraModel = {
  model_name: 'Alpha', file_name: 'alpha', file_path: '/m/alpha.safetensors', folder: '',
  sha256: 'a'.repeat(64), preview_nsfw_level: 1, preview_url: '/p/a.jpg', civitai: { modelId: 11, name: 'V1' },
} as LoraModel

let wrapper: VueWrapper | null = null
let headerWrapper: VueWrapper | null = null
let piniaInstance: ReturnType<typeof createPinia>
let router: Router
let queryClient: QueryClient

async function mountLib() {
  const pinia = createPinia()
  piniaInstance = pinia
  setActivePinia(pinia)
  Object.assign(useUiStore().settings, { blur_mature_content: false })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ name: 'library', path: '/loras', component: LibraryView }] })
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

async function waitForBodyEl(testId: string): Promise<HTMLElement> {
  const deadline = Date.now() + 3000
  while (!document.body.querySelector(`[data-testid="${testId}"]`)) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${testId}`)
    await settle(25)
  }
  return document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!
}

async function mountHeaderAlongside() {
  headerWrapper = mount(AppHeader, {
    attachTo: document.body,
    global: { plugins: [piniaInstance, router, [VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  return headerWrapper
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

async function clickFetchToolbar(): Promise<void> {
  document.querySelector<HTMLElement>('[data-testid="toolbar-fetch-metadata"]')!.click()
  await settle(20)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchLoras.mockReset().mockResolvedValue({ items: [MODEL], total: 1, page: 1, page_size: 60, total_pages: 1 })
  api.fetchLoraDetails.mockReset().mockResolvedValue({ success: true, metadata: {} })
  api.fetchFolderIndex.mockReset().mockResolvedValue({ success: true, root: { count: 1, folders: {} } })
  api.fetchExcludedLoras.mockReset().mockResolvedValue({ items: [MODEL], total: 1 })
  api.fetchDuplicateGroups?.mockReset?.().mockResolvedValue({ success: true, duplicates: [], count: 0 })
  api.setModelExcluded.mockReset().mockResolvedValue({ success: true })
  api.refreshLoraUpdates.mockReset().mockResolvedValue({ success: true, records: [{}], events: [] })
  api.autoOrganizeLoras.mockReset().mockResolvedValue({ success: true, dry_run: true, total: 1, success_count: 1, planned_moves: [{ model: 'Alpha', from: '/m/alpha.safetensors', to: '/m/FLUX.1 D/alpha.safetensors' }] })
  api.relinkModelCivitai.mockReset().mockResolvedValue({ success: true })
  api.setModelSourceUrl.mockReset().mockResolvedValue({ success: true })
  api.fetchLoraModelTypes.mockReset().mockResolvedValue([])
  api.pushLoraActiveFilters.mockReset().mockResolvedValue(undefined)
  api.fetchAllCivitaiMetadata.mockReset().mockResolvedValue({ success: true, updated: 1, total: 1, processed: 1 })
})

afterEach(() => {
  wrapper?.unmount()
  headerWrapper?.unmount()
  headerWrapper = null
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('LibraryView S6 Excluded, Check updates, Auto-organize and Link model', () => {
  it('opens native Excluded view with ModelCard fallback & full menu, Back restores prior state', async () => {
    api.fetchExcludedLoras.mockResolvedValue({ items: [{ ...MODEL, preview_url: '' }], total: 1, total_pages: 1, page: 1 })
    await mountLib()
    await openMoreAndClick('global-menu-global-excluded')
    expect(document.body.querySelector('[data-testid="excluded-view"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-testid="excluded-card"]')).toHaveLength(1)
    expect(api.fetchExcludedLoras).toHaveBeenCalled()

    const cardEl = document.body.querySelector<HTMLElement>('[data-testid="excluded-grid"] [data-testid="model-card"]')!
    expect(cardEl).not.toBeNull()
    const img = cardEl.querySelector<HTMLImageElement>('[data-testid="card-image"]')!
    expect(img).not.toBeNull()
    expect(img.getAttribute('data-fallback')).toBe('true')
    expect(document.body.querySelector('[data-testid="toolbar-download"]')).toBeNull()

    // Right-click opens focused Excluded card context menu (F07 M6).
    cardEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }))
    await settle(15)
    expect(document.body.querySelector('[data-testid="excluded-card-context-menu"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="card-menu-restore"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="card-menu-exclude"]')).toBeNull()
    // Close context menu via Escape so Back button is unobstructed
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle(15)

    bodyQ('excluded-back').click()
    await settle(15)
    expect(document.body.querySelector('[data-testid="excluded-view"]')).toBeNull()
    expect(api.setModelExcluded).not.toHaveBeenCalled()
  })

  it('Excluded search and sort pass query params and reset to page 1', async () => {
    api.fetchExcludedLoras.mockResolvedValue({ items: [MODEL], total: 1, total_pages: 1, page: 1 })
    await mountLib()
    await openMoreAndClick('global-menu-global-excluded')
    api.fetchExcludedLoras.mockClear()
    await mountHeaderAlongside()

    const input = bodyQ<HTMLInputElement>('excluded-search-input')
    input.value = 'melkor'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(320)
    expect(api.fetchExcludedLoras).toHaveBeenCalledWith(1, 100, 'melkor', 'name:asc')

    api.fetchExcludedLoras.mockClear()
    const sel = bodyQ<HTMLSelectElement>('excluded-sort-select')
    sel.value = 'name:desc'
    sel.dispatchEvent(new Event('change', { bubbles: true }))
    await settle(30)
    expect(api.fetchExcludedLoras).toHaveBeenCalledWith(1, 100, 'melkor', 'name:desc')
  })

  it('restoring from Excluded view stays in Excluded with Undo re-exclude, Back exits to prior library', async () => {
    let excludedNow = true
    api.fetchExcludedLoras.mockImplementation(async () => ({
      items: excludedNow ? [MODEL] : [], total: excludedNow ? 1 : 0, total_pages: 1, page: 1,
    }))
    api.setModelExcluded.mockImplementation(async (_p: string, flag: boolean) => {
      excludedNow = Boolean(flag)
      return { success: true }
    })
    await mountLib()
    await openMoreAndClick('global-menu-global-excluded')
    bodyQ('excluded-restore').click()
    await settle(40)
    expect(api.setModelExcluded).toHaveBeenCalledWith('/m/alpha.safetensors', false)
    expect(document.body.querySelector('[data-testid="excluded-view"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-testid="excluded-card"]')).toHaveLength(0)

    // Undo toast re-excludes -> item returns to Excluded list
    const toastStore = useToastStore()
    const lastToast = toastStore.items.at(-1) as unknown as { actionLabel?: string; onAction?: () => Promise<void> }
    expect(lastToast?.actionLabel).toBe('Undo')
    expect(typeof lastToast?.onAction).toBe('function')
    excludedNow = false
    await lastToast.onAction!()
    await settle(30)
    expect(api.setModelExcluded).toHaveBeenCalledWith('/m/alpha.safetensors', true)
    expect(document.body.querySelectorAll('[data-testid="excluded-card"]')).toHaveLength(1)

    bodyQ('excluded-back').click()
    await settle(15)
    expect(document.body.querySelector('[data-testid="excluded-view"]')).toBeNull()
  })

  it('Global menu has native Find duplicates entry without classic bridge links or classic header icons', async () => {
    await mountLib()
    await openMoreAndClick('global-menu-global-duplicates')
    await waitForBodyEl('duplicates-workspace')
    expect(router.currentRoute.value.query.view).toBe('duplicates')
    expect(document.body.querySelector('[data-testid="excluded-view"]')).toBeNull()

    // Exit via workspace Back removes view=duplicates and restores main grid
    bodyQ('dup-back').click()
    await settle(25)
    expect(router.currentRoute.value.query.view).toBeUndefined()
    expect(document.body.querySelector('[data-testid="duplicates-workspace"]')).toBeNull()

    // No UI link or button on main library points to classic UI or open=duplicates/settings/help/doctor bridges
    const classicHrefs = [...document.body.querySelectorAll('a[href]')]
      .map((a) => a.getAttribute('href') || '')
      .filter((h) => h.includes('ui=legacy') || h.includes('ui=exit') || h.includes('open=duplicates') || h.includes('open=doctor') || h.includes('open=settings'))
    expect(classicHrefs).toEqual([])
  })

  it('Check updates for all prompts first-run confirm once, then the Dock card Show updates action sets updates=1', async () => {
    api.refreshLoraUpdates.mockResolvedValue({
      success: true,
      records: [{ model_id: 11 }],
      events: [{ kind: 'became_free' }],
    })
    await mountLib()
    await openMoreAndClick('global-menu-global-check-updates')
    expect(document.body.querySelector('[data-testid="check-updates-confirm-dialog"]')).not.toBeNull()
    expect(api.refreshLoraUpdates).not.toHaveBeenCalled()

    bodyQ('check-updates-confirm-accept').click()
    await settle(30)
    expect(localStorage.getItem('lora_manager_ack_check_updates_for_all_models')).toBe('true')
    expect(api.refreshLoraUpdates).toHaveBeenCalledWith(
      expect.objectContaining({ force: false, task_id: 'updates-check-all' }),
    )

    // Completion feedback lives on the Dock card: one Show updates action, no competing toast.
    const taskStore = useTaskStore()
    const task = taskStore.items.find((item) => item.id === 'updates-check-all')
    expect(task?.status).toBe('completed')
    expect(task?.actionLabel).toBe('Show updates')
    expect(useToastStore().items.some((t) => t.actionLabel)).toBe(false)
    taskStore.runActionHandler('updates-check-all')
    await settle(15)
    expect(readLibraryFilters(router.currentRoute.value.query).updatesOnly).toBe(true)
  })

  it('More menu Auto-organize opens native preview modal with auto dry-run and Refresh preview', async () => {
    await mountLib()
    await openMoreAndClick('global-menu-global-auto-organize')
    await waitForBodyEl('auto-organize-dialog')
    expect(api.autoOrganizeLoras).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }))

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

  it('keeps Fetch in the toolbar once, Bulk as an icon toggle, and filter chips borderless', async () => {
    await mountLib()
    expect(document.querySelector('[data-testid="toolbar-fetch-metadata"]')).toBeTruthy()
    const moreBtn = document.querySelector<HTMLElement>('[aria-label="More actions"]')!
    moreBtn.click()
    await settle(15)
    expect(document.body.querySelectorAll('[data-testid="toolbar-fetch-metadata"]')).toHaveLength(1)
    expect(document.querySelector('[data-testid="more-bulk-toggle"]')).toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle(15)

    const bulkBtn = document.querySelector<HTMLElement>('[data-testid="toolbar-bulk-toggle"]')!
    expect(bulkBtn.textContent?.trim()).toBe('')
    bulkBtn.click()
    await settle(20)
    expect(document.querySelector('[data-testid="bulk-toolbar-strip"]')).toBeTruthy()
    document.querySelector<HTMLElement>('[data-testid="toolbar-bulk-toggle"]')!.click()
    await settle(20)
    expect(document.querySelector('[data-testid="bulk-toolbar-strip"]')).toBeNull()
  })

  it('Fetch all metadata full success emits one completion toast with no start toast, View report action, or auto-opened modal', async () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    await mountLib()
    const toastStore = useToastStore()
    const reportStore = useFetchReportStore()
    toastStore.clearAll()
    await clickFetchToolbar()
    await settle(40)

    expect(api.fetchAllCivitaiMetadata).toHaveBeenCalledTimes(1)
    expect(reportStore.modalOpen).toBe(false)
    const msgs = toastStore.items.map((t) => t.message)
    expect(msgs).toEqual(['Metadata updated'])
    expect(toastStore.items.every((t) => !t.actionLabel && !t.onAction)).toBe(true)
    expect(msgs.some((m) => /item\(s\)|progress appears in Tasks/.test(m))).toBe(false)
  })

  it('Fetch all metadata all-skipped no-op emits one accurate info toast and no report action', async () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    api.fetchAllCivitaiMetadata.mockResolvedValue({
      success: true,
      updated: 0,
      skipped_count: 956,
      total: 956,
      processed: 956,
    })
    await mountLib()
    const reportStore = useFetchReportStore()
    const toastStore = useToastStore()
    toastStore.clearAll()
    await clickFetchToolbar()
    await settle(40)

    expect(reportStore.modalOpen).toBe(false)
    expect(reportStore.reports.size).toBe(0)
    const items = toastStore.items
    expect(items.map((t) => t.message)).toEqual(['All metadata is already up to date'])
    expect(items[0]?.kind).toBe('info')
    expect(items.every((t) => !t.actionLabel && !t.onAction)).toBe(true)
  })

  it('Fetch all metadata partial failure auto-opens report modal without a competing toast', async () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    api.fetchAllCivitaiMetadata.mockResolvedValue({
      success: true,
      updated: 1,
      failure_count: 2,
      failures: [{ name: 'A', error: 'HTTP 500' }],
      total: 3,
      processed: 3,
    })
    await mountLib()
    const reportStore = useFetchReportStore()
    useToastStore().clearAll()
    await clickFetchToolbar()
    await settle(40)

    expect(reportStore.modalOpen).toBe(true)
    const items = useToastStore().items
    expect(items.some((t) => t.kind === 'warning' || Boolean(t.actionLabel))).toBe(false)
    expect(items).toHaveLength(0)
  })

  it('Fetch all metadata timeout catch toast states server continuation without Tasks layout direction', async () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    api.fetchAllCivitaiMetadata.mockRejectedValue(new Error('Request timeout after 30000ms'))
    await mountLib()
    await clickFetchToolbar()
    await settle(30)

    const msgs = useToastStore().items.map((t) => t.message)
    expect(msgs).toContain('Metadata fetch continues on the server')
    expect(msgs.some((m) => m.includes('track progress in Tasks'))).toBe(false)
  })
})
