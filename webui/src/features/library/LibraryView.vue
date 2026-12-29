<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowReactive, watch, type CSSProperties } from 'vue'
import { useTriggerFocusRestore } from '@/lib/triggerFocus'
import { useRoute, useRouter } from 'vue-router'
import { useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/vue-query'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CloudDownload,
  Download,
  Upload,
  Ellipsis,
  House,
  LoaderCircle,
  RefreshCw,
  RotateCw,
  SearchX,
  Star,
  TriangleAlert,
  WifiOff,
  X,
  Search,
  SquareCheck,
  EyeOff,
  Files,
  FileText,
  FolderOpen,
  FolderX,
  FolderTree,
  Layers,
  Link2,
  PanelLeft,
  Shield,
  Stethoscope,
} from '@lucide/vue'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import ModelCard from './components/ModelCard.vue'
import ModelCardSkeleton from './components/ModelCardSkeleton.vue'
import ModelContextMenu from './components/ModelContextMenu.vue'
import { normalizeFetchSummary } from './metadataFetchReport'
import { useFetchReportStore } from '@/stores/fetchReport'
import { bindFetchReportTaskAction } from './fetchReportTasks'
import AppContextMenu from '@/components/AppContextMenu.vue'
import BackToTopButton from '@/components/BackToTopButton.vue'
import BulkBaseModelDialog from './components/BulkBaseModelDialog.vue'
import ModelConfirmDialog from './components/ModelConfirmDialog.vue'
import LinkSourceDialog from '@/features/detail/components/LinkSourceDialog.vue'
const FilterInspector = defineAsyncComponent(() => import('./components/FilterInspector.vue'))
const BulkTagsDialog = defineAsyncComponent(() => import('./components/BulkTagsDialog.vue'))
const MoveModelDialog = defineAsyncComponent(() => import('./components/MoveModelDialog.vue'))
const AutoOrganizeDialog = defineAsyncComponent(
  () => import('./components/AutoOrganizeDialog.vue'),
)
import NodeSelectorPopover from './components/NodeSelectorPopover.vue'
import QuantizationPopover from './components/QuantizationPopover.vue'
import ModelRatingPopover from './components/ModelRatingPopover.vue'
import AppConfirmDialog from '@/components/AppConfirmDialog.vue'
import { bulkDeleteConfirmCopy, bulkDoneSummaryText, deletedToastText, libraryPluralNoun, moveDoneToastText } from './libraryNounCopy'
import RecipeRematchSummaryDialog from '@/features/recipes/components/RecipeRematchSummaryDialog.vue'
import { importWizardState } from '@/features/recipes/recipeImportState'
import { useRecipeActions } from '@/features/recipes/useRecipeActions'
import { recipeFromModel } from '@/api/recipeModelApi'
import {
  startRematchAllRecipes,
  cancelRematchAllRecipes,
  fetchRematchProgress,
  rematchRecipesBulk,
} from '@/features/recipes/recipeApi'
import { isRematchNoop, normalizeRematchSummary, type RematchSummaryData } from '@/features/recipes/rematchSummary'
import { reimportRecipes } from '@/features/recipes/recipeReimport'
import { collectRecipeMissingLoraStats } from '@/features/recipes/recipeDownloads'
import type { RecipeSummary } from '@/features/recipes/recipeTypes'
import { autoOrganizeSummaryModal, closeAutoOrganizeSummaryModal, runAutoOrganizeApply } from './autoOrganizeRunner'
const ModelDetailSheet = defineAsyncComponent(
  () => import('@/features/detail/ModelDetailSheet.vue'),
)
const RecipeDetailSheet = defineAsyncComponent(
  () => import('@/features/recipes/components/RecipeDetailSheet.vue'),
)
const FilenameTemplateDialog = defineAsyncComponent(
  () => import('@/features/library/components/FilenameTemplateDialog.vue'),
)
const DuplicatesWorkspace = defineAsyncComponent(() => import('@/features/duplicates/components/DuplicatesWorkspace.vue'))
const ExampleImportDialog = defineAsyncComponent(
  () => import('@/features/detail/components/ExampleImportDialog.vue'),
)
import { useSidebarStore } from '@/stores/sidebar'
import { mergeExtraFoldersIntoTree, siblingLevelFolders } from './folderActions'
import {
  buildFolderTree,
  cleanupExampleImageFolders,
  collectBatchIds,
  fetchPriorityTags,
  openExampleImagesFolder,
  saveAppSettings,
  setModelSourceUrl,
  undoDeleteBatch,
  type BaseModelOption,
  type UpdateVersionItem,
} from '@/api/lora'
import { createModelApi } from '@/api/modelApi'
import {
  modelDetailPrefixKey,
  modelDetailQueryKey,
  modelFolderTreeKey,
  modelListPrefixKey,
} from '@/api/queryKeys'
import { pageStorageKeys } from '@/lib/storageKeys'
import type { FolderNode, LoraListParams, LoraModel, ModelListResponse, SortValue } from '@/api/types'
import { useTaskStore } from '@/stores/tasks'
import StartupMetadataPrompt from '@/features/startup/components/StartupMetadataPrompt.vue'
import { fetchModelSources } from '@/api/lora'
import { enrichSourceMenuState } from '@/lib/modelSource'
import { requestEnrichModels } from './agentEnrichRunner'
import { clearNativeTextSelection } from '@/lib/nativeSelection'
import { buildBulkMenuItems } from './bulkActions'
import {
  isTinyMarquee,
  marqueeIntersectsBox,
  marqueeScrollVelocity,
  normalizeMarqueeRect,
  shouldBeginMarquee,
  type MarqueeRect,
} from './marquee'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import {
  addNodeClassExclusion,
  fetchWorkflowRegistry,
  filterLoraTargetNodes,
  updateLoraCode,
  WorkflowBridgeError,
  type LoraTargetNode,
  type NodeReference,
} from '@/api/workflow'
import { getCivitaiTarget } from '@/lib/model'
import { civitaiHostFromSettings } from '@/lib/civitaiUrl'
import { copyText } from '@/lib/clipboard'
import {
  activateWildcard,
  bulkSetWildcardsActive,
  deactivateWildcard,
  fetchSettingsSnapshot,
  fetchWorkflowDocument,
  restoreWorkflowDownloaded,
  sendWorkflowToComfy,
  updateWorkflowFromComfy,
} from '@/api/resourcePages'
import { buildLoraSyntax } from '@/lib/syntax'
import { getSubtypeBadge } from '@/lib/model'
import { getModelLibraryProfile, profileForRoutePath, rootLabelText } from './modelLibraryProfile'
import { buildModelCopyPayload, executePreparedModelSend, prepareModelSend, type PreparedModelSend } from './modelCopySend'
import { fetchRootList } from '@/api/settingsExtras'
import type { DetailResourceKind } from '@/features/detail/overviewCapabilities'
import { i18nState, t } from '@/i18n'
import { formatCompactCount, formatCount } from '@/lib/format'
import { filterKey, useLibraryRouteState, type LibraryFilters } from './libraryQuery'
import { activeFilterCount, EMPTY_WILDCARD_MARKER, filtersToClassicShape, LORA_AVAILABILITY_OPTIONS } from './filterState'
import { readStorage, writeStorage } from '@/runtime/theme'
import { useEverTrue } from '@/lib/useEverTrue'
import { runtime } from '@/runtime/adapter'
import type { LinkInputResult } from '@/features/detail/linkSource'
import {
  acknowledgeCheckUpdatesAll,
  formatGateEventsText,
  hasAcknowledgedCheckUpdatesAll,
  summarizeGateEvents,
} from './updateChecks'
import { batchSummaryState, downloadWizardState } from '@/features/download/downloadUiState'
import {
  adjacentModelPath,
  decodeLegacyModelHash,
  queryWithDetailModel,
  queryWithoutDetailModel,
  readDetailModelQuery,
} from './detailLink'
import type { CardMenuActionId } from './modelActions'
import { listParamsFor, searchOptionsKey, useLibraryData } from './useLibraryData'
import { useMasonryData } from './useMasonryData'
import { useVirtualMasonry } from './useVirtualMasonry'
import { useVirtualRows, type VirtualGridRow } from './useVirtualRows'
import { createRangeThrottle } from './virtualWindow'
import { computeGridColumns } from './gridDensity'
import { matchesExactClientFilters } from './clientFilterMatch'
import { useSelectionStore } from '@/stores/selection'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'

const queryClient = useQueryClient()
const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const sidebar = useSidebarStore()
const selection = useSelectionStore()
const toast = useToastStore()
const taskStore = useTaskStore()

const props = withDefaults(defineProps<{ apiPrefix?: string }>(), { apiPrefix: '' })
const apiPrefix =
  props.apiPrefix ||
  (typeof route.meta?.apiPrefix === 'string' ? route.meta.apiPrefix : '') ||
  profileForRoutePath(route.path)?.apiPrefix ||
  'loras'
const profile = getModelLibraryProfile(apiPrefix)
const modelApi = createModelApi(apiPrefix)
const storageKeys = pageStorageKeys(profile.pageType)
const folderTreeKey = modelFolderTreeKey(apiPrefix)
const rootLabel = rootLabelText(apiPrefix)
const isRecipeLibrary = computed(() => apiPrefix === 'recipes')
const recipeActions = useRecipeActions()
const storedRecipeLayout = readStorage('lm-recipes-layout')
const userSetRecipeLayout = ref(false)
const recipeLayout = ref<'grid' | 'masonry'>(
  storedRecipeLayout === 'masonry'
    ? 'masonry'
    : !storedRecipeLayout && (ui.settings as { recipes_layout?: string }).recipes_layout === 'masonry'
      ? 'masonry'
      : 'grid',
)
const isRecipeMasonry = computed(() => isRecipeLibrary.value && recipeLayout.value === 'masonry')

watch(
  () => (ui.settings as { recipes_layout?: string }).recipes_layout,
  (backendLayout) => {
    // Until the user explicitly picks a layout (or a saved local preference exists),
    // follow the backend recipes_layout setting.
    if (userSetRecipeLayout.value || readStorage('lm-recipes-layout')) return
    if (backendLayout === 'grid' || backendLayout === 'masonry') recipeLayout.value = backendLayout
  },
)

function setRecipeLayout(value: unknown): void {
  if (value === 'grid' || value === 'masonry') {
    userSetRecipeLayout.value = true
    recipeLayout.value = value
    writeStorage('lm-recipes-layout', value)
  }
}

const rematchAllBusy = ref(false)
const REMATCH_ALL_TASK_ID = 'recipe-rematch-all'

async function onRematchAllRecipes(): Promise<void> {
  if (rematchAllBusy.value) return
  rematchAllBusy.value = true
  let cancelled = false
  taskStore.upsert({
    id: REMATCH_ALL_TASK_ID,
    kind: 'bulk',
    title: t('globalContextMenu.rematchRecipes.label', {}),
    status: 'running',
    progress: null,
    detail: t('globalContextMenu.rematchRecipes.loading', {}),
    canCancel: true,
    createdAt: Date.now(),
  })
  taskStore.registerCancelHandler(REMATCH_ALL_TASK_ID, async () => {
    cancelled = true
    await cancelRematchAllRecipes().catch(() => {})
    taskStore.patch(REMATCH_ALL_TASK_ID, {
      status: 'cancelled',
      canCancel: false,
      detail: t('webui.tasks.statusCancelled', {}),
    })
  })

  try {
    await startRematchAllRecipes()
    let outcome: 'completed' | 'cancelled' | 'error' | 'timeout' = 'timeout'
    let sawProgress = false
    let errorDetail = ''

    for (let i = 0; i < 400; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1200))
      if (cancelled || taskStore.items.find((item) => item.id === REMATCH_ALL_TASK_ID)?.status === 'cancelled') {
        outcome = 'cancelled'
        break
      }
      const progress = await fetchRematchProgress()
      if (!progress) {
        // Backend clears finished progress to null (404) a few seconds after a terminal status.
        if (sawProgress || i >= 4) {
          outcome = 'completed'
          break
        }
        continue
      }
      sawProgress = true
      const status = String(progress.status || '').toLowerCase()
      const isRunning = status
        ? status === 'started' || status === 'processing'
        : !(progress.is_running === false || progress.running === false)

      const rawPercent = Number(progress.progress ?? progress.percent)
      let pct: number | null = Number.isFinite(rawPercent) && rawPercent >= 0 && rawPercent <= 100 ? rawPercent : null
      const processed = Number(progress.processed ?? progress.current)
      const totalCount = Number(progress.total)
      if (pct === null && Number.isFinite(processed) && Number.isFinite(totalCount) && totalCount > 0) {
        pct = Math.min(100, Math.round((processed / totalCount) * 100))
      }

      if (!isRunning || status === 'completed' || status === 'cancelled' || status === 'error') {
        if (status === 'error') {
          outcome = 'error'
          errorDetail = String(progress.error || progress.message || '')
        } else if (status === 'cancelled') {
          outcome = 'cancelled'
        } else {
          outcome = 'completed'
        }
        break
      }

      taskStore.patch(REMATCH_ALL_TASK_ID, {
        progress: pct,
        detail: pct !== null
          ? t('webui.library.autoOrganize.progressDetail', { processed: processed || Math.round(pct), total: totalCount || 100 })
          : t('globalContextMenu.rematchRecipes.loading', {}),
        canCancel: true,
      })
    }

    if (outcome === 'completed') {
      taskStore.patch(REMATCH_ALL_TASK_ID, { status: 'completed', progress: 100, canCancel: false, detail: t('webui.recipes.rematchDone', {}) })
      toast.success(t('webui.recipes.rematchDone', {}))
      await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    } else if (outcome === 'cancelled') {
      taskStore.patch(REMATCH_ALL_TASK_ID, { status: 'cancelled', canCancel: false, detail: t('webui.tasks.statusCancelled', {}) })
      toast.info(t('webui.tasks.statusCancelled', {}))
    } else if (outcome === 'error') {
      taskStore.patch(REMATCH_ALL_TASK_ID, { status: 'error', canCancel: false, errorText: errorDetail || t('webui.recipes.rematchFailed', {}) })
      toast.error(errorDetail || t('webui.recipes.rematchFailed', {}))
    } else {
      taskStore.patch(REMATCH_ALL_TASK_ID, { status: 'cancelled', canCancel: false, detail: t('webui.tasks.statusCancelled', {}) })
      toast.info(t('globalContextMenu.rematchRecipes.loading', {}))
    }
  } catch (error) {
    taskStore.patch(REMATCH_ALL_TASK_ID, { status: 'error', canCancel: false, errorText: (error as Error)?.message || t('webui.recipes.rematchFailed', {}) })
    toast.error((error as Error)?.message || t('webui.recipes.rematchFailed', {}))
  } finally {
    taskStore.unregisterCancelHandler(REMATCH_ALL_TASK_ID)
    rematchAllBusy.value = false
  }
}

async function reimportRecipeFromCardMenu(recipe: RecipeSummary): Promise<void> {
  try {
    const res = await reimportRecipes([recipe])
    if (res.failed > 0 || res.completed === 0) {
      throw new Error(t('toast.recipes.reimportBulkFailed', {}))
    }
    toast.success(t('webui.menu.metadataRefreshed', {}))
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    await queryClient.invalidateQueries({ queryKey: folderTreeKey })
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.menu.metadataRefreshFailed', {}))
  }
}

function onRecipeShareCard(model: LoraModel): void {
  const r = recipeFromModel(model)
  if (r) void recipeActions.shareRecipe(r.id)
}

function onRecipeDetailClose(): Promise<unknown> {
  const p = closeDetail()
  if (String(filters.value.sort).startsWith('opened')) {
    void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  }
  return p
}

function onRecipeDetailDeleted(): void {
  closeCardMenu()
  void closeDetail()
  void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  void queryClient.invalidateQueries({ queryKey: folderTreeKey })
}
const detailResourceKind = apiPrefix as DetailResourceKind
const pageTitle = computed(() =>
  apiPrefix === 'loras' ? t('webui.library.title', {}) : (profile.pluralNounKey ? t(profile.pluralNounKey, {}) : profile.pluralNounFallback),
)

const { filters, update, setFolder, setSort, setFavoritesOnly, setUpdatesOnly, setRecursive, setBaseModels } =
  useLibraryRouteState(profile.pageType)
const gridWindowRange = ref({ start: 0, end: 60 })
const {
  listQuery: windowListQuery,
  models: windowModels,
  loadedEntries: windowLoadedEntries,
  total: windowTotal,
  loadedCount: windowLoadedCount,
  hasNextPage: windowHasNextPage,
  getItemAt,
  updatesCount,
  globalIndexByPath,
  fetchItemAt,
} = useLibraryData(filters, {
  windowRange: gridWindowRange,
  apiPrefix,
  enabled: computed(() => !isRecipeMasonry.value),
})
const masonryData = useMasonryData(filters, {
  enabled: isRecipeMasonry,
  apiPrefix,
})

const models = computed<LoraModel[]>(() =>
  isRecipeMasonry.value ? masonryData.models.value : windowModels.value,
)
const total = computed(() =>
  isRecipeMasonry.value ? masonryData.total.value : windowTotal.value,
)
const loadedCount = computed(() =>
  isRecipeMasonry.value ? masonryData.loadedCount.value : windowLoadedCount.value,
)
const hasNextPage = computed(() =>
  isRecipeMasonry.value ? masonryData.hasNextPage.value : windowHasNextPage.value,
)
const listQuery = {
  isPending: computed(() => (isRecipeMasonry.value ? masonryData.isPending.value : windowListQuery.isPending.value)),
  isError: computed(() => (isRecipeMasonry.value ? masonryData.isError.value : windowListQuery.isError.value)),
  error: computed(() => (isRecipeMasonry.value ? masonryData.error.value : windowListQuery.error.value)),
  isFetchingNextPage: computed(() =>
    isRecipeMasonry.value ? masonryData.isFetchingNextPage.value : windowListQuery.isFetchingNextPage.value,
  ),
  isFetching: computed(() => (isRecipeMasonry.value ? masonryData.isFetching.value : windowListQuery.isFetching.value)),
  isPlaceholderData: computed(() =>
    isRecipeMasonry.value ? masonryData.isPlaceholderData.value : windowListQuery.isPlaceholderData.value,
  ),
  data: computed(() => (isRecipeMasonry.value ? masonryData.data.value : windowListQuery.data.value)),
  refetch: () => (isRecipeMasonry.value ? masonryData.refetch() : windowListQuery.refetch()),
  fetchNextPage: () => (isRecipeMasonry.value ? masonryData.fetchNextPage() : windowListQuery.fetchNextPage()),
}

const scrollEl = ref<HTMLElement | null>(null)
const masonrySectionEl = ref<HTMLElement | null>(null)
const sentinelEl = ref<HTMLElement | null>(null)
const favoriteOverrides = reactive<Record<string, boolean>>({})
const pendingFavorites = reactive(new Set<string>())
const bulkFavoriteBusy = ref(false)

const isPending = computed(() => listQuery.isPending.value)
const isError = computed(() => listQuery.isError.value)
const isFetchingNextPage = computed(() => listQuery.isFetchingNextPage.value)
const listError = computed(() => listQuery.error.value as Error | null)

const displayModels = computed<LoraModel[]>(() =>
  models.value.map((model) => {
    const override = favoriteOverrides[model.file_path]
    if (override === undefined || override === model.favorite) return model
    return { ...model, favorite: override }
  }),
)

const modelByPath = computed(() => {
  const map = new Map<string, LoraModel>()
  for (const model of displayModels.value) map.set(model.file_path, model)
  return map
})

// ---------------------------------------------------------------------------
// All-matching selection scope
// ---------------------------------------------------------------------------
let selectionScopeSpec: { key: string; params: LoraListParams } | null = null

function makeSelectionScopeSpec(): { key: string; params: LoraListParams } {
  const params = listParamsFor(filters.value, 1, ui.settings, ui.searchOptions)
  return { key: `${apiPrefix}:${JSON.stringify(params)}`, params }
}

const selectionScopeKey = computed(() => {
  const params = listParamsFor(filters.value, 1, ui.settings, ui.searchOptions)
  return `${apiPrefix}:${JSON.stringify(params)}`
})

function fallbackModelForPath(filePath: string): LoraModel {
  const fileName = filePath.split(/[\\/]/).pop() || filePath
  const stem = fileName.replace(/\.[^.]+$/, '')
  return {
    file_path: filePath,
    file_name: stem,
    model_name: stem,
    folder: '',
  } as LoraModel
}

function selectAllMatching(): void {
  if (!selection.bulkMode) selection.enterBulk()
  const spec = makeSelectionScopeSpec()
  selectionScopeSpec = spec
  const allLoaded = total.value > 0 && loadedCount.value >= total.value
  const loadedIds = allLoaded ? displayModels.value.map((model) => model.file_path) : null
  selection.selectAllMatching(spec.key, total.value, async () => {
    if (loadedIds) return loadedIds
    const result = await modelApi.listPaths(spec.params)
    return result.paths
  })
}

async function resolveSelectionPaths(): Promise<string[]> {
  try {
    return await selection.resolvePaths()
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.bulk.selectionResolveFailed', {}))
    return []
  }
}

async function fetchAllMatchingModels(spec: { key: string; params: LoraListParams }): Promise<LoraModel[]> {
  const pageSize = 100
  const first = await modelApi.list({ ...spec.params, page: 1, page_size: pageSize })
  const totalPages = first.total_pages || Math.ceil((first.total || 0) / pageSize)
  const out: LoraModel[] = [...first.items]
  const pageNumbers: number[] = []
  for (let page = 2; page <= totalPages; page++) pageNumbers.push(page)
  for (let i = 0; i < pageNumbers.length; i += 6) {
    const chunk = pageNumbers.slice(i, i + 6)
    const responses = await Promise.all(
      chunk.map((page) =>
        modelApi.list({ ...spec.params, page, page_size: pageSize }),
      ),
    )
    for (const response of responses) out.push(...response.items)
  }
  const seen = new Set<string>()
  return out.filter((model) => {
    if (!model?.file_path || seen.has(model.file_path)) return false
    seen.add(model.file_path)
    return true
  })
}

async function resolveSelectionModels(): Promise<LoraModel[]> {
  const paths = await resolveSelectionPaths()
  if (!paths.length) return []
  const byPath = new Map<string, LoraModel>()
  for (const model of displayModels.value) byPath.set(model.file_path, model)
  for (const [key, model] of selectedModelCache.entries()) {
    if (!byPath.has(key)) byPath.set(key, model)
  }
  const missing = paths.some((path) => !byPath.has(path))
  if (missing && selection.allMatching && selectionScopeSpec && selectionScopeSpec.key === selection.scopeKey) {
    try {
      const all = await fetchAllMatchingModels(selectionScopeSpec)
      for (const model of all) byPath.set(model.file_path, model)
    } catch (error) {
      toast.error((error as Error)?.message || t('webui.bulk.selectionResolveFailed', {}))
    }
  }
  return paths.map((path) => byPath.get(path) || fallbackModelForPath(path))
}

watch(selectionScopeKey, (key) => {
  if (selection.allMatching && selection.scopeKey !== key) {
    selection.clear()
  }
})

// Cache snapshots ONLY for selected items (never every browsed model), so memory
// stays proportional to selection size rather than scroll history. shallowReactive
// keeps Map.set/delete reactive without deep-wrapping model payloads.
const selectedModelCache = shallowReactive(new Map<string, LoraModel>())
watch(
  [() => [...selection.selected], modelByPath],
  ([selectedPaths]) => {
    const selectedSet = new Set(selectedPaths)
    for (const key of [...selectedModelCache.keys()]) {
      if (!selectedSet.has(key)) selectedModelCache.delete(key)
    }
    for (const p of selectedPaths) {
      const m = modelByPath.value.get(p)
      if (m && selectedModelCache.get(p) !== m) selectedModelCache.set(p, m)
    }
  },
  { immediate: true, flush: 'sync' },
)

// ---------------------------------------------------------------------------
// Model detail focus view + deep links (`?model=` and legacy `#model=`)
// ---------------------------------------------------------------------------
const detailPath = computed(() => readDetailModelQuery(route.query))
const detailModel = computed(() => (detailPath.value ? modelByPath.value.get(detailPath.value) || null : null))
const detailGlobalIndex = computed(() => {
  if (!detailPath.value) return -1
  const indexMap = isRecipeMasonry.value ? masonryData.globalIndexByPath.value : globalIndexByPath.value
  return indexMap.get(detailPath.value) ?? -1
})
// Keep the last known index while the open detail item is still in the list.
// An edit can make the item leave the active filter (for example changing a
// recipe base model while filtering missing base models); the stale index then
// acts as the insertion point for prev/next navigation instead of disabling it.
const detailNavAnchor = ref<{ path: string; index: number } | null>(null)
watch(
  [detailPath, detailGlobalIndex],
  ([path, index]) => {
    if (!path) {
      detailNavAnchor.value = null
      return
    }
    if (index >= 0) detailNavAnchor.value = { path, index }
  },
  { immediate: true },
)
const detailMissingIndex = computed(() => {
  if (detailGlobalIndex.value >= 0) return -1
  const anchor = detailNavAnchor.value
  if (!anchor || anchor.path !== detailPath.value) return -1
  return anchor.index
})
const detailHasPrev = computed(
  () => detailGlobalIndex.value > 0 || detailMissingIndex.value > 0,
)
const detailHasNext = computed(() => {
  if (detailGlobalIndex.value >= 0) {
    return total.value <= 0 || detailGlobalIndex.value < total.value - 1
  }
  const anchor = detailMissingIndex.value
  return anchor >= 0 && (total.value <= 0 || anchor < total.value)
})
const detailFavorite = computed(() => {
  if (!detailPath.value) return false
  const override = favoriteOverrides[detailPath.value]
  if (override !== undefined) return override
  return Boolean(detailModel.value?.favorite)
})
const detailFavoritePending = computed(() => (detailPath.value ? pendingFavorites.has(detailPath.value) : false))
// Pass the effective favorite while the model is in the grid OR an override
// exists (a deep-linked model can be favorited before it is in the loaded list).
const detailFavoriteProp = computed<boolean | undefined>(() => {
  if (detailModel.value) return detailFavorite.value
  if (detailPath.value && favoriteOverrides[detailPath.value] !== undefined) return detailFavorite.value
  return undefined
})

function closeDetail(): Promise<unknown> {
  if (!detailPath.value) return Promise.resolve()
  return router.replace({ path: route.path, query: queryWithoutDetailModel(route.query), hash: '' }).catch(() => {})
}

function pushDetail(filePath: string, mode: 'push' | 'replace' = 'push'): void {
  if (!filePath) return
  closeCardMenu()
  const location = { path: route.path, query: queryWithDetailModel(route.query, filePath), hash: '' }
  if (mode === 'push') void router.push(location)
  else void router.replace(location)
}

function openDetail(target: LoraModel | string): void {
  pushDetail(typeof target === 'string' ? target : target.file_path, 'push')
}

