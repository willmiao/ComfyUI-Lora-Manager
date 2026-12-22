<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useMutation, useQueryClient } from '@tanstack/vue-query'
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Copy,
  Download,
  Ellipsis,
  House,
  LoaderCircle,
  RefreshCw,
  SearchX,
  Star,
  TriangleAlert,
  WifiOff,
  X,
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
import BulkActionBar from './components/BulkActionBar.vue'
import ModelContextMenu from './components/ModelContextMenu.vue'
import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import FolderPicker from '@/app/FolderPicker.vue'
import { saveModelMetadata, scanLoras } from '@/api/lora'
import type { LoraModel, SortValue } from '@/api/types'
import { getCivitaiTarget } from '@/lib/model'
import { copyText } from '@/lib/clipboard'
import { buildLoraSyntax } from '@/lib/syntax'
import { i18nState, t } from '@/i18n'
import { formatCount } from '@/lib/format'
import { openLegacy, openLegacyDetail, exitPreviewUrl, legacyUrlFor } from '@/runtime/bridge'
import { useLibraryRouteState } from './libraryQuery'
import {
  adjacentModelPath,
  decodeLegacyModelHash,
  queryWithDetailModel,
  queryWithoutDetailModel,
  readDetailModelQuery,
} from './detailLink'
import type { CardMenuActionId } from './modelActions'
import { searchOptionsKey, useLibraryData } from './useLibraryData'
import { useSelectionStore } from '@/stores/selection'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'

const queryClient = useQueryClient()
const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const selection = useSelectionStore()
const toast = useToastStore()

const { filters, update, setFolder, setSort, setFavoritesOnly, setUpdatesOnly } = useLibraryRouteState()
const { listQuery, models, total, loadedCount, hasNextPage, updatesCount } = useLibraryData(filters)

const scrollEl = ref<HTMLElement | null>(null)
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
// Model detail focus view + deep links (`?model=` and legacy `#model=`)
// ---------------------------------------------------------------------------
const detailPath = computed(() => readDetailModelQuery(route.query))
const detailModel = computed(() => (detailPath.value ? modelByPath.value.get(detailPath.value) || null : null))
const detailIndex = computed(() =>
  detailPath.value ? displayModels.value.findIndex((model) => model.file_path === detailPath.value) : -1,
)
const detailHasPrev = computed(() => detailIndex.value > 0)
const detailHasNext = computed(
  () => detailIndex.value >= 0 && detailIndex.value < displayModels.value.length - 1,
)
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

function closeDetail(): void {
  if (!detailPath.value) return
  void router.replace({ path: route.path, query: queryWithoutDetailModel(route.query), hash: '' })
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

function onDetailPrev(): void {
  const path = adjacentModelPath(
    displayModels.value.map((model) => model.file_path),
    detailPath.value,
    'prev',
  )
  if (path) pushDetail(path, 'replace')
}

function onDetailNext(): void {
  const path = adjacentModelPath(
    displayModels.value.map((model) => model.file_path),
    detailPath.value,
    'next',
  )
  if (path) pushDetail(path, 'replace')
}

function onDetailToggleFavorite(filePath: string, next: boolean): void {
  setFavorite(filePath, next)
}

function onDetailEditClassic(filePath: string): void {
  openLegacyDetail(filePath, { newTab: true })
}

function onDetailOpenClassic(filePath: string): void {
  openLegacyDetail(filePath, { newTab: true })
}

function consumeLegacyModelHash(): void {
  if (typeof window === 'undefined') return
  const decoded = decodeLegacyModelHash(window.location.hash)
  if (!decoded) return
  // Strip the legacy hash without losing `?ui=next` or library query state.
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
  if (detailPath.value !== decoded) pushDetail(decoded, 'replace')
}

// ---------------------------------------------------------------------------
// Right-click card menu
// ---------------------------------------------------------------------------
const cardMenu = ref<{ filePath: string; x: number; y: number } | null>(null)
const cardMenuModel = computed(() =>
  cardMenu.value ? modelByPath.value.get(cardMenu.value.filePath) || null : null,
)
const cardMenuFavorite = computed(() => {
  const model = cardMenuModel.value
  if (!model) return false
  return favoriteOverrides[model.file_path] ?? Boolean(model.favorite)
})

function closeCardMenu(): void {
  cardMenu.value = null
}

function onGridContextMenu(event: MouseEvent): void {
  if (selection.bulkMode) return
  const target = event.target as HTMLElement | null
  const card = target?.closest<HTMLElement>('[data-file-path]')
  const filePath = card?.dataset.filePath
  if (!filePath || !modelByPath.value.has(filePath)) return
  event.preventDefault()
  cardMenu.value = { filePath, x: event.clientX, y: event.clientY }
}

async function copyWithToast(value: string, message: string): Promise<void> {
  try {
    await copyText(value)
    toast.success(message)
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}, 'Could not copy to clipboard.'))
  }
}

