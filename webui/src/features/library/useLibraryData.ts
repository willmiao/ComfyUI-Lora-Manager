import {computed, nextTick, ref, toValue, watch, type MaybeRefOrGetter, type Ref, markRaw } from 'vue'
import { useQueries, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { AppSettings, LoraListParams, LoraModel, ModelListResponse } from '@/api/types'
import { createModelApi } from '@/api/modelApi'
import { filterKey, type LibraryFilters } from './libraryQuery'
import { EMPTY_WILDCARD_MARKER, licenseListQueryParams } from './filterState'
import { pagesForItemRange } from './virtualWindow'
import { useUiStore, type SearchOptions } from '@/stores/ui'

export const LORA_PAGE_SIZE = 60

export function searchOptionsKey(options: SearchOptions): string {
  return [options.filename, options.modelname, options.tags, options.creator, options.triggerWords].join('|')
}

function vlmBaseModelList(filters: LibraryFilters): string[] | undefined {
  if (filters.vlmModelId) return filters.vlmBaseModel ? [filters.vlmBaseModel] : undefined
  return filters.baseModels?.length ? [...filters.baseModels] : undefined
}

/** Translate URL state + preferences into the `/list` query contract. */
export function listParamsFor(
  filters: LibraryFilters,
  page: number,
  settings: AppSettings = {},
  searchOptions: SearchOptions = {
    filename: true,
    modelname: true,
    tags: true,
    creator: false,
    triggerWords: false,
  },
): LoraListParams {
  const vlmActive = Boolean(filters.vlmModelId)
  const licenseParams = licenseListQueryParams(filters.license || {})
  return {
    page,
    page_size: LORA_PAGE_SIZE,
    sort_by: vlmActive ? 'version_id:desc' : filters.sort,
    folder: vlmActive ? '' : filters.folder || '',
    recursive: vlmActive ? true : filters.recursive !== false,
    search: filters.search,
    fuzzy: true,
    favorites_only: filters.favoritesOnly,
    update_available_only: filters.updatesOnly,
    group_by_model: Boolean(settings.group_by_model) && !vlmActive,
    base_model: vlmBaseModelList(filters),
    model_type: filters.modelTypes?.length ? [...filters.modelTypes] : undefined,
    tag_include: filters.tagInclude?.length ? [...filters.tagInclude] : undefined,
    tag_exclude: filters.tagExclude?.length ? [...filters.tagExclude] : undefined,
    tag_logic: filters.tagLogic || 'any',
    auto_tag_include: filters.autoTagInclude?.length ? [...filters.autoTagInclude] : undefined,
    auto_tag_exclude: filters.autoTagExclude?.length ? [...filters.autoTagExclude] : undefined,
    credit_required: licenseParams.credit_required,
    allow_selling_generated_content: licenseParams.allow_selling_generated_content,
    license_permission: licenseParams.license_permission.length ? licenseParams.license_permission : undefined,
    lora_availability: filters.loraAvail?.length ? [...filters.loraAvail] : undefined,
    has_workflow: filters.hasWorkflow ? true : undefined,
    civitai_model_id: vlmActive ? filters.vlmModelId : undefined,
    search_filename: searchOptions.filename,
    search_modelname: searchOptions.modelname,
    search_tags: searchOptions.tags,
    search_creator: searchOptions.creator,
    search_trigger_words: searchOptions.triggerWords,
  }
}

/** Flatten infinite pages and de-duplicate models that shifted between pages. */
export function flattenModelPages(pages: ModelListResponse[] | undefined): LoraModel[] {
  if (!pages || pages.length === 0) return []
  const seen = new Set<string>()
  const out: LoraModel[] = []
  for (const page of pages) {
    for (const item of page?.items || []) {
      const key = item.file_path || `${item.folder || ''}/${item.file_name}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(item)
    }
  }
  return out
}

interface WindowedPageData {
  pageNumber: number
  data: ModelListResponse
}

export function useLibraryData(
  filters: Ref<LibraryFilters>,
  options?: {
    windowRange?: Ref<{ start: number; end: number }>
    apiPrefix?: MaybeRefOrGetter<string>
    enabled?: Ref<boolean>
  },
) {
  const ui = useUiStore()
  const queryClient = useQueryClient()
  const windowRange = options?.windowRange ?? ref({ start: 0, end: 120 })
  const enabled = options?.enabled ?? computed(() => true)
  const apiPrefix = computed(() => toValue(options?.apiPrefix) || 'loras')
  const modelApi = computed(() => createModelApi(apiPrefix.value))

  // Same base key prefix `['loras', 'list']` so every existing list invalidation
  // (favorite, metadata save, delete, refresh, etc.) also invalidates window pages.
  const baseQueryKey = computed(() => [
    apiPrefix.value,
    'list',
    'window',
    filterKey(filters.value),
    searchOptionsKey(ui.searchOptions),
    Boolean(ui.settings.group_by_model),
  ])

  const lastKnownTotal = ref(0)
  // Tracks filters that have resolved at least one page. Once loaded for the
  // current filter, window-page jumps never flip back into initial-loading state
  // (which would unmount the grid and make the browser clamp scrollTop back to 0).
  const loadedFilterKeys = new Set<string>()
  const loadedFilterVersion = ref(0)
  const lastCompatData = ref<{ items: LoraModel[]; total: number } | undefined>(undefined)

  const activePageNumbers = computed(() => {
    const totalPages = lastKnownTotal.value > 0 ? Math.max(1, Math.ceil(lastKnownTotal.value / LORA_PAGE_SIZE)) : undefined
    // Keep one page of prefetch on each side; row overscan already covers several screens.
    const prefetch = 1
    return pagesForItemRange(
      windowRange.value.start,
      windowRange.value.end,
      LORA_PAGE_SIZE,
      prefetch,
      totalPages,
    )
  })

  function fetchPageData(page: number, signal?: AbortSignal): Promise<ModelListResponse> {
    // Wildcard preset expanded to zero base models: short-circuit locally.
    if (filters.value.baseModels?.includes(EMPTY_WILDCARD_MARKER)) {
      return Promise.resolve({ items: [], total: 0, page, page_size: LORA_PAGE_SIZE, total_pages: 0 })
    }
    return modelApi.value.list(
      listParamsFor(filters.value, page, ui.settings, ui.searchOptions),
      signal,
    )
  }

  const pageQueries = useQueries({
    queries: () =>
      activePageNumbers.value.map((page) => ({
        queryKey: [...baseQueryKey.value, page] as const,
        queryFn: ({ signal }: { signal?: AbortSignal }): Promise<ModelListResponse> =>
          fetchPageData(page, signal),
        select: (data: ModelListResponse): WindowedPageData => {
          // Avoid deep reactive proxies over 60 rich item dicts per window page;
          // TanStack replaces page/item objects immutably on updates.
          if (Array.isArray(data.items)) markRaw(data.items)
          return { pageNumber: page, data }
        },
        enabled: enabled.value,
        staleTime: 15_000,
        gcTime: 30_000,
      })),
  })

  // Map keyed by pageNumber (read from select wrapper) so page-set transitions
  // can never mis-associate a query result with a neighboring page index.
  const pageDataMap = computed(() => {
    const map = new Map<number, ModelListResponse>()
    for (const q of pageQueries.value as Array<{ data?: WindowedPageData }>) {
      const entry = q.data
      if (entry && entry.data) map.set(entry.pageNumber, entry.data)
    }
    return map
  })

  watch(
    pageDataMap,
    (map) => {
      if (map.size > 0) {
        for (const d of map.values()) {
          if (typeof d.total === 'number' && d.total >= 0) {
            lastKnownTotal.value = d.total
            break
          }
        }
        const fk = filterKey(filters.value)
        if (!loadedFilterKeys.has(fk)) {
          loadedFilterKeys.add(fk)
          loadedFilterVersion.value += 1
        }
      }
    },
    { immediate: true, flush: 'sync' },
  )

  const total = computed(() => {
    for (const d of pageDataMap.value.values()) {
      if (typeof d.total === 'number') return d.total
    }
    return lastKnownTotal.value
  })

  const totalPages = computed(() =>
    total.value > 0 ? Math.max(1, Math.ceil(total.value / LORA_PAGE_SIZE)) : 0,
  )

  const models = computed(() => {
    const pagesInOrder = [...pageDataMap.value.keys()].sort((a, b) => a - b)
    const pages: ModelListResponse[] = []
    for (const p of pagesInOrder) {
      const d = pageDataMap.value.get(p)
      if (d) pages.push(d)
    }
    return flattenModelPages(pages)
  })

  // Loaded window-page items keyed by their global result index, so geometry
  // code (marquee selection) can map off-screen loaded cards back to layout
  // positions even when loaded pages are not contiguous.
  const loadedEntries = computed<Array<{ index: number; model: LoraModel }>>(() => {
    const out: Array<{ index: number; model: LoraModel }> = []
    const pageNumbers = [...pageDataMap.value.keys()].sort((a, b) => a - b)
    for (const pageNumber of pageNumbers) {
      const data = pageDataMap.value.get(pageNumber)
      if (!data || !Array.isArray(data.items)) continue
      const base = (pageNumber - 1) * LORA_PAGE_SIZE
      for (let i = 0; i < data.items.length; i++) {
        const model = data.items[i]
        if (model) out.push({ index: base + i, model })
      }
    }
    return out
  })

  const loadedCount = computed(() => models.value.length)
  const loadedPageCount = computed(() => pageDataMap.value.size)

  function getItemAt(index: number): LoraModel | undefined {
    if (index < 0) return undefined
    const map = pageDataMap.value
    const page = Math.floor(index / LORA_PAGE_SIZE) + 1
    const data = map.get(page)
    if (!data || !Array.isArray(data.items)) return undefined
    return data.items[index - (page - 1) * LORA_PAGE_SIZE]
  }

  // Global result-set index per loaded file_path (page offset within page), so
  // detail prev/next is not bounded by which window pages happen to be active.
  const globalIndexByPath = computed(() => {
    // Touch reactive window map so active page changes recompute the index.
    const activeMap = pageDataMap.value
    const map = new Map<string, number>()
    // Also include recently visited list pages still held in TanStack cache (gcTime 30s)
    // so detail items just scrolled out of the active window keep global indices.
    for (const [key, cached] of queryClient.getQueriesData({ queryKey: baseQueryKey.value })) {
      const pageNumber = Number((key as unknown[])[(key as unknown[]).length - 1])
      const data = (cached as { items?: LoraModel[] } | undefined) ?? (activeMap.get(pageNumber) as never)
      if (!Number.isInteger(pageNumber) || pageNumber < 1 || !data || !Array.isArray(data.items)) continue
      const base = (pageNumber - 1) * LORA_PAGE_SIZE
      for (let i = 0; i < data.items.length; i++) {
        const fp = data.items[i]?.file_path
        if (fp && !map.has(fp)) map.set(fp, base + i)
      }
    }
    for (const [pageNumber, data] of activeMap.entries()) {
      if (!data || !Array.isArray(data.items)) continue
      const base = (pageNumber - 1) * LORA_PAGE_SIZE
      for (let i = 0; i < data.items.length; i++) {
        const fp = data.items[i]?.file_path
        if (fp && !map.has(fp)) map.set(fp, base + i)
      }
    }
    return map
  })

  // O(1) cache lookup first, then single-page fetch via TanStack cache for
  // crossing window boundaries during detail prev/next without refetch storms.
  async function fetchItemAt(index: number): Promise<LoraModel | undefined> {
    if (index < 0 || (total.value > 0 && index >= total.value)) return undefined
    const local = getItemAt(index)
    if (local) return local
    const page = Math.floor(index / LORA_PAGE_SIZE) + 1
    const data = await queryClient.fetchQuery({
      queryKey: [...baseQueryKey.value, page] as const,
      queryFn: ({ signal }) => fetchPageData(page, signal),
      staleTime: 15_000,
      gcTime: 30_000,
    })
    if (!data || !Array.isArray(data.items)) return undefined
    return data.items[index - (page - 1) * LORA_PAGE_SIZE]
  }

  // Keep last non-empty compat payload fresh for smooth window/filter transitions.
  watch(
    [pageDataMap, models, total],
    ([map, m, t]) => {
      if (map.size > 0 && m.length > 0) {
        lastCompatData.value = { items: m, total: t }
      } else if (map.size > 0 && lastKnownTotal.value === 0) {
        lastCompatData.value = { items: m, total: t }
      }
    },
    { immediate: true },
  )

  // Footer/back-compat state derived from the active window pages.
  const hasNextPage = computed(() => {
    if (totalPages.value <= 0) return false
    const pages = activePageNumbers.value
    const maxActive = pages.length ? Math.max(...pages) : 1
    return maxActive < totalPages.value
  })

  const hasLoadedCurrentFilter = computed(() => {
    void loadedFilterVersion.value
    return loadedFilterKeys.has(filterKey(filters.value))
  })
  const isPending = computed(() => !hasLoadedCurrentFilter.value && !firstError.value)
  const isFetching = computed(() => (pageQueries.value as Array<{ isFetching?: boolean }>).some((q) => q.isFetching))
  const isFetchingNextPage = computed(() => isFetching.value && !isPending.value)
  const firstError = computed(() => {
    for (const q of pageQueries.value as Array<{ error?: unknown; isError?: boolean }>) {
      if (q.error) return q.error
    }
    return null
  })
  const isError = computed(() => Boolean(firstError.value))
  const isPlaceholderData = computed(() => !hasLoadedCurrentFilter.value && lastCompatData.value !== undefined)
  const listDataCompat = computed(() => lastCompatData.value)

  async function refetchWindow() {
    await queryClient.invalidateQueries({ queryKey: baseQueryKey.value })
  }

  async function fetchNextWindowPage() {
    if (totalPages.value > 0) {
      const pages = activePageNumbers.value
      const maxActive = pages.length ? Math.max(...pages) : 1
      if (maxActive >= totalPages.value) return
      const nextPage = maxActive + 1
      const endIdx = nextPage * LORA_PAGE_SIZE
      windowRange.value = { start: windowRange.value.start, end: Math.max(windowRange.value.end, endIdx) }
    } else {
      windowRange.value = { start: windowRange.value.start, end: windowRange.value.end + LORA_PAGE_SIZE * 2 }
    }
    await nextTick()
  }

  // Facade matching the fields of useInfiniteQuery's result consumed by LibraryView.
  const listQuery = {
    isPending,
    isError,
    error: firstError,
    isFetchingNextPage,
    isFetching,
    isPlaceholderData,
    data: listDataCompat,
    refetch: refetchWindow,
    fetchNextPage: fetchNextWindowPage,
  }

  const updatesCountQuery = useQuery({
    queryKey: computed(() => [apiPrefix.value, 'updates-count']),
    queryFn: () =>
      modelApi.value.list({
        page: 1,
        page_size: 1,
        sort_by: 'date:desc',
        update_available_only: true,
        recursive: true,
      }),
    select: (response) => response.total,
    staleTime: 60_000,
  })

  return {
    listQuery,
    models,
    loadedEntries,
    total,
    totalPages,
    loadedCount,
    loadedPageCount,
    hasNextPage,
    getItemAt,
    globalIndexByPath,
    fetchItemAt,
    activePageNumbers,
    updatesCountQuery,
    updatesCount: computed(() => Number(updatesCountQuery.data.value) || 0),
  }
}