let detailNavToken = 0
async function stepDetail(direction: 'prev' | 'next'): Promise<void> {
  const delta = direction === 'prev' ? -1 : 1
  const currentIdx = detailGlobalIndex.value
  let targetIdx: number
  if (currentIdx < 0) {
    const missingIdx = detailMissingIndex.value
    if (missingIdx >= 0) {
      // The open item dropped out of the filtered list. The retained index is
      // the slot it used to occupy: prev is the item before it, next is the
      // item that shifted into its slot.
      targetIdx = direction === 'prev' ? missingIdx - 1 : missingIdx
      if (targetIdx < 0 || (total.value > 0 && targetIdx >= total.value)) return
    } else {
      const path = adjacentModelPath(
        displayModels.value.map((model) => model.file_path),
        detailPath.value,
        direction,
      )
      if (path) pushDetail(path, 'replace')
      return
    }
  } else {
    targetIdx = currentIdx + delta
    if (targetIdx < 0 || (total.value > 0 && targetIdx >= total.value)) return
  }
  const originPath = detailPath.value
  const token = ++detailNavToken
  try {
    const targetModel = isRecipeMasonry.value
      ? await masonryData.fetchItemAt(targetIdx)
      : await fetchItemAt(targetIdx)
    if (token !== detailNavToken || detailPath.value !== originPath || !targetModel) return
    pushDetail(targetModel.file_path, 'replace')
  } catch {
    // Keep the current detail open if the adjacent page fails to load.
  }
}

function onDetailPrev(): void {
  void stepDetail('prev')
}

function onDetailNext(): void {
  void stepDetail('next')
}

function onDetailToggleFavorite(filePath: string, next: boolean): void {
  setFavorite(filePath, next)
}

function consumeLegacyModelHash(): void {
  if (typeof window === 'undefined') return
  const decoded = decodeLegacyModelHash(window.location.hash)
  if (!decoded) return
  // Strip the legacy hash without losing the library query state.
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
  if (detailPath.value !== decoded) pushDetail(decoded, 'replace')
}

// ---------------------------------------------------------------------------
// Right-click card menu
// ---------------------------------------------------------------------------
const cardMenu = ref<{ filePath: string; x: number; y: number } | null>(null)
const globalMenu = ref<{ x: number; y: number } | null>(null)
const filenameDialogScope = ref<string[] | null>(null)

function closeGlobalMenu(): void { globalMenu.value = null }


const moreItemClass = 'flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none transition-colors data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink disabled:opacity-50'

// Classic-aligned global maintenance menu: maintenance jobs first, view entries second, Group by model fixed at bottom.
const featureSettingKey = computed(() => profile.enableSettingKey || '')
const featureRootsQuery = useQuery({
  queryKey: computed(() => [apiPrefix, 'roots'] as const),
  queryFn: () => modelApi.roots(),
  enabled: computed(() => Boolean(featureSettingKey.value)),
  retry: false,
  staleTime: 15_000,
})
const featureDisabled = computed(() => {
  if (!featureSettingKey.value) return false
  if (!Object.keys(ui.settings || {}).length) return false
  return (ui.settings as Record<string, unknown>)[featureSettingKey.value] === false
})
const featureNoPaths = computed(
  () =>
    Boolean(featureSettingKey.value) &&
    !featureDisabled.value &&
    featureRootsQuery.isSuccess.value &&
    (featureRootsQuery.data.value?.roots?.length ?? 0) === 0,
)
const featureBannerVisible = computed(
  () => (featureDisabled.value || featureNoPaths.value) && !excludedMode.value && !duplicatesMode.value,
)
const enablingFeature = ref(false)

const featureBannerCopy = computed(() => {
  const noPaths = featureNoPaths.value && !featureDisabled.value
  const standalone = Boolean(ui.settings.standalone_mode)
  if (apiPrefix === 'other') {
    if (!noPaths) {
      return {
        mode: 'enable' as const,
        title: t('other.disabled.title', {}),
        description: t('other.disabled.description', {}),
        hint: t('other.disabled.hint', {}),
        buttonLabel: t('other.disabled.enableButton', {}),
      }
    }
    return {
      mode: 'open-settings' as const,
      title: t('other.noPaths.title', {}),
      description: standalone ? t('other.noPaths.descriptionStandalone', {}) : t('other.noPaths.descriptionComfyUI', {}),
      hint: standalone ? t('other.noPaths.hintStandalone', {}) : t('other.noPaths.hintComfyUI', {}),
      buttonLabel: t('other.noPaths.openSettings', {}),
    }
  }
  if (apiPrefix === 'workflows') {
    if (!noPaths) {
      return {
        mode: 'enable' as const,
        title: t('workflows.disabled.title', {}),
        description: t('workflows.disabled.description', {}),
        hint: t('workflows.disabled.hint', {}),
        buttonLabel: t('workflows.disabled.enableButton', {}),
      }
    }
    return {
      mode: 'open-settings' as const,
      title: t('workflows.noPaths.title', {}),
      description: t('workflows.noPaths.description', {}),
      hint: t('workflows.noPaths.hint', {}),
      buttonLabel: t('workflows.noPaths.openSettings', {}),
    }
  }
  if (apiPrefix === 'wildcards') {
    if (!noPaths) {
      return {
        mode: 'enable' as const,
        title: t('wildcards.disabled.title', {}),
        description: t('wildcards.disabled.description', {}),
        hint: t('wildcards.disabled.hint', {}),
        buttonLabel: t('wildcards.disabled.enableButton', {}),
      }
    }
    return {
      mode: 'open-settings' as const,
      title: t('wildcards.noPaths.title', {}),
      description: t('wildcards.noPaths.description', {}),
      hint: '',
      buttonLabel: t('wildcards.noPaths.openSettings', {}),
    }
  }
  return { mode: 'enable' as const, title: '', description: '', hint: '', buttonLabel: '' }
})

function onFeatureBannerAction(): void {
  if (featureBannerCopy.value.mode === 'open-settings') {
    ui.openSettings('library', apiPrefix === 'workflows' ? 'workflow_path' : '')
    return
  }
  void onEnableFeature()
}

async function onEnableFeature(): Promise<void> {
  if (!featureSettingKey.value || enablingFeature.value) return
  enablingFeature.value = true
  try {
    await saveAppSettings({ [featureSettingKey.value]: true })
    const fresh = await fetchSettingsSnapshot()
    ui.setSettings(fresh)
    void modelApi.scan({ fullRebuild: false })
    await queryClient.invalidateQueries()
    void featureRootsQuery.refetch()
  } catch (error) {
    const message = (error as Error)?.message || ''
    if (apiPrefix === 'workflows') toast.error(t('workflows.disabled.enableFailed', { message }))
    else if (apiPrefix === 'wildcards') toast.error(t('wildcards.disabled.enableFailed', { message }))
    else toast.error(t('other.disabled.enableFailed', { message }))
  } finally {
    enablingFeature.value = false
  }
}

const globalMenuItems = computed<ContextMenuActionItem[]>(() => {
  if (isRecipeLibrary.value) {
    return [
      {
        id: 'global-rematch-recipes',
        label: t('globalContextMenu.rematchRecipes.label', {}),
        group: 0,
        icon: Link2,
        disabled: rematchAllBusy.value,
      },
    ]
  }
  const allItems: ContextMenuActionItem[] = [
    {
      id: 'global-examples',
      label: t('loras.contextMenu.downloadExamples', {}),
      group: 0,
      icon: Download,
      children: [
          { id: 'global-examples-missing', label: t('loras.contextMenu.downloadMissingExamples', {}), group: 0, icon: Download, testid: 'global-menu-global-examples-missing' },
          { id: 'global-examples-force', label: t('loras.contextMenu.reprocessExamples', {}), group: 0, icon: RefreshCw, testid: 'global-menu-global-examples-force' },
      ],
    },
      { id: 'global-check-updates', label: t('loras.contextMenu.checkUpdates', {}), group: 0, icon: RotateCw },
    { id: 'global-apply-template', label: t('webui.bulk.applyFilenameTemplateSelected', {}), group: 0, icon: FileText },
    { id: 'global-fetch-licenses', label: t('globalContextMenu.fetchMissingLicenses.label', {}), group: 0, icon: Shield },
      { id: 'global-cleanup-folders', label: t('webui.cleanupExamples.menuItem', {}), group: 0, icon: FolderX },
    { id: 'global-fetch-all', label: t('webui.fetchAll.menuItem', {}), group: 0, icon: CloudDownload },
    { id: 'global-auto-organize', label: t('webui.autoOrganize.title', {}), group: 1, icon: FolderTree },
    { id: 'global-excluded', label: t('webui.excluded.menuItem', {}), group: 1, icon: EyeOff },
    { id: 'global-duplicates', label: t('loras.controls.duplicates.title', {}), group: 1, icon: Files },
    { id: 'global-group-by-model', label: t('globalContextMenu.groupByModel.label', {}), group: 2, icon: Layers, checked: Boolean(ui.settings.group_by_model) },
  ]
  return allItems.filter((item) => {
    if (item.id === 'global-apply-template' && !profile.supportsFilenameTemplate) return false
    if ((item.id === 'global-examples' || item.id === 'global-cleanup-folders') && !profile.supportsExamples) return false
    if (item.id === 'global-excluded' && !profile.supportsExclude) return false
    return true
  })
})

const fetchLicensesBusy = ref(false)
async function onFetchMissingLicenses(): Promise<void> {
  if (fetchLicensesBusy.value) return
  fetchLicensesBusy.value = true
  try {
    const res = await modelApi.fetchMissingLicenses()
    const count = Array.isArray(res.updated) ? res.updated.length : 0
    if (count > 0) {
      toast.success(t('globalContextMenu.fetchMissingLicenses.success', { count, typePlural: (profile.pluralNounKey ? t(profile.pluralNounKey, {}) : profile.pluralNounFallback) }))
      void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    } else {
      toast.info(t('globalContextMenu.fetchMissingLicenses.none', { typePlural: (profile.pluralNounKey ? t(profile.pluralNounKey, {}) : profile.pluralNounFallback) }))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('globalContextMenu.fetchMissingLicenses.error', { typePlural: (profile.pluralNounKey ? t(profile.pluralNounKey, {}) : profile.pluralNounFallback), message: '' }))
  } finally {
    fetchLicensesBusy.value = false
  }
}

function onGlobalMenuSelect(id: string): void {
  closeGlobalMenu()
  switch (id) {
    case 'global-rematch-recipes': void onRematchAllRecipes(); break
    case 'global-check-updates': void runCheckUpdatesAll(); break
    case 'global-group-by-model': void toggleGroupByModel(); break
    case 'global-excluded': enterExcludedView(); break
    case 'global-duplicates': enterDuplicatesMode(); break
    case 'global-auto-organize': openAutoOrganizeModal([]); break
    case 'global-apply-template': filenameDialogScope.value = []; break
    case 'global-fetch-all': void onFetchAllMetadata(); break
    case 'global-fetch-licenses': void onFetchMissingLicenses(); break
    case 'global-examples-missing': void onGlobalExampleSync(false); break
    case 'global-examples-force': void onGlobalExampleSync(true); break
    case 'global-cleanup-folders': void onCleanupExampleFolders(); break
  }
}

const cardMenuModel = computed(() => {
  const fp = cardMenu.value?.filePath
  if (!fp) return null
  return modelByPath.value.get(fp) || excludedItems.value.find((m) => m.file_path === fp) || null
})
const cardMenuIsExcluded = computed(() => excludedMode.value || Boolean(cardMenuModel.value?.exclude))
const cardMenuFavorite = computed(() => {
  const model = cardMenuModel.value
  if (!model) return false
  return favoriteOverrides[model.file_path] ?? Boolean(model.favorite)
})

const modelSourcesQuery = useQuery({
  queryKey: ['model-sources'],
  queryFn: () => fetchModelSources(),
  staleTime: 5 * 60 * 1000,
})
const cardMenuEnrichState = computed(() => {
  const base = enrichSourceMenuState(cardMenuModel.value, modelSourcesQuery.data.value, t)
  if (base.disabled) return base
  return ui.settings.llm_configured === false
    ? { disabled: false, hint: t('webui.agentEnrich.setupHint', {}) }
    : {}
})

function onRequestEnrichModels(models: LoraModel[]): void {
  void requestEnrichModels(
    models,
    modelSourcesQuery.data.value,
    ui.settings,
    (next) => ui.setSettings(next),
    { tasks: taskStore, toasts: toast, queryClient, apiPrefix },
  )
}

function closeCardMenu(): void {
  cardMenu.value = null
}

const bulkMenu = ref<{ x: number; y: number } | null>(null)

function closeBulkMenu(): void {
  bulkMenu.value = null
}

function onGridContextMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  // Leave native edit context menus inside text fields intact.
  if (target?.closest('input, textarea')) return
  const card = target?.closest<HTMLElement>('[data-file-path]')
  const filePath = card?.dataset.filePath
  event.preventDefault()
  if (isRecipeLibrary.value) {
    closeCardMenu()
    closeBulkMenu()
    closeGlobalMenu()
    if (!filePath) {
      if (target?.closest('button, a, [role="dialog"], [role="menu"]')) return
      globalMenu.value = { x: event.clientX, y: event.clientY }
      return
    }
    if (selection.bulkMode) {
      // Classic parity: right-clicking a selected card in bulk mode opens the
      // bulk menu; right-clicking unselected cards suppresses native menu only.
      if (selection.isSelected(filePath)) {
        bulkMenu.value = { x: event.clientX, y: event.clientY }
      }
      return
    }
    const recipeModel = modelByPath.value.get(filePath)
    if (!recipeModel || !recipeFromModel(recipeModel)) return
    cardMenu.value = { filePath, x: event.clientX, y: event.clientY }
    return
  }
  if (selection.bulkMode && !excludedMode.value) {
    closeCardMenu()
    closeGlobalMenu()
    // Selected card -> Bulk menu; blank area -> Global menu; unselected card -> suppress native menu only.
    if (!filePath) {
      globalMenu.value = { x: event.clientX, y: event.clientY }
      return
    }
    if (!selection.isSelected(filePath)) return
    closeBulkMenu()
    bulkMenu.value = { x: event.clientX, y: event.clientY }
    return
  }
  if (!filePath) {
    if (target?.closest('button, a, [role="dialog"], [role="menu"]')) return
    closeCardMenu()
    closeBulkMenu()
    if (excludedMode.value || duplicatesMode.value) return
    // Global context menu on blank grid background (Board 16 / F07 M1)
    globalMenu.value = { x: event.clientX, y: event.clientY }
    return
  }
  if (excludedMode.value) {
    const excludedModel = excludedItems.value.find((m) => m.file_path === filePath)
    if (!excludedModel) return
    closeBulkMenu()
    closeGlobalMenu()
    cardMenu.value = { filePath, x: event.clientX, y: event.clientY }
    return
  }
  const known = modelByPath.value.has(filePath)
  if (!known) return
  closeBulkMenu()
  closeGlobalMenu()
  cardMenu.value = { filePath, x: event.clientX, y: event.clientY }
}

async function copyWithToast(value: string, message: string): Promise<void> {
  try {
    await copyText(value)
    toast.success(message)
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}))
  }
}

function onCardMenuSelect(id: CardMenuActionId): void {
  const model = cardMenuModel.value
  const menuPos = cardMenu.value ? { x: cardMenu.value.x, y: cardMenu.value.y } : undefined
  closeCardMenu()
  if (!model) return
  const recipe = isRecipeLibrary.value ? recipeFromModel(model) : null
  if (String(id) === 'check-updates') {
    void onSingleCardCheckUpdates(model)
    return
  }
  switch (id) {
    case 'rematch-metadata':
      if (recipe) void recipeActions.rematchOne(recipe)
      break
    case 'reimport-metadata':
      if (recipe) void reimportRecipeFromCardMenu(recipe)
      break
    case 'share-recipe':
      if (recipe) void recipeActions.shareRecipe(recipe.id)
      break
    case 'send-image':
      if (recipe) void recipeActions.sendImage(recipe)
      break
    case 'view-recipe':
      openDetail(model)
      break
    case 'download-missing':
      if (recipe) void recipeActions.openDownloadMissingForRecipe(recipe)
      break
    case 'workflow-open-comfy':
      void onOpenWorkflowInComfy(model)
      break
    case 'workflow-copy':
      void onCopyWorkflowJson(model)
      break
    case 'workflow-update-from-comfy':
      void onUpdateWorkflowFromComfy(model)
      break
    case 'workflow-restore':
      confirmState.targets = [model]
      confirmState.filePaths = [model.file_path]
      confirmState.kind = 'restore-workflow'
      confirmState.busy = false
      confirmState.error = ''
      confirmState.open = true
      break
    case 'wildcard-details':
      openDetail(model)
      break
    case 'wildcard-toggle-active':
      void onToggleWildcardCard(model)
      break
    case 'enrich-hf-llm':
      onRequestEnrichModels([model])
      break
    case 'open-example-images':
      void onOpenExampleImagesSmart(model)
      break
    case 'download-examples-missing':
      void onCardDownloadExamples(model, false)
      break
    case 'download-examples-force':
      void onCardDownloadExamples(model, true)
      break
    case 'copy-syntax':
      void onCopySyntax(model)
      break
    case 'send-append':
      if (recipe) void recipeActions.sendRecipeSyntax(recipe.id, 'append')
      else void sendModelsToWorkflow([model], 'append', menuPos)
      break
    case 'send-replace':
      if (recipe) void recipeActions.sendRecipeSyntax(recipe.id, 'replace')
      else void sendModelsToWorkflow([model], 'replace', menuPos)
      break
    case 'replace-preview':
      triggerReplacePreview(model)
      break
    case 'set-rating':
      openModelRating(model, menuPos)
      break
    case 'refresh-metadata':
      void onRefreshModelMetadata(model)
      break
    case 'edit-precision':
      openQuantization(model, menuPos)
      break
    case 'toggle-favorite':
      onToggleFavorite(model)
      break
    case 'open-source':
      onOpenSource(model)
      break
    case 'move-model':
      openMoveDialog([model.file_path])
      break
    case 'move-other':
      void openMoveOtherDialog(model)
      break
    case 'link-civitai':
      openCardLinkDialog('civitai', model)
      break
    case 'link-source':
      openCardLinkDialog('source', model)
      break
    case 'link-model':
      break
    case 'exclude':
      openConfirmDialog('exclude', [model])
      break
    case 'delete':
      openConfirmDialog('delete', [model])
      break
    case 'restore':
      void restoreExcludedModel(model)
      break
  }
}

/* ---------------------------------------------------------------------------
 * S1 workflow send, model rating, quantization and preview replacement
 * ------------------------------------------------------------------------- */

function patchModelInListCache(filePath: string, patch: Partial<LoraModel>): void {
  queryClient.setQueriesData({ queryKey: modelListPrefixKey(apiPrefix) }, (old: unknown) => {
    if (!old || typeof old !== 'object') return old
    const asInfinite = old as InfiniteData<ModelListResponse>
    if (Array.isArray(asInfinite.pages)) {
      return {
        ...asInfinite,
        pages: asInfinite.pages.map((page) => ({
          ...page,
          items: Array.isArray(page.items)
            ? page.items.map((item) => (item.file_path === filePath ? { ...item, ...patch } : item))
            : page.items,
        })),
      }
    }
    const asPage = old as ModelListResponse
    if (Array.isArray(asPage.items)) {
      return {
        ...asPage,
        items: asPage.items.map((item) => (item.file_path === filePath ? { ...item, ...patch } : item)),
      }
    }
    return old
  })
}

const previewFileInput = ref<HTMLInputElement | null>(null)
const previewUploadTarget = ref<LoraModel | null>(null)
const previewUploadBusy = ref(false)

function triggerReplacePreview(model: LoraModel): void {
  if (previewUploadBusy.value) return
  previewUploadTarget.value = model
  const input = previewFileInput.value
  if (!input) return
  input.value = ''
  input.click()
}

function onPreviewFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  const model = previewUploadTarget.value
  input.value = ''
  previewUploadTarget.value = null
  if (file && model) void uploadCardPreview(model, file)
}

async function uploadCardPreview(model: LoraModel, file: File): Promise<void> {
  if (previewUploadBusy.value) return
  const isAllowed = file.type.startsWith('image/') || file.type === 'video/mp4'
  if (!isAllowed) {
    toast.error(
      t('toast.api.previewDropInvalid', { name: file.name }),
    )
    return
  }
  previewUploadBusy.value = true
  try {
    const result = await modelApi.replacePreview(
      model.file_path,
      file,
      model.preview_nsfw_level ?? 0,
      file.name,
      { type: 'upload' },
    )
    const cacheBusted = result.preview_url
      ? `${result.preview_url}${result.preview_url.includes('?') ? '&' : '?'}t=${Date.now()}`
      : undefined
    if (cacheBusted) patchModelInListCache(model.file_path, { preview_url: cacheBusted })
    void queryClient.invalidateQueries({ queryKey: modelDetailQueryKey(apiPrefix, model.file_path) })
    toast.success(t('toast.api.previewUpdated', {}))
  } catch (error) {
    toast.error(
      t('webui.detail.setPreviewFailed', { message: (error as Error)?.message || '' }),
    )
  } finally {
    previewUploadBusy.value = false
  }
}

function onDropPreview(model: LoraModel, file: File): void {
  void uploadCardPreview(model, file)
}

async function onOpenExampleImagesFolder(model: LoraModel): Promise<void> {
  if (!model.sha256) {
    toast.warning(t('webui.detail.ratingNeedsHash', {}))
    return
  }
  try {
    const result = await openExampleImagesFolder(model.sha256)
    if (result.mode === 'clipboard' && result.path) {
      await copyWithToast(result.path, t('uiHelpers.exampleImages.copiedPath', { path: result.path }))
      return
    }
    if (result.mode === 'uri' && result.uri) {
      if (result.uri.startsWith('http://') || result.uri.startsWith('https://')) {
        window.open(result.uri, '_blank', 'noopener,noreferrer')
      } else {
        await copyWithToast(result.uri, t('uiHelpers.exampleImages.copiedUri', { uri: result.uri }))
      }
      return
    }
    toast.success(t('uiHelpers.exampleImages.opened', {}))
  } catch (error) {
    toast.error((error as Error)?.message || t('uiHelpers.exampleImages.failedToOpen', {}))
  }
}

const quantPop = reactive<{ open: boolean; x: number; y: number; model: LoraModel | null; busy: boolean }>({
  open: false,
  x: 0,
  y: 0,
  model: null,
  busy: false,
})

function openQuantization(model: LoraModel, pos?: { x: number; y: number }): void {
  quantPop.model = model
  quantPop.x = pos?.x ?? 220
  quantPop.y = pos?.y ?? 120
  quantPop.open = true
}

async function onQuantSave(value: string | null): Promise<void> {
  if (quantPop.busy) return
  const model = quantPop.model
  if (!model) return
  quantPop.busy = true
  try {
    const result = await modelApi.saveMetadata(model.file_path, { quantization: value })
    const nextQuant =
      (typeof result.quantization === 'string' && result.quantization) || (value === null ? '' : value)
    const nextSource =
      typeof result.quantization_source === 'string' || result.quantization_source === null
        ? result.quantization_source
        : nextQuant
          ? 'manual'
          : null
    patchModelInListCache(model.file_path, { quantization: nextQuant, quantization_source: nextSource })
    void queryClient.invalidateQueries({ queryKey: modelDetailQueryKey(apiPrefix, model.file_path) })
    quantPop.open = false
    toast.success(t('webui.card.quantSaved', {}))
  } catch (error) {
    toast.error((error as Error)?.message || t('modelCard.favorites.updateFailed', {}))
  } finally {
    quantPop.busy = false
  }
}

const ratingPop = reactive<{ open: boolean; x: number; y: number; model: LoraModel | null; busy: boolean }>({
  open: false,
  x: 0,
  y: 0,
  model: null,
  busy: false,
})

function openModelRating(model: LoraModel, pos?: { x: number; y: number }): void {
  ratingPop.model = model
  ratingPop.x = pos?.x ?? 220
  ratingPop.y = pos?.y ?? 120
  ratingPop.open = true
}

async function onModelRatingSelect(level: number): Promise<void> {
  if (ratingPop.busy) return
  const model = ratingPop.model
  if (!model) return
  ratingPop.open = false
  ratingPop.busy = true
  try {
    await modelApi.saveMetadata(model.file_path, { preview_nsfw_level: level })
    patchModelInListCache(model.file_path, { preview_nsfw_level: level })
    void queryClient.invalidateQueries({ queryKey: modelDetailQueryKey(apiPrefix, model.file_path) })
    if (isRecipeLibrary.value) {
      await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
      void queryClient.invalidateQueries({ queryKey: ['recipes', 'detail', model.file_path] })
    }
    toast.success(t('toast.contextMenu.contentRatingSet', { level: String(level) }))
  } catch (error) {
    toast.error((error as Error)?.message || t('toast.contextMenu.contentRatingFailed', { message: '' }))
  } finally {
    ratingPop.busy = false
  }
}

async function onRefreshModelMetadata(model: LoraModel): Promise<void> {
  try {
    await modelApi.fetchMetadataRefresh(model.file_path)
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    void queryClient.invalidateQueries({ queryKey: modelDetailQueryKey(apiPrefix, model.file_path) })
    toast.success(t('webui.menu.metadataRefreshed', {}))
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.menu.metadataRefreshFailed', {}))
  }
}

const sendSelector = reactive<{
  open: boolean
  x: number
  y: number
  mode: 'append' | 'replace'
  models: LoraModel[]
  nodes: LoraTargetNode[]
}>({ open: false, x: 0, y: 0, mode: 'append', models: [], nodes: [] })

function onSendToWorkflowFromCard(model: LoraModel, modifiers?: { shiftKey?: boolean }): void {
  if (isRecipeLibrary.value) {
    const r = recipeFromModel(model)
    if (r) void recipeActions.sendRecipeSyntax(r.id, modifiers?.shiftKey ? 'replace' : 'append')
    return
  }
  if (profile.sendKind === 'none') return
  if (profile.sendKind === 'workflow-open') {
    void onOpenWorkflowInComfy(model)
    return
  }
  void sendModelsToWorkflow([model], modifiers?.shiftKey ? 'replace' : 'append')
}

function isStandaloneRegistryError(error: unknown): boolean {
  if (error instanceof WorkflowBridgeError && error.kind === 'standalone') return true
  const message = (error as { message?: string })?.message || ''
  return message.includes('Standalone Mode Active')
}

async function sendModelsToWorkflow(
  models: LoraModel[],
  mode: 'append' | 'replace',
  pos?: { x: number; y: number },
  onSuccess?: () => void,
): Promise<void> {
  if (!models.length) return
  if (ui.settings.standalone_mode) {
    toast.warning(t('webui.workflow.unavailableStandalone', {}))
    return
  }
  if (profile.sendKind !== 'lora') {
    return sendNonLoraModelsToWorkflow(models, pos, onSuccess)
  }
  nonLoraPreparedSend.value = null
  try {
    const nodesMap = await fetchWorkflowRegistry()
    const targets = filterLoraTargetNodes(nodesMap, ui.settings)
    if (!targets.length) {
      toast.warning(t('uiHelpers.workflow.noSupportedNodes', {}))
      return
    }
    if (targets.length === 1) {
      const ok = await performLoraSend(models, mode, targets)
      if (ok) onSuccess?.()
      return
    }
    sendSelector.open = true
    sendSelector.x = pos?.x ?? Math.max(12, window.innerWidth / 2 - 160)
    sendSelector.y = pos?.y ?? 120
    sendSelector.mode = mode
    sendSelector.models = [...models]
    sendSelector.nodes = targets
    sendSuccessCallback.value = onSuccess || null
  } catch (error) {
    if (isStandaloneRegistryError(error)) {
      toast.warning(t('toast.general.cannotInteractStandalone', {}))
    } else if (error instanceof WorkflowBridgeError && error.kind === 'empty') {
      toast.warning(t('uiHelpers.workflow.noSupportedNodes', {}))
    } else {
      toast.error((error as Error)?.message || t('uiHelpers.workflow.communicationFailed', {}))
    }
  }
}

const sendSuccessCallback = ref<(() => void) | null>(null)
const nonLoraPreparedSend = ref<PreparedModelSend | null>(null)

