import { computed, toValue, type MaybeRefOrGetter, type Ref } from 'vue'
import { useInfiniteQuery } from '@tanstack/vue-query'
import type { LoraModel, ModelListResponse } from '@/api/types'
import { createModelApi } from '@/api/modelApi'
import { filterKey, type LibraryFilters } from './libraryQuery'
import { EMPTY_WILDCARD_MARKER } from './filterState'
import { LORA_PAGE_SIZE, listParamsFor, searchOptionsKey } from './useLibraryData'
import { useUiStore } from '@/stores/ui'

export interface UseMasonryDataOptions {
  enabled: Ref<boolean>
  apiPrefix?: MaybeRefOrGetter<string>
}

/**
 * Sequential infinite-scroll data source for Recipes Masonry, matching the
 * classic MasonryScroller model (contiguous pages from page 1, appended as the
 * user approaches the bottom). Windowed random-access `useQueries` remains used
 * by the fixed-pitch grid layout.
 */
export function useMasonryData(filters: Ref<LibraryFilters>, options: UseMasonryDataOptions) {
  const ui = useUiStore()
  const apiPrefix = computed(() => toValue(options.apiPrefix) || 'recipes')
  const modelApi = computed(() => createModelApi(apiPrefix.value))

  const query = useInfiniteQuery({
    queryKey: computed(() => [
      apiPrefix.value,
      'list',
      'masonry',
      filterKey(filters.value),
      searchOptionsKey(ui.searchOptions),
      Boolean(ui.settings.group_by_model),
    ]),
    enabled: computed(() => options.enabled.value),
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      if (filters.value.baseModels?.includes(EMPTY_WILDCARD_MARKER)) {
        return Promise.resolve({
          items: [],
          total: 0,
          page: pageParam,
          page_size: LORA_PAGE_SIZE,
          total_pages: 0,
        } as ModelListResponse)
      }
      return modelApi.value.list(
        listParamsFor(filters.value, pageParam, ui.settings, ui.searchOptions),
      )
    },
    getNextPageParam: (lastPage) => {
      if (!lastPage) return undefined
      const totalPages = lastPage.total_pages || Math.ceil((lastPage.total || 0) / LORA_PAGE_SIZE)
      return lastPage.page < totalPages ? lastPage.page + 1 : undefined
    },
    staleTime: 15_000,
    gcTime: 30_000,
  })

  const models = computed<LoraModel[]>(() => {
    const pages = query.data.value?.pages || []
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
  })

  const total = computed(() => {
    const pages = query.data.value?.pages || []
    for (const page of pages) {
      if (typeof page?.total === 'number') return page.total
    }
    return 0
  })

  const globalIndexByPath = computed(() => {
    const map = new Map<string, number>()
    const list = models.value
    for (let i = 0; i < list.length; i++) {
      const filePath = list[i]?.file_path
      if (filePath && !map.has(filePath)) map.set(filePath, i)
    }
    return map
  })

  const hasNextPage = computed(() => Boolean(query.hasNextPage.value))
  const isPending = computed(() => query.isPending.value && !models.value.length)
  const isFetching = computed(() => query.isFetching.value)
  const isFetchingNextPage = computed(() => query.isFetchingNextPage.value)
  const isError = computed(() => query.isError.value)
  const error = computed(() => (query.error.value as Error | null) ?? null)
  const isPlaceholderData = computed(() => Boolean(query.isPlaceholderData.value))

  function fetchNextPage(): Promise<unknown> {
    if (!options.enabled.value || !hasNextPage.value || isFetchingNextPage.value) {
      return Promise.resolve()
    }
    return query.fetchNextPage()
  }

  function refetch(): Promise<unknown> {
    return query.refetch()
  }

  async function fetchItemAt(index: number): Promise<LoraModel | undefined> {
    if (index < 0 || (total.value > 0 && index >= total.value)) return undefined
    let guard = 0
    while (index >= models.value.length && hasNextPage.value && guard < 10_000) {
      const before = models.value.length
      try {
        await query.fetchNextPage()
      } catch {
        break
      }
      if (models.value.length === before) break
      guard++
    }
    return models.value[index]
  }

  return {
    models,
    total,
    loadedCount: computed(() => models.value.length),
    globalIndexByPath,
    fetchItemAt,
    hasNextPage,
    isPending,
    isError,
    isFetching,
    isFetchingNextPage,
    isPlaceholderData,
    error,
    refetch,
    fetchNextPage,
    data: computed(() => (models.value.length || total.value > 0 ? { items: models.value, total: total.value } : undefined)),
  }
}