function onCardMenuSelect(id: CardMenuActionId): void {
  const model = cardMenuModel.value
  closeCardMenu()
  if (!model) return
  switch (id) {
    case 'open-details':
      openDetail(model)
      break
    case 'copy-syntax':
      void onCopySyntax(model)
      break
    case 'toggle-favorite':
      onToggleFavorite(model)
      break
    case 'open-source':
      onOpenSource(model)
      break
    case 'copy-path':
      void copyWithToast(model.file_path, t('webui.detail.pathCopied', {}, 'File path copied to clipboard.'))
      break
    case 'copy-filename':
      void copyWithToast(model.file_name, t('webui.detail.fileNameCopied', {}, 'File name copied to clipboard.'))
      break
    case 'copy-hash':
      if (model.sha256) {
        void copyWithToast(model.sha256, t('webui.detail.hashCopied', {}, 'SHA256 hash copied to clipboard.'))
      }
      break
    case 'edit-classic':
      onEdit(model)
      break
    case 'open-classic':
      openLegacy('/loras', { newTab: true })
      break
  }
}

const filterChips = computed(() => {
  const chips: { key: string; label: string; clear: () => void }[] = []
  if (filters.value.search.trim()) {
    chips.push({
      key: 'search',
      label: `${t('header.search.label', {}, 'Search')}: ${filters.value.search.trim()}`,
      clear: () => void setSearchOnly(''),
    })
  }
  return chips
})

const hasNarrowingFilter = computed(
  () => Boolean(filters.value.search.trim()) || filters.value.favoritesOnly || filters.value.updatesOnly,
)
const countLabel = computed(() => {
  const locale = i18nState.locale === 'en' ? 'en-US' : i18nState.locale
  if (isPending.value && !listQuery.data.value) return '…'
  const unit = hasNarrowingFilter.value
    ? t('webui.library.results', {}, 'RESULTS')
    : t('webui.library.models', {}, 'MODELS')
  return `${formatCount(total.value, locale)} ${unit}`
})

const narrowKey = computed(() =>
  [
    filters.value.folder,
    filters.value.search,
    filters.value.favoritesOnly,
    filters.value.updatesOnly,
    filters.value.sort,
    searchOptionsKey(ui.searchOptions),
  ].join('\u0000'),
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

function formatCountLocalized(value: number): string {
  return formatCount(value, i18nState.locale === 'en' ? 'en-US' : i18nState.locale)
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
  void setFolder(folder)
}

// ---------------------------------------------------------------------------
// Queries / scrolling
// ---------------------------------------------------------------------------
let observer: IntersectionObserver | null = null

function loadMore(): void {
  if (!hasNextPage.value || isFetchingNextPage.value) return
  void listQuery.fetchNextPage()
}

onMounted(() => {
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore()
    },
    { root: scrollEl.value, rootMargin: '640px 0px' },
  )
  if (sentinelEl.value) observer.observe(sentinelEl.value)
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('hashchange', consumeLegacyModelHash)
  consumeLegacyModelHash()
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('hashchange', consumeLegacyModelHash)
  if (searchTimer) clearTimeout(searchTimer)
})

watch(detailPath, () => {
  closeCardMenu()
})

watch(sentinelEl, (element, previous) => {
  if (!observer) return
  if (previous) observer.unobserve(previous)
  if (element && hasNextPage.value) observer.observe(element)
})

watch(hasNextPage, (value) => {
  if (value && sentinelEl.value && observer) observer.observe(sentinelEl.value)
})

// Reset scroll and drop selection on any narrowing/sort change. Sort doesn't
// change membership, but a new order invalidates the shift-click anchor too.
watch(narrowKey, () => {
  scrollEl.value?.scrollTo({ top: 0, behavior: 'auto' })
  if (selection.bulkMode && selection.count > 0) selection.clear()
})

// Keep the document title in sync with the page.
watch(
  () => [total.value, hasNarrowingFilter.value, filters.value.folder] as const,
  () => {
    const title = t('webui.library.title', {}, 'LoRA Library')
    document.title = `${title} · LoRA Manager`
  },
  { immediate: true },
)

// ---------------------------------------------------------------------------
// Refresh / scan
// ---------------------------------------------------------------------------
const refreshMutation = useMutation({
  mutationFn: (fullRebuild: boolean) => scanLoras({ fullRebuild }),
  onSuccess: async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['loras'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
    ])
    toast.success(t('webui.library.refreshed', {}, 'Library refreshed.'))
  },
  onError: (error: unknown) => {
    toast.error(
      t('webui.library.refreshFailed', { message: (error as Error)?.message || '' }, 'Could not refresh the library.'),
    )
  },
})

function refresh(fullRebuild = false): void {
  if (refreshMutation.isPending.value) return
  refreshMutation.mutate(fullRebuild)
}

// ---------------------------------------------------------------------------
// Card actions
// ---------------------------------------------------------------------------
async function onCopySyntax(model: LoraModel): Promise<void> {
  try {
    await copyText(buildLoraSyntax(model, ui.settings))
    toast.success(t('uiHelpers.lora.syntaxCopied', {}, 'LoRA syntax copied to clipboard'))
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}, 'Could not copy to clipboard.'))
  }
}