function nonLoraMissingTargetsText(): string {
  if (profile.sendKind === 'prompt-append') {
    return t('uiHelpers.workflow.noPromptTargets', {})
  }
  return t('uiHelpers.workflow.noMatchingNodes', {})
}

async function performNonLoraSend(prepared: PreparedModelSend, keys?: string[]): Promise<boolean> {
  try {
    const result = await executePreparedModelSend(prepared, keys)
    if (result.ok) {
      toast.success(
        profile.sendKind === 'prompt-append'
          ? t('uiHelpers.workflow.embeddingAdded', {})
          : t('uiHelpers.workflow.modelUpdated', {}),
      )
      return true
    }
    toast.error(
      profile.sendKind === 'prompt-append'
        ? t('uiHelpers.workflow.embeddingFailed', {})
        : t('uiHelpers.workflow.modelFailed', {}),
    )
    return false
  } catch (error) {
    toast.error((error as Error)?.message || t('uiHelpers.workflow.communicationFailed', {}))
    return false
  }
}

async function sendNonLoraModelsToWorkflow(
  models: LoraModel[],
  pos?: { x: number; y: number },
  onSuccess?: () => void,
): Promise<void> {
  try {
    const prepared = await prepareModelSend(models, profile, ui.settings, modelApi)
    if (!prepared) {
      toast.warning(nonLoraMissingTargetsText())
      return
    }
    if (prepared.targets.length === 1) {
      const ok = await performNonLoraSend(prepared)
      if (ok) onSuccess?.()
      return
    }
    nonLoraPreparedSend.value = prepared
    sendSelector.open = true
    sendSelector.x = pos?.x ?? Math.max(12, window.innerWidth / 2 - 160)
    sendSelector.y = pos?.y ?? 120
    sendSelector.mode = prepared.mode
    sendSelector.models = [...models]
    sendSelector.nodes = prepared.targets
    sendSuccessCallback.value = onSuccess || null
  } catch (error) {
    if (isStandaloneRegistryError(error)) {
      toast.warning(t('toast.general.cannotInteractStandalone', {}))
    } else {
      toast.error((error as Error)?.message || t('uiHelpers.workflow.communicationFailed', {}))
    }
  }
}

async function performLoraSend(
  models: LoraModel[],
  mode: 'append' | 'replace',
  candidates: LoraTargetNode[],
  keys?: string[],
): Promise<boolean> {
  const selectedRefs: NodeReference[] = (
    keys ? candidates.filter((candidate) => keys.includes(candidate.key)) : candidates
  ).map((candidate) => candidate.ref)
  if (!selectedRefs.length) return false
  const syntax = models.map((model) => buildLoraSyntax(model, ui.settings)).join(', ')
  try {
    await updateLoraCode({ lora_code: syntax, mode, node_ids: selectedRefs })
    toast.success(
      mode === 'replace'
        ? t('uiHelpers.workflow.loraReplaced', {})
        : t('uiHelpers.workflow.loraAdded', {}),
    )
    return true
  } catch (error) {
    toast.error((error as Error)?.message || t('uiHelpers.workflow.loraFailedToSend', {}))
    return false
  }
}

async function onNodeSelectorSelect(keys: string[]): Promise<void> {
  if (nonLoraPreparedSend.value) {
    const prepared = nonLoraPreparedSend.value
    const onSuccess = sendSuccessCallback.value
    nonLoraPreparedSend.value = null
    sendSelector.open = false
    sendSuccessCallback.value = null
    const ok = await performNonLoraSend(prepared, keys)
    if (ok) onSuccess?.()
    return
  }
  const models = sendSelector.models
  const mode = sendSelector.mode
  const nodes = sendSelector.nodes
  const onSuccess = sendSuccessCallback.value
  sendSelector.open = false
  sendSuccessCallback.value = null
  const ok = await performLoraSend(models, mode, nodes, keys)
  if (ok) onSuccess?.()
}

async function onNodeSelectorExclude(comfyClass: string): Promise<void> {
  try {
    const updated = await addNodeClassExclusion(comfyClass, ui.settings)
    ui.settings.send_to_workflow_exclusions = updated
    sendSelector.nodes = sendSelector.nodes.filter((node) => node.comfyClass !== comfyClass)
    toast.success(t('uiHelpers.workflow.nodeTypeExcluded', { type: comfyClass }))
    if (!sendSelector.nodes.length) {
      sendSelector.open = false
      toast.warning(t('uiHelpers.workflow.noSupportedNodes', {}))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.library.saveNodeExclusionFailed', {}))
  }
}

/* Mirror active filters for ComfyUI autocomplete (debounced, best-effort). */
let activeFiltersTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => filterKey(filters.value),
  () => {
    if (activeFiltersTimer) clearTimeout(activeFiltersTimer)
    activeFiltersTimer = setTimeout(() => {
      activeFiltersTimer = null
      void modelApi.pushActiveFilters({
        activeFolder: filters.value.folder || null,
        recursiveSearch: filters.value.recursive !== false,
        filters: filtersToClassicShape(filters.value) as unknown as Record<string, unknown>,
      }).catch(() => {
        // Best-effort mirror; older backends without the route simply ignore.
      })
    }, 300)
  },
  { immediate: true },
)

/* S3 model subtype quick switcher & group_by_model toggle */
const modelTypesFacetQuery = useQuery({
  queryKey: [apiPrefix, 'model-types'],
  queryFn: () => modelApi.modelTypes(20),
  staleTime: 120_000,
})
const subtypeQuickOptions = computed(() => {
  const list = modelTypesFacetQuery.data.value || []
  return list.map((item) => ({
    value: item.type,
    label: getSubtypeBadge(item.type).full,
  }))
})
const modelTypeQuickLabel = computed(() => {
  const selected = filters.value.modelTypes
  if (!selected.length) return t('loras.controls.modelType.all', {})
  if (selected.length === 1) {
    return subtypeQuickOptions.value.find((o) => o.value === selected[0])?.label || selected[0]
  }
  return t('loras.controls.modelType.multiple', { count: selected.length })
})

function toggleQuickModelType(type: string): void {
  const cur = filters.value.modelTypes
  const next = cur.includes(type) ? cur.filter((item) => item !== type) : [...cur, type]
  writeStorage(storageKeys.activePreset, '')
  void update({ modelTypes: next }, { push: true })
}

function clearQuickModelTypes(): void {
  writeStorage(storageKeys.activePreset, '')
  void update({ modelTypes: [] }, { push: true })
}

async function toggleGroupByModel(): Promise<void> {
  const next = !Boolean(ui.settings.group_by_model)
  try {
    await saveAppSettings({ group_by_model: next })
    // Swap grouped/non-grouped sort memories without overwriting the other mode's key.
    const currentSort = String(filters.value.sort)
    if (next) {
      writeStorage(storageKeys.sort, currentSort)
      ui.settings.group_by_model = next
      const groupedSaved = readStorage(storageKeys.sortGrouped)
      if (groupedSaved && groupedSaved !== currentSort) {
        await update({ sort: groupedSaved as SortValue }, { sortKey: storageKeys.sortGrouped })
      }
    } else {
      writeStorage(storageKeys.sortGrouped, currentSort)
      ui.settings.group_by_model = next
      const normalSaved = readStorage(storageKeys.sort)
      if (normalSaved && normalSaved !== currentSort) {
        await update({ sort: normalSaved as SortValue }, { sortKey: storageKeys.sort })
      }
    }
    ui.settings.group_by_model = next
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.library.groupToggleFailed', {}))
  }
}

function writePreferenceSafe(key: string, value: string): void {
  writeStorage(key, value)
}

/* Shared example-access dialog for context-menu openings without local examples. */
const footerChoice = reactive<{ open: boolean; model: LoraModel | null; busy: boolean }>({ open: false, model: null, busy: false })
const footerImportState = reactive<{ open: boolean; model: LoraModel | null }>({ open: false, model: null })

const canDownloadChoice = computed(() => {
  const m = footerChoice.model as (LoraModel & { images?: unknown[] }) | null
  if (!m || !String(m.sha256 || '').trim()) return false
  if (!String(ui.settings.example_images_path || '').trim()) return false
  if (Array.isArray(m.images) && m.images.length > 0) return true
  return Boolean(m.civitai?.modelId || m.civitai?.model_id || m.civitai?.id)
})

async function onOpenExampleImagesSmart(model: LoraModel): Promise<void> {
  // Context-menu "Open example images": open folder directly when local images exist,
  // otherwise offer Download / Import choice instead of failing on an empty folder.
  if (model.sha256) {
    try {
      const res = await fetch(`/api/lm/has-example-images?model_hash=${encodeURIComponent(model.sha256)}`)
      const data = (await res.json()) as { has_images?: boolean } | null
      if (data && data.has_images === false) {
        footerChoice.model = model
        footerChoice.busy = false
        footerChoice.open = true
        return
      }
    } catch {
      // Network check unavailable — fall through to backend open handler below.
    }
  }
  await onOpenExampleImagesFolder(model)
}

async function onCardDownloadExamples(model: LoraModel, force: boolean): Promise<void> {
  if (!model.sha256) {
    toast.warning(t('webui.bulk.noExampleHashes', {}))
    return
  }
  if (!String(ui.settings.example_images_path || '').trim()) {
    ui.openSettings('library', 'example_images_path')
    toast.warning(t('webui.detail.noExamplePathHint', {}))
    return
  }
  try {
    await modelApi.startExampleImagesDownload([model.sha256], force)
    toast.success(t('webui.bulk.exampleDownloadStarted', {}))
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.bulk.exampleDownloadStartFailed', {}))
  }
}

async function onFooterDownloadExamples(): Promise<void> {
  const model = footerChoice.model
  if (!model || footerChoice.busy) return
  if (!String(ui.settings.example_images_path || '').trim()) {
    toast.warning(t('webui.detail.noExamplePathHint', {}))
    return
  }
  if (!model.sha256) {
    toast.warning(t('webui.bulk.noExampleHashes', {}))
    return
  }
  footerChoice.busy = true
  try {
    await modelApi.startExampleImagesDownload(model.sha256 ? [model.sha256] : [], false)
    footerChoice.open = false
    toast.success(t('webui.bulk.exampleDownloadStarted', {}))
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.bulk.exampleDownloadStartFailed', {}))
  } finally {
    footerChoice.busy = false
  }
}

function onFooterImportExamples(): void {
  const model = footerChoice.model
  footerChoice.open = false
  if (!model) return
  footerImportState.model = model
  footerImportState.open = true
}

/* S5 native Download wizard, global Fetch metadata and example download sync. */
const fetchAllBusy = ref(false)

/* S6 Link model dialog, native Excluded view, Check updates and Auto-organize. */
const cardLinkDialog = reactive({
  open: false,
  mode: 'civitai' as 'civitai' | 'source',
  busy: false,
  error: '',
  filePath: '',
  modelName: '',
})

function openCardLinkDialog(mode: 'civitai' | 'source', model: LoraModel): void {
  cardLinkDialog.mode = mode
  cardLinkDialog.filePath = model.file_path
  cardLinkDialog.modelName = model.model_name || model.file_name || ''
  cardLinkDialog.busy = false
  cardLinkDialog.error = ''
  cardLinkDialog.open = true
}

async function onCardLinkSubmit(result: LinkInputResult): Promise<void> {
  if (!result.ok || cardLinkDialog.busy) return
  cardLinkDialog.busy = true
  cardLinkDialog.error = ''
  try {
    if (result.kind === 'civitai') {
      await modelApi.relinkCivitai(cardLinkDialog.filePath, {
        modelId: result.modelId,
        modelVersionId: result.modelVersionId,
        source: result.source,
      })
      toast.success(t('webui.metadata.relinked', {}))
    } else {
      await setModelSourceUrl(cardLinkDialog.filePath, result.sourceUrl)
      toast.success(t('webui.metadata.sourceLinked', {}))
    }
    cardLinkDialog.open = false
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  } catch (error) {
    cardLinkDialog.error = (error as Error)?.message || t('webui.metadata.linkFailed', {})
  } finally {
    cardLinkDialog.busy = false
  }
}

/* Excluded view: keeps URL/query intact so Back restores exact prior browsing state. */
const excludedMode = ref(false)
const excludedSearchDraft = computed<string>({
  get: () => ui.excludedSearchDraft,
  set: (val: string) => { ui.excludedSearchDraft = val },
})
const excludedSearch = ref('')
const excludedSort = ref<SortValue>('name:asc')
const excludedPage = ref(1)
let excludedSearchTimer: ReturnType<typeof setTimeout> | null = null
const excludedSessionBulkSnapshot = ref(false)
const excludedQuery = useQuery({
  queryKey: computed(() => [apiPrefix, 'excluded-list', excludedSearch.value, excludedSort.value, excludedPage.value]),
  queryFn: () => modelApi.excludedList({ page: excludedPage.value, pageSize: 100, search: excludedSearch.value, sortBy: excludedSort.value }),
  enabled: excludedMode,
  staleTime: 10_000,
  placeholderData: (prev) => prev,
})
const excludedItems = computed<LoraModel[]>(() => excludedQuery.data.value?.items || [])
const excludedTotal = computed(() => excludedQuery.data.value?.total ?? excludedItems.value.length)
const excludedTotalPages = computed(() => Math.max(1, excludedQuery.data.value?.total_pages || 1))

watch(excludedSearchDraft, (val) => {
  if (excludedSearchTimer) clearTimeout(excludedSearchTimer)
  excludedSearchTimer = setTimeout(() => {
    excludedSearch.value = val
    excludedPage.value = 1
  }, 250)
})
watch(excludedSort, () => { excludedPage.value = 1 })
watch(() => route.query.folder, (next, prev) => {
  if (excludedMode.value && next !== prev) exitExcludedView()
})
onBeforeUnmount(() => { if (excludedSearchTimer) clearTimeout(excludedSearchTimer) })


const duplicatesMode = computed(() => !isRecipeLibrary.value && route.query.view === 'duplicates')

function enterDuplicatesMode(): void {
  if (excludedMode.value) exitExcludedView()
  selection.bulkMode && selection.exitBulk()
  ui.filterPanelOpen = false
  closeCardMenu()
  closeBulkMenu()
  if (!confirmState.busy) confirmState.open = false
  void router.push({ path: route.path, query: { ...route.query, view: 'duplicates' } })
}

function exitDuplicatesMode(): void {
  const next = { ...route.query } as Record<string, unknown>
  delete next.view
  void router.replace({ path: route.path, query: next as never })
}

watch(
  duplicatesMode,
  (open) => {
    ui.duplicatesModeActive = open
    if (open) {
      ui.filterPanelOpen = false
      if (excludedMode.value) exitExcludedView()
    }
  },
  { immediate: true },
)
onBeforeUnmount(() => { ui.duplicatesModeActive = false })

function onDuplicatesModelsChanged(): void {
  void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  void queryClient.invalidateQueries({ queryKey: folderTreeKey })
}

function enterExcludedView(): void {
  if (duplicatesMode.value) {
    const next = { ...route.query } as Record<string, unknown>
    delete next.view
    void router.replace({ path: route.path, query: next as never })
  }
  excludedSessionBulkSnapshot.value = selection.bulkMode
  if (selection.bulkMode) selection.exitBulk()
  ui.filterPanelOpen = false
  excludedPage.value = 1
  excludedSearchDraft.value = ''
  excludedSearch.value = ''
  closeCardMenu()
  closeBulkMenu()
  excludedMode.value = true
  ui.excludedModeActive = true
}

function exitExcludedView(): void {
  excludedMode.value = false
  ui.excludedModeActive = false
  closeCardMenu()
  if (excludedSessionBulkSnapshot.value && !selection.bulkMode) selection.enterBulk()
  excludedSessionBulkSnapshot.value = false
}

watch(excludedMode, (v) => { ui.excludedModeActive = v })
onBeforeUnmount(() => { ui.excludedModeActive = false })

const restoringExcludedPath = ref<string | null>(null)

async function restoreExcludedModel(model: LoraModel): Promise<void> {
  if (restoringExcludedPath.value) return
  const filePath = model.file_path
  restoringExcludedPath.value = filePath
  closeCardMenu()
  try {
    await modelApi.setExcluded(filePath, false)
    // Optimistically drop from Excluded cache so row disappears while staying in Excluded view.
    queryClient.setQueriesData(
      { queryKey: [apiPrefix, 'excluded-list'] },
      (old: unknown) => {
        if (!old || typeof old !== 'object') return old
        const rec = old as { items?: LoraModel[]; total?: number }
        if (!Array.isArray(rec.items)) return old
        const nextItems = rec.items.filter((m) => m.file_path !== filePath)
        return { ...rec, items: nextItems, total: Math.max(0, (rec.total ?? nextItems.length) - 1) }
      },
    )
    void queryClient.invalidateQueries({ queryKey: [apiPrefix, 'excluded-list'] })
    void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    void queryClient.invalidateQueries({ queryKey: folderTreeKey })
    toast.info(t('webui.excluded.restoredToast', {}), {
      duration: 20000,
      actionLabel: t('toast.undo.action', {}),
      onAction: async () => {
        try {
          await modelApi.setExcluded(filePath, true)
          await queryClient.invalidateQueries({ queryKey: [apiPrefix, 'excluded-list'] })
          void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
          void queryClient.invalidateQueries({ queryKey: folderTreeKey })
          toast.success(t('webui.excluded.reExcludedToast', {}))
        } catch (err) {
          toast.error((err as Error)?.message || t('webui.excluded.undoRestoreFailed', {}))
        }
      },
    })
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.excluded.restoreFailed', {}))
  } finally {
    restoringExcludedPath.value = ''
  }
}

/* Check updates for all with first-run confirm (classic ack key) and cancel-task. */
const checkUpdatesConfirmOpen = ref(false)
const checkUpdatesAllBusy = ref(false)

async function runCheckUpdatesAll(skipConfirm = false): Promise<void> {
  if (checkUpdatesAllBusy.value) return
  if (!skipConfirm && !hasAcknowledgedCheckUpdatesAll()) {
    checkUpdatesConfirmOpen.value = true
    return
  }
  checkUpdatesConfirmOpen.value = false
  checkUpdatesAllBusy.value = true
  const taskId = 'updates-check-all'
  taskStore.upsert({ id: taskId, kind: 'updates', title: t('webui.tasks.titleCheckUpdates', {}), status: 'running', detail: t('webui.tasks.detailCheckingUpdates', {}), canCancel: true, createdAt: Date.now() })
  taskStore.registerCancelHandler(taskId, async () => {
    await modelApi.cancelTask().catch(() => {})
    taskStore.patch(taskId, { status: 'cancelled', canCancel: false })
  })
  try {
    const res = await modelApi.refreshUpdates({ force: false, task_id: taskId })
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    void queryClient.invalidateQueries({ queryKey: [apiPrefix, 'updates-count'] })
    const gateText = formatGateEventsText(res.events)
    const gateSummary = summarizeGateEvents(res.events)
    const recordsCount = Array.isArray(res.records) ? res.records.length : 0
    const cancelled =
      taskStore.items.find((t) => t.id === taskId)?.status === 'cancelled' ||
      res.status === 'cancelled'
    taskStore.patch(taskId, {
      status: cancelled ? 'cancelled' : 'completed',
      progress: 100,
      canCancel: false,
      detail: gateSummary.total > 0 ? gateText : t('webui.updates.countShort', { count: recordsCount }),
    })
    if (gateSummary.total > 0) {
      toast.info(gateText, {
        duration: 15000,
        actionLabel: t('webui.updates.showUpdates', {}),
        onAction: () => { void update({ updatesOnly: true }, { push: true }) },
      })
    } else {
      toast[recordsCount ? 'success' : 'info'](
        t('webui.updates.checkDone', { count: recordsCount }),
        {
          actionLabel: recordsCount ? t('webui.updates.showUpdates', {}) : undefined,
          onAction: recordsCount ? () => { void update({ updatesOnly: true }, { push: true }) } : undefined,
        },
      )
    }
  } catch (error) {
    taskStore.patch(taskId, { status: 'error', canCancel: false, errorText: (error as Error)?.message || t('webui.updates.checkFailed', {}) })
    toast.error((error as Error)?.message || t('webui.updates.checkFailed', {}))
  } finally {
    taskStore.unregisterCancelHandler(taskId)
    checkUpdatesAllBusy.value = false
  }
}

function onCheckUpdatesFirstRunConfirm(): void {
  acknowledgeCheckUpdatesAll()
  void runCheckUpdatesAll(true)
}

/* Auto-organize modal (all scope or selected scope from bulk). */
const autoOrganizeState = reactive<{ open: boolean; filePaths: string[] }>({ open: false, filePaths: [] })

function openAutoOrganizeModal(filePaths: string[] = []): void {
  closeAutoOrganizeSummaryModal()
  autoOrganizeState.filePaths = [...filePaths]
  autoOrganizeState.open = true
}

function onAutoOrganizeApplyRequested(payload: { dryRun: false; filePaths?: string[]; exclusionPatterns?: string[] }): void {
  autoOrganizeState.open = false
  void runAutoOrganizeApply(payload, queryClient, apiPrefix)
}

async function onDetailViewLocalVersions(payload: { modelId: number; label: string; baseModel: string; filterMode?: string }): Promise<void> {
  await closeDetail()
  if (!payload?.modelId) return
  const sameBase = payload.filterMode ? payload.filterMode === 'same-base' : ui.settings.version_grouping === 'same_base'
  void update(
    {
      vlmModelId: String(payload.modelId),
      vlmBaseModel: sameBase ? (payload.baseModel || '') : '',
      vlmLabel: payload.label || String(payload.modelId),
    },
    { push: true },
  )
}

