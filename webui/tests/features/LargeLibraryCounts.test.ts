import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import FolderRail from '@/app/FolderRail.vue'
import FilterInspector from '@/features/library/components/FilterInspector.vue'
import { setI18nMessagesForTests } from '@/i18n'

const api = vi.hoisted(() => ({
  fetchFolderIndex: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  fetchAllFolderPaths: vi.fn(),
  fetchLoraRoots: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchBaseModels: vi.fn(),
  fetchLoraTopTags: vi.fn(),
  fetchLoraModelTypes: vi.fn(),
  searchLoraTags: vi.fn(),
  saveAppSettings: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))

let wrapper: VueWrapper | null = null
let queryClient: QueryClient

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

function deepTree(targetCount: number): Record<string, unknown> {
  return {
    count: 250_000,
    folders: {
      ParentFolderA: {
        count: targetCount,
        folders: {
          ParentFolderB: {
            count: targetCount,
            folders: {
              VeryDeepSubfolder: {
                count: targetCount,
                folders: { HugeChildFolderName: { count: targetCount, folders: {} } },
              },
            },
          },
        },
      },
    },
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', { header: { filter: { countTitle: '{name} — {count} models' } } })
  localStorage.clear()
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchFolderIndex.mockResolvedValue({ success: true, root: deepTree(199_876) })
  api.fetchUnifiedFolderNodes.mockResolvedValue([])
  api.fetchAllFolderPaths.mockResolvedValue([])
  api.fetchLoraRoots.mockResolvedValue({ roots: ['/models/loras'] })
  api.fetchCollectionOverview.mockResolvedValue({ lora_count: 250_000, checkpoint_count: 12, embedding_count: 34 })
  api.fetchBaseModels.mockResolvedValue([{ name: 'Illustrious', count: 184_500 }])
  api.fetchLoraTopTags.mockResolvedValue([{ tag: '1girl', count: 123_456 }])
  api.fetchLoraModelTypes.mockResolvedValue([{ type: 'lora', count: 245_678 }])
  api.searchLoraTags.mockResolvedValue([])
  api.saveAppSettings.mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Large library count badges (200K+)', () => {
  it('compacts deep folder count badges with exact count in tooltip and keeps root count exact', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const path = 'ParentFolderA/ParentFolderB/VeryDeepSubfolder/HugeChildFolderName'
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: { template: '<div/>' } }] })
    await router.push(`/loras?folder=${encodeURIComponent(path)}`)
    await router.isReady()
    wrapper = mount(FolderRail, {
      attachTo: document.body,
      global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
    })
    await settle(30)

    const rel = path
    const rowBtn = document.body.querySelector<HTMLButtonElement>(`[data-folder-rel="${rel}"] button[data-folder-select]`)!
    expect(rowBtn).toBeTruthy()
    const countSpan = Array.from(rowBtn.querySelectorAll('span')).find((s) => s.textContent === '200K')
    expect(countSpan).toBeTruthy()
    expect(countSpan!.getAttribute('title')).toContain('199,876')
    expect(countSpan!.getAttribute('title')).toContain('HugeChildFolderName')
    expect(document.querySelector('[data-testid="folder-root-row"]')?.textContent).toContain('250,000')
  })

  it('formats FilterInspector base/tag/type facet chip counts compactly with exact tooltips', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: FilterInspector }] })
    await router.push('/loras')
    await router.isReady()
    wrapper = mount(FilterInspector, {
      attachTo: document.body,
      global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
    })
    await settle(30)

    const baseChip = document.body.querySelector<HTMLButtonElement>('[data-testid="filter-base-chip"]')!
    expect(baseChip.textContent).toContain('185K')
    expect(baseChip.textContent).not.toContain('184500')
    const baseCountTitle = Array.from(baseChip.querySelectorAll('span')).map((s) => s.getAttribute('title')).find(Boolean)
    expect(baseCountTitle).toBe('Illustrious — 184,500 models')

    const typeChip = document.body.querySelector<HTMLButtonElement>('[data-testid="filter-type-chip"]')!
    expect(typeChip.textContent).toContain('246K')
    expect(typeChip.textContent).not.toContain('245678')

    const tagSpan = Array.from(document.querySelectorAll('[title="1girl — 123,456 models"]'))
    expect(tagSpan.length).toBeGreaterThan(0)
    expect(tagSpan[0]!.textContent).toBe('123K')
  })
})