function onOpenSource(model: LoraModel): void {
  const target = getCivitaiTarget(model)
  if (!target) {
    toast.warning(t('modelCard.actions.notAvailableFromCivitai', {}, 'Not available from CivitAI'))
    return
  }
  window.open(target.url, '_blank', 'noopener,noreferrer')
}

function onEdit(model: LoraModel): void {
  // Metadata editing stays on the classic info sheet for now; the bridge keeps
  // the preview cookie and opens it in a separate tab.
  openLegacyDetail(model.file_path, { newTab: true })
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
const favoriteMutation = useMutation({
  mutationFn: ({ model, next }: { model: LoraModel; next: boolean }) =>
    saveModelMetadata(model.file_path, { favorite: next }),
  onMutate: ({ model, next }) => {
    favoriteOverrides[model.file_path] = next
    pendingFavorites.add(model.file_path)
  },
  onSuccess: async (_data, { next }) => {
    toast.success(
      next
        ? t('modelCard.favorites.added', {}, 'Added to favorites')
        : t('modelCard.favorites.removed', {}, 'Removed from favorites'),
    )
    // In the Favorites-only view an unstarred card should leave the list.
    if (next === false && filters.value.favoritesOnly) {
      await queryClient.invalidateQueries({ queryKey: ['loras', 'list'] })
    }
  },
  onError: (_error, { model }) => {
    delete favoriteOverrides[model.file_path]
    toast.error(t('modelCard.favorites.updateFailed', {}, 'Failed to update favorite status'))
  },
  onSettled: (_data, _error, { model }) => {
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

async function onBulkFavorite(): Promise<void> {
  if (bulkFavoriteBusy.value) return
  const targets = selection.selected
    .map((filePath) => modelByPath.value.get(filePath))
    .filter((model): model is LoraModel => Boolean(model))
    .filter((model) => !(favoriteOverrides[model.file_path] ?? Boolean(model.favorite)))

  if (targets.length === 0) {
    toast.info(t('webui.bulk.allFavorited', {}, 'All selected models are already favorites.'))
    return
  }

  bulkFavoriteBusy.value = true
  for (const model of targets) {
    favoriteOverrides[model.file_path] = true
    pendingFavorites.add(model.file_path)
  }

  const results = await Promise.allSettled(
    targets.map((model) => saveModelMetadata(model.file_path, { favorite: true })),
  )
  let failed = 0
  results.forEach((result, index) => {
    const model = targets[index]!
    if (result.status === 'rejected') {
      failed += 1
      delete favoriteOverrides[model.file_path]
    }
    pendingFavorites.delete(model.file_path)
  })
  bulkFavoriteBusy.value = false

  const succeeded = targets.length - failed
  if (succeeded > 0) {
    toast.success(
      t('webui.bulk.favoriteDone', { count: succeeded }, `${succeeded} selected model(s) added to favorites.`),
    )
  }
  if (failed > 0) {
    toast.error(t('modelCard.favorites.updateFailed', {}, 'Failed to update favorite status'))
  }
}

// ---------------------------------------------------------------------------
// Bulk mode controls
// ---------------------------------------------------------------------------
const allLoadedSelected = computed(
  () => displayModels.value.length > 0 && displayModels.value.every((model) => selection.isSelected(model.file_path)),
)

function selectAllLoaded(): void {
  selection.selectAllLoaded(displayModels.value.map((model) => model.file_path))
  toast.success(
    t('toast.models.selectedAdditional', { count: loadedCount.value, type: 'model' }, `Selected ${loadedCount.value} loaded model(s).`),
  )
}

function onBulkMore(): void {
  toast.info(
    t('webui.bulk.moreSoon', {}, 'Bulk tags, move and delete are still available in the classic UI; selection stays here.'),
  )
}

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
      { value: 'published:desc', labelKey: 'loras.controls.sort.publishedDesc', fallback: 'Newest' },
      { value: 'published:asc', labelKey: 'loras.controls.sort.publishedAsc', fallback: 'Oldest' },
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
      { value: 'usage:desc', labelKey: 'loras.controls.sort.usageDesc', fallback: 'Most' },
      { value: 'usage:asc', labelKey: 'loras.controls.sort.usageAsc', fallback: 'Least' },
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
]

const flatSortOptions = sortGroups.flatMap((group) => group.options)

const currentSortLabel = computed(() => {
  const found = flatSortOptions.find((option) => option.value === filters.value.sort)
  return found ? t(found.labelKey, {}, found.fallback) : filters.value.sort
})

function onSortSelect(value: unknown): void {
  if (typeof value !== 'string') return
  void setSort(value as SortValue)
}

// ---------------------------------------------------------------------------
// Header actions / keyboard shortcuts
// ---------------------------------------------------------------------------
const legacyHref = computed(() => legacyUrlFor('/loras'))
const leavePreviewHref = computed(() => exitPreviewUrl())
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
  // The focus sheet and the right-click menu own keyboard handling while open.
  if (detailPath.value || cardMenu.value) return
  if (event.defaultPrevented || isTypingTarget(event.target) || hasOpenOverlay(event.target)) return

  const key = event.key.toLowerCase()
  const modifier = event.ctrlKey || event.metaKey

  if (key === 'escape' && selection.bulkMode) {
    event.preventDefault()
    exitBulk()
    return
  }

  if (modifier && key === 'a') {
    event.preventDefault()
    if (!selection.bulkMode) selection.enterBulk()
    selectAllLoaded()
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
    openLegacy('/loras')
  }
}

async function copyViewLink(): Promise<void> {
  try {
    await copyText(window.location.href)
    toast.success(t('webui.library.linkCopied', {}, 'View link copied to clipboard.'))
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}, 'Could not copy to clipboard.'))
  }
}