/* Escape/focus containment for footer choice modal (check-updates confirm uses AppConfirmDialog). */
function onLocalDialogKeydown(event: KeyboardEvent): void {
  const dialogSelector = footerChoice.open ? '[data-testid="example-access-dialog"]' : ''
  if (!dialogSelector) return
  const root = document.querySelector<HTMLElement>(dialogSelector)
  if (!root) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (footerChoice.open && !footerChoice.busy) footerChoice.open = false
    return
  }
  if (event.key === 'Tab') {
    const focusables = Array.from(root.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
    if (!focusables.length) return
    event.preventDefault()
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement
    if (event.shiftKey && (active === first || !root.contains(active))) last.focus()
    else if (!event.shiftKey && (active === last || !root.contains(active))) first.focus()
    else {
      const i = focusables.indexOf(active as HTMLButtonElement)
      const next = focusables[(i + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length]
      next?.focus()
    }
  }
}
watch(
  () => footerChoice.open,
  (fo) => {
    if (fo) nextTick(() => document.querySelector<HTMLElement>('[data-testid="example-access-cancel"]')?.focus())
  },
)
onMounted(() => window.addEventListener('keydown', onLocalDialogKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onLocalDialogKeydown, true))

function openExampleSettingsPage(): void {
  ui.openSettings('library', 'example_images_path')
}

function openDownloadWizard(): void {
  downloadWizardState.openWithUrls('', filters.value.folder || '')
}

watch(
  () => batchSummaryState.open,
  (open) => {
    if (open) void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  },
)

const fetchReportStore = useFetchReportStore()
const cleanupFoldersBusy = ref(false)

async function onFetchAllMetadata(): Promise<void> {
  if (fetchAllBusy.value) return
  fetchAllBusy.value = true
  toast.info(t('webui.fetchAll.started', {}))
  try {
    const res = await modelApi.fetchAllCivitaiMetadata()
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    const summary = normalizeFetchSummary(res as unknown as Record<string, unknown>)
    const reportKey = fetchReportStore.saveReport(summary)
    bindFetchReportTaskAction(taskStore, fetchReportStore, reportKey)
    if (summary.failedCount > 0 || summary.cancelled || summary.rateLimited) {
      // Surface partial failures via the auto-opened report modal + Dock action, without a competing toast.
      fetchReportStore.openReport(reportKey)
    } else {
      toast.success(t('webui.fetchAll.allUpdatedShort', {}))
    }
  } catch (error) {
    const msg = (error as Error)?.message || ''
    if (/already running/i.test(msg)) {
      toast.info(t('webui.fetchAll.alreadyRunning', {}))
    } else if (/abort|timeout|timed out/i.test(msg)) {
      toast.info(t('webui.fetchAll.continuesInTasks', {}))
    } else {
      toast.error(msg || t('webui.fetchAll.failed', {}))
    }
  } finally {
    fetchAllBusy.value = false
  }
}

async function onCleanupExampleFolders(): Promise<void> {
  if (cleanupFoldersBusy.value) return
  cleanupFoldersBusy.value = true
  try {
    const r = await cleanupExampleImageFolders()
    const moved = Number(r.moved_total || 0)
    const failures = Number(r.move_failures || 0)
    if (r.success || r.partial_success) {
      if (moved > 0) {
        toast.success(t('webui.cleanupExamples.done', { count: moved }))
      } else {
        toast.info(t('webui.cleanupExamples.none', {}))
      }
      if (r.partial_success) {
        toast.warning(t('webui.cleanupExamples.partial', { count: failures }))
      }
    } else {
      toast.error(String(r.error || t('webui.cleanupExamples.error', {})))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.cleanupExamples.error', {}))
  } finally {
    cleanupFoldersBusy.value = false
  }
}

async function onGlobalExampleSync(force: boolean): Promise<void> {
  if (!String(ui.settings.example_images_path || '').trim()) {
    toast.warning(t('webui.detail.noExamplePathHint', {}))
    return
  }
  try {
    await modelApi.startExampleImagesDownload([], force)
    toast.success(
      force
        ? t('webui.examples.forceStarted', {})
        : t('webui.examples.missingStarted', {}),
    )
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.examples.syncStartFailed', {}))
  }
}

function onDetailPathChanged(newFilePath: string): void {
  if (!newFilePath) return
  pushDetail(newFilePath, 'replace')
  void queryClient.invalidateQueries({ queryKey: modelDetailQueryKey(apiPrefix, newFilePath) })
  void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  void queryClient.invalidateQueries({ queryKey: folderTreeKey })
}

function onOpenVersions(model: LoraModel): void {
  const info = (model.civitai || {}) as { modelId?: unknown; model_id?: unknown }
  const rawId = info.modelId ?? info.model_id
  if (rawId === undefined || rawId === null || rawId === '') {
    toast.info(t('webui.library.noCivitaiModelId', {}))
    return
  }
  void update(
    {
      vlmModelId: String(rawId),
      vlmBaseModel: ui.settings.version_grouping === 'same_base' ? (model.base_model || '') : '',
      vlmLabel: model.model_name || model.file_name || '',
    },
    { push: true },
  )
}

interface FilterChipItem {
  key: string
  label: string
  clear: () => void
  tone?: 'include' | 'exclude'
}

function modelTypeChipLabel(type: string): string {
  return getSubtypeBadge(type).full
}

function loraAvailabilityChipLabel(status: string): string {
  const option = LORA_AVAILABILITY_OPTIONS.find((item) => item.value === status)
  return option ? t(option.labelKey, {}) : status
}

function licenseChipLabel(key: string): string {
  const map: Record<string, string> = {
    noCredit: t('header.filter.noCreditRequired', {}),
    noCreditRequired: t('header.filter.noCreditRequired', {}),
    allowSelling: t('header.filter.allowSellingGeneratedContent', {}),
    allowSellingGeneratedContent: t('header.filter.allowSellingGeneratedContent', {}),
    sellModel: t('header.filter.sellModel', {}),
    mergeRelicense: t('header.filter.mergeRelicense', {}),
    genServices: t('header.filter.generationServices', {}),
    merges: t('header.filter.merges', {}),
    mergePermission: t('header.filter.merges', {}),
  }
  if (map[key]) return map[key]
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function tagChipDisplay(tag: string): string {
  return tag === '__no_tags__' ? t('header.filter.noTags', {}) : tag
}

function clearFacetChip(patch: Partial<LibraryFilters>): void {
  writeStorage(storageKeys.activePreset, '')
  void update(patch, { push: false })
}

// List view forces non-recursive route queries by design; only treat non-recursive
// browsing as a narrowing filter (chip, active dot, Clear all) outside List view.
const nonRecursiveScopeActive = computed(() => filters.value.recursive === false && sidebar.viewMode !== 'list')

const filterChips = computed<FilterChipItem[]>(() => {
  const chips: FilterChipItem[] = []
  if (nonRecursiveScopeActive.value) {
    chips.push({
      key: 'recursive-off',
      label: filters.value.folder === ''
        ? t('webui.library.rootFilesOnly', {})
        : t('webui.library.directFilesOnly', {}),
      clear: () => void setRecursive(true),
      tone: 'include',
    })
  }
  if (filters.value.vlmModelId) {
    chips.push({
      key: 'vlm',
      label: filters.value.vlmBaseModel
        ? `${filters.value.vlmLabel || filters.value.vlmModelId} · ${filters.value.vlmBaseModel}`
        : t('webui.library.allVersionsChip', { name: filters.value.vlmLabel || filters.value.vlmModelId }),
      clear: () => void update({ vlmModelId: '', vlmBaseModel: '', vlmLabel: '' }, { push: true }),
      tone: 'include',
    })
  }
  if (filters.value.search.trim()) {
    chips.push({
      key: 'search',
      label: `${t('header.search.label', {})}: ${filters.value.search.trim()}`,
      clear: () => void setSearchOnly(''),
      tone: 'include',
    })
  }
  for (const baseModel of filters.value.baseModels) {
    chips.push({
      key: `base:${baseModel}`,
      label:
        baseModel === EMPTY_WILDCARD_MARKER
          ? t('webui.filters.noBaseMatches', {})
          : `${t('webui.library.baseModelChip', {})}: ${baseModel}`,
      clear: () => clearFacetChip({ baseModels: filters.value.baseModels.filter((item) => item !== baseModel) }),
      tone: 'include',
    })
  }
  for (const tag of filters.value.tagInclude) {
    chips.push({
      key: `tag+:${tag}`,
      label: `+ ${tagChipDisplay(tag)}`,
      clear: () => clearFacetChip({ tagInclude: filters.value.tagInclude.filter((t) => t !== tag) }),
      tone: 'include',
    })
  }
  for (const tag of filters.value.tagExclude) {
    chips.push({
      key: `tag-:${tag}`,
      label: `− ${tagChipDisplay(tag)}`,
      clear: () => clearFacetChip({ tagExclude: filters.value.tagExclude.filter((t) => t !== tag) }),
      tone: 'exclude',
    })
  }
  for (const type of filters.value.modelTypes) {
    chips.push({
      key: `type:${type}`,
      label: `${t('webui.library.typeChip', {})}: ${modelTypeChipLabel(type)}`,
      clear: () => clearFacetChip({ modelTypes: filters.value.modelTypes.filter((t) => t !== type) }),
      tone: 'include',
    })
  }
  for (const tag of filters.value.autoTagInclude) {
    chips.push({
      key: `auto+:${tag}`,
      label: `Auto + ${tag}`,
      clear: () => clearFacetChip({ autoTagInclude: filters.value.autoTagInclude.filter((t) => t !== tag) }),
      tone: 'include',
    })
  }
  for (const tag of filters.value.autoTagExclude) {
    chips.push({
      key: `auto-:${tag}`,
      label: `Auto − ${tag}`,
      clear: () => clearFacetChip({ autoTagExclude: filters.value.autoTagExclude.filter((t) => t !== tag) }),
      tone: 'exclude',
    })
  }
  for (const status of filters.value.loraAvail || []) {
    const label = loraAvailabilityChipLabel(status)
    chips.push({
      key: `avail:${status}`,
      label: `${t('webui.recipes.availLabel', {})}: ${label}`,
      clear: () => clearFacetChip({ loraAvail: (filters.value.loraAvail || []).filter((item) => item !== status) }),
      tone: 'include',
    })
  }
  if (filters.value.hasWorkflow) {
    chips.push({
      key: 'workflow',
      label: t('webui.recipes.embeddedWorkflowLabel', {}),
      clear: () => clearFacetChip({ hasWorkflow: false }),
      tone: 'include',
    })
  }
  for (const [key, state] of Object.entries(filters.value.license || {})) {
    chips.push({
      key: `lic:${key}`,
      label: `${state === 'exclude' ? '−' : '+'} ${t('header.filter.license', {})}: ${licenseChipLabel(key)}`,
      clear: () => {
        const nextLicense = { ...filters.value.license }
        delete nextLicense[key]
        writeStorage(storageKeys.activePreset, '')
        void update({ license: nextLicense }, { push: false })
      },
      tone: state === 'exclude' ? 'exclude' : 'include',
    })
  }
  return chips
})

const hasNarrowingFilter = computed(
  () =>
    Boolean(filters.value.search.trim()) ||
    filters.value.favoritesOnly ||
    filters.value.updatesOnly ||
    nonRecursiveScopeActive.value ||
    activeFilterCount(filters.value) > 0 ||
    Boolean(filters.value.vlmModelId),
)
const narrowKey = computed(() =>
  [filterKey(filters.value), searchOptionsKey(ui.searchOptions)].join('\u0000'),
)

const breadcrumbs = computed(() => {
  if (!filters.value.folder) return []
  const parts = filters.value.folder.split('/').filter(Boolean)
  const crumbs: { label: string; path: string }[] = []
  let current = ''
  for (const part of parts) {
    current = current ? `${current}/${part}` : part
    crumbs.push({ label: part, path: current })
  }
  return crumbs
})

// Breadcrumb sibling switcher shares FolderRail's lightweight folder tree query cache
// (outside the [apiPrefix] list prefix so list invalidations never trigger tree refetches).
const crumbFolderIndexQuery = useQuery({
  queryKey: [...folderTreeKey, 'index'],
  queryFn: () => modelApi.folderIndex(),
  staleTime: 60_000,
})
const crumbRootNodes = computed<FolderNode[]>(() =>
  mergeExtraFoldersIntoTree(buildFolderTree(crumbFolderIndexQuery.data.value?.root), []),
)
function crumbSiblings(path: string): FolderNode[] {
  return siblingLevelFolders(crumbRootNodes.value, path)
}

function formatCountLocalized(value: number): string {
  return formatCount(value, i18nState.locale === 'en' ? 'en-US' : i18nState.locale)
}

function formatCompactCountLocalized(value: number): string {
  return formatCompactCount(value, i18nState.locale === 'en' ? 'en-US' : i18nState.locale)
}

// ---------------------------------------------------------------------------
// Search / filters helpers
// ---------------------------------------------------------------------------
async function setSearchOnly(value: string): Promise<void> {
  await update({ search: value })
}

// ---------------------------------------------------------------------------
// Navigation to folder / root
// ---------------------------------------------------------------------------
function selectFolder(folder: string): void {
  if (excludedMode.value) exitExcludedView()
  void setFolder(folder)
}

// ---------------------------------------------------------------------------
// Queries / scrolling
// ---------------------------------------------------------------------------
function loadMore(): void {
  if (!hasNextPage.value || isFetchingNextPage.value) return
  void listQuery.fetchNextPage()
}

const gridEl = ref<HTMLElement | null>(null)
const gridWidth = ref(0)
const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280)
let gridResizeObserver: ResizeObserver | null = null
const libraryShellEl = ref<HTMLElement | null>(null)
const shellWidth = ref(0)
let shellResizeObserver: ResizeObserver | null = null
const inspectorAsDrawer = computed(() => {
  const shell =
    shellWidth.value > 0
      ? shellWidth.value
      : typeof window !== 'undefined'
        ? Math.max(0, window.innerWidth - 232)
        : 1280
  // Grid width if docked: subtract Inspector width (352px) and content horizontal padding (56px).
  return shell - 352 - 56 < 860
})
// In docked mode bulk selection and the filters panel stay usable side by side,
// so FilterInspector delegates Escape and the first press exits bulk selection.
const delegateFilterEscape = computed(() => selection.bulkMode && !inspectorAsDrawer.value)

const libraryBackToTopThreshold = (el: HTMLElement): number =>
  Math.max(240, el.clientHeight * 0.3)

const backToTopPositionClass = computed(() =>
  ui.filterPanelOpen && !inspectorAsDrawer.value
    ? 'bottom-20 right-[372px] z-[75]'
    : 'bottom-20 right-5 z-[75]',
)

const gridColumnStyle = computed(() =>
  gridWidth.value > 0
    ? { gridTemplateColumns: `repeat(${computeGridColumns(gridWidth.value, String(ui.density || 'default'), viewportWidth.value)}, minmax(0, 1fr))` }
    : undefined,
)

const resolvedGridColumns = computed(() =>
  gridWidth.value > 0
    ? computeGridColumns(gridWidth.value, String(ui.density || 'default'), viewportWidth.value)
    : computeGridColumns(viewportWidth.value, String(ui.density || 'default'), viewportWidth.value),
)

const vgrid = useVirtualRows({
  scrollEl,
  spacerEl: gridEl,
  total: windowTotal,
  columns: resolvedGridColumns,
  getItemAt,
  overscanRows: 3,
  enabled: computed(() => !isRecipeMasonry.value),
})

const gridRangeThrottle = createRangeThrottle<{ start: number; end: number }>(120, (range) => {
  gridWindowRange.value = range
})

watch(
  vgrid.windowRange,
  (range) => {
    if (!isRecipeMasonry.value) gridRangeThrottle.push(range)
  },
  { immediate: true },
)

const masonryVirtual = useVirtualMasonry({
  enabled: isRecipeMasonry,
  scrollEl,
  containerEl: masonrySectionEl,
  items: masonryData.models,
  columnsForWidth: (widthPx) =>
    computeGridColumns(widthPx || 1280, String(ui.density || 'default'), viewportWidth.value),
  hasNextPage: masonryData.hasNextPage,
  isFetchingNextPage: masonryData.isFetchingNextPage,
  loadNextPage: masonryData.fetchNextPage,
  gapPx: 14,
})
const {
  visibleItems: masonryVisibleItems,
  spacerHeightPx: masonrySpacerHeightPx,
  vMasonryMeasure,
} = masonryVirtual

const virtualRows = vgrid.rows
const virtualCardHeight = vgrid.cardHeightPx
const virtualGridSectionStyle = computed<CSSProperties>(() => ({
  ...(gridColumnStyle.value || {}),
  display: 'block',
  position: 'relative',
  height: `${vgrid.spacerHeightPx.value}px`,
}))
const virtualRowGridTemplate = computed(() => `repeat(${resolvedGridColumns.value}, minmax(0, 1fr))`)

function virtualRowStyle(row: VirtualGridRow): Record<string, string> {
  return {
    transform: `translate3d(0, ${row.translateYPx}px, 0)`,
    height: `${virtualCardHeight.value}px`,
    gridTemplateColumns: virtualRowGridTemplate.value,
  }
}

watch(gridEl, (el, prev) => {
  if (prev) gridResizeObserver?.unobserve(prev)
  if (el) gridResizeObserver?.observe(el)
}, { flush: 'post' })

function onViewportResize(): void {
  viewportWidth.value = window.innerWidth || 1280
}

// Density can change card width without changing the column count (for example
// at the 2K content cap), so refresh the measured row pitch after both layout
// inputs settle instead of relying only on useVirtualRows' columns watcher.
watch([() => ui.density, gridWidth, viewportWidth], () => {
  void nextTick(() => {
    vgrid.measureLayout()
    if (isRecipeMasonry.value) masonryVirtual.refreshLayout()
  })
}, { flush: 'post' })

function onOpenExcludedWindowEvent(): void {
  if (!excludedMode.value) enterExcludedView()
}

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    gridResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) gridWidth.value = entry.contentRect.width
    })
    if (gridEl.value) gridResizeObserver.observe(gridEl.value)
    shellResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) shellWidth.value = entry.contentRect.width
    })
    if (libraryShellEl.value) shellResizeObserver.observe(libraryShellEl.value)
  }
  window.addEventListener('lm:open-excluded', onOpenExcludedWindowEvent)
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('hashchange', consumeLegacyModelHash)
  window.addEventListener('resize', onViewportResize, { passive: true })
  onViewportResize()
  consumeLegacyModelHash()
})

onBeforeUnmount(() => {
  gridRangeThrottle.cancel()
  gridResizeObserver?.disconnect()
  gridResizeObserver = null
  shellResizeObserver?.disconnect()
  shellResizeObserver = null
  window.removeEventListener('lm:open-excluded', onOpenExcludedWindowEvent)
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('hashchange', consumeLegacyModelHash)
  window.removeEventListener('resize', onViewportResize)
  if (searchTimer) clearTimeout(searchTimer)
  if (activeFiltersTimer) clearTimeout(activeFiltersTimer)
})

watch(detailPath, () => {
  closeCardMenu()
  closeBulkMenu()
})

// Reset scroll on narrowing/sort change; keep bulk selection across filters (D4).
watch(narrowKey, () => {
  gridRangeThrottle.cancel()
  gridWindowRange.value = { start: 0, end: 60 }
  vgrid.resetScrollToTop()
  if (isRecipeMasonry.value) masonryVirtual.reset()
})

// Switching between fixed-pitch grid and variable-height masonry invalidates
// scroll geometry; start each layout at the top with a fresh window.
watch(isRecipeMasonry, (masonryMode) => {
  gridRangeThrottle.cancel()
  vgrid.resetScrollToTop()
  gridWindowRange.value = { start: 0, end: 60 }
  if (masonryMode) masonryVirtual.reset()
})

// Keep the document title in sync with the page.
watch(
  () => [total.value, hasNarrowingFilter.value, filters.value.folder] as const,
  () => {
    document.title = `${pageTitle.value} · LoRA Manager`
  },
  { immediate: true },
)

// ---------------------------------------------------------------------------
// Refresh / scan
// ---------------------------------------------------------------------------
const refreshMutation = useMutation({
  mutationFn: (fullRebuild: boolean) => modelApi.scan({ fullRebuild }),
  onSuccess: async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) }),
      queryClient.invalidateQueries({ queryKey: [apiPrefix, 'updates-count'] }),
      queryClient.invalidateQueries({ queryKey: [apiPrefix, 'model-types'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
      queryClient.invalidateQueries({ queryKey: folderTreeKey }),
    ])
    toast.success(t('webui.library.refreshed', {}))
  },
  onError: (error: unknown) => {
    toast.error(
      t('webui.library.refreshFailed', { message: (error as Error)?.message || '' }),
    )
  },
})

function refresh(fullRebuild = false): void {
  if (refreshMutation.isPending.value) return
  refreshMutation.mutate(fullRebuild)
}

const loraRootsQuery = useQuery({
  queryKey: apiPrefix === 'loras' ? ['lora-roots'] : [apiPrefix, 'roots'],
  queryFn: () => modelApi.roots(),
  staleTime: 60_000,
})
const loraRootOptions = computed(() => loraRootsQuery.data.value?.roots || [])
const scanRootMutation = useMutation({
  mutationFn: (root: string) => modelApi.scan({ fullRebuild: false, roots: [root] }),
  onSuccess: async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) }),
      queryClient.invalidateQueries({ queryKey: [apiPrefix, 'updates-count'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
      queryClient.invalidateQueries({ queryKey: folderTreeKey }),
    ])
    toast.success(t('webui.library.refreshed', {}))
  },
  onError: () => {
    toast.error(t('webui.library.refreshFailed', {}))
  },
})
function scanSingleRoot(root: string): void {
  if (!root || scanRootMutation.isPending.value) return
  scanRootMutation.mutate(root)
}
function rootMenuLabel(root: string): string {
  const parts = root.split(/[\\/]/).filter(Boolean)
  return parts.slice(-2).join('/') || root
}

// ---------------------------------------------------------------------------
// Card actions
// ---------------------------------------------------------------------------
async function onCopyWorkflowJson(model: LoraModel): Promise<void> {
  try {
    const workflow = await fetchWorkflowDocument(model.file_path)
    await copyText(JSON.stringify(workflow))
    toast.success(t('toast.api.copiedToClipboard', {}))
  } catch (error) {
    toast.error(t('workflows.copyWorkflow.failed', { message: (error as Error)?.message || '' }))
  }
}

async function onOpenWorkflowInComfy(model: LoraModel): Promise<void> {
  if (ui.settings.standalone_mode) {
    toast.warning(t('webui.workflow.unavailableStandalone', {}))
    return
  }
  try {
    await sendWorkflowToComfy(model.file_path)
    toast.success(t('workflows.sendToComfy.success', {}))
  } catch (error) {
    toast.error(t('workflows.sendToComfy.failed', { message: (error as Error)?.message || '' }))
  }
}

async function onUpdateWorkflowFromComfy(model: LoraModel): Promise<void> {
  try {
    await updateWorkflowFromComfy(model.file_path)
    toast.success(t('workflows.updateFromComfy.success', {}))
    void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    void queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix) })
  } catch (error) {
    const kind = (error as { kind?: string })?.kind
    if (kind === 'no_changes') toast.info(t('workflows.updateFromComfy.noChanges', {}))
    else if (kind === 'cancelled') toast.info(t('workflows.updateFromComfy.cancelled', {}))
    else toast.error(t('workflows.updateFromComfy.failed', { message: (error as Error)?.message || '' }))
  }
}

async function onToggleWildcardCard(model: LoraModel): Promise<void> {
  try {
    if (model.active) {
      await deactivateWildcard(model.file_path)
      toast.success(t('wildcards.messages.deactivated', {}))
    } else {
      await activateWildcard(
        model.file_path,
        model.activation_namespace || '',
        model.activation_aliases || {},
      )
      toast.success(t('wildcards.messages.activated', {}))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('wildcards.activation.failed', {}))
    if (!model.active) openDetail(model)
    return
  }
  void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  void queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix) })
}

async function onBulkSetWildcardActive(active: boolean): Promise<void> {
  const paths = await resolveSelectionPaths()
  if (!paths.length) return
  try {
    await bulkSetWildcardsActive(paths, active)
    toast.success(active ? t('wildcards.messages.activated', {}) : t('wildcards.messages.deactivated', {}))
    selection.clear()
    void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    void queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix) })
  } catch (error) {
    toast.error((error as Error)?.message || t('wildcards.activation.failed', {}))
  }
}

async function onCopySyntax(model: LoraModel): Promise<void> {
  if (isRecipeLibrary.value) {
    const r = recipeFromModel(model)
    if (r) await recipeActions.copySyntax(r.id)
    return
  }
  if (profile.copyKind === 'workflow-json') {
    await onCopyWorkflowJson(model)
    return
  }
  if (profile.copyKind === 'filename' && apiPrefix !== 'checkpoints') {
    try {
      await copyText(model.file_name)
      toast.success(t('modelCard.actions.modelNameCopied', {}))
    } catch {
      toast.error(t('webui.library.clipboardFailed', {}))
    }
    return
  }
  try {
    const copy = buildModelCopyPayload(model, profile, ui.settings)
    await copyText(copy.text)
    toast.success(t(copy.messageKey, {}, copy.fallbackMessage))
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}))
  }
}

function onOpenSource(model: LoraModel): void {
  const target = getCivitaiTarget(model, civitaiHostFromSettings(ui.settings))
  if (!target) {
    toast.warning(t('modelCard.actions.notAvailableFromCivitai', {}))
    return
  }
  window.open(target.url, '_blank', 'noopener,noreferrer')
}

function onActivate(model: LoraModel, modifiers?: { shiftKey?: boolean }): void {
  if (selection.bulkMode) {
    selection.activate(
      model.file_path,
      displayModels.value.map((item) => item.file_path),
      Boolean(modifiers?.shiftKey),
    )
    return
  }
  openDetail(model)
}

// ---------------------------------------------------------------------------
// Favorites
// ---------------------------------------------------------------------------
const favoriteCacheRollback = new Map<string, boolean>()
const favoriteMutation = useMutation({
  mutationFn: ({ model, next }: { model: LoraModel; next: boolean }) =>
    modelApi.saveMetadata(model.file_path, { favorite: next }),
  onMutate: ({ model, next }) => {
    favoriteCacheRollback.set(model.file_path, favoriteOverrides[model.file_path] ?? Boolean(model.favorite))
    favoriteOverrides[model.file_path] = next
    // Grid cards read cell.model from getItemAt (window query cache), not displayModels;
    // patch list cache optimistically so card stars update immediately without refetching.
    patchModelInListCache(model.file_path, { favorite: next })
    pendingFavorites.add(model.file_path)
  },
  onSuccess: async (_data, { next }) => {
    toast.success(
      next
        ? t('modelCard.favorites.added', {})
        : t('modelCard.favorites.removed', {}),
    )
    // In the Favorites-only view an unstarred card should leave the list.
    if (next === false && filters.value.favoritesOnly) {
      await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    }
  },
  onError: (_error, { model }) => {
    const prev = favoriteCacheRollback.get(model.file_path)
    if (prev !== undefined) patchModelInListCache(model.file_path, { favorite: prev })
    delete favoriteOverrides[model.file_path]
    toast.error(t('modelCard.favorites.updateFailed', {}))
  },
  onSettled: (_data, _error, { model }) => {
    favoriteCacheRollback.delete(model.file_path)
    pendingFavorites.delete(model.file_path)
  },
})

function setFavorite(filePath: string, next: boolean): void {
  if (pendingFavorites.has(filePath)) return
  const model =
    modelByPath.value.get(filePath) ||
    ({ file_path: filePath, model_name: '', file_name: '', favorite: favoriteOverrides[filePath] ?? false } as LoraModel)
  favoriteMutation.mutate({ model, next })
}

function onToggleFavorite(model: LoraModel): void {
  if (pendingFavorites.has(model.file_path)) return
  const current = favoriteOverrides[model.file_path] ?? Boolean(model.favorite)
  favoriteMutation.mutate({ model, next: !current })
}

const selectedAllFavorited = computed(
  () =>
    selection.count > 0 &&
    (selection.allMatching
      ? Boolean(filters.value.favoritesOnly)
      : selection.selected.every((p) => Boolean(favoriteOverrides[p] ?? modelByPath.value.get(p)?.favorite))),
)
const selectedFavoritedCount = computed(
  () =>
    selection.allMatching
      ? (filters.value.favoritesOnly ? selection.count : 0)
      : selection.selected.filter((p) => Boolean(favoriteOverrides[p] ?? modelByPath.value.get(p)?.favorite)).length,
)
const bulkFavoriteLabel = computed(() => {
  if (selection.allMatching) {
    return filters.value.favoritesOnly
      ? t('loras.bulkOperations.unfavorite', {})
      : t('loras.bulkOperations.setFavorite', {})
  }
  if (selectedAllFavorited.value) return t('loras.bulkOperations.unfavorite', {})
  if (selectedFavoritedCount.value > 0) {
    return t('loras.bulkOperations.setFavoriteCount', {
      favorited: selectedFavoritedCount.value,
      total: selection.count,
    })
  }
  return t('loras.bulkOperations.setFavorite', {})
})

async function onBulkFavorite(): Promise<void> {
  if (bulkFavoriteBusy.value || !selection.count) return
  const scoped = selection.allMatching
  const next = !selectedAllFavorited.value
  const paths = await resolveSelectionPaths()
  if (!paths.length) return
  bulkFavoriteBusy.value = true
  const previousOverrides: Record<string, boolean | undefined> = {}
  if (!scoped) {
    for (const p of paths) {
      previousOverrides[p] = favoriteOverrides[p]
      favoriteOverrides[p] = next
      pendingFavorites.add(p)
    }
  }

  const summary = await taskStore.runBulkTask({
    kind: 'bulk',
    title: next ? t('webui.tasks.titleFavoriting', {}) : t('webui.tasks.titleUnfavoriting', {}),
    items: paths,
    concurrency: 6,
    worker: async (p) => {
      await modelApi.saveMetadata(p, { favorite: next })
    },
  })
  if (!scoped) {
    for (const p of paths) {
      pendingFavorites.delete(p)
      if (summary.failedItems.includes(p)) {
        if (previousOverrides[p] === undefined) delete favoriteOverrides[p]
        else favoriteOverrides[p] = previousOverrides[p]
      }
    }
  }
  bulkFavoriteBusy.value = false
  void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
  if (!summary.cancelled) {
    toast[summary.failed > 0 ? 'warning' : 'success'](
      summary.failed > 0
        ? t('webui.bulk.partialResult', { ok: summary.succeeded, fail: summary.failed })
        : next
          ? t('webui.bulk.favoriteDone', { count: summary.succeeded })
          : t('webui.bulk.unfavoriteDone', { count: summary.succeeded }),
    )
    selection.exitBulk()
  }
}

// ---------------------------------------------------------------------------
// Bulk mode controls
// ---------------------------------------------------------------------------
const hiddenSelectedCount = computed(() => {
  let count = 0
  for (const p of selection.selected) {
    // Use cached snapshots of selected models (not just current window pages)
    // and only count exact client-checkable mismatches. Items that merely
    // scrolled out of the virtual window are NOT outside the filter.
    const model = modelByPath.value.get(p) || selectedModelCache.get(p)
    if (!model) continue
    if (!matchesExactClientFilters(model, filters.value, favoriteOverrides[p])) count++
  }
  return count
})
const allMatchingSelected = computed(() => {
  if (total.value <= 0) return false
  if (selection.allMatching) {
    return selection.count === selection.scopeCount
  }
  return (
    loadedCount.value >= total.value &&
    displayModels.value.length > 0 &&
    displayModels.value.every((model) => selection.isSelected(model.file_path))
  )
})

function openBulkActionsMenu(event: MouseEvent): void {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const rect = trigger?.getBoundingClientRect()
  closeCardMenu()
  bulkMenu.value = {
    x: rect ? rect.left : window.innerWidth / 2,
    y: rect ? rect.bottom + 6 : 120,
  }
}

function isBulkOverlayOpen(): boolean {
  return Boolean(
    bulkMenu.value ||
      bulkTagsOpen.value ||
      moveState.open ||
      baseModelDialog.open ||
      confirmState.open ||
      bulkRatingPop.open ||
      quantPop.open ||
      ratingPop.open ||
      sendSelector.open ||
      footerChoice.open ||
      footerImportState.open ||
      downloadWizardState.open ||
      batchSummaryState.open ||
      cardLinkDialog.open ||
      checkUpdatesConfirmOpen.value ||
      autoOrganizeState.open ||
      autoOrganizeSummaryModal.open ||
      Boolean(filenameDialogScope.value)
      || bulkRematchOptions.open
      || bulkRematchSummary.open
      || bulkDownloadMissing.open
  )
}

const bulkMenuItems = computed<ContextMenuActionItem[]>(() => {
  return buildBulkMenuItems(
    {
      count: selection.count,
      standalone: Boolean(ui.settings.standalone_mode),
      skipCount: selectedSkipCounts.value.skip,
      knownSkipCount: selectedSkipCounts.value.known,
      favoriteLabel: bulkFavoriteLabel.value,
      favoriteBusy: bulkFavoriteBusy.value,
      sendKind: profile.sendKind,
      wildcardBulk: profile.wildcardActivation,
      supportsExamples: profile.supportsExamples,
      supportsFilenameTemplate: profile.supportsFilenameTemplate,
      recipeBulk: isRecipeLibrary.value,
      libraryKind: apiPrefix,
    },
    (key, params, fallback) => t(key, (params || {}) as Record<string, string | number>, fallback),
  )
})

