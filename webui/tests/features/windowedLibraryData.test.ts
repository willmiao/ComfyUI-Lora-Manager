import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { fetchLoras } from '@/api/lora'
import { LORA_PAGE_SIZE, useLibraryData } from '@/features/library/useLibraryData'
import type { LibraryFilters } from '@/features/library/libraryQuery'

vi.mock('@/api/lora', () => ({
  fetchLoras: vi.fn(),
}))

const TOTAL = 200_000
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

async function flushMicrotasks(ms = 20) {
  await new Promise((r) => setTimeout(r, ms))
  await nextTick()
}

describe('useLibraryData windowed random-access pages', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(fetchLoras).mockReset().mockImplementation(async (params) => makePage(Number(params?.page ?? 1)))
  })

  it('fetches only window pages, supports jumping to deep pages without backfilling skipped pages, and keeps positional lookup exact', async () => {
    const windowRange = ref({ start: 0, end: 120 })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let api!: ReturnType<typeof useLibraryData>

    const Comp = defineComponent({
      setup() {
        api = useLibraryData(ref({ ...filters }), { windowRange })
        return () => h('div')
      },
    })
    const host = document.createElement('div')
    const app = createApp(Comp)
    app.use(createPinia())
    app.use(VueQueryPlugin, { queryClient })
    app.mount(host)

    try {
      await flushMicrotasks()
      expect(api.total.value).toBe(TOTAL)
      expect(api.getItemAt(0)?.file_path).toBe('/m/0.safetensors')
      expect(api.getItemAt(65)?.file_path).toBe('/m/65.safetensors')
      // Unloaded far page should NOT be loaded just because initial window loaded.
      expect(api.getItemAt(100_000)).toBeUndefined()

      vi.mocked(fetchLoras).mockClear()
      // Random-access jump straight to global item 100,000 (page ~1668 of 3334).
      windowRange.value = { start: 99_960, end: 100_120 }
      await flushMicrotasks(40)

      expect(api.getItemAt(100_050)?.file_path).toBe('/m/100050.safetensors')
      expect(api.getItemAt(99_970)?.file_path).toBe('/m/99970.safetensors')
      // Must NOT have fetched thousands of intermediate pages sequentially.
      const requestedPages = vi.mocked(fetchLoras).mock.calls
        .map((c) => Number(c[0]?.page ?? 0))
        .filter((p) => p > 1)
      expect(requestedPages.length).toBeGreaterThan(0)
      expect(requestedPages.length).toBeLessThan(20)
      for (const p of requestedPages) expect(p).toBeGreaterThan(1500)

      // Jumping to bottom page loads exact last item slot position.
      windowRange.value = { start: TOTAL - 60, end: TOTAL }
      await flushMicrotasks(40)
      expect(api.getItemAt(TOTAL - 1)?.file_path).toBe(`/m/${TOTAL - 1}.safetensors`)
      expect(api.loadedCount.value).toBeLessThan(2000)
    } finally {
      app.unmount()
      queryClient.clear()
    }
  })
})