function onRetry(): void {
  void listQuery.refetch()
}

function clearFilters(): void {
  // Keep the current folder: the breadcrumb / empty-state root button owns
  // folder navigation, while this clears search, favorites and updates.
  void update({ search: '', favoritesOnly: false, updatesOnly: false }, { push: true })
}
</script>

<template>
  <div
    class="library-shell relative flex min-h-0 flex-1 flex-col"
    :data-density="ui.density"
    style="background: radial-gradient(900px 360px at 72% -8%, var(--lm-glow), transparent 68%), var(--lm-ground)"
  >
    <div ref="scrollEl" class="min-h-0 flex-1 overflow-y-auto">
      <div class="library-content mx-auto w-full px-5 pb-28 pt-6 sm:px-7">
        <!-- Page heading -->
        <div class="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 class="m-0 lm-t-h1 font-semibold leading-none tracking-[-0.035em] text-ink-strong">
              {{ t('webui.library.title', {}, 'LoRA Library') }}
            </h1>
            <span
              class="font-mono lm-t-meta uppercase tracking-[0.08em]"
              :class="hasNarrowingFilter ? 'text-accent' : 'text-subtle'"
              data-testid="library-count"
            >{{ countLabel }}</span>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <!-- Refresh split button -->
            <div class="flex items-center">
              <button
                type="button"
                class="flex h-[34px] items-center gap-1.5 rounded-l-[9px] border border-r-0 border-line-strong bg-transparent px-2.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-55"
                :disabled="refreshMutation.isPending.value"
                :title="`${t('loras.controls.refresh.title', {}, 'Refresh model list')} (R)`"
                @click="refresh(false)"
              >
                <LoaderCircle v-if="refreshMutation.isPending.value" :size="14" :stroke-width="1.7" class="animate-spin" aria-hidden="true" />
                <RefreshCw v-else :size="14" :stroke-width="1.7" aria-hidden="true" />
                <span>{{ refreshMutation.isPending.value ? t('webui.library.refreshing', {}, 'Refreshing…') : t('common.actions.refresh', {}, 'Refresh') }}</span>
                <kbd
                  v-if="!refreshMutation.isPending.value"
                  class="action-kbd rounded border border-[var(--lm-line-bright)] bg-surface-2 px-1 py-px font-mono lm-t-kbd text-subtle"
                >R</kbd>
              </button>
              <DropdownMenuRoot>
                <DropdownMenuTrigger as-child>
                  <button
                    type="button"
                    class="grid h-[34px] w-[27px] place-items-center rounded-r-[9px] border border-line-strong bg-transparent text-subtle transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-55 data-[state=open]:bg-hover"
                    :disabled="refreshMutation.isPending.value"
                    :aria-label="t('webui.library.refreshOptions', {}, 'Refresh options')"
                    title="Refresh options"
                  >
                    <ChevronDown :size="12" :stroke-width="2" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent
                    align="end"
                    :side-offset="8"
                    :collision-padding="10"
                    class="z-[70] min-w-[228px] rounded-xl border border-line-strong bg-surface p-1.5 shadow-[var(--lm-menu-shadow)]"
                  >
                    <DropdownMenuLabel class="px-2 pb-1 pt-1.5 font-mono lm-t-micro font-medium uppercase tracking-[0.12em] text-subtle">
                      {{ t('loras.controls.refresh.title', {}, 'Refresh model list') }}
                    </DropdownMenuLabel>
                    <DropdownMenuItem
                      class="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 lm-t-sm text-ink-soft outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-ink"
                      @select="refresh(false)"
                    >
                      <RefreshCw :size="13" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('common.actions.refresh', {}, 'Refresh') }}</span>
                      <kbd class="font-mono lm-t-kbd text-faint">R</kbd>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      class="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 lm-t-sm text-ink-soft outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-ink"
                      title="Reload all model details from metadata files—use if the library looks out of date."
                      @select="refresh(true)"
                    >
                      <RefreshCw :size="13" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                      <span class="flex-1">{{ t('loras.controls.refresh.full', {}, 'Rebuild Cache') }}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>
            </div>

            <button
              type="button"
              class="flex h-[34px] items-center gap-1.5 rounded-[9px] border px-2.5 lm-t-sm font-medium transition-colors"
              :class="
                selection.bulkMode
                  ? 'border-accent-border bg-accent-soft text-ink-strong'
                  : 'border-line-strong bg-transparent text-ink-soft hover:bg-hover hover:text-ink'
              "
              :aria-pressed="selection.bulkMode"
              :title="`${t('loras.controls.bulk.title', {}, 'Bulk Operations')} (B)`"
              @click="selection.toggleBulk()"
            >
              <Check :size="14" :stroke-width="1.8" aria-hidden="true" />
              <span>{{ t('loras.controls.bulk.action', {}, 'Bulk') }}</span>
              <kbd
                class="action-kbd rounded border px-1 py-px font-mono lm-t-kbd"
                :class="selection.bulkMode ? 'border-accent-border bg-accent-softer text-accent' : 'border-[var(--lm-line-bright)] bg-surface-2 text-subtle'"
              >B</kbd>
            </button>

            <button
              type="button"
              class="flex h-[34px] items-center gap-1.5 rounded-[9px] bg-accent px-3 lm-t-sm font-semibold text-accent-ink shadow-[0_0_0_1px_rgba(255,255,255,.08)_inset] transition-colors hover:bg-accent-strong"
              :title="`${t('loras.controls.download.title', {}, 'Download from URL')} (D) — classic UI`"
              @click="openLegacy('/loras')"
            >
              <Download :size="14" :stroke-width="2" aria-hidden="true" />
              <span>{{ t('loras.controls.download.action', {}, 'Download') }}</span>
            </button>

            <DropdownMenuRoot>
              <DropdownMenuTrigger as-child>
                <button
                  type="button"
                  class="grid size-[34px] place-items-center rounded-[9px] border border-line-strong bg-transparent text-muted transition-colors hover:bg-hover hover:text-ink data-[state=open]:bg-hover"
                  :aria-label="t('webui.library.moreActions', {}, 'More actions')"
                  title="More actions"
                >
                  <Ellipsis :size="16" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuPortal>
                <DropdownMenuContent
                  align="end"
                  :side-offset="8"
                  :collision-padding="10"
                  class="z-[70] min-w-[204px] rounded-xl border border-line-strong bg-surface p-1.5 shadow-[var(--lm-menu-shadow)]"
                >
                  <DropdownMenuItem
                    class="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 lm-t-sm text-ink-soft outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-ink"
                    @select="copyViewLink"
                  >
                    <Copy :size="13" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                    {{ t('webui.library.copyViewLink', {}, 'Copy view link') }}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator class="my-1 h-px bg-line" />
                  <DropdownMenuItem as-child>
                    <a
                      :href="legacyHref"
                      class="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 lm-t-sm text-ink-soft outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-ink"
                    >
                      <CircleHelp :size="13" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                      {{ t('webui.library.openClassic', {}, 'Open classic UI') }}
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuItem as-child>
                    <a
                      :href="leavePreviewHref"
                      class="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 lm-t-sm text-ink-soft outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-ink"
                    >
                      <X :size="13" :stroke-width="1.8" class="text-subtle" aria-hidden="true" />
                      {{ t('webui.library.leavePreview', {}, 'Leave preview (classic UI)') }}
                    </a>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenuPortal>
            </DropdownMenuRoot>
          </div>
        </div>

        <!-- Breadcrumb + view controls -->
        <div class="mt-3 flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div class="flex min-w-0 items-center gap-2">
            <FolderPicker />
            <nav class="flex min-w-0 items-center gap-1.5 lm-t-xs" aria-label="Breadcrumb">
            <House :size="14" :stroke-width="1.7" class="flex-none text-accent" aria-hidden="true" />
            <button
              type="button"
              class="flex-none rounded px-1 py-0.5 transition-colors hover:bg-hover"
              :class="filters.folder === '' ? 'text-ink-soft' : 'text-muted hover:text-ink'"
              @click="selectFolder('')"
            >
              {{ t('sidebar.loraRoot', {}, 'LoRA root') }}
            </button>
            <ChevronRight :size="11" :stroke-width="2" class="flex-none text-faint" aria-hidden="true" />
            <button
              type="button"
              class="flex-none rounded px-1 py-0.5 transition-colors hover:bg-hover"
              :class="filters.folder === '' ? 'text-ink-soft' : 'text-muted hover:text-ink'"
              @click="selectFolder('')"
            >
              {{ t('webui.library.allFolders', {}, 'All folders') }}
            </button>
            <template v-for="crumb in breadcrumbs" :key="crumb.path">
              <ChevronRight :size="11" :stroke-width="2" class="flex-none text-faint" aria-hidden="true" />
              <button
                type="button"
                class="min-w-0 truncate rounded px-1 py-0.5 transition-colors hover:bg-hover"
                :class="crumb.path === filters.folder ? 'font-medium text-ink' : 'text-muted hover:text-ink'"
                :title="crumb.path"
                @click="selectFolder(crumb.path)"
              >
                {{ crumb.label }}
              </button>
            </template>
            </nav>
          </div>

          <div v-if="!selection.bulkMode" class="flex flex-wrap items-center gap-1.5">
            <DropdownMenuRoot>
              <DropdownMenuTrigger as-child>
                <button
                  type="button"
                  class="flex h-[30px] items-center gap-1.5 rounded-[7px] px-2 lm-t-sm text-ink-soft transition-colors hover:bg-hover hover:text-ink data-[state=open]:bg-hover"
                  :aria-label="t('loras.controls.sort.title', {}, 'Sort models by...')"
                >
                  <ArrowUpDown :size="13" :stroke-width="1.7" class="text-muted" aria-hidden="true" />
                  <span>{{ currentSortLabel }}</span>
                  <ChevronDown :size="11" :stroke-width="2" class="text-subtle" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuPortal>
                <DropdownMenuContent
                  align="end"
                  :side-offset="8"
                  :collision-padding="10"
                  class="z-[70] max-h-[min(72vh,480px)] w-[236px] overflow-y-auto rounded-xl border border-line-strong bg-surface p-1.5 shadow-[var(--lm-menu-shadow)]"
                >
                  <DropdownMenuLabel class="px-2 pb-1 pt-1.5 font-mono lm-t-micro font-medium uppercase tracking-[0.12em] text-subtle">
                    {{ t('webui.library.sortBy', {}, 'SORT BY') }}
                  </DropdownMenuLabel>
                  <DropdownMenuRadioGroup :model-value="filters.sort" @update:model-value="onSortSelect">
                    <template v-for="(group, index) in sortGroups" :key="group.titleKey">
                      <div v-if="index > 0" class="my-1 h-px bg-line" aria-hidden="true" />
                      <div class="px-2 pb-0.5 pt-1.5 font-mono lm-t-micro uppercase tracking-[0.1em] text-subtle">
                        {{ t(group.titleKey, {}, group.fallback) }}
                      </div>
                      <DropdownMenuRadioItem
                        v-for="option in group.options"
                        :key="option.value"
                        :value="option.value"
                        class="flex h-8 cursor-pointer select-none items-center gap-2 rounded-lg px-2 lm-t-sm text-ink-soft outline-none transition-colors data-[highlighted]:bg-hover data-[highlighted]:text-ink"
                      >
                        <span class="flex-1">{{ t(option.labelKey, {}, option.fallback) }}</span>
                        <Check v-if="filters.sort === option.value" :size="13" :stroke-width="2.1" class="text-accent" aria-hidden="true" />
                      </DropdownMenuRadioItem>
                    </template>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenuPortal>
            </DropdownMenuRoot>

            <span class="mx-1 h-4 w-px flex-none bg-line" aria-hidden="true" />

            <button
              type="button"
              class="flex h-[28px] items-center gap-1.5 rounded-[7px] border px-2 lm-t-sm transition-colors"
              :class="
                filters.favoritesOnly
                  ? 'border-accent-border bg-accent-soft text-ink-strong'
                  : 'border-transparent text-muted hover:border-line-strong hover:bg-surface hover:text-ink'
              "
              :aria-pressed="filters.favoritesOnly"
              :title="t('loras.controls.favorites.title', {}, 'Show Favorites Only')"
              @click="setFavoritesOnly(!filters.favoritesOnly)"
            >
              <Star
                :size="13"
                :stroke-width="1.7"
                :fill="filters.favoritesOnly ? 'var(--lm-gold)' : 'none'"
                :class="filters.favoritesOnly ? 'text-gold' : ''"
                aria-hidden="true"
              />
              <span>{{ t('loras.controls.favorites.action', {}, 'Favorites') }}</span>
            </button>

            <button
              type="button"
              class="flex h-[28px] items-center gap-1.5 rounded-[7px] border px-2 lm-t-sm transition-colors"
              :class="
                filters.updatesOnly
                  ? 'border-accent-border bg-accent-soft text-ink-strong'
                  : 'border-transparent text-muted hover:border-line-strong hover:bg-surface hover:text-ink'
              "
              :aria-pressed="filters.updatesOnly"
              :title="t('loras.controls.updates.title', {}, 'Show models with updates available')"
              @click="setUpdatesOnly(!filters.updatesOnly)"
            >
              <span class="size-[5px] rounded-full bg-amber" aria-hidden="true" />
              <span>{{ t('loras.controls.updates.action', {}, 'Updates') }}</span>
              <span
                v-if="updatesCount > 0"
                class="rounded bg-surface-2 px-1 font-mono lm-t-micro tabular-nums text-ink-soft"
              >{{ formatCountLocalized(updatesCount) }}</span>
            </button>
          </div>

          <div v-else class="flex flex-wrap items-center gap-2 lm-t-meta text-subtle">
            <span>{{ t('webui.bulk.hint', {}, 'Click to select · Shift-click for range · drag to marquee') }}</span>
            <button
              type="button"
              class="flex h-[28px] items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface px-2.5 lm-t-sm text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-50"
              :disabled="displayModels.length === 0 || allLoadedSelected"
              :title="allLoadedSelected ? 'All loaded models are selected' : 'Select all loaded models'"
              @click="selectAllLoaded"
            >
              <Check :size="12" :stroke-width="1.8" aria-hidden="true" />
              {{ allLoadedSelected ? t('webui.bulk.allSelected', {}, 'All loaded selected') : t('webui.bulk.selectAllLoaded', { count: loadedCount }, `Select all ${loadedCount} loaded`) }}
            </button>
            <button
              v-if="selection.count > 0"
              type="button"
              class="flex h-[28px] items-center rounded-[7px] px-2.5 lm-t-sm text-muted transition-colors hover:bg-hover hover:text-ink"
              @click="selection.clear()"
            >
              {{ t('loras.bulkOperations.clear', {}, 'Clear Selection') }}
            </button>
          </div>
        </div>

        <!-- Active search chip (retains the Explore strip idea without moving the grid) -->
        <div v-if="filterChips.length" class="mt-2 flex flex-wrap items-center gap-1.5">
          <span
            v-for="chip in filterChips"
            :key="chip.key"
            class="flex h-7 max-w-full items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2 lm-t-xs text-ink-soft"
          >
            <span class="truncate">{{ chip.label }}</span>
            <button
              type="button"
              class="grid size-4 flex-none place-items-center rounded text-subtle hover:bg-hover hover:text-ink"
              aria-label="Clear search"
              @click="chip.clear()"
            >
              <X :size="11" :stroke-width="2" aria-hidden="true" />
            </button>
          </span>
          <button
            type="button"
            class="h-7 rounded-md px-2 lm-t-xs text-subtle transition-colors hover:bg-hover hover:text-ink"
            @click="clearFilters"
          >
            {{ t('webui.library.clearFilters', {}, 'Clear all') }}
          </button>
        </div>

        <!-- Error while previous results remain -->
        <div
          v-if="isError && displayModels.length > 0"
          class="mt-4 flex items-center justify-between gap-3 rounded-xl border border-danger/35 bg-surface px-3.5 py-2.5 lm-t-sm text-ink-soft"
          role="alert"
        >
          <span class="flex items-center gap-2">
            <TriangleAlert :size="14" :stroke-width="1.8" class="flex-none text-danger" aria-hidden="true" />
            {{ t('webui.library.refreshError', {}, 'Could not refresh the list; showing the last loaded results.') }}
          </span>
          <button
            type="button"
            class="flex h-8 flex-none items-center gap-1.5 rounded-lg border border-line-strong px-2.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
            @click="onRetry"
          >
            <RefreshCw :size="11" :stroke-width="1.8" aria-hidden="true" />
            {{ t('common.actions.retry', {}, 'Retry') }}
          </button>
        </div>

        <!-- Initial load -->
        <div
          v-if="isPending && !listQuery.data.value"
          class="library-grid mt-[18px]"
          aria-hidden="true"
          data-testid="library-skeleton"
        >
          <ModelCardSkeleton v-for="index in 10" :key="index" />
        </div>

        <!-- Hard error (no data) -->
        <div
          v-else-if="isError && displayModels.length === 0"
          class="mt-10 flex flex-col items-center justify-center rounded-2xl border border-line bg-surface/60 px-6 py-14 text-center"
          role="alert"
        >
          <span class="grid size-11 place-items-center rounded-xl border border-line bg-ground text-subtle">
            <WifiOff :size="20" :stroke-width="1.7" aria-hidden="true" />
          </span>
          <h2 class="mt-3 lm-t-h2 font-semibold tracking-[-0.01em] text-ink">
            {{ t('webui.library.loadErrorTitle', {}, 'Could not load the library') }}
          </h2>
          <p class="mt-1 max-w-[480px] lm-t-xs leading-relaxed text-muted">
            {{ listError?.message || t('webui.library.loadErrorBody', {}, 'The LoRA Manager API did not respond. Check that ComfyUI or the standalone server is running, then try again.') }}
          </p>
          <button
            type="button"
            class="mt-4 flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
            @click="onRetry"
          >
            <RefreshCw :size="12" :stroke-width="1.9" aria-hidden="true" />
            {{ t('common.actions.retry', {}, 'Retry') }}
          </button>
        </div>

        <!-- Empty state -->
        <div
          v-else-if="displayModels.length === 0"
          class="mt-10 flex flex-col items-center justify-center rounded-2xl border border-line bg-surface/60 px-6 py-14 text-center"
          data-testid="library-empty"
        >
          <span class="grid size-11 place-items-center rounded-xl border border-line bg-ground text-subtle">
            <SearchX :size="20" :stroke-width="1.7" aria-hidden="true" />
          </span>
          <h2 class="mt-3 lm-t-h2 font-semibold tracking-[-0.01em] text-ink">
            {{ filters.search.trim() ? t('webui.library.noResultsTitle', {}, 'No LoRAs match this search') : t('webui.library.emptyTitle', {}, 'No LoRAs here yet') }}
          </h2>
          <p class="mt-1 max-w-[500px] lm-t-xs leading-relaxed text-muted">
            <template v-if="hasNarrowingFilter">
              {{ t('webui.library.noResultsBody', {}, 'Try a different name, clear the search, or turn off the favorites and updates filters.') }}
            </template>
            <template v-else-if="filters.folder">
              {{ t('webui.library.folderEmptyBody', {}, 'This folder has no LoRAs in it. Pick another folder or return to the library root.') }}
            </template>
            <template v-else>
              {{ t('webui.library.emptyBody', {}, 'Scan your LoRA folders from the classic UI, or download a model to get started.') }}
            </template>
          </p>
          <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              v-if="hasNarrowingFilter"
              type="button"
              class="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
              @click="clearFilters"
            >
              <X :size="12" :stroke-width="2" aria-hidden="true" />
              {{ t('webui.library.clearFilters', {}, 'Clear all') }}
            </button>
            <button
              v-if="filters.folder"
              type="button"
              class="flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              @click="selectFolder('')"
            >
              <House :size="12" :stroke-width="1.8" aria-hidden="true" />
              {{ t('webui.library.backToRoot', {}, 'Back to LoRA root') }}
            </button>
            <a
              v-if="!hasNarrowingFilter && !filters.folder"
              :href="legacyHref"
              class="flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
            >
              <CircleHelp :size="12" :stroke-width="1.8" aria-hidden="true" />
              {{ t('webui.library.openClassic', {}, 'Open classic UI') }}
            </a>
          </div>
        </div>

        <!-- Grid -->
        <template v-else>
          <section class="library-grid mt-[18px]" aria-label="LoRA models" data-testid="library-grid" @contextmenu="onGridContextMenu">
            <ModelCard
              v-for="(model, index) in displayModels"
              :key="model.file_path"
              :model="model"
              :settings="ui.settings"
              :bulk-mode="selection.bulkMode"
              :selected="selection.isSelected(model.file_path)"
              :favorite-pending="pendingFavorites.has(model.file_path)"
              :eager="index < 10"
              @activate="onActivate"
              @toggle-favorite="onToggleFavorite"
              @open-source="onOpenSource"
              @copy-syntax="onCopySyntax"
              @edit="onEdit"
            />
          </section>

          <!-- Infinite-scroll sentinel / status -->
          <div ref="sentinelEl" class="mt-5 flex min-h-10 flex-col items-center justify-center gap-2 py-2 lm-t-meta text-subtle">
            <template v-if="isFetchingNextPage">
              <span class="flex items-center gap-2">
                <LoaderCircle :size="13" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                {{ t('webui.library.loadingMore', {}, 'Loading more…') }}
              </span>
            </template>
            <template v-else-if="hasNextPage">
              <button
                type="button"
                class="flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                @click="loadMore"
              >
                {{ t('webui.library.loadMore', {}, 'Load more') }}
              </button>
              <span class="font-mono lm-t-micro uppercase tracking-[0.08em] text-subtle">
                {{ formatCountLocalized(loadedCount) }} / {{ formatCountLocalized(total) }}
              </span>
            </template>
            <template v-else>
              <span class="font-mono lm-t-micro uppercase tracking-[0.08em] text-subtle">
                {{ t('webui.library.allLoaded', { count: total }, `All ${total} models loaded`) }}
              </span>
            </template>
          </div>
        </template>
      </div>
    </div>

    <!-- Floating bulk bar -->
    <BulkActionBar
      v-if="selection.bulkMode && selection.count > 0"
      :count="selection.count"
      :loaded-count="loadedCount"
      :all-loaded-selected="allLoadedSelected"
      :busy="bulkFavoriteBusy"
      :favorite-busy="bulkFavoriteBusy"
      :disabled-actions="['tags', 'move', 'delete']"
      @favorite="onBulkFavorite"
      @more="onBulkMore"
      @exit="exitBulk"
    />

    <ModelContextMenu
      :open="Boolean(cardMenu)"
      :x="cardMenu?.x ?? 0"
      :y="cardMenu?.y ?? 0"
      :model="cardMenuModel"
      :favorite="cardMenuFavorite"
      @select="onCardMenuSelect"
      @close="closeCardMenu"
    />

    <ModelDetailSheet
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
      @edit-classic="onDetailEditClassic"
      @open-classic="onDetailOpenClassic"
      @prev="onDetailPrev"
      @next="onDetailNext"
    />
  </div>