const selectedSkipCounts = computed(() => {
  if (selection.allMatching) return { skip: 0, known: 0 }
  let skip = 0
  let known = 0
  for (const p of selection.selected) {
    const model = modelByPath.value.get(p) || selectedModelCache.get(p)
    if (model && model.skip_metadata_refresh !== undefined) {
      known += 1
      if (model.skip_metadata_refresh) skip += 1
    }
  }
  return { skip, known }
})

function modelsFromPathsWithFallback(paths: string[]): LoraModel[] {
  return paths.map((p) => {
    const existing = modelByPath.value.get(p) || selectedModelCache.get(p)
    if (existing) return existing
    return fallbackModelForPath(p)
  })
}

function selectedModelsWithFallback(): LoraModel[] {
  return modelsFromPathsWithFallback(selection.selected)
}

async function runBulkLoopFromSelection(
  title: string,
  worker: (path: string) => Promise<unknown>,
): Promise<void> {
  const paths = await resolveSelectionPaths()
  if (!paths.length) return
  await runBulkLoop(title, paths, worker)
}

async function openBulkMoveFromSelection(): Promise<void> {
  const paths = await resolveSelectionPaths()
  if (paths.length) openMoveDialog(paths)
}

async function openBulkDeleteFromSelection(): Promise<void> {
  const paths = await resolveSelectionPaths()
  if (!paths.length) return
  openConfirmDialog('bulk-delete', modelsFromPathsWithFallback(paths), paths)
}

async function onBulkEnrichFromSelection(): Promise<void> {
  const models = await resolveSelectionModels()
  if (models.length) onRequestEnrichModels(models)
}

async function onBulkSendFromSelection(mode: 'append' | 'replace'): Promise<void> {
  const models = await resolveSelectionModels()
  if (!models.length) return
  await sendModelsToWorkflow(models, mode, undefined, () => selection.exitBulk())
}

async function onBulkCopyAllFromSelection(): Promise<void> {
  const selected = await resolveSelectionModels()
  if (!selected.length) return
  const joined =
    profile.sendKind === 'lora'
      ? selected.map((m) => buildLoraSyntax(m, ui.settings)).join(', ')
      : selected.map((m) => buildModelCopyPayload(m, profile, ui.settings).text).filter(Boolean).join('\n')
  if (!joined) return
  const msg = isRecipeLibrary.value || apiPrefix === 'loras'
    ? t('webui.bulk.copiedAll', {})
    : t(buildModelCopyPayload(selected[0]!, profile, ui.settings).messageKey, {})
  void copyWithToast(joined, msg)
}

function onBulkMenuSelect(id: string): void {
  const bulkAnchor = bulkMenu.value ? { x: bulkMenu.value.x, y: bulkMenu.value.y } : null
  closeBulkMenu()
  switch (id) {
    case 'bulk-wildcard-activate':
      void onBulkSetWildcardActive(true)
      break
    case 'bulk-wildcard-deactivate':
      void onBulkSetWildcardActive(false)
      break
    case 'bulk-enrich-ai':
      void onBulkEnrichFromSelection()
      break
  case 'bulk-tags':
      openBulkTagsDialog()
      break
    case 'bulk-rematch':
      void openBulkRematchDialog()
      break
    case 'bulk-reimport':
      void onBulkReimportRecipes()
      break
    case 'bulk-download-missing-loras':
      void openBulkDownloadMissingDialog()
      break
    case 'bulk-favorite':
      void onBulkFavorite()
      break
    case 'bulk-move':
      void openBulkMoveFromSelection()
      break
    case 'bulk-base-model':
      openBaseModelDialog()
      break
    case 'bulk-rating':
      bulkRatingPop.x = bulkAnchor ? bulkAnchor.x : Math.max(12, window.innerWidth / 2 - 120)
      bulkRatingPop.y = bulkAnchor ? bulkAnchor.y : 140
      bulkRatingPop.open = true
      break
    case 'bulk-send-append':
      void onBulkSendFromSelection('append')
      break
    case 'bulk-send-replace':
      void onBulkSendFromSelection('replace')
      break
    case 'bulk-copy-all': {
      void onBulkCopyAllFromSelection()
      break
    }
    case 'bulk-refresh':
      void runBulkLoopFromSelection(t('webui.tasks.titleRefreshMetadata', {}), (p) => modelApi.fetchMetadataRefresh(p))
      break
    case 'bulk-check-updates':
      void onBulkCheckUpdates()
      break
    case 'bulk-skip-refresh':
      void runBulkLoopFromSelection(t('webui.tasks.titleSkipRefreshMetadata', {}), (p) =>
        modelApi.saveMetadata(p, { skip_metadata_refresh: true }).then(() => undefined),
      )
      break
    case 'bulk-resume-refresh':
      void runBulkLoopFromSelection(t('webui.tasks.titleResumeRefreshMetadata', {}), (p) =>
        modelApi.saveMetadata(p, { skip_metadata_refresh: false }).then(() => undefined),
      )
      break
    case 'bulk-auto-organize':
      void (async () => {
        const paths = await resolveSelectionPaths()
        if (paths.length) openAutoOrganizeModal(paths)
      })()
      break
    case 'bulk-apply-template':
      void (async () => {
        const paths = await resolveSelectionPaths()
        if (paths.length) filenameDialogScope.value = paths
      })()
      break
    case 'bulk-examples-missing':
      void onBulkDownloadExamples(false)
      break
    case 'bulk-examples-force':
      void onBulkDownloadExamples(true)
      break
    case 'bulk-delete':
      void openBulkDeleteFromSelection()
      break
  }
}

async function runBulkLoop(
  title: string,
  paths: string[],
  worker: (path: string) => Promise<unknown>,
): Promise<void> {
  if (!paths.length) return
  const summary = await taskStore.runBulkTask({
    kind: 'bulk',
    title,
    items: paths,
    worker: async (p) => {
      await worker(p)
    },
  })
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) }),
    queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix) }),
  ])
  const firstFail = summary.failedItems[0] as string | undefined
  const failHint = firstFail ? ` (${firstFail.split('/').pop()})` : ''
  toast[summary.failed > 0 || summary.cancelled ? 'warning' : 'success'](
    summary.cancelled
      ? t('webui.bulk.cancelledSummary', { ok: summary.succeeded })
      : summary.failed > 0
        ? t('webui.bulk.partialResultFail', { ok: summary.succeeded, fail: summary.failed, name: failHint })
        : bulkDoneSummaryText(apiPrefix, summary.succeeded),
  )
  // D11: auto-exit bulk on completed run (not user cancellation).
  if (!summary.cancelled) selection.exitBulk()
}

/* Recipe bulk operations (classic BulkContextMenu parity) */
async function resolveSelectedRecipesForBulk(): Promise<RecipeSummary[]> {
  const models = await resolveSelectionModels()
  return models.map((model) => {
    const recipe = recipeFromModel(model)
    if (recipe?.id) return recipe
    return {
      id: model.file_path,
      title: model.model_name || model.file_path,
      loras: [],
    } as unknown as RecipeSummary
  })
}

async function invalidateRecipeCaches(): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) }),
    queryClient.invalidateQueries({ queryKey: ['recipes'] }),
    queryClient.invalidateQueries({ queryKey: folderTreeKey }),
  ])
}

const bulkRematchOptions = reactive({
  open: false,
  busy: false,
  relaxed: false,
  ids: [] as string[],
})
const bulkRematchSummary = reactive({
  open: false,
  summary: null as RematchSummaryData | null,
})

async function openBulkRematchDialog(): Promise<void> {
  if (!selection.count) return
  const ids = await resolveSelectionPaths()
  if (!ids.length) return
  bulkRematchOptions.ids = ids
  bulkRematchOptions.relaxed = false
  bulkRematchOptions.busy = false
  bulkRematchSummary.summary = null
  bulkRematchOptions.open = true
}

async function onBulkRematchConfirm(): Promise<void> {
  if (bulkRematchOptions.busy || !bulkRematchOptions.ids.length) return
  bulkRematchOptions.busy = true
  const ids = [...bulkRematchOptions.ids]
  try {
    const result = await rematchRecipesBulk(ids, bulkRematchOptions.relaxed)
    if (result.success === false) throw new Error(result.error || 'Rematch failed')
    const summary = normalizeRematchSummary(result, ids.length, 'bulk')
    await invalidateRecipeCaches()
    bulkRematchOptions.open = false
    if (isRematchNoop(summary)) {
      toast.info(t('toast.recipes.rematchSkipped', { total: summary.total }))
    } else {
      bulkRematchSummary.summary = summary
      bulkRematchSummary.open = true
    }
    selection.exitBulk()
  } catch (error) {
    toast.error(t('toast.recipes.rematchFailed', { message: (error as Error)?.message || '' }))
    bulkRematchOptions.open = false
  } finally {
    bulkRematchOptions.busy = false
  }
}

function onBulkRematchUndone(): void {
  void invalidateRecipeCaches()
}

// Progress is reported through Task Dock / Task Center via reimportRecipes -> taskStore.runBulkTask.
const reimportBulkBusy = ref(false)

async function onBulkReimportRecipes(): Promise<void> {
  if (reimportBulkBusy.value || !selection.count) return
  const recipes = await resolveSelectedRecipesForBulk()
  if (!recipes.length) return
  const total = recipes.length
  reimportBulkBusy.value = true
  try {
    const res = await reimportRecipes(recipes)
    await invalidateRecipeCaches()
    if (res.completed > 0 && !res.cancelled) selection.exitBulk()
    const summaryMsg = t('toast.recipes.reimportBulkComplete', {
      completed: res.completed,
      failed: res.failed,
      total,
    })
    if (res.failed > 0 || res.cancelled) toast.warning(summaryMsg)
    else toast.success(summaryMsg)
  } catch (error) {
    toast.error((error as Error)?.message || t('toast.recipes.reimportBulkFailed', {}))
  } finally {
    reimportBulkBusy.value = false
  }
}

const bulkDownloadMissing = reactive({
  open: false,
  recipes: [] as RecipeSummary[],
  uniqueCount: 0,
  totalMissingCount: 0,
  previewNames: [] as string[],
})

async function openBulkDownloadMissingDialog(): Promise<void> {
  if (!selection.count) return
  const recipes = await resolveSelectedRecipesForBulk()
  const stats = collectRecipeMissingLoraStats(recipes)
  if (stats.uniqueCount === 0) {
    toast.info(t('toast.recipes.noMissingLorasInSelection', {}))
    return
  }
  bulkDownloadMissing.recipes = recipes
  bulkDownloadMissing.uniqueCount = stats.uniqueCount
  bulkDownloadMissing.totalMissingCount = stats.totalMissingCount
  bulkDownloadMissing.previewNames = stats.previewNames
  bulkDownloadMissing.open = true
}

function onBulkDownloadMissingConfirm(): void {
  const recipes = [...bulkDownloadMissing.recipes]
  bulkDownloadMissing.open = false
  if (recipes.length) void recipeActions.openDownloadMissingForRecipes(recipes)
}

/* Bulk tags */
const bulkTagsOpen = ref(false)
const bulkTagsMounted = useEverTrue(bulkTagsOpen)
const bulkTagsBusy = ref(false)
const prioritySuggestions = ref<string[]>([])

function openBulkTagsDialog(): void {
  if (!selection.count) return
  bulkTagsOpen.value = true
  if (!isRecipeLibrary.value && !prioritySuggestions.value.length) {
    void fetchPriorityTags(undefined, profile.modelType)
      .then((tags) => {
        prioritySuggestions.value = tags
      })
      .catch(() => {})
  }
}

async function onBulkTagsApply(payload: { mode: 'append' | 'replace'; tags: string[] }): Promise<void> {
  if (!payload.tags.length || bulkTagsBusy.value) return
  bulkTagsBusy.value = true
  try {
    const paths = await resolveSelectionPaths()
    if (!paths.length) return
    await runBulkLoop(
      payload.mode === 'replace' ? t('webui.tasks.titleReplacingTags', {}) : t('webui.tasks.titleAddingTags', {}),
      paths,
      (p) =>
        payload.mode === 'replace'
          ? modelApi.saveMetadata(p, { tags: payload.tags }).then(() => undefined)
          : modelApi.addTags(p, payload.tags).then(() => undefined),
    )
    bulkTagsOpen.value = false
  } finally {
    bulkTagsBusy.value = false
  }
}

/* Move single / bulk */
const moveState = reactive({
  open: false,
  filePaths: [] as string[],
  busy: false,
  createBusy: false,
  createError: '',
})
const moveDialogMounted = useEverTrue(computed(() => moveState.open))
const moveRoots = ref<string[]>([])
const moveTree = ref<FolderNode[]>([])
const moveDataLoaded = ref(false)
const moveDefaultRootOverride = ref('')
const moveUseDefaultInitial = ref(false)

async function loadMoveData(force = false): Promise<void> {
  if (moveDataLoaded.value && !force) return
  try {
    const [roots, tree] = await Promise.all([modelApi.roots(), modelApi.unifiedTree()])
    moveRoots.value = roots.roots
    moveTree.value = tree
    moveDataLoaded.value = true
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.bulk.moveLoadFailed', {}))
  }
}

function openMoveDialog(filePaths: string[]): void {
  if (!filePaths.length) return
  moveDefaultRootOverride.value = ''
  moveUseDefaultInitial.value = false
  moveState.filePaths = [...filePaths]
  moveState.createError = ''
  moveState.open = true
  void loadMoveData(true)
}

async function openMoveOtherDialog(model: LoraModel): Promise<void> {
  if (!profile.supportsMoveOtherSubtype || !model.file_path) return
  const current = String(model.sub_type || 'checkpoint').toLowerCase()
  const otherType = current === 'diffusion_model' ? 'checkpoint' : 'diffusion_model'
  const rootKind = otherType === 'diffusion_model' ? 'unet' : 'checkpoints'
  try {
    const [otherRoots, tree] = await Promise.all([fetchRootList(rootKind), modelApi.unifiedTree()])
    if (!otherRoots.length) {
      toast.warning(t('webui.library.noDestinationRoots', {}))
      return
    }
    moveRoots.value = otherRoots
    moveTree.value = tree
    moveDataLoaded.value = true
    const settingRoot = otherType === 'diffusion_model' ? ui.settings.default_unet_root : ui.settings.default_checkpoint_root
    moveDefaultRootOverride.value = String(settingRoot && otherRoots.includes(String(settingRoot)) ? settingRoot : otherRoots[0] || '')
    moveUseDefaultInitial.value = true
    moveState.filePaths = [model.file_path]
    moveState.createError = ''
    moveState.open = true
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.bulk.moveLoadFailed', {}))
  }
}

const defaultMoveRoot = computed(() =>
  String(
    moveDefaultRootOverride.value ||
      (apiPrefix === 'loras'
        ? ui.settings.default_lora_root
        : apiPrefix === 'checkpoints'
          ? ui.settings.default_checkpoint_root
          : apiPrefix === 'embeddings'
            ? ui.settings.default_embedding_root
            : '') ||
      moveRoots.value[0] ||
      '',
  ),
)

async function onMoveCreateFolder(absPath: string): Promise<void> {
  moveState.createBusy = true
  moveState.createError = ''
  try {
    await modelApi.createFolder(absPath)
    await loadMoveData(true)
    void queryClient.invalidateQueries({ queryKey: folderTreeKey })
    toast.success(t('webui.folder.created', {}))
  } catch (error) {
    moveState.createError = (error as Error)?.message || t('webui.bulk.moveCreateFolderFailed', {})
  } finally {
    moveState.createBusy = false
  }
}

async function onMoveSubmit(payload: { targetPath: string; useDefaultPaths: boolean }): Promise<void> {
  if (moveState.busy) return
  moveState.busy = true
  const paths = [...moveState.filePaths]
  try {
    if (paths.length === 1) {
      const res = await modelApi.moveModel(paths[0]!, payload.targetPath, payload.useDefaultPaths)
      if (detailPath.value === paths[0] && res.new_file_path) pushDetail(res.new_file_path, 'replace')
      toast.success(moveDoneToastText(apiPrefix, 1))
      moveState.open = false
      await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
      await queryClient.invalidateQueries({ queryKey: folderTreeKey })
    } else {
      const summary = await modelApi.moveModelsBulk(paths, payload.targetPath, payload.useDefaultPaths)
      await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
      await queryClient.invalidateQueries({ queryKey: folderTreeKey })
      if (summary.failure_count > 0) {
        const failedItems = summary.results.filter((r) => !r.success)
        const failedPaths = failedItems.map((r) => String(r.original_file_path || '')).filter(Boolean)
        const names = failedPaths.slice(0, 3).map((p) => p.split('/').pop() || p).join(', ')
        const more = failedPaths.length > 3 ? ` +${failedPaths.length - 3} more` : ''
        const reason = String(failedItems[0]?.message || '').trim()
        const details = `${names}${more}${reason ? ` — ${reason}` : ''}`
        toast.warning(
          t('webui.bulk.movePartialDetail', { ok: summary.success_count, fail: summary.failure_count, details }),
          { duration: 9000, fixedDeadline: true },
        )
        // Keep failed items selected and the dialog open so the user can retry them immediately.
        moveState.filePaths = failedPaths.length ? failedPaths : paths
        selection.selectIds(moveState.filePaths, false)
      } else {
        moveState.open = false
        toast.success(moveDoneToastText(apiPrefix, summary.success_count))
        selection.exitBulk()
      }
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('modals.autoOrganizePreview.reasons.move_failed', {}))
  } finally {
    moveState.busy = false
  }
}

/* Base model bulk */
const baseModelDialog = reactive({ open: false, busy: false })
const baseModelOptions = ref<BaseModelOption[]>([])

function openBaseModelDialog(): void {
  if (!selection.count) return
  baseModelDialog.open = true
  if (!baseModelOptions.value.length) {
    void modelApi.baseModels()
      .then((list) => {
        baseModelOptions.value = list
      })
      .catch(() => {})
  }
}

async function onBaseModelApply(name: string): Promise<void> {
  if (!name.trim()) return
  baseModelDialog.busy = true
  try {
    await runBulkLoopFromSelection(t('webui.tasks.titleSettingBaseModel', {}), (p) =>
      modelApi.saveMetadata(p, { base_model: name }).then(() => undefined),
    )
    baseModelDialog.open = false
  } finally {
    baseModelDialog.busy = false
  }
}

/* Bulk rating & updates & examples */
const bulkRatingPop = reactive({ open: false, x: 0, y: 0 })

async function onBulkRatingSelect(level: number): Promise<void> {
  bulkRatingPop.open = false
  await runBulkLoopFromSelection(t('webui.tasks.titleSettingContentRating', {}), (p) =>
    modelApi.saveMetadata(p, { preview_nsfw_level: level }).then(() => undefined),
  )
}

const bulkRatingValues = computed(() =>
  selectedModelsWithFallback().map((model) => Number(model.preview_nsfw_level ?? 0) || 0),
)

async function onBulkCheckUpdates(): Promise<void> {
  const ids = (await resolveSelectionModels())
    .map((m) => m.civitai?.modelId || m.civitai?.model_id || (typeof m.civitai?.id === 'number' ? undefined : undefined))
    .filter((id): id is number => typeof id === 'number' && id > 0)
  if (!ids.length) {
    toast.warning(t('webui.bulk.noCivitaiIds', {}))
    return
  }
  const taskId = `updates-check-selected-${Date.now()}`
  let cancelled = false
  taskStore.setCollapsed(false)
  taskStore.upsert({
    id: taskId,
    kind: 'updates',
    title: t('webui.tasks.titleCheckUpdates', {}),
    detail: t('webui.tasks.detailCheckingUpdates', {}),
    status: 'running',
    canCancel: true,
    createdAt: Date.now(),
  })
  taskStore.registerCancelHandler(taskId, async () => {
    cancelled = true
    taskStore.patch(taskId, { canCancel: false })
    await modelApi.cancelTask().catch(() => {})
  })
  try {
    const res = await modelApi.refreshUpdates({ model_ids: ids, task_id: taskId })
    const count = Array.isArray(res.records) ? res.records.length : 0
    const wasCancelled = cancelled || res.status === 'cancelled'
    taskStore.patch(taskId, {
      status: wasCancelled ? 'cancelled' : 'completed',
      progress: 100,
      canCancel: false,
      detail: t('webui.updates.countShort', { count }),
    })
    if (wasCancelled) return
    toast.success(t('webui.bulk.updatesChecked', { count }))
    selection.exitBulk()
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    void queryClient.invalidateQueries({ queryKey: [apiPrefix, 'updates-count'] })
  } catch (error) {
    const msg = (error as Error)?.message || t('webui.updates.checkFailed', {})
    taskStore.patch(taskId, {
      status: cancelled ? 'cancelled' : 'error',
      canCancel: false,
      errorText: cancelled ? undefined : msg,
    })
    if (!cancelled) toast.error(msg)
  } finally {
    taskStore.unregisterCancelHandler(taskId)
  }
}

async function onSingleCardCheckUpdates(model: LoraModel): Promise<void> {
  const raw = model.civitai?.modelId || model.civitai?.model_id || (model as unknown as { model_id?: number }).model_id
  const id = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(id) || id <= 0) {
    toast.warning(t('webui.bulk.noCivitaiIds', {}))
    return
  }
  try {
    const res = await modelApi.refreshUpdates({ model_ids: [id] })
    const count = Array.isArray(res.records) ? res.records.length : 0
    toast.success(t('webui.bulk.updatesChecked', { count }))
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    void queryClient.invalidateQueries({ queryKey: [apiPrefix, 'updates-count'] })
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.updates.checkFailed', {}))
  }
}

async function onBulkDownloadExamples(force = false): Promise<void> {
  if (!String(ui.settings.example_images_path || '').trim()) {
    toast.warning(t('webui.detail.noExamplePathHint', {}))
    return
  }
  const hashes = (await resolveSelectionModels())
    .map((m) => m.sha256 || '')
    .filter(Boolean)
  if (!hashes.length) {
    toast.warning(t('webui.bulk.noExampleHashes', {}))
    return
  }
  if (hashes.length < selection.count) {
    toast.warning(
      t('webui.bulk.examplePartialHashes', { count: hashes.length }),
    )
  }
  try {
    await modelApi.startExampleImagesDownload(hashes, force)
    toast.success(t('webui.bulk.exampleDownloadStarted', {}))
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.bulk.exampleDownloadStartFailed', {}))
  }
}

/* Delete / Exclude confirm + Undo */
const confirmState = reactive<{
  open: boolean
  kind: 'delete' | 'bulk-delete' | 'exclude' | 'restore-workflow'
  targets: LoraModel[]
  filePaths: string[]
  busy: boolean
  error: string
}>({ open: false, kind: 'delete', targets: [], filePaths: [], busy: false, error: '' })

const confirmDeleteCopy = computed(() =>
  confirmState.kind === 'delete' || confirmState.kind === 'bulk-delete'
    ? bulkDeleteConfirmCopy(apiPrefix, confirmState.kind, confirmState.filePaths.length)
    : { title: '', message: '', warning: '', acceptLabel: '' },
)

function openConfirmDialog(
  kind: 'delete' | 'bulk-delete' | 'exclude' | 'restore-workflow',
  targets: LoraModel[],
  paths?: string[],
): void {
  const resolvedKind = kind === 'bulk-delete' && targets.length <= 1 ? 'delete' : kind
  confirmState.kind = resolvedKind
  confirmState.targets = [...targets]
  confirmState.filePaths = paths ? [...paths] : targets.map((m) => m.file_path)
  confirmState.busy = false
  confirmState.error = ''
  confirmState.open = true
}

function openBulkDeleteConfirm(): void {
  void openBulkDeleteFromSelection()
}

async function onConfirmAction(): Promise<void> {
  if (confirmState.busy) return
  confirmState.busy = true
  confirmState.error = ''
  const paths = [...confirmState.filePaths]
  const kind = confirmState.kind
  try {
    if (kind === 'restore-workflow') {
      await restoreWorkflowDownloaded(paths[0]!)
      confirmState.open = false
      void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
      void queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix) })
      toast.success(t('workflows.restoreDownloaded.success', {}))
      return
    }
    if (kind === 'exclude') {
      await modelApi.setExcluded(paths[0]!, true)
      confirmState.open = false
      void queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
      void queryClient.invalidateQueries({ queryKey: folderTreeKey })
      toast.success(t('webui.bulk.excludedOk', {}))
      return
    }
    const res = kind === 'bulk-delete' ? await modelApi.bulkDelete(paths) : await modelApi.deleteModel(paths[0]!)
    const batchIds = collectBatchIds(res)
    const entries = Array.isArray(res.results) ? res.results : []
    const okPaths = entries
      .filter((entry) => entry && entry.success === true && typeof entry.file_path === 'string')
      .map((entry) => entry.file_path as string)
    const totalDeleted =
      typeof res.total_deleted === 'number'
        ? res.total_deleted
        : typeof res.deleted_count === 'number'
          ? res.deleted_count
          : entries.length
            ? okPaths.length
            : paths.length
    // Only remove genuinely deleted paths from the selection so failed items stay selected.
    const removedPaths = okPaths.length ? okPaths : totalDeleted >= paths.length ? paths : []
    const removedSet = new Set(removedPaths)
    for (const p of removedPaths) selection.removeSelected(p)
    if (detailPath.value && removedSet.has(detailPath.value)) closeDetail()
    confirmState.open = false
    await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
    await queryClient.invalidateQueries({ queryKey: folderTreeKey })
    const failedCount = Math.max(0, paths.length - totalDeleted)
    if (kind === 'bulk-delete' && failedCount === 0) selection.exitBulk()

    // Backend Undo TTL is fixed (~20s): never pause or extend countdown on hover.
    const rawWindow = res.undo_expires_in_ms
    const undoDurationMs =
      typeof rawWindow === 'number' && rawWindow > 0 ? Math.min(20000, Math.max(500, rawWindow)) : 20000
    if (batchIds.length) {
      let undoUsed = false
      const deletedName =
        confirmState.targets[0]?.model_name ||
        confirmState.targets[0]?.file_name ||
        paths[0]?.split('/').pop() ||
        ''
      const message =
        kind === 'bulk-delete' || failedCount > 0
          ? deletedToastText(apiPrefix, totalDeleted, paths.length)
          : t('toast.undo.deleted', { name: deletedName })
      const pushToast = failedCount > 0 ? toast.warning.bind(toast) : toast.info.bind(toast)
      pushToast(message, {
        duration: undoDurationMs,
        fixedDeadline: true,
        actionLabel: t('toast.undo.action', {}),
        onAction: async () => {
          if (undoUsed) return
          undoUsed = true
          try {
            for (const batchId of batchIds) await undoDeleteBatch(batchId)
            await queryClient.invalidateQueries({ queryKey: modelListPrefixKey(apiPrefix) })
            await queryClient.invalidateQueries({ queryKey: folderTreeKey })
            toast.success(t('toast.undo.restored', {}))
          } catch (error) {
            undoUsed = false
            const message = (error as Error)?.message || ''
            toast.error(t('toast.undo.failed', { error: message }))
          }
        },
      })
    } else {
      toast[failedCount > 0 ? 'warning' : 'success'](deletedToastText(apiPrefix, totalDeleted, paths.length))
    }
  } catch (error) {
    confirmState.error = (error as Error)?.message || t('webui.bulk.operationFailed', {})
  } finally {
    confirmState.busy = false
  }
}

/* Marquee selection on blank grid areas (classic >=100ms / >=5px rules). */
const marqueeBox = ref<MarqueeRect | null>(null)
interface MarqueeSession {
  startContentX: number
  startContentY: number
  startClientX: number
  startClientY: number
  curClientX: number
  curClientY: number
  startedAt: number
  active: boolean
  enteredByMarquee: boolean
  initialSelected: string[]
  rafId: number
  scrollVel: number
}
let marqueeSession: MarqueeSession | null = null

