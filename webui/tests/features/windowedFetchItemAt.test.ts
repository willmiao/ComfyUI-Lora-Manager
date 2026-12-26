import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { fetchLoras } from '@/api/lora'
import { LORA_PAGE_SIZE, useLibraryData } from '@/features/library/useLibraryData'
import type { LibraryFilters } from '@/features/library/libraryQuery'

vi.mock('@/api/lora', () => ({
  fetchLoras: vi.fn(),
}))

const TOTAL = 20_000
const TOTAL_PAGES = Math.ceil(TOTAL / LORA_PAGE_SIZE)

const filters: LibraryFilters = {
  folder: '', search: '', sort: 'name:asc', favoritesOnly: false, updatesOnly: false,
  recursive: true, baseModels: [], modelTypes: [], tagInclude: [], tagExclude: [], tagLogic: 'any',
  autoTagInclude: [], autoTagExclude: [], license: {}, vlmModelId: '', vlmBaseModel: '', vlmLabel: '',
}

function makePage(page: number) {
  const items = []
  const startIdx = (page - 1) * LORA_PAGE_SIZE
  for (let i = 0; i < LORA_PAGE_SIZE && startIdx + i < TOTAL; i++) {
    const idx = startIdx + i
    items.push({ model_name: `M${idx}`, file_name: `m${idx}`, file_path: `/m/${idx}.safetensors`, folder: '' })
  }
  return { items, total: TOTAL, page, page_size: LORA_PAGE_SIZE, total_pages: TOTAL_PAGES }
}

async function flushMicrotasks(ms = 25) {
  await new Promise((r) => setTimeout(r, ms))
  await nextTick()
}

function mountData(options?: { enabled?: Ref<boolean>; windowRange?: Ref<{ start: number; end: number }> }) {
  const windowRange = options?.windowRange ?? ref({ start: 0, end: 120 })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let api!: ReturnType<typeof useLibraryData>
  const Comp = defineComponent({
    setup() {
      api = useLibraryData(ref({ ...filters }), { windowRange, enabled: options?.enabled })
      return () => h('div')
    },
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(Comp)
  app.use(createPinia())
  app.use(VueQueryPlugin, { queryClient })
  app.mount(host)
  return { api, app, host, queryClient, windowRange }
}

describe('useLibraryData global index lookup and single-page fetch', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(fetchLoras).mockReset().mockImplementation(async (params) =>
      makePage(Number(params?.page ?? 1)),
    )
  })

  it('maps file_path to global result index after window jump and fetches adjacent unmounted page without duplicate requests', async () => {
    const windowRange = ref({ start: 0, end: 120 })
    const { api, app, queryClient } = mountData({ windowRange })
    try {
      await flushMicrotasks(40)
      expect(api.getItemAt(0)?.file_path).toBe('/m/0.safetensors')
      expect(api.globalIndexByPath.value.get('/m/0.safetensors')).toBe(0)

      // Jump to page ~101 window (around index 6000).
      windowRange.value = { start: 6000, end: 6240 }
      await flushMicrotasks(40)

      const activePages = api.activePageNumbers.value
      const anchorIdx = activePages[1]! * LORA_PAGE_SIZE
      const anchorPath = `/m/${anchorIdx}.safetensors`
      // Global index is true result index, NOT 0-based position inside sliding window.
      expect(api.globalIndexByPath.value.get(anchorPath)).toBe(anchorIdx)

      // Choose a page well outside activePageNumbers to force network fetch.
      const outsidePage = Math.min(...activePages) - 2
      expect(outsidePage).toBeGreaterThanOrEqual(1)
      expect(activePages.includes(outsidePage)).toBe(false)
      const targetIdx = (outsidePage - 1) * LORA_PAGE_SIZE + 12

      vi.mocked(fetchLoras).mockClear()
      const [a, b] = await Promise.all([api.fetchItemAt(targetIdx), api.fetchItemAt(targetIdx + 1)])
      expect(a?.file_path).toBe(`/m/${targetIdx}.safetensors`)
      expect(b?.file_path).toBe(`/m/${targetIdx + 1}.safetensors`)
      const pageCalls = vi.mocked(fetchLoras).mock.calls.filter(
        (c) => Number(c[0]?.page) === outsidePage,
      )
      // Both lookups coalesce through TanStack fetchQuery cache into ONE request.
      expect(pageCalls.length).toBe(1)

      // Boundaries respected without network requests.
      vi.mocked(fetchLoras).mockClear()
      expect(await api.fetchItemAt(-1)).toBeUndefined()
      expect(await api.fetchItemAt(TOTAL)).toBeUndefined()
      expect(fetchLoras).not.toHaveBeenCalled()
    } finally {
      app.unmount()
      queryClient.clear()
    }
  })

  it('skips window list queries while disabled (e.g. masonry mode active)', async () => {
    const enabled = ref(false)
    const { app, queryClient } = mountData({ enabled })
    try {
      await flushMicrotasks(40)
      const windowCalls = vi.mocked(fetchLoras).mock.calls.filter(
        (c) => c[0]?.update_available_only !== true,
      )
      expect(windowCalls.length).toBe(0)
    } finally {
      app.unmount()
      queryClient.clear()
    }
  })
})
