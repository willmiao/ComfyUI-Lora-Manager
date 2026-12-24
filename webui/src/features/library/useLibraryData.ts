import { computed, type Ref } from 'vue'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/vue-query'
import type { AppSettings, LoraListParams, LoraModel, ModelListResponse } from '@/api/types'
import { fetchLoras } from '@/api/lora'
import { filterKey, type LibraryFilters } from './libraryQuery'
import { EMPTY_WILDCARD_MARKER, licenseListQueryParams } from './filterState'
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

export function useLibraryData(filters: Ref<LibraryFilters>) {
  const ui = useUiStore()

  const queryKey = computed(() => [
    'loras',
    'list',
    filterKey(filters.value),
    searchOptionsKey(ui.searchOptions),
    Boolean(ui.settings.group_by_model),
  ])

  const listQuery = useInfiniteQuery(() => ({
    queryKey: queryKey.value,
    queryFn: ({ pageParam, signal }: { pageParam: unknown; signal?: AbortSignal }) => {
      // Wildcard preset expanded to zero base models: return empty result locally
      // instead of sending the sentinel marker to the backend.
      if (filters.value.baseModels?.includes(EMPTY_WILDCARD_MARKER)) {
        const page = Number(pageParam)
        return Promise.resolve<ModelListResponse>({ items: [], total: 0, page, page_size: LORA_PAGE_SIZE, total_pages: 0 })
      }
      return fetchLoras(listParamsFor(filters.value, Number(pageParam), ui.settings, ui.searchOptions), undefined, signal)
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage: ModelListResponse) =>
      lastPage && lastPage.page < lastPage.total_pages ? lastPage.page + 1 : undefined,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  }))

  const models = computed(() => flattenModelPages(listQuery.data.value?.pages))
  const total = computed(() => listQuery.data.value?.pages?.[0]?.total ?? 0)
  const loadedCount = computed(() => models.value.length)
  const hasNextPage = computed(() => Boolean(listQuery.hasNextPage.value))

  const updatesCountQuery = useQuery({
    queryKey: ['loras', 'updates-count'],
    queryFn: () =>
      fetchLoras({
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
    total,
    loadedCount,
    hasNextPage,
    updatesCountQuery,
    updatesCount: computed(() => Number(updatesCountQuery.data.value) || 0),
  }
}