interface ScrollViewportMetrics {
  rect: DOMRect
  scrollLeft: number
  scrollTop: number
}

function scrollViewportMetrics(): ScrollViewportMetrics | null {
  const el = scrollEl.value
  if (!el) return null
  return { rect: el.getBoundingClientRect(), scrollLeft: el.scrollLeft, scrollTop: el.scrollTop }
}

function clientPointToContent(
  clientX: number,
  clientY: number,
  metrics: ScrollViewportMetrics,
): { x: number; y: number } {
  return {
    x: clientX - metrics.rect.left + metrics.scrollLeft,
    y: clientY - metrics.rect.top + metrics.scrollTop,
  }
}

function domRectToContent(rect: DOMRect, metrics: ScrollViewportMetrics): MarqueeRect {
  const left = rect.left - metrics.rect.left + metrics.scrollLeft
  const top = rect.top - metrics.rect.top + metrics.scrollTop
  const right = rect.right - metrics.rect.left + metrics.scrollLeft
  const bottom = rect.bottom - metrics.rect.top + metrics.scrollTop
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

function contentRectToClient(rect: MarqueeRect, metrics: ScrollViewportMetrics): MarqueeRect {
  const left = metrics.rect.left + rect.left - metrics.scrollLeft
  const top = metrics.rect.top + rect.top - metrics.scrollTop
  return { left, top, right: left + rect.width, bottom: top + rect.height, width: rect.width, height: rect.height }
}

function currentMarqueeContentRect(session: MarqueeSession, metrics: ScrollViewportMetrics): MarqueeRect {
  const cur = clientPointToContent(session.curClientX, session.curClientY, metrics)
  return normalizeMarqueeRect(session.startContentX, session.startContentY, cur.x, cur.y)
}

function applyMarqueeSelection(session: MarqueeSession): void {
  const metrics = scrollViewportMetrics()
  if (!metrics) return
  const el = scrollEl.value!
  const contentRect = currentMarqueeContentRect(session, metrics)
  // The marquee rectangle is fixed in content coordinates; only its painted
  // box is translated back into viewport coordinates for the fixed overlay.
  marqueeBox.value = contentRectToClient(contentRect, metrics)

  const matched = new Set<string>()
  const domPaths = new Set<string>()
  const cards = el.querySelectorAll<HTMLElement>('[data-file-path]')
  for (const cardEl of cards) {
    const fp = cardEl.dataset.filePath
    if (!fp) continue
    domPaths.add(fp)
    const box = domRectToContent(cardEl.getBoundingClientRect(), metrics)
    if (marqueeIntersectsBox(contentRect, box)) matched.add(fp)
  }

  // Virtualized cards outside the rendered window are absent from the DOM.
  // Resolve their geometry from the active layout so marquee selection keeps
  // working while auto-scrolling or wheel-scrolling through the grid.
  if (!excludedMode.value && !duplicatesMode.value) {
    if (isRecipeMasonry.value) {
      const resolveBox = masonryVirtual.createItemRectResolver()
      if (resolveBox) {
        const loaded = masonryData.models.value
        for (let i = 0; i < loaded.length; i++) {
          const fp = loaded[i]?.file_path
          if (!fp || domPaths.has(fp)) continue
          const box = resolveBox(i)
          if (box && marqueeIntersectsBox(contentRect, box)) matched.add(fp)
        }
      }
    } else {
      const resolveBox = vgrid.createItemRectResolver()
      if (resolveBox) {
        for (const { index, model } of windowLoadedEntries.value) {
          const fp = model.file_path
          if (!fp || domPaths.has(fp)) continue
          const box = resolveBox(index)
          if (box && marqueeIntersectsBox(contentRect, box)) matched.add(fp)
        }
      }
    }
  }
  const union = [...new Set([...session.initialSelected, ...matched])]
  selection.selectIds(union, false)
}

function marqueeTick(): void {
  const session = marqueeSession
  if (!session || !session.active) return
  if (session.scrollVel && scrollEl.value) {
    scrollEl.value.scrollTop += session.scrollVel
    applyMarqueeSelection(session)
  }
  session.rafId = window.requestAnimationFrame(marqueeTick)
}

function onMarqueeScroll(): void {
  if (marqueeSession?.active) applyMarqueeSelection(marqueeSession)
}

function teardownMarqueeListeners(): void {
  window.removeEventListener('mousemove', onMarqueeMouseMove)
  window.removeEventListener('mouseup', onMarqueeMouseUp)
  window.removeEventListener('blur', onMarqueeBlur)
  scrollEl.value?.removeEventListener('scroll', onMarqueeScroll)
  if (marqueeSession?.rafId) window.cancelAnimationFrame(marqueeSession.rafId)
}

function onMarqueeBlur(): void {
  if (marqueeSession) marqueeBox.value = null
  teardownMarqueeListeners()
  marqueeSession = null
}

function onMarqueeMouseMove(event: MouseEvent): void {
  const session = marqueeSession
  if (!session) return
  session.curClientX = event.clientX
  session.curClientY = event.clientY
  const dx = event.clientX - session.startClientX
  const dy = event.clientY - session.startClientY
  if (!session.active) {
    if (!shouldBeginMarquee(performance.now() - session.startedAt, Math.hypot(dx, dy))) return
    session.active = true
    session.enteredByMarquee = !selection.bulkMode
    if (!selection.bulkMode) selection.enterBulk()
    session.rafId = window.requestAnimationFrame(marqueeTick)
  }
  if (scrollEl.value) {
    const bounds = scrollEl.value.getBoundingClientRect()
    session.scrollVel = marqueeScrollVelocity(session.curClientY, bounds.top, bounds.bottom)
  }
  applyMarqueeSelection(session)
}

function onMarqueeMouseUp(): void {
  const session = marqueeSession
  if (!session) return
  const metrics = scrollViewportMetrics()
  teardownMarqueeListeners()
  marqueeSession = null
  marqueeBox.value = null
  if (session.active) {
    const rect = metrics
      ? currentMarqueeContentRect(session, metrics)
      : normalizeMarqueeRect(session.startContentX, session.startContentY, session.startContentX, session.startContentY)
    if (isTinyMarquee(rect)) {
      selection.selectIds(session.initialSelected, false)
      if (session.enteredByMarquee && !session.initialSelected.length) selection.exitBulk()
    }
    return
  }
  // Plain click on empty grid background exits bulk (classic behavior).
  if (selection.bulkMode) selection.exitBulk()
}

function onScrollAreaMouseDown(event: MouseEvent): void {
  if (event.button !== 0 || detailPath.value) return
  const target = event.target as HTMLElement | null
  if (!target) return
  if (target.closest('[data-file-path], button, a, input, select, textarea, [role="menu"], [role="dialog"]')) return
  const metrics = scrollViewportMetrics()
  if (!metrics) return
  event.preventDefault()
  clearNativeTextSelection()
  closeBulkMenu()
  const start = clientPointToContent(event.clientX, event.clientY, metrics)
  marqueeSession = {
    startContentX: start.x,
    startContentY: start.y,
    startClientX: event.clientX,
    startClientY: event.clientY,
    curClientX: event.clientX,
    curClientY: event.clientY,
    startedAt: performance.now(),
    active: false,
    enteredByMarquee: !selection.bulkMode,
    initialSelected: [...selection.selected],
    rafId: 0,
    scrollVel: 0,
  }
  window.addEventListener('mousemove', onMarqueeMouseMove)
  window.addEventListener('mouseup', onMarqueeMouseUp)
  window.addEventListener('blur', onMarqueeBlur)
  scrollEl.value?.addEventListener('scroll', onMarqueeScroll, { passive: true })
}

watch([windowLoadedEntries, () => masonryData.models.value, isRecipeMasonry], () => {
  if (marqueeSession?.active) applyMarqueeSelection(marqueeSession)
})

onBeforeUnmount(() => {
  teardownMarqueeListeners()
  closeBulkMenu()
})

// ---------------------------------------------------------------------------
// Sort menu
// ---------------------------------------------------------------------------
interface SortOption {
  value: SortValue
  labelKey: string
  fallback: string
}
interface SortGroup {
  titleKey: string
  fallback: string
  options: SortOption[]
}

const sortGroups: SortGroup[] = [
  {
    titleKey: 'loras.controls.sort.name',
    fallback: 'Name',
    options: [
      { value: 'name:asc', labelKey: 'loras.controls.sort.nameAsc', fallback: 'A - Z' },
      { value: 'name:desc', labelKey: 'loras.controls.sort.nameDesc', fallback: 'Z - A' },
    ],
  },
  {
    titleKey: 'loras.controls.sort.date',
    fallback: 'Date Added',
    options: [
      { value: 'date:desc', labelKey: 'webui.sort.newestFirst', fallback: 'Newest first' },
      { value: 'date:asc', labelKey: 'webui.sort.oldestFirst', fallback: 'Oldest first' },
    ],
  },
  {
    titleKey: 'loras.controls.sort.published',
    fallback: 'Date Published',
    options: [
      { value: 'published:desc', labelKey: 'webui.sort.newestPublished', fallback: 'Newest published' },
      { value: 'published:asc', labelKey: 'webui.sort.oldestPublished', fallback: 'Oldest published' },
    ],
  },
  {
    titleKey: 'loras.controls.sort.size',
    fallback: 'File Size',
    options: [
      { value: 'size:desc', labelKey: 'loras.controls.sort.sizeDesc', fallback: 'Largest' },
      { value: 'size:asc', labelKey: 'loras.controls.sort.sizeAsc', fallback: 'Smallest' },
    ],
  },
  {
    titleKey: 'loras.controls.sort.usage',
    fallback: 'Use Count',
    options: [
      { value: 'usage:desc', labelKey: 'webui.sort.mostUsed', fallback: 'Most used' },
      { value: 'usage:asc', labelKey: 'webui.sort.leastUsed', fallback: 'Least used' },
    ],
  },
  {
    titleKey: 'loras.controls.sort.tagOrder',
    fallback: 'Custom Tag Order',
    options: [
      { value: 'tag_order:asc', labelKey: 'loras.controls.sort.tagOrderAsc', fallback: 'Configured order' },
      { value: 'tag_order:desc', labelKey: 'loras.controls.sort.tagOrderDesc', fallback: 'Reverse configured order' },
    ],
  },
  {
    titleKey: 'loras.controls.sort.versionsCount',
    fallback: 'Local Versions',
    options: [
      { value: 'versions_count:desc', labelKey: 'loras.controls.sort.versionsCountDesc', fallback: 'Most versions first' },
      { value: 'versions_count:asc', labelKey: 'loras.controls.sort.versionsCountAsc', fallback: 'Fewest versions first' },
    ],
  },
  {
    titleKey: 'webui.library.sortShuffleGroup',
    fallback: 'Shuffle',
    options: [{ value: 'random', labelKey: 'loras.controls.sort.random', fallback: 'Random' }],
  },
]

const recipeSortGroups: SortGroup[] = [
  {
    titleKey: 'recipes.controls.sort.title',
    fallback: 'Sort',
    options: [
      { value: 'date:desc', labelKey: 'recipes.controls.sort.dateDesc', fallback: 'Newest' },
      { value: 'opened:desc', labelKey: 'recipes.controls.sort.openedDesc', fallback: 'Recently opened' },
      { value: 'date:asc', labelKey: 'recipes.controls.sort.dateAsc', fallback: 'Oldest' },
      { value: 'name:asc', labelKey: 'recipes.controls.sort.nameAsc', fallback: 'Name A-Z' },
      { value: 'name:desc', labelKey: 'recipes.controls.sort.nameDesc', fallback: 'Name Z-A' },
      { value: 'loras_count:desc', labelKey: 'recipes.controls.sort.lorasCountDesc', fallback: 'Most LoRAs' },
      { value: 'loras_count:asc', labelKey: 'recipes.controls.sort.lorasCountAsc', fallback: 'Fewest LoRAs' },
    ],
  },
]

const activeSortGroups = computed<SortGroup[]>(() => (isRecipeLibrary.value ? recipeSortGroups : sortGroups))

const currentSortLabel = computed(() => {
  if (String(filters.value.sort).startsWith('random') && !isRecipeLibrary.value) {
    return t('loras.controls.sort.random', {})
  }
  const allOptions = activeSortGroups.value.flatMap((group) => group.options)
  const found = allOptions.find((option) => option.value === filters.value.sort)
  return found ? t(found.labelKey, {}, found.fallback) : filters.value.sort
})

function onSortSelect(value: unknown): void {
  if (typeof value !== 'string' || filters.value.vlmModelId) return
  if (value === 'random') {
    void update(
      { sort: `random:${Date.now()}` },
      { push: true, sortKey: ui.settings.group_by_model ? storageKeys.sortGrouped : storageKeys.sort },
    )
    return
  }
  void update(
    { sort: value as SortValue },
    { push: true, sortKey: !isRecipeLibrary.value && ui.settings.group_by_model ? storageKeys.sortGrouped : storageKeys.sort },
  )
}

function isSortSelected(value: string): boolean {
  if (value === 'random') return String(filters.value.sort).startsWith('random')
  return filters.value.sort === value
}

// ---------------------------------------------------------------------------
// Header actions / keyboard shortcuts
// ---------------------------------------------------------------------------

// Prevent mouse-opened toolbar dropdowns from showing a focus ring after Esc
// restores focus to their trigger (Reka uses plain .focus()).
const {
  triggerEl: refreshMenuTriggerEl,
  onTriggerKeydown: onRefreshMenuTriggerKeydown,
  onTriggerPointerdown: onRefreshMenuTriggerPointerdown,
  onCloseAutoFocus: onRefreshMenuCloseAutoFocus,
} = useTriggerFocusRestore()
const {
  triggerEl: moreMenuTriggerEl,
  onTriggerKeydown: onMoreMenuTriggerKeydown,
  onTriggerPointerdown: onMoreMenuTriggerPointerdown,
  onCloseAutoFocus: onMoreMenuCloseAutoFocus,
} = useTriggerFocusRestore()
const {
  triggerEl: modelTypeMenuTriggerEl,
  onTriggerKeydown: onModelTypeMenuTriggerKeydown,
  onTriggerPointerdown: onModelTypeMenuTriggerPointerdown,
  onCloseAutoFocus: onModelTypeMenuCloseAutoFocus,
} = useTriggerFocusRestore()
const {
  triggerEl: sortMenuTriggerEl,
  onTriggerKeydown: onSortMenuTriggerKeydown,
  onTriggerPointerdown: onSortMenuTriggerPointerdown,
  onCloseAutoFocus: onSortMenuCloseAutoFocus,
} = useTriggerFocusRestore()
let searchTimer: ReturnType<typeof setTimeout> | null = null

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

function hasOpenOverlay(target: EventTarget | null): boolean {
  if (target instanceof HTMLElement && target.closest('[role="menu"], [role="dialog"], [role="listbox"], [data-reka-popper-content-wrapper]')) {
    return true
  }
  return Boolean(document.querySelector('[role="menu"][data-state="open"], [role="dialog"][data-state="open"], [data-reka-popper-content-wrapper]'))
}

function exitBulk(): void {
  selection.exitBulk()
}

function onGlobalKeydown(event: KeyboardEvent): void {
  // The focus sheet, menus, marquee and dialogs own keyboard handling while open.
  if (ui.settingsDialogOpen || detailPath.value || cardMenu.value || bulkMenu.value || globalMenu.value || isBulkOverlayOpen()) return
  const key = event.key.toLowerCase()
  const modifier = event.ctrlKey || event.metaKey
  // Filter Inspector handles its own Escape; still allow Ctrl+A while the
  // docked filter sidebar is open so bulk selection is not disabled by it.
  // When bulk selection is active on the docked sidebar, the Inspector lets
  // Escape through so it exits selection before a second press closes it.
  if (ui.filterPanelOpen && !(modifier && key === 'a') && !delegateFilterEscape.value) return
  if (excludedMode.value) {
    if (event.key === 'Escape') {
      if (isTypingTarget(event.target)) return
      event.preventDefault()
      exitExcludedView()
    }
    return
  }
  if (event.key === 'Escape' && marqueeSession?.active) {
    event.preventDefault()
    event.stopPropagation()
    onMarqueeBlur()
    return
  }
  if (event.defaultPrevented || isTypingTarget(event.target) || hasOpenOverlay(event.target)) return
  if (duplicatesMode.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      exitDuplicatesMode()
    }
    return
  }
  if (event.repeat) return

  if (key === 'escape' && selection.bulkMode) {
    event.preventDefault()
    exitBulk()
    return
  }

  if (modifier && key === 'a') {
    event.preventDefault()
    if (!selection.bulkMode) selection.enterBulk()
    selectAllMatching()
    return
  }

  if (modifier || event.altKey) return

  if (key === 'b') {
    event.preventDefault()
    if (selection.bulkMode) exitBulk()
    else selection.enterBulk()
  } else if (key === 'r') {
    event.preventDefault()
    refresh(false)
  } else if (key === 'd') {
    event.preventDefault()
    if (isRecipeLibrary.value) importWizardState.openWithSource('')
    else openDownloadWizard()
  }
}

function onRetry(): void {
  if (listQuery.isFetching.value) return
  void listQuery.refetch()
}

function clearFacetFilters(): void {
  writeStorage(storageKeys.activePreset, '')
  void update(
    {
      baseModels: [], modelTypes: [], tagInclude: [], tagExclude: [], tagLogic: 'any',
      autoTagInclude: [], autoTagExclude: [], license: {},
      loraAvail: [], hasWorkflow: false,
      vlmModelId: '', vlmBaseModel: '', vlmLabel: '',
      ...(sidebar.viewMode !== 'list' ? { recursive: true } : {}),
    },
    { push: false },
  )
}

function clearFilters(): void {
  writeStorage(storageKeys.activePreset, '')
  void update(
    {
      search: '', favoritesOnly: false, updatesOnly: false,
      baseModels: [], modelTypes: [], tagInclude: [], tagExclude: [], tagLogic: 'any',
      autoTagInclude: [], autoTagExclude: [], license: {},
      loraAvail: [], hasWorkflow: false,
      ...(sidebar.viewMode !== 'list' ? { recursive: true } : {}),
      vlmModelId: '', vlmBaseModel: '', vlmLabel: '',
    },
    { push: false },
  )
}
</script>