</template>

<style scoped>
.library-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 10px;
  row-gap: 12px;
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

/* Density model (legacy display_density setting):
   default  — comfortable 2K gallery: 5 cols until 1760, 6 until 2200, 7 after
   medium   — denser: 6 cols from 1600, 7 from 2200, narrower content
   compact  — previous behaviour: 6 cols from 1600, 7 from 1920, 1760px content
   Content caps widen with the comfortable modes so 2K screens get bigger
   cards instead of only more columns. */
.library-content {
  max-width: 2080px;
}

.library-shell[data-density='medium'] .library-content {
  max-width: 1960px;
}

.library-shell[data-density='compact'] .library-content {
  max-width: 1760px;
}

@media (min-width: 1600px) {
  .library-shell[data-density='medium'] .library-grid,
  .library-shell[data-density='compact'] .library-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

@media (min-width: 1760px) {
  .library-shell[data-density='default'] .library-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

@media (min-width: 1920px) {
  .library-shell[data-density='compact'] .library-grid {
    grid-template-columns: repeat(7, minmax(0, 1fr));
  }
}

@media (min-width: 2200px) {
  .library-shell[data-density='default'] .library-grid,
  .library-shell[data-density='medium'] .library-grid {
    grid-template-columns: repeat(7, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .library-content {
    padding-left: 12px;
    padding-right: 12px;
    padding-top: 16px;
  }

  .action-kbd {
    display: none;
  }
}
</style>