<template>
  <div
    ref="libraryShellEl"
    class="library-shell relative flex min-h-0 flex-1 flex-row bg-ground"
    :data-density="ui.density"
  >
    <div ref="scrollEl" class="min-h-0 min-w-0 flex-1 overflow-y-auto" data-testid="library-scroll-area" @mousedown="onScrollAreaMouseDown" @contextmenu="onGridContextMenu">
      <div class="library-content mx-auto w-full px-5 pb-28 pt-0 sm:px-7">
        <!-- Compact single-row location + controls bar (sticky on wide non-bulk views) -->
        <div
          v-if="!duplicatesMode"
          class="location-bar flex min-h-[38px] flex-wrap items-center justify-between gap-x-3 gap-y-2"
          :class="{ 'location-bar--sticky': !selection.bulkMode }"
          data-testid="library-location-bar"
        >
          <h1 v-if="!excludedMode" class="sr-only">{{ pageTitle }}</h1>

          <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
            <button
              v-if="sidebar.isNarrow || sidebar.hidden"
              type="button"
              class="grid size-7 flex-none place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
              :data-testid="sidebar.isNarrow ? 'sidebar-drawer-trigger' : 'sidebar-restore-button'"
              :aria-label="t('sidebar.showSidebar', {})"
              :title="t('sidebar.showSidebar', {})"
              @click="sidebar.isNarrow ? sidebar.openDrawer() : sidebar.setHidden(false)"
            >
              <PanelLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
            </button>

            <template v-if="excludedMode">
              <h1 class="m-0 lm-t-stat font-semibold leading-none text-ink-strong">{{ t('webui.excluded.bannerTitle', {}) }}</h1>
              <span
                class="rounded-md bg-accent-soft px-1.5 py-0.5 font-mono text-xs font-semibold text-accent"
                data-testid="excluded-count-badge"
              >{{ excludedTotal }}</span>
            </template>

            <template v-else>
              <nav class="flex min-w-0 flex-wrap items-center gap-1 leading-tight" :aria-label="t('webui.library.breadcrumbAria', {})">
              <House :size="14" :stroke-width="1.8" class="flex-none text-accent" aria-hidden="true" />
              <span class="flex flex-none items-center">
                <button
                  type="button"
                  class="flex-none rounded px-1 py-0.5 transition-colors hover:bg-hover"
                  :class="filters.folder === '' ? 'lm-t-stat font-semibold text-ink-strong' : 'text-sm font-medium text-muted hover:text-ink'"
                  @click="selectFolder('')"
                >
                  {{ rootLabel }}
                </button>
                <DropdownMenuRoot v-if="crumbSiblings('').length > 0">
                  <DropdownMenuTrigger as-child>
                    <button
                      type="button"
                      class="grid size-5 place-items-center rounded text-subtle hover:bg-hover hover:text-ink"
                      :aria-label="t('webui.folder.switchFolderAria', {})"
                      data-testid="crumb-menu-root"
                    >
                      <ChevronDown :size="12" :stroke-width="2" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuContent align="start" :side-offset="4" :collision-padding="10" class="z-[80] max-h-[320px] min-w-[168px] max-w-[260px] overflow-y-auto rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
                      <DropdownMenuItem
                        v-for="sib in crumbSiblings('')"
                        :key="sib.path"
                        :class="moreItemClass"
                        :title="sib.path"
                        :data-testid="`crumb-item-${sib.path}`"
                        @select="selectFolder(sib.path)"
                      >
                        <Check v-if="filters.folder === sib.path" :size="12" :stroke-width="2" class="flex-none text-accent" />
                        <span v-else class="size-3 flex-none" />
                        <span class="min-w-0 flex-1 truncate">{{ sib.name }}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenuPortal>
                </DropdownMenuRoot>
              </span>
              <template v-for="crumb in breadcrumbs" :key="crumb.path">
                <ChevronRight :size="12" :stroke-width="2" class="flex-none text-faint" aria-hidden="true" />
                <span class="flex min-w-0 items-center">
                  <button
                    type="button"
                    class="min-w-0 truncate rounded px-1 py-0.5 transition-colors hover:bg-hover"
                    :class="crumb.path === filters.folder ? 'lm-t-stat font-semibold text-ink-strong' : 'text-sm font-medium text-muted hover:text-ink'"
                    :title="crumb.path"
                    @click="selectFolder(crumb.path)"
                  >
                    {{ crumb.label }}
                  </button>
                  <DropdownMenuRoot v-if="crumbSiblings(crumb.path).length > 1">
                    <DropdownMenuTrigger as-child>
                      <button
                        type="button"
                        class="grid size-5 flex-none place-items-center rounded text-subtle hover:bg-hover hover:text-ink"
                        :aria-label="t('webui.folder.switchFolderAria', {})"
                        :data-testid="`crumb-menu-${crumb.path}`"
                      >
                        <ChevronDown :size="12" :stroke-width="2" aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuPortal>
                      <DropdownMenuContent align="start" :side-offset="4" :collision-padding="10" class="z-[80] max-h-[320px] min-w-[168px] max-w-[260px] overflow-y-auto rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
                        <DropdownMenuItem
                          v-for="sib in crumbSiblings(crumb.path)"
                          :key="sib.path"
                          :class="moreItemClass"
                          :title="sib.path"
                          :data-testid="`crumb-item-${sib.path}`"
                          @select="selectFolder(sib.path)"
                        >
                          <Check v-if="sib.path === crumb.path" :size="12" :stroke-width="2" class="flex-none text-accent" />
                          <span v-else class="size-3 flex-none" />
                          <span class="min-w-0 flex-1 truncate">{{ sib.name }}</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenuPortal>
                  </DropdownMenuRoot>
                </span>
            </template>
            </nav>
            <span
              v-if="hasNarrowingFilter"
              role="img"
              class="-ml-2 inline-flex size-3 flex-none items-center justify-center"
              :aria-label="t('header.filter.title', {})"
              :title="t('header.filter.title', {})"
              data-testid="location-filter-active-dot"
            ><span class="size-1.5 rounded-full bg-accent shadow-[0_0_0_3px_var(--lm-accent-soft)]" aria-hidden="true" /></span>
            </template>
          </div>

          <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
            <div v-show="!excludedMode" class="flex min-w-0 flex-wrap items-center gap-1.5">
            <div v-if="!selection.bulkMode" class="flex flex-wrap items-center gap-1.5">
              <DropdownMenuRoot v-if="!isRecipeLibrary && subtypeQuickOptions.length > 1">
                <DropdownMenuTrigger as-child>
                  <button
                    ref="modelTypeMenuTriggerEl"
                    type="button"
                    @keydown="onModelTypeMenuTriggerKeydown"
                    @pointerdown="onModelTypeMenuTriggerPointerdown"
                    class="flex h-8 items-center gap-1.5 rounded-lg px-2.5 lm-t-label transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-hover disabled:opacity-50"
                    :class="filters.modelTypes.length ? 'bg-accent-soft text-ink-strong' : 'text-ink-soft hover:bg-hover hover:text-ink'"
                    data-testid="toolbar-model-type"
                  >
                    <span>{{ modelTypeQuickLabel }}</span>
                    <ChevronDown :size="12" :stroke-width="2" class="text-subtle" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent align="end" :side-offset="8" class="z-[70] min-w-[184px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]" @close-auto-focus="onModelTypeMenuCloseAutoFocus">
                    <DropdownMenuLabel class="px-2 pb-1 pt-1.5 lm-t-label font-medium text-subtle">{{ t('header.filter.modelTypes', {}) }}</DropdownMenuLabel>
                    <DropdownMenuItem
                      class="flex h-8 cursor-pointer items-center justify-between gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                      data-testid="model-type-option-all"
                      @select="clearQuickModelTypes"
                    >
                      <span>{{ t('loras.controls.modelType.all', {}) }}</span>
                      <Check v-if="!filters.modelTypes.length" :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      v-for="option in subtypeQuickOptions"
                      :key="option.value"
                      class="flex h-8 cursor-pointer items-center justify-between gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                      :data-testid="`model-type-option-${option.value}`"
                      @select.prevent="toggleQuickModelType(option.value)"
                    >
                      <span>{{ option.label }}</span>
                      <Check v-if="filters.modelTypes.includes(option.value)" :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>
              <DropdownMenuRoot>
                <DropdownMenuTrigger as-child>
                  <button
                    ref="sortMenuTriggerEl"
                    type="button"
                    @keydown="onSortMenuTriggerKeydown"
                    @pointerdown="onSortMenuTriggerPointerdown"
                    class="flex h-8 items-center gap-1.5 rounded-lg px-2.5 lm-t-label text-ink-soft transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-hover"
                    :aria-label="t('loras.controls.sort.title', {})"
                    :title="filters.vlmModelId ? t('webui.sort.vlmDisabledHint', {}) : undefined"
                    :disabled="Boolean(filters.vlmModelId)"
                  >
                    <ArrowUpDown :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
                    <span>{{ currentSortLabel }}</span>
                    <ChevronDown :size="12" :stroke-width="2" class="text-subtle" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent
                    align="end"
                    :side-offset="8"
                    :collision-padding="10"
                    class="z-[70] max-h-[min(72vh,480px)] w-[236px] overflow-y-auto rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]"
                    @close-auto-focus="onSortMenuCloseAutoFocus"
                  >
                    <DropdownMenuLabel class="px-2 pb-1 pt-1.5 lm-t-label font-medium text-subtle">
                      {{ t('webui.library.sortBy', {}) }}
                    </DropdownMenuLabel>
                    <DropdownMenuRadioGroup :model-value="String(filters.sort).startsWith('random') ? 'random' : filters.sort" @update:model-value="onSortSelect">
                      <template v-for="(group, index) in activeSortGroups" :key="group.titleKey">
                        <div v-if="index > 0" class="mx-1 my-1.5 h-px bg-[var(--lm-menu-sep)]" aria-hidden="true" />
                        <div class="px-2 pb-0.5 pt-1.5 lm-t-label font-medium text-muted">
                          {{ t(group.titleKey, {}, group.fallback) }}
                        </div>
                        <DropdownMenuRadioItem
                          v-for="option in group.options"
                          :key="option.value"
                          :value="option.value"
                          class="flex h-8 cursor-pointer select-none items-center gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none transition-colors data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink"
                        >
                          <span class="flex-1">{{ t(option.labelKey, {}, option.fallback) }}</span>
                          <Check v-if="isSortSelected(option.value)" :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                        </DropdownMenuRadioItem>
                      </template>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>

              <span class="mx-1 h-4 w-px flex-none bg-line" aria-hidden="true" />

              <button
                type="button"
                class="flex h-8 items-center gap-1.5 rounded-lg px-2.5 lm-t-label transition-colors"
                :class="
                  filters.favoritesOnly
                    ? 'bg-accent-soft text-ink-strong'
                    : 'text-muted hover:bg-hover hover:text-ink'
                "
                :aria-pressed="filters.favoritesOnly"
                :title="t('loras.controls.favorites.title', {})"
                @click="setFavoritesOnly(!filters.favoritesOnly)"
              >
                <Star
                  :size="14"
                  :stroke-width="1.8"
                  :fill="filters.favoritesOnly ? 'var(--lm-gold)' : 'none'"
                  :class="filters.favoritesOnly ? 'text-gold' : ''"
                  aria-hidden="true"
                />
                <span>{{ t('loras.controls.favorites.action', {}) }}</span>
              </button>

              <div v-if="!isRecipeLibrary" class="flex items-center">
                <button
                  type="button"
                  class="flex h-8 items-center gap-1.5 rounded-l-lg px-2.5 lm-t-label transition-colors"
                  :class="
                    filters.updatesOnly
                      ? 'bg-accent-soft text-ink-strong'
                      : 'text-muted hover:bg-hover hover:text-ink'
                  "
                  :aria-pressed="filters.updatesOnly"
                  :title="t('loras.controls.updates.title', {})"
                  @click="setUpdatesOnly(!filters.updatesOnly)"
                >
                  <span class="size-[5px] rounded-full bg-amber" aria-hidden="true" />
                  <span>{{ t('loras.controls.updates.action', {}) }}</span>
                  <span
                    v-if="updatesCount > 0"
                    class="font-mono lm-t-label tabular-nums text-subtle"
                  >{{ formatCompactCountLocalized(updatesCount) }}</span>
                </button>
                <DropdownMenuRoot>
                  <DropdownMenuTrigger as-child>
                    <button
                      type="button"
                      class="grid h-8 w-5 place-items-center rounded-r-lg transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      :class="
                        filters.updatesOnly
                          ? 'bg-accent-soft text-ink-strong hover:bg-accent-soft'
                          : 'text-subtle hover:bg-hover hover:text-ink'
                      "
                      :aria-label="t('webui.updates.moreActions', {})"
                      data-testid="updates-menu-trigger"
                    >
                      <ChevronDown :size="12" :stroke-width="2" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuContent align="end" :side-offset="6" class="z-[70] min-w-[208px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
                      <DropdownMenuItem
                        class="flex h-8 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 lm-t-menu text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                        data-testid="updates-menu-only"
                        @select="setUpdatesOnly(!filters.updatesOnly)"
                      >
                        <span>{{ t('webui.updates.onlyShow', {}) }}</span>
                        <Check v-if="filters.updatesOnly" :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        class="flex h-8 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 lm-t-menu text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                        data-testid="updates-menu-check-all"
                        @select="runCheckUpdatesAll()"
                      >
                        <span>{{ t('webui.updates.checkAllShort', {}) }}</span>
                        <RotateCw :size="14" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenuPortal>
                </DropdownMenuRoot>
              </div>
            </div>

            <div v-else class="flex flex-wrap items-center gap-2 text-subtle" data-testid="bulk-toolbar-strip">
              <span class="flex flex-wrap items-center gap-x-1.5 lm-t-label font-semibold text-ink" aria-live="polite" data-testid="bulk-selected-count">
                <span class="size-2 rounded-full bg-accent shadow-[0_0_0_3px_var(--lm-accent-soft)]" aria-hidden="true" />
                <span class="tabular-nums">{{ t('loras.bulkOperations.selected', { count: selection.count }) }}</span>
                <span v-if="hiddenSelectedCount > 0" class="lm-t-label font-normal text-muted" data-testid="bulk-outside-filter-count">{{ t('webui.bulk.outsideFilter', { count: hiddenSelectedCount }) }}</span>
              </span>
              <button
                type="button"
                class="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                :aria-label="t('webui.bulk.actionsMenu', {})"
                aria-haspopup="menu"
                :aria-expanded="bulkMenu ? 'true' : 'false'"
                data-testid="bulk-actions-trigger"
                @click="openBulkActionsMenu"
              >
                <span>{{ t('webui.bulk.actionsMenu', {}) }}</span>
                <ChevronDown :size="12" :stroke-width="2" class="text-subtle" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-label text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-50"
                :disabled="total === 0 || allMatchingSelected"
                :title="allMatchingSelected ? t('webui.bulk.allMatchingSelected', { count: selection.count }) : t('webui.bulk.selectAllMatching', { count: total })"
                data-testid="bulk-select-all"
                @click="selectAllMatching"
              >
                <Check :size="12" :stroke-width="2" aria-hidden="true" />
                {{ allMatchingSelected ? t('webui.bulk.allMatchingSelected', { count: selection.count }) : t('webui.bulk.selectAllMatching', { count: total }) }}
              </button>
              <button
                v-if="selection.count > 0"
                type="button"
                class="flex h-8 items-center rounded-lg px-2.5 lm-t-label text-muted transition-colors hover:bg-hover hover:text-ink"
                data-testid="bulk-clear-selection-top"
                @click="selection.clear()"
              >
                {{ t('loras.bulkOperations.clear', {}) }}
              </button>
            </div>
            </div>
            <span v-show="!excludedMode" class="mx-0.5 h-4 w-px flex-none bg-line-strong" aria-hidden="true" />
            <div class="flex flex-wrap items-center gap-1.5">
              <div v-if="excludedMode" class="flex items-center gap-2" data-testid="excluded-h1-actions">
  <label class="sr-only" for="excluded-sort-select">{{ t('webui.excluded.sortLabel') }}</label>
              <select
                id="excluded-sort-select"
                v-model="excludedSort"
                class="h-8 rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft outline-none hover:bg-hover"
                data-testid="excluded-sort-select"
              >
                <option value="name:asc">A - Z</option>
                <option value="name:desc">Z - A</option>
                <option value="date:desc">{{ t('webui.sort.newestFirst') }}</option>
                <option value="date:asc">{{ t('webui.sort.oldestFirst') }}</option>
              </select>
              <button
                type="button"
                class="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-ink"
                data-testid="excluded-back"
                @click="exitExcludedView"
              >{{ t('webui.library.backToLibrary') }}</button>
              </div>
              <!-- Refresh split button -->
              <div class="flex items-center">
                <button
                  type="button"
                  class="flex h-8 items-center gap-1.5 rounded-l-lg border border-r-0 border-line-strong bg-transparent px-2.5 max-[1400px]:px-2 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-55"
                  :disabled="excludedMode ? excludedQuery.isFetching.value : refreshMutation.isPending.value"
                  :title="`${t('loras.controls.refresh.title', {})} (R)`"
                  @click="excludedMode ? excludedQuery.refetch() : refresh(false)"
                >
                  <LoaderCircle v-if="excludedMode ? excludedQuery.isFetching.value : refreshMutation.isPending.value" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                  <RefreshCw v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
                  <span class="max-[1400px]:hidden">{{ t('common.actions.refresh', {}) }}</span>
                  <kbd
                    class="action-kbd rounded border border-[var(--lm-line-bright)] bg-surface-2 px-1 py-px font-mono lm-t-kbd text-subtle max-[1400px]:hidden"
                  >R</kbd>
                </button>
                <DropdownMenuRoot>
                  <DropdownMenuTrigger as-child>
                    <button
                      ref="refreshMenuTriggerEl"
                      type="button"
                      @keydown="onRefreshMenuTriggerKeydown"
                      @pointerdown="onRefreshMenuTriggerPointerdown"
                      class="grid h-8 w-7 place-items-center rounded-r-lg border border-line-strong bg-transparent text-subtle transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-55 data-[state=open]:bg-hover"
                      :disabled="refreshMutation.isPending.value"
                      :aria-label="t('webui.library.refreshOptions', {})"
                      :title="t('webui.library.refreshOptions', {})"
                    >
                      <ChevronDown :size="12" :stroke-width="2" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuContent
                      align="end"
                      :side-offset="8"
                      :collision-padding="10"
                      class="z-[70] min-w-[228px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]"
                      @close-auto-focus="onRefreshMenuCloseAutoFocus"
                    >
                      <DropdownMenuLabel class="px-2 pb-1 pt-1.5 lm-t-label font-medium text-subtle">
                        {{ t('loras.controls.refresh.title', {}) }}
                      </DropdownMenuLabel>
                      <DropdownMenuItem
                        class="flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none transition-colors data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink"
                        @select="refresh(false)"
                      >
                        <RefreshCw :size="14" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                        <span class="flex-1">{{ t('common.actions.refresh', {}) }}</span>
                        <kbd class="font-mono lm-t-kbd text-faint">R</kbd>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        class="flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none transition-colors data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink"
                        :title="t('loras.controls.refresh.fullTooltip', {})"
                        @select="refresh(true)"
                      >
                        <RefreshCw :size="14" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                        <span class="flex-1">{{ t('loras.controls.refresh.full', {}) }}</span>
                      </DropdownMenuItem>
                      <template v-if="loraRootOptions.length && !isRecipeLibrary">
                        <DropdownMenuSeparator class="mx-1 my-1.5 h-px bg-[var(--lm-menu-sep)]" />
                        <DropdownMenuLabel class="px-2 pb-1 pt-1.5 lm-t-label font-medium text-subtle">
                          {{ t('webui.library.scanRoots', {}) }}
                        </DropdownMenuLabel>
                        <DropdownMenuItem
                          v-for="root in loraRootOptions"
                          :key="root"
                          class="flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none transition-colors data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink"
                          :title="root"
                          data-testid="refresh-root-option"
                          @select="scanSingleRoot(root)"
                        >
                          <FolderOpen :size="14" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                          <span class="flex-1 truncate">{{ rootMenuLabel(root) }}</span>
                        </DropdownMenuItem>
                      </template>
                    </DropdownMenuContent>
                  </DropdownMenuPortal>
                </DropdownMenuRoot>
              </div>

              <button
                v-if="!isRecipeLibrary && !excludedMode && !duplicatesMode"
                type="button"
                class="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-transparent px-2.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-55"
                :disabled="fetchAllBusy"
                :title="t('loras.controls.fetch.title', {})"
                data-testid="toolbar-fetch-metadata"
                @click="onFetchAllMetadata"
              >
                <LoaderCircle v-if="fetchAllBusy" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                <CloudDownload v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
                <span class="max-[480px]:hidden">{{ t('loras.controls.fetch.action', {}) }}</span>
              </button>

              <button
                v-if="isRecipeLibrary && !excludedMode && !duplicatesMode"
                type="button"
                class="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 lm-t-label font-semibold text-accent-ink shadow-[0_0_0_1px_rgba(255,255,255,.08)_inset] transition-colors hover:bg-accent-strong"
                :title="t('webui.recipes.importWizard.title', {})"
                data-testid="toolbar-import"
                @click="importWizardState.openWithSource('')"
              >
                <Upload :size="14" :stroke-width="1.8" aria-hidden="true" />
                <span>{{ t('recipes.controls.import.action', {}) }}</span>
              </button>

              <button
                v-if="!isRecipeLibrary && !excludedMode && !duplicatesMode"
                type="button"
                class="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 lm-t-label font-semibold text-accent-ink shadow-[0_0_0_1px_rgba(255,255,255,.08)_inset] transition-colors hover:bg-accent-strong"
                :title="`${t('loras.controls.download.title', {})} (D)`"
                data-testid="toolbar-download"
                @click="openDownloadWizard"
              >
                <Download :size="14" :stroke-width="1.8" aria-hidden="true" />
                <span>{{ t('loras.controls.download.action', {}) }}</span>
              </button>

              <button
                v-if="!excludedMode && !duplicatesMode"
                type="button"
                class="grid size-8 place-items-center rounded-lg border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent"
                :class="selection.bulkMode ? 'border-accent-border bg-accent-soft text-accent' : 'border-line-strong bg-transparent text-muted hover:bg-hover hover:text-ink'"
                :aria-pressed="selection.bulkMode"
                :aria-label="t('loras.controls.bulk.title', {})"
                :title="`${t('loras.controls.bulk.title', {})} (B)`"
                data-testid="toolbar-bulk-toggle"
                @click="selection.toggleBulk()"
              >
                <SquareCheck :size="14" :stroke-width="1.8" aria-hidden="true" />
              </button>

              <DropdownMenuRoot>
                <DropdownMenuTrigger as-child>
                  <button
                    ref="moreMenuTriggerEl"
                    type="button"
                    @keydown="onMoreMenuTriggerKeydown"
                    @pointerdown="onMoreMenuTriggerPointerdown"
                    class="grid size-8 place-items-center rounded-lg border border-line-strong bg-transparent text-muted transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-hover"
                    :aria-label="t('webui.library.moreActions', {})"
                    :title="t('webui.library.moreActions', {})"
                  >
                    <Ellipsis :size="16" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent
                    align="end"
                    :side-offset="8"
                    :collision-padding="10"
                    class="z-[70] min-w-[236px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]"
                    @close-auto-focus="onMoreMenuCloseAutoFocus"
                  >
                    <template v-if="isRecipeLibrary">
                      <DropdownMenuItem
                        v-if="!excludedMode && !duplicatesMode"
                        :class="moreItemClass"
                        :disabled="rematchAllBusy"
                        :title="t('webui.recipes.rematchAllRecipes', {})"
                        data-testid="more-rematch"
                        @select="onRematchAllRecipes"
                      >
                        <LoaderCircle v-if="rematchAllBusy" :size="14" :stroke-width="1.8" class="flex-none animate-spin text-subtle" aria-hidden="true" />
                        <RefreshCw v-else :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                        <span class="flex-1">{{ t('webui.recipes.rematchShort', {}) }}</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator class="mx-1 my-1.5 h-px bg-[var(--lm-menu-sep)]" />
                      <DropdownMenuLabel class="px-2 pb-1 pt-1.5 lm-t-label font-medium text-subtle">{{ t('webui.recipes.layout', {}) }}</DropdownMenuLabel>
                      <DropdownMenuRadioGroup :model-value="recipeLayout" @update:model-value="setRecipeLayout">
                        <DropdownMenuRadioItem value="grid" :class="moreItemClass" data-testid="recipes-layout-grid">
                          <span class="flex-1">{{ t('webui.recipes.layoutGrid', {}) }}</span>
                          <Check v-if="recipeLayout === 'grid'" :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="masonry" :class="moreItemClass" data-testid="recipes-layout-masonry">
                          <span class="flex-1">{{ t('webui.recipes.layoutMasonry', {}) }}</span>
                          <Check v-if="recipeLayout === 'masonry'" :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </template>
                    <template v-if="!isRecipeLibrary">
                    <DropdownMenuItem
                      :class="moreItemClass"
                      :aria-checked="Boolean(ui.settings.group_by_model)"
                      data-testid="more-group-by-model"
                      @select="toggleGroupByModel"
                    >
                      <Layers :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('globalContextMenu.groupByModel.label', {}) }}</span>
                      <Check v-if="ui.settings.group_by_model" :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                    </DropdownMenuItem>

                    <DropdownMenuSeparator class="mx-1 my-1.5 h-px bg-[var(--lm-menu-sep)]" />
                    <DropdownMenuItem
                      :class="moreItemClass"
                      data-testid="more-auto-organize"
                      @select="openAutoOrganizeModal([])"
                    >
                      <FolderTree :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('webui.autoOrganize.title', {}) }}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      :class="moreItemClass"
                      :disabled="cleanupFoldersBusy"
                      data-testid="more-cleanup-example-folders"
                      @select="onCleanupExampleFolders"
                    >
                      <FolderOpen :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1 truncate">{{ cleanupFoldersBusy ? t('webui.cleanupExamples.busy', {}) : t('webui.cleanupExamples.menuItem', {}) }}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      :class="moreItemClass"
                      data-testid="more-examples-missing"
                      @select="onGlobalExampleSync(false)"
                    >
                      <Download :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('webui.examples.downloadMissingAll', {}) }}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      :class="moreItemClass"
                      data-testid="more-examples-force"
                      @select="onGlobalExampleSync(true)"
                    >
                      <RefreshCw :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('webui.examples.forceRedownload', {}) }}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      :class="moreItemClass"
                      data-testid="more-fetch-licenses"
                      @select="onFetchMissingLicenses"
                    >
                      <Shield :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('globalContextMenu.fetchMissingLicenses.label', {}) }}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      :class="moreItemClass"
                      data-testid="more-check-updates-all"
                      @select="runCheckUpdatesAll()"
                    >
                      <RefreshCw :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('webui.updates.checkAll', {}) }}</span>
                    </DropdownMenuItem>

                    <DropdownMenuSeparator class="mx-1 my-1.5 h-px bg-[var(--lm-menu-sep)]" />
                    <DropdownMenuItem
                      v-if="!excludedMode"
                      :class="moreItemClass"
                      data-testid="more-excluded-models"
                      @select="enterExcludedView"
                    >
                      <EyeOff :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('webui.excluded.menuItem', {}) }}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      :class="moreItemClass"
                      data-testid="more-duplicates"
                      @select="enterDuplicatesMode"
                    >
                      <Files :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('loras.controls.duplicates.title', {}) }}</span>
                    </DropdownMenuItem>
                    </template>
                    <DropdownMenuSeparator class="mx-1 my-1.5 h-px bg-[var(--lm-menu-sep)]" />
                    <DropdownMenuItem
                      :class="moreItemClass"
                      data-testid="more-doctor"
                      @select="ui.openDoctor()"
                    >
                      <Stethoscope :size="14" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('webui.settings.doctorTitle', {}) }}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>
            </div>
          </div>

          <!-- Background refresh progress: hidden on initial cold load (skeletons already signal it), inset to content width -->
          <div
            v-if="listQuery.isFetching.value && (listQuery.isPlaceholderData.value || displayModels.length > 0)"
            class="location-progress pointer-events-none absolute bottom-0 h-[2px] overflow-hidden bg-accent/15"
            data-testid="library-fetch-progress"
          ><div class="lm-top-load-bar h-full w-1/3 bg-accent" /></div>
        </div>

        <!-- One-shot post-initial-scan metadata handoff (not an ops alert banner) -->
        <StartupMetadataPrompt v-if="!excludedMode && !duplicatesMode" :page-type="profile.pageType" />

        <!-- Active filter chips: single scrollable row with Clear all pinned outside -->
        <div v-if="filterChips.length" v-show="!excludedMode && !duplicatesMode" class="mt-2 flex items-center gap-2">
          <div class="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto">
            <span
              v-for="chip in filterChips"
              :key="chip.key"
              class="inline-flex h-7 max-w-full flex-none items-center gap-1 rounded-[7px] border border-line-strong bg-surface px-2 lm-t-label text-ink-soft"
              :class="chip.tone === 'exclude' ? 'border-danger/40 bg-danger/10 text-danger' : chip.tone === 'include' ? 'border-accent-border bg-accent-soft text-ink-strong' : ''"
              :data-chip-key="chip.key"
              data-testid="active-filter-chip"
            >
              <span class="truncate">{{ chip.label }}</span>
              <button
                type="button"
                class="grid size-6 flex-none place-items-center rounded-[5px] text-subtle hover:bg-hover hover:text-ink"
                :aria-label="t('webui.library.removeFilterChip', { label: chip.label })"
                @click="chip.clear()"
              >
                <X :size="12" :stroke-width="2" aria-hidden="true" />
              </button>
            </span>
          </div>
          <button
            type="button"
            class="h-7 flex-none rounded-md px-2 lm-t-label text-subtle transition-colors hover:bg-hover hover:text-ink"
            data-testid="active-filter-clear-all"
            @click="clearFacetFilters"
          >
            {{ t('webui.library.clearFilters', {}) }}
          </button>
        </div>

        <!-- Error while previous results remain -->
        <div
          v-if="isError && (displayModels.length > 0 || total > 0)"
          class="mt-4 flex items-center justify-between gap-3 rounded-xl border border-danger/35 bg-surface px-3.5 py-2.5 lm-t-label text-ink-soft"
          role="alert"
        >
          <span class="flex items-center gap-2">
            <TriangleAlert :size="14" :stroke-width="1.8" class="flex-none text-danger" aria-hidden="true" />
            {{ t('webui.library.refreshError', {}) }}
          </span>
          <button
            type="button"
            class="flex h-8 flex-none items-center gap-1.5 rounded-lg border border-line-strong px-2.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
            @click="onRetry"
          >
            <RefreshCw :size="12" :stroke-width="2" aria-hidden="true" />
            {{ t('common.actions.retry', {}) }}
          </button>
        </div>

        <DuplicatesWorkspace
          v-if="duplicatesMode"
          class="mt-4"
          :active-folder="filters.folder || ''"
          @close="exitDuplicatesMode"
          @models-changed="onDuplicatesModelsChanged"
      :api-prefix="apiPrefix"
    />

        <!-- Excluded models view: full classic parity on normal ModelCard + search/sort/context menu (board 27) -->
        <div v-if="excludedMode" class="mt-4" data-testid="excluded-view">
          <!-- F07 M6 + user-approved P1: Excluded uses clean H1 row + top-bar search, no blue banner or duplicate search row. -->
          <div v-if="excludedQuery.isPending.value && !excludedItems.length" class="py-12 text-center text-xs text-muted" data-testid="excluded-loading">{{ t('common.status.loading', {}) }}</div>
          <div v-else-if="!excludedItems.length" class="rounded-xl border border-dashed border-line-strong py-12 text-center text-xs text-muted" data-testid="excluded-empty">
            {{ excludedSearch.trim() ? t('webui.excluded.emptyMatch') : t('webui.excluded.empty') }}
          </div>
          <template v-else>
            <section class="library-grid" :style="gridColumnStyle" :aria-label="t('webui.excluded.menuItem', {})" data-testid="excluded-grid">
              <div
                v-for="(model, index) in excludedItems"
                :key="model.file_path"
                class="flex flex-col gap-1.5"
                data-testid="excluded-card"
                :data-file-path="model.file_path"
              >
                <ModelCard
                  :model="model"
                  :settings="ui.settings"
                  :api-prefix="apiPrefix"
                  :bulk-mode="false"
                  :selected="false"
                  :draggable-card="false"
                  :favorite-pending="pendingFavorites.has(model.file_path)"
                  :eager="index < 10"
                  :group-by-model="false"
                  :excluded="true"
                  :subtype-badge-mode="profile.subtypeBadgeMode"
                  :send-kind="profile.sendKind"
                  :copy-kind="profile.copyKind"
                  :wildcard-activation="profile.wildcardActivation"
                  @activate="onActivate"
                  @toggle-favorite="onToggleFavorite"
                  @open-source="onOpenSource"
                  @copy-syntax="onCopySyntax"
                  @toggle-wildcard="onToggleWildcardCard"
                  @send-to-workflow="onSendToWorkflowFromCard"
                  @edit-quant="openQuantization"
                  @drop-preview="onDropPreview"
                />
                <button
                  type="button"
                  class="h-7 w-full rounded-md border border-line-strong bg-surface text-xs font-medium text-accent transition-colors hover:bg-accent-soft disabled:opacity-50"
                  :disabled="Boolean(restoringExcludedPath)"
                  data-testid="excluded-restore"
                  @click.stop="restoreExcludedModel(model)"
                >{{ t('loras.contextMenu.restoreModel', {}) }}</button>
              </div>
            </section>
            <div v-if="excludedTotalPages > 1" class="mt-6 flex items-center justify-center gap-3 text-xs text-muted" data-testid="excluded-pager">
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink-soft hover:bg-hover disabled:opacity-40"
                :disabled="excludedPage <= 1 || excludedQuery.isFetching.value"
                data-testid="excluded-prev"
                @click="excludedPage = Math.max(1, excludedPage - 1)"
              ><ArrowLeft :size="14" :stroke-width="1.8" aria-hidden="true" />{{ t('common.actions.previous', {}) }}</button>
              <span class="font-mono text-xs tabular-nums">{{ excludedPage }} / {{ excludedTotalPages }}</span>
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink-soft hover:bg-hover disabled:opacity-40"
                :disabled="excludedPage >= excludedTotalPages || excludedQuery.isFetching.value"
                data-testid="excluded-next"
                @click="excludedPage = Math.min(excludedTotalPages, excludedPage + 1)"
              >{{ t('common.actions.next', {}) }}<ArrowRight :size="14" :stroke-width="1.8" aria-hidden="true" /></button>
            </div>
          </template>
        </div>

        <!-- Opt-in feature enable / missing folder onboarding -->
        <div
          v-if="featureBannerVisible"
          class="mt-10 flex flex-col items-center justify-center rounded-2xl border border-line bg-surface/60 px-6 py-14 text-center"
          role="region"
          data-testid="feature-onboarding-banner"
        >
          <span class="grid size-11 place-items-center rounded-xl border border-line bg-ground text-accent">
            <FolderOpen :size="20" :stroke-width="1.8" aria-hidden="true" />
          </span>
          <h2 class="mt-3 lm-t-h2 font-semibold tracking-[-0.01em] text-ink">{{ featureBannerCopy.title }}</h2>
          <p class="mt-2 max-w-[560px] lm-t-label leading-relaxed text-muted">{{ featureBannerCopy.description }}</p>
          <p v-if="featureBannerCopy.hint" class="mt-1.5 max-w-[520px] text-xs leading-relaxed text-subtle">{{ featureBannerCopy.hint }}</p>
          <button
            type="button"
            class="mt-5 flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 lm-t-label font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:opacity-60"
            :disabled="enablingFeature"
            data-testid="feature-onboarding-action"
            @click="onFeatureBannerAction"
          >
            {{ featureBannerCopy.buttonLabel }}
          </button>
        </div>

        <!-- Initial load -->
        <div
          v-else-if="!excludedMode && isPending && !listQuery.data.value"
          class="library-grid mt-[14px]"
          aria-hidden="true"
          data-testid="library-skeleton"
        >
          <ModelCardSkeleton v-for="index in 10" :key="index" />
        </div>

        <!-- Hard error (no data) -->
        <div
          v-else-if="isError && total === 0 && displayModels.length === 0"
          v-show="!excludedMode && !duplicatesMode"
          class="mt-10 flex flex-col items-center justify-center rounded-2xl border border-line bg-surface/60 px-6 py-14 text-center"
          role="alert"
          data-testid="library-load-error"
        >
          <span class="grid size-11 place-items-center rounded-xl border border-line bg-ground text-subtle">
            <WifiOff :size="20" :stroke-width="1.8" aria-hidden="true" />
          </span>
          <h2 class="mt-3 lm-t-h2 font-semibold tracking-[-0.01em] text-ink">
            {{ t('webui.library.loadErrorTitle', {}) }}
          </h2>
          <p class="mt-1 max-w-[480px] lm-t-label leading-relaxed text-muted">
            {{ listError?.message || t('webui.library.loadErrorBody', {}) }}
          </p>
          <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              class="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 lm-t-label font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
              @click="onRetry"
            >
              <RefreshCw :size="12" :stroke-width="2" aria-hidden="true" />
              {{ t('common.actions.retry', {}) }}
            </button>
            <button
              type="button"
              class="flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              data-testid="library-error-doctor"
              @click="ui.openDoctor()"
            >
              <Stethoscope :size="14" :stroke-width="1.8" aria-hidden="true" />
              {{ t('webui.settings.doctorTitle', {}) }}
            </button>
          </div>
        </div>

        <!-- Empty state -->
        <div
          v-else-if="total === 0 && displayModels.length === 0"
          v-show="!excludedMode && !duplicatesMode"
          class="mt-10 flex flex-col items-center justify-center rounded-2xl border border-line bg-surface/60 px-6 py-14 text-center"
          data-testid="library-empty"
        >
          <span class="grid size-11 place-items-center rounded-xl border border-line bg-ground text-subtle">
            <SearchX :size="20" :stroke-width="1.8" aria-hidden="true" />
          </span>
          <h2 class="mt-3 lm-t-h2 font-semibold tracking-[-0.01em] text-ink">
            {{ isRecipeLibrary ? (filters.search.trim() ? t('webui.recipes.emptyFilterTitle', {}) : t('webui.recipes.emptyLibraryTitle', {})) : (filters.search.trim() ? t('webui.library.noResultsTitle', {}) : t('webui.library.emptyTitle', {})) }}
          </h2>
          <p class="mt-1 max-w-[500px] lm-t-label leading-relaxed text-muted">
            <template v-if="hasNarrowingFilter">
              {{ t('webui.library.noResultsBody', {}) }}
            </template>
            <template v-else-if="filters.folder">
              {{ t('webui.library.folderEmptyBody', {}) }}
            </template>
            <template v-else>
              {{ t('webui.library.emptyBody', {}) }}
            </template>
          </p>
          <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              v-if="hasNarrowingFilter"
              type="button"
              class="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 lm-t-label font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
              @click="clearFilters"
            >
              <X :size="12" :stroke-width="2" aria-hidden="true" />
              {{ t('webui.library.clearFilters', {}) }}
            </button>
            <button
              v-if="filters.folder"
              type="button"
              class="flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              @click="selectFolder('')"
            >
              <House :size="12" :stroke-width="2" aria-hidden="true" />
              {{ t('webui.library.backToRoot', {}) }}
            </button>
          </div>
        </div>

        <!-- Grid -->
        <template v-else>
          <section v-show="!excludedMode && !duplicatesMode && !isRecipeMasonry" ref="gridEl" class="library-grid mt-[14px]" :style="virtualGridSectionStyle" :aria-label="t('webui.library.gridAria', {})" data-testid="library-grid">
            <div
              v-for="row in virtualRows"
              :key="`row-${row.rowIndex}`"
              class="library-grid-virtual-row"
              :style="virtualRowStyle(row)"
              :data-row-index="row.rowIndex"
            >
              <template v-for="cell in row.cells" :key="cell.model ? cell.model.file_path : `skeleton-${cell.index}`">
                <ModelCard
                  v-if="cell.model"
                  :model="cell.model"
                  :settings="ui.settings"
                  :api-prefix="apiPrefix"
                  :bulk-mode="selection.bulkMode"
                  :selected="selection.isSelected(cell.model.file_path)"
                  :bulk-selected-paths="selection.selected"
                  :bulk-all-matching="selection.allMatching"
                  :bulk-selection-count="selection.count"
                  :favorite-pending="pendingFavorites.has(cell.model.file_path)"
                  :eager="cell.index < 10"
                  :recipe-layout="isRecipeLibrary ? recipeLayout : 'grid'"
                  :group-by-model="Boolean(ui.settings.group_by_model && !filters.vlmModelId && !isRecipeLibrary)"
                  :usage-sort="!isRecipeLibrary && filters.sort.startsWith('usage')"
                  :excluded="Boolean(cell.model.exclude)"
                  :subtype-badge-mode="profile.subtypeBadgeMode"
                  :send-kind="profile.sendKind"
                  :copy-kind="profile.copyKind"
                  :wildcard-activation="profile.wildcardActivation"
                  @open-versions="onOpenVersions"
                  @activate="onActivate"
                  @toggle-favorite="onToggleFavorite"
                  @open-source="onOpenSource"
                  @copy-syntax="onCopySyntax"
                  @share-recipe="onRecipeShareCard"
                  @toggle-wildcard="onToggleWildcardCard"
                  @send-to-workflow="onSendToWorkflowFromCard"
                  @edit-quant="openQuantization"
                  @drop-preview="onDropPreview"
                />
                <ModelCardSkeleton v-else :style="{ height: `${virtualCardHeight}px` }" />
              </template>
            </div>
          </section>

          <section
            v-if="isRecipeMasonry"
            ref="masonrySectionEl"
            class="relative mt-[14px]"
            :style="{ height: `${masonrySpacerHeightPx}px` }"
            :aria-label="t('webui.recipes.layoutMasonry', {})"
            data-testid="recipes-masonry-grid"
          >
            <div
              v-for="entry in masonryVisibleItems"
              :key="entry.key"
              v-masonry-measure="entry.index"
              class="absolute left-0 top-0"
              :style="{
                width: `${entry.widthPx}px`,
                transform: `translate3d(${entry.leftPx}px, ${entry.topPx}px, 0)`,
              }"
            >
              <ModelCard
                v-if="entry.model"
                :model="entry.model"
                :settings="ui.settings"
                :api-prefix="apiPrefix"
                :bulk-mode="selection.bulkMode"
                :selected="selection.isSelected(entry.model.file_path)"
                :bulk-selected-paths="selection.selected"
                :bulk-all-matching="selection.allMatching"
                :bulk-selection-count="selection.count"
                :favorite-pending="pendingFavorites.has(entry.model.file_path)"
                recipe-layout="masonry"
                :excluded="false"
                :subtype-badge-mode="'none'"
                :send-kind="profile.sendKind"
                :copy-kind="profile.copyKind"
                @activate="onActivate"
                @toggle-favorite="onToggleFavorite"
                @copy-syntax="onCopySyntax"
                @share-recipe="onRecipeShareCard"
                @send-to-workflow="onSendToWorkflowFromCard"
              />
            </div>
          </section>

          <!-- Bottom window status / manual load-more (fixed height so fetch state never changes scrollHeight) -->
          <div ref="sentinelEl" v-show="!excludedMode && !duplicatesMode" class="mt-5 flex h-20 flex-col items-center justify-center gap-2 lm-t-label text-subtle">
            <template v-if="isFetchingNextPage">
              <span class="flex items-center gap-2">
                <LoaderCircle :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                {{ t('webui.library.loadingMore', {}) }}
              </span>
            </template>
            <template v-else-if="hasNextPage">
              <button
                type="button"
                class="flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                @click="loadMore"
              >
                {{ t('webui.library.loadMore', {}) }}
              </button>
              <span class="lm-t-label tabular-nums text-subtle">
                {{ formatCountLocalized(loadedCount) }} / {{ formatCountLocalized(total) }}
              </span>
            </template>
            <template v-else>
              <span class="lm-t-label text-subtle">
                {{ isRecipeLibrary ? t('webui.recipes.allLoaded', { count: formatCountLocalized(total) }) : t('webui.library.allLoaded', { count: formatCountLocalized(total) }) }}
              </span>
            </template>
          </div>
        </template>
      </div>
    </div>
    <BackToTopButton
      :targets="[scrollEl]"
      :threshold="libraryBackToTopThreshold"
      :position-class="backToTopPositionClass"
      data-testid="back-to-top"
    />

    <div
      v-if="ui.filterPanelOpen && inspectorAsDrawer"
      class="fixed inset-x-0 bottom-0 top-[58px] z-[85] bg-[rgba(6,8,12,0.16)]"
      data-testid="filter-inspector-backdrop"
      @click="ui.filterPanelOpen = false"
    />
    <div
      v-if="ui.filterPanelOpen"
      :class="inspectorAsDrawer ? 'fixed bottom-0 right-0 top-[58px] z-[86] flex max-w-[calc(100vw-16px)] shadow-2xl' : 'flex flex-none'"
      :data-drawer="inspectorAsDrawer ? 'true' : 'false'"
    >
      <FilterInspector
        :total="total"
        :api-prefix="apiPrefix"
        :delegate-escape="delegateFilterEscape"
        @close="ui.filterPanelOpen = false"
      />
    </div>

    <!-- Marquee selection rectangle -->
    <div
      v-if="marqueeBox"
      class="pointer-events-none fixed z-[70] border border-accent bg-[rgba(123,163,255,.14)]"
      :style="{
        left: `${marqueeBox.left}px`,
        top: `${marqueeBox.top}px`,
        width: `${marqueeBox.width}px`,
        height: `${marqueeBox.height}px`,
      }"
      data-testid="marquee-box"
      aria-hidden="true"
    />

    <AppContextMenu
      :open="Boolean(bulkMenu)"
      :x="bulkMenu?.x ?? 0"
      :y="bulkMenu?.y ?? 0"
      :items="bulkMenuItems"
      :title="t('loras.bulkOperations.selected', { count: selection.count })"
      :menu-test-id="'bulk-context-menu'"
      :test-id-prefix="'bulk-menu'"
      :width="248"
      @select="onBulkMenuSelect"
      @close="closeBulkMenu"
    />

    <BulkTagsDialog
      v-if="bulkTagsMounted"
      :open="bulkTagsOpen"
      :count="selection.count"
      :suggestions="prioritySuggestions"
      :busy="bulkTagsBusy"
      :item-kind="isRecipeLibrary ? 'recipes' : 'models'"
      :item-label="!isRecipeLibrary && apiPrefix !== 'loras' ? libraryPluralNoun(apiPrefix) : ''"
      @apply="onBulkTagsApply"
      @close="bulkTagsOpen = false"
    />
    <MoveModelDialog
      v-if="moveDialogMounted"
      :open="moveState.open"
      :count="moveState.filePaths.length"
      :busy="moveState.busy"
      :create-busy="moveState.createBusy"
      :create-error="moveState.createError"
      :roots="moveRoots"
      :tree="moveTree"
      :default-root="defaultMoveRoot"
      :use-default-path-initial="moveUseDefaultInitial"
      :item-label="t(profile.pluralNounKey, {})"
      :api-prefix="apiPrefix"
      @move="onMoveSubmit"
      @create-folder="onMoveCreateFolder"
      @close="moveState.open = false"
    />
    <BulkBaseModelDialog
      :open="baseModelDialog.open"
      :count="selection.count"
      :base-models="baseModelOptions"
      :busy="baseModelDialog.busy"
      @apply="onBaseModelApply"
      @close="baseModelDialog.open = false"
    />
    <ModelConfirmDialog
      :open="confirmState.open"
      :kind="confirmState.kind"
      :count="confirmState.filePaths.length"
      :model-name="confirmState.targets[0]?.model_name || confirmState.targets[0]?.file_name || ''"
      :file-path="isRecipeLibrary ? '' : (confirmState.filePaths[0] || '')"
      :size-bytes="confirmState.targets[0]?.file_size ?? null"
      :preview-url="confirmState.targets[0]?.preview_url || ''"
      :busy="confirmState.busy"
      :error="confirmState.error"
      :title-override="confirmDeleteCopy.title"
      :message-override="confirmDeleteCopy.message"
      :warning-override="confirmDeleteCopy.warning"
      :accept-label-override="confirmDeleteCopy.acceptLabel"
      @confirm="onConfirmAction"
      @cancel="confirmState.open = false"
    />
    <ModelRatingPopover
      :open="bulkRatingPop.open"
      :x="bulkRatingPop.x"
      :y="bulkRatingPop.y"
      :current-level="bulkRatingValues.length && bulkRatingValues.every((v) => v === bulkRatingValues[0]) ? bulkRatingValues[0] : null"
      :ratings="bulkRatingValues"
      @select="onBulkRatingSelect"
      @close="bulkRatingPop.open = false"
    />

    <ModelContextMenu
      :open="Boolean(cardMenu)"
      :x="cardMenu?.x ?? 0"
      :y="cardMenu?.y ?? 0"
      :model="cardMenuModel"
      :favorite="cardMenuFavorite"
      :excluded="cardMenuIsExcluded"
      :menu-test-id="cardMenuIsExcluded ? 'excluded-card-context-menu' : (isRecipeLibrary ? 'recipe-context-menu' : 'card-context-menu')"
      :standalone="Boolean(ui.settings.standalone_mode)"
      :enrich-state="cardMenuEnrichState"
      :send-kind="profile.sendKind"
      :library-kind="apiPrefix"
      :supports-move-other="profile.supportsMoveOtherSubtype"
      @select="onCardMenuSelect"
      @close="closeCardMenu"
    />

    <input
      ref="previewFileInput"
      type="file"
      accept="image/*,image/webp,video/mp4"
      class="hidden"
      data-testid="card-preview-file-input"
      @change="onPreviewFileChange"
    />
    <NodeSelectorPopover
      :open="sendSelector.open"
      :x="sendSelector.x"
      :y="sendSelector.y"
      :mode="sendSelector.mode"
      :nodes="sendSelector.nodes"
      @select="onNodeSelectorSelect"
      @exclude-class="onNodeSelectorExclude"
      @close="sendSelector.open = false"
    />
    <QuantizationPopover
      :open="quantPop.open"
      :x="quantPop.x"
      :y="quantPop.y"
      :model="quantPop.model"
      :busy="quantPop.busy"
      @save="onQuantSave"
      @close="quantPop.open = false"
    />
    <ModelRatingPopover
      :open="ratingPop.open"
      :x="ratingPop.x"
      :y="ratingPop.y"
      :current-level="ratingPop.model?.preview_nsfw_level ?? 0"
      :ratings="[Number(ratingPop.model?.preview_nsfw_level ?? 0) || 0]"
      @select="onModelRatingSelect"
      @close="ratingPop.open = false"
    />

    <Teleport to="body">
      <div
        v-if="footerChoice.open"
        class="fixed inset-0 z-[110] grid place-items-center bg-[var(--lm-overlay)] p-4 backdrop-blur-[2px]"
        data-testid="example-access-overlay"
        @pointerdown.self="!footerChoice.busy && (footerChoice.open = false)"
      >
        <div
          class="w-[460px] max-w-full rounded-2xl border border-line-strong bg-surface p-5 text-ink shadow-[var(--lm-menu-shadow)]"
          role="dialog"
          aria-modal="true"
          data-testid="example-access-dialog"
        >
          <h2 class="lm-t-h2 font-semibold">{{ t('modals.exampleAccess.title', {}) }}</h2>
          <p class="mt-1.5 lm-t-base leading-relaxed text-muted">{{ t('modals.exampleAccess.message', {}) }}</p>
          <div class="mt-4 flex flex-col gap-2.5">
            <button
              type="button"
              class="flex w-full items-center gap-3 rounded-xl border border-line-strong bg-surface-2 px-4 py-3 text-left transition-colors hover:border-accent-border hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="footerChoice.busy || !canDownloadChoice"
              data-testid="example-access-download"
              @click="onFooterDownloadExamples"
            >
              <span class="grid size-10 flex-none place-items-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
                <Download :size="20" :stroke-width="1.8" />
              </span>
              <span class="min-w-0">
                <span class="block lm-t-base font-semibold text-ink">{{ t('modals.exampleAccess.downloadOption.title', {}) }}</span>
                <span class="mt-0.5 block lm-t-label leading-snug text-muted">{{ t('modals.exampleAccess.downloadOption.description', {}) }}</span>
              </span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-3 rounded-xl border border-line-strong bg-surface-2 px-4 py-3 text-left transition-colors hover:border-accent-border hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="footerChoice.busy"
              data-testid="example-access-import"
              @click="onFooterImportExamples"
            >
              <span class="grid size-10 flex-none place-items-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
                <Upload :size="20" :stroke-width="1.8" />
              </span>
              <span class="min-w-0">
                <span class="block lm-t-base font-semibold text-ink">{{ t('modals.exampleAccess.importOption.title', {}) }}</span>
                <span class="mt-0.5 block lm-t-label leading-snug text-muted">{{ t('modals.exampleAccess.importOption.description', {}) }}</span>
              </span>
            </button>
          </div>
          <div class="mt-4 flex justify-end">
            <button
              type="button"
              class="h-[34px] rounded-lg border border-line px-3.5 lm-t-label text-ink-soft hover:bg-hover"
              data-testid="example-access-cancel"
              @click="footerChoice.open = false"
            >{{ t('common.cancel', {}) }}</button>
          </div>
        </div>
      </div>
    </Teleport>
    <ExampleImportDialog
      v-if="footerImportState.open"
      :open="footerImportState.open"
      :model-hash="footerImportState.model?.sha256 || null"
      :model-path="footerImportState.model?.file_path || null"
      :example-images-path="String(ui.settings.example_images_path || '') || null"
      @close="footerImportState.open = false"
      @imported="footerImportState.open = false"
      @open-settings="openExampleSettingsPage"
    />

    <LinkSourceDialog
      :open="cardLinkDialog.open"
      :mode="cardLinkDialog.mode"
      :busy="cardLinkDialog.busy"
      :server-error="cardLinkDialog.error"
      :model-name="cardLinkDialog.modelName"
      @submit="onCardLinkSubmit"
      @close="cardLinkDialog.open = false"
    />
    <AutoOrganizeDialog
      v-if="autoOrganizeState.open"
      :open="autoOrganizeState.open"
      :file-paths="autoOrganizeState.filePaths"
      @close="autoOrganizeState.open = false"
      @apply="onAutoOrganizeApplyRequested"
    />
    <AutoOrganizeDialog
      v-if="autoOrganizeSummaryModal.open && autoOrganizeSummaryModal.result"
      :key="autoOrganizeSummaryModal.key"
      :open="true"
      :file-paths="autoOrganizeSummaryModal.filePaths"
      :initial-result="autoOrganizeSummaryModal.result"
      @close="closeAutoOrganizeSummaryModal"
    />
    <AppConfirmDialog
      :open="checkUpdatesConfirmOpen"
      :title="t('webui.updates.confirmTitle', {})"
      :body="t('webui.updates.confirmBody', {})"
      :confirm-label="t('loras.controls.updates.check', {})"
      :icon="Shield"
      test-id-prefix="check-updates-confirm"
      :testids="{ overlay: 'check-updates-confirm-overlay', dialog: 'check-updates-confirm-dialog', cancel: 'check-updates-confirm-cancel', accept: 'check-updates-confirm-accept' }"
      @confirm="onCheckUpdatesFirstRunConfirm"
      @cancel="checkUpdatesConfirmOpen = false"
    />

    <AppContextMenu
      :open="Boolean(globalMenu)"
      :x="globalMenu?.x ?? 0"
      :y="globalMenu?.y ?? 0"
      :items="globalMenuItems"
      menu-test-id="global-context-menu"
      test-id-prefix="global-menu"
      :width="248"
      @select="onGlobalMenuSelect"
      @close="closeGlobalMenu"
    />
    <FilenameTemplateDialog
      v-if="filenameDialogScope"
      :api-prefix="apiPrefix"
      :open="true"
      :file-paths="filenameDialogScope"
      @close="filenameDialogScope = null"
      @open-settings="ui.settingsDialogOpen = true"
    />
    <ModelDetailSheet
      v-if="!isRecipeLibrary && Boolean(detailPath)"
      :resource-kind="detailResourceKind"
      :open="Boolean(detailPath)"
      :file-path="detailPath"
      :initial-model="detailModel"
      :favorite="detailFavoriteProp"
      :favorite-pending="detailFavoritePending"
      :settings="ui.settings"
      :has-prev="detailHasPrev"
      :has-next="detailHasNext"
      @close="closeDetail"
      @toggle-favorite="onDetailToggleFavorite"
      @prev="onDetailPrev"
      @next="onDetailNext"
      @path-changed="onDetailPathChanged"
      @view-local-versions="onDetailViewLocalVersions"
    />
    <RecipeDetailSheet
      v-if="isRecipeLibrary && Boolean(detailPath)"
      :recipe-id="detailPath || ''"
      :has-prev="detailHasPrev"
      :has-next="detailHasNext"
      @close="onRecipeDetailClose"
      @deleted="onRecipeDetailDeleted"
      @prev="onDetailPrev"
      @next="onDetailNext"
    />
    <template v-if="isRecipeLibrary">
      <AppConfirmDialog
        :open="bulkRematchOptions.open"
        :title="t('modals.rematchOptions.title', {})"
        :body="t('modals.rematchOptions.messageBulk', { count: bulkRematchOptions.ids.length })"
        :icon="Link2"
        :confirm-label="t('modals.rematchOptions.confirmButton', {})"
        :busy="bulkRematchOptions.busy"
        test-id-prefix="recipe-rematch-options"
        @confirm="onBulkRematchConfirm"
        @cancel="bulkRematchOptions.open = false"
      >
        <label
          class="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-2 p-3 transition hover:border-line-strong"
          data-testid="recipe-rematch-relaxed-label"
        >
          <input
            v-model="bulkRematchOptions.relaxed"
            type="checkbox"
            class="mt-0.5 size-4 accent-[var(--lm-accent)]"
            :disabled="bulkRematchOptions.busy"
            data-testid="recipe-rematch-relaxed"
          />
          <span class="min-w-0">
            <span class="block text-xs font-medium text-ink">
              {{ t('modals.rematchOptions.relaxedLabel', {}) }}
            </span>
            <span class="mt-1 block text-xs leading-relaxed text-muted">
              {{ t('modals.rematchOptions.relaxedDescription', {}) }}
            </span>
          </span>
        </label>
      </AppConfirmDialog>
      <RecipeRematchSummaryDialog
        :open="bulkRematchSummary.open"
        :summary="bulkRematchSummary.summary"
        @close="bulkRematchSummary.open = false"
        @undone="onBulkRematchUndone"
      />
      <AppConfirmDialog
        :open="bulkDownloadMissing.open"
        :title="t('modals.bulkDownloadMissingLoras.title', {})"
        :body="t('modals.bulkDownloadMissingLoras.message', { uniqueCount: bulkDownloadMissing.uniqueCount, totalCount: bulkDownloadMissing.totalMissingCount })"
        :note="t('modals.bulkDownloadMissingLoras.note', {})"
        :icon="Download"
        :confirm-label="t('modals.bulkDownloadMissingLoras.downloadButton', { count: bulkDownloadMissing.uniqueCount })"
        test-id-prefix="recipe-bulk-download"
        @confirm="onBulkDownloadMissingConfirm"
        @cancel="bulkDownloadMissing.open = false"
      >
        <div class="mt-3 rounded-xl border border-line bg-surface-2 p-3">
          <div class="mb-1.5 text-xs font-medium text-ink">
            {{ t('modals.bulkDownloadMissingLoras.previewTitle', {}) }}
          </div>
          <ul class="m-0 max-h-36 list-none space-y-1 overflow-y-auto p-0 text-xs text-muted">
            <li v-for="(name, index) in bulkDownloadMissing.previewNames.slice(0, 8)" :key="`${name}-${index}`" class="truncate">{{ name }}</li>
          </ul>
          <p v-if="bulkDownloadMissing.uniqueCount > 8" class="m-0 mt-1.5 text-xs text-muted">
            {{ t('modals.bulkDownloadMissingLoras.moreItems', { count: bulkDownloadMissing.uniqueCount - 8 }) }}
          </p>
        </div>
      </AppConfirmDialog>
    </template>
    <NodeSelectorPopover
      v-if="isRecipeLibrary"
      :open="recipeActions.nodeSelector.open"
      :x="recipeActions.nodeSelector.x"
      :y="recipeActions.nodeSelector.y"
      :mode="recipeActions.nodeSelector.mode"
      :elevated="true"
      :nodes="recipeActions.nodeSelectorItems.value"
      :can-send-all="recipeActions.nodeSelectorItems.value.length > 1"
      @select="(keys) => recipeActions.onNodeSelectorSelect(keys)"
      @exclude-class="recipeActions.onNodeExclude"
      @close="recipeActions.nodeSelector.open = false"
    />
  </div>
</template>

<style scoped>
[data-testid="library-scroll-area"] {
  scrollbar-gutter: stable;
  overflow-anchor: none;
}
/* Full-bleed mask aligned with .library-content gutters so scrolling cards never peek beside the sticky bar. */
.library-shell {
  background-color: var(--lm-ground);
  background-image: var(--lm-ambient);
  background-attachment: fixed;
}
.location-bar {
  position: relative;
  z-index: 30;
  margin-left: -20px;
  margin-right: -20px;
  padding: 8px 20px;
  /* Match .library-shell so the ambient wash stays continuous under the sticky bar. */
  background-color: var(--lm-ground);
  background-image: var(--lm-ambient);
  background-attachment: fixed;
}
/* Hairline and refresh progress stay inset to the card-grid content width so they never overhang past the leading icon/cards. */
.location-bar::after,
.location-progress {
  left: 20px;
  right: 20px;
}
.location-bar::after {
  content: '';
  position: absolute;
  bottom: 0;
  height: 1px;
  background: var(--lm-line);
  pointer-events: none;
}
.location-bar--sticky {
  position: sticky;
  top: 0;
}
@media (min-width: 640px) {
  .location-bar {
    margin-left: -28px;
    margin-right: -28px;
    padding-left: 28px;
    padding-right: 28px;
  }
  .location-bar::after,
  .location-progress {
    left: 28px;
    right: 28px;
  }
}
@media (max-width: 1280px) {
  .location-bar--sticky {
    position: relative;
  }
}
@media (max-width: 640px) {
  .location-bar {
    margin-left: -12px;
    margin-right: -12px;
    padding-left: 12px;
    padding-right: 12px;
  }
  .location-bar::after,
  .location-progress {
    left: 12px;
    right: 12px;
  }
}
.lm-top-load-bar {
  animation: lm-top-slide 1s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}
@keyframes lm-top-slide {
  from { transform: translateX(-100%); }
  to { transform: translateX(300%); }
}
.library-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 10px;
  row-gap: 12px;
}

/* Virtualized row slices mirror .library-grid column tracks/gaps without global flow. */
.library-grid-virtual-row {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: grid;
  align-items: start;
  column-gap: 10px;
}

@media (min-width: 641px) {
  .library-grid-virtual-row {
    column-gap: 14px;
  }
}

@media (min-width: 900px) {
  .library-grid-virtual-row {
    column-gap: 16px;
  }
}

@media (min-width: 641px) {
  .library-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    column-gap: 14px;
    row-gap: 16px;
  }
}

@media (min-width: 900px) {
  .library-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    column-gap: 16px;
    row-gap: 18px;
  }
}

@media (min-width: 1280px) {
  .library-grid {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}

/* Density now changes the card column count in gridDensity.ts, so all modes
   share the same 2080px content cap and wide screens get more cards per row
   instead of side margins. This stylesheet owns the cap and fallback grid. */
.library-content {
  max-width: 2080px;
}

@media (max-width: 640px) {
  .library-content {
    padding-left: 12px;
    padding-right: 12px;
    padding-top: 0;
  }

  .action-kbd {
    display: none;
  }
}
</style>
