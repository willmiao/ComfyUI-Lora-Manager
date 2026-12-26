<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  Check,
  ChevronDown,
  FolderInput,
  House,
  ImagePlus,
  ListChecks,
  MoreHorizontal,
  PanelLeft,
  RefreshCw,
  RotateCw,
  Star,
  Trash2,
} from '@lucide/vue'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import NodeSelectorPopover from '@/features/library/components/NodeSelectorPopover.vue'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useSidebarStore } from '@/stores/sidebar'
import { useUiStore } from '@/stores/ui'
import { readStorage, writeStorage } from '@/runtime/theme'
import {
  fetchRecipeBaseModelOptions,
  fetchRecipeFolders,
  fetchRecipeRootPath,
  fetchRecipesPage,
  fetchRematchProgress,
  moveRecipeTo,
  rematchRecipesBulk,
  scanRecipeLibrary,
  startRematchAllRecipes,
} from './recipeApi'
import {
  buildRecipeQuery,
  hasNarrowingRecipeFilter,
  readRecipeDetailQueryId,
  readRecipeQuery,
  RECIPE_SORT_OPTIONS,
  withRecipeDetailQuery,
} from './recipeQuery'
import { distributeMasonryColumns, masonryAspectRatio } from './recipeFormat'
import { importWizardState } from './recipeImportState'
import { useRecipeActions } from './useRecipeActions'
import type { RecipePageQuery, RecipeSummary } from './recipeTypes'
import RecipeCard from './components/RecipeCard.vue'
import RecipeContextMenu from './components/RecipeContextMenu.vue'
import RecipeFolderRail from './components/RecipeFolderRail.vue'
import RecipeFilterPanel from './components/RecipeFilterPanel.vue'
import RecipeMoveDialog from './components/RecipeMoveDialog.vue'
import RecipeConfirmDialog from './components/RecipeConfirmDialog.vue'
import RecipeDetailSheet from './components/RecipeDetailSheet.vue'

const route = useRoute()
const router = useRouter()
const toast = useToastStore()
const sidebar = useSidebarStore()
const queryClient = useQueryClient()

const PAGE_SIZE = 60
const LAYOUT_STORAGE_KEY = 'recipes_layout_mode'

const query = computed(() => readRecipeQuery(route.query))
const detailId = computed(() => readRecipeDetailQueryId(route.query))

const layoutMode = ref<'grid' | 'masonry'>(readStorage(LAYOUT_STORAGE_KEY) === 'masonry' ? 'masonry' : 'grid')
watch(layoutMode, (mode) => writeStorage(LAYOUT_STORAGE_KEY, mode))

const bulkMode = ref(false)
const selectedIds = ref<Set<string>>(new Set())

function setBulkMode(next: boolean): void {
  bulkMode.value = next
  if (!next) selectedIds.value = new Set()
}

function clearSelection(): void {
  selectedIds.value = new Set()
}

function toggleSelect(recipe: RecipeSummary): void {
  const next = new Set(selectedIds.value)
  if (next.has(recipe.id)) next.delete(recipe.id)
  else next.add(recipe.id)
  selectedIds.value = next
}

const listQuery = useInfiniteQuery({
  queryKey: computed(() => ['recipes', 'list', { ...query.value }]),
  queryFn: ({ pageParam, signal }) => fetchRecipesPage(query.value, Number(pageParam) || 1, PAGE_SIZE, signal),
  initialPageParam: 1,
  getNextPageParam: (last) => (last.page < last.total_pages ? last.page + 1 : undefined),
  staleTime: 15_000,
})

const items = computed<RecipeSummary[]>(() =>
  (listQuery.data.value?.pages || []).flatMap((page) => page.items),
)
const total = computed(() => listQuery.data.value?.pages?.[0]?.total ?? 0)

const foldersQuery = useQuery({
  queryKey: ['recipes', 'folders'],
  queryFn: fetchRecipeFolders,
  staleTime: 30_000,
})

const baseModelsQuery = useQuery({
  queryKey: ['recipes', 'base-models'],
  queryFn: ({ signal }) => fetchRecipeBaseModelOptions(signal),
  staleTime: 60_000,
})

const rootChildFolders = computed(() => {
  const names = new Set<string>()
  for (const folder of foldersQuery.data.value || []) {
    const first = folder.split('/')[0]
    if (first) names.add(first)
  }
  return Array.from(names).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
})

const folderSegments = computed(() => (query.value.folder ? query.value.folder.split('/').filter(Boolean) : []))

function updateQuery(patch: Partial<RecipePageQuery>, mode: 'replace' | 'push' = 'replace'): void {
  const next = buildRecipeQuery(route.query, patch)
  if (mode === 'push') void router.push({ path: route.path, query: next })
  else void router.replace({ path: route.path, query: next })
}

function selectFolder(rel: string): void {
  updateQuery({ folder: rel }, 'push')
}

function onBaseModelChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  updateQuery({ baseModels: value ? [value] : [] })
}

const currentSortOption = computed(
  () => RECIPE_SORT_OPTIONS.find((opt) => opt.value === query.value.sort) || RECIPE_SORT_OPTIONS[0]!,
)

function clearFilters(): void {
  updateQuery({
    search: '',
    folder: '',
    baseModels: [],
    tagInclude: [],
    avail: [],
    hasWorkflow: false,
    favoritesOnly: false,
  })
}

/* Masonry column distribution */
const masonryWrapEl = ref<HTMLElement | null>(null)
const masonryWidth = ref(1400)
let resizeObserver: ResizeObserver | null = null

const masonryColCount = computed(() => {
  const w = masonryWidth.value
  if (w < 560) return 2
  if (w < 880) return 3
  if (w < 1220) return 4
  if (w < 1580) return 5
  return 6
})

const masonryColumns = computed<RecipeSummary[][]>(() =>
  distributeMasonryColumns(items.value, masonryColCount.value, (item) => {
    const ratio = masonryAspectRatio(item.width, item.height)
    return 1 / ratio + 0.16
  }),
)

/* Infinite scroll sentinel */
const scrollEl = ref<HTMLElement | null>(null)
const sentinelEl = ref<HTMLElement | null>(null)
let intersectionObserver: IntersectionObserver | null = null

function setupObserver(): void {
  intersectionObserver?.disconnect()
  if (typeof IntersectionObserver !== 'function') return
  intersectionObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting) && listQuery.hasNextPage.value && !listQuery.isFetchingNextPage.value) {
        void listQuery.fetchNextPage()
      }
    },
    { root: scrollEl.value, rootMargin: '480px' },
  )
  if (sentinelEl.value) intersectionObserver.observe(sentinelEl.value)
}

onMounted(() => {
  setupObserver()
  if (typeof ResizeObserver === 'function' && masonryWrapEl.value) {
    resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (width) masonryWidth.value = width
    })
    resizeObserver.observe(masonryWrapEl.value)
  }
})

watch(sentinelEl, () => setupObserver())
onBeforeUnmount(() => {
  intersectionObserver?.disconnect()
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', onWindowKeydown, true)
})

/* Shared actions & dialogs */
const actions = useRecipeActions()
const menu = reactive({
  open: false,
  x: 0,
  y: 0,
  recipe: null as RecipeSummary | null,
})

function onCardContextMenu(recipe: RecipeSummary, event: MouseEvent): void {
  event.preventDefault()
  menu.recipe = recipe
  menu.x = event.clientX
  menu.y = event.clientY
  menu.open = true
}

function onMenuSelect(id: string): void {
  const recipe = menu.recipe
  menu.open = false
  if (!recipe) return
  switch (id) {
    case 'send-append':
      void actions.sendRecipeSyntax(recipe.id, 'append')
      break
    case 'send-replace':
      void actions.sendRecipeSyntax(recipe.id, 'replace')
      break
    case 'copy-syntax':
      void actions.copySyntax(recipe.id)
      break
    case 'send-image':
      void actions.sendImage(recipe)
      break
    case 'favorite':
      void actions.toggleFavorite(recipe)
      break
    case 'share':
      void actions.shareRecipe(recipe.id)
      break
    case 'move':
      actions.openMove([recipe.id])
      break
    case 'download-missing':
      actions.openDownloadMissingForRecipe(recipe)
      break
    case 'rematch':
      void actions.rematchOne(recipe)
      break
    case 'delete':
      actions.openDelete([recipe.id])
      break
    default:
      break
  }
}

function onMenuClose(): void {
  menu.open = false
}

function openDetail(recipe: RecipeSummary): void {
  void router.push({ path: route.path, query: withRecipeDetailQuery(route.query, recipe.id) })
}

function closeDetail(): void {
  void router.replace({ path: route.path, query: withRecipeDetailQuery(route.query, null) })
}

function onDetailDeleted(ids: string[]): void {
  if (detailId.value && ids.includes(detailId.value)) closeDetail()
  const next = new Set(selectedIds.value)
  for (const id of ids) next.delete(id)
  selectedIds.value = next
}

function onContextDeletedSelection(): void {
  const next = new Set(selectedIds.value)
  for (const id of actions.deleteState.ids) next.delete(id)
  selectedIds.value = next
}

async function copyViewLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(window.location.href)
    toast.success(t('webui.recipes.viewLinkCopied', {}))
  } catch {
    toast.error(t('webui.recipes.copyFailed', {}))
  }
}

const scanBusy = ref(false)
async function runScan(fullRebuild = false): Promise<void> {
  if (scanBusy.value) return
  scanBusy.value = true
  try {
    await scanRecipeLibrary(fullRebuild)
    toast.success(t('webui.recipes.scanDone', {}))
    await queryClient.invalidateQueries({ queryKey: ['recipes'] })
  } catch (error) {
    toast.error(t('webui.recipes.scanFailed', { message: (error as Error)?.message || '' }))
  } finally {
    scanBusy.value = false
  }
}

const globalRematchBusy = ref(false)
async function runGlobalRematch(): Promise<void> {
  if (globalRematchBusy.value) return
  globalRematchBusy.value = true
  try {
    await startRematchAllRecipes()
    toast.info(t('webui.recipes.rematchRunning', {}))
    for (let i = 0; i < 120; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      try {
        const res = await rematchSingleProbe()
        if (res.done) break
      } catch {
        break
      }
    }
    toast.success(t('webui.recipes.rematchDone', {}))
    await queryClient.invalidateQueries({ queryKey: ['recipes'] })
  } catch (error) {
    toast.error(t('webui.recipes.rematchFailed', { message: (error as Error)?.message || '' }))
  } finally {
    globalRematchBusy.value = false
  }
}

async function rematchSingleProbe(): Promise<{ done: boolean }> {
  const progress = await fetchRematchProgress()
  if (!progress) return { done: false }
  const status = String(progress.status || '')
  if (status && !['running', 'in_progress'].includes(status)) return { done: true }
  if (progress.active === false) return { done: true }
  return { done: false }
}

function openMoveForSelection(): void {
  actions.openMove(Array.from(selectedIds.value))
}

async function runSelectedRematch(): Promise<void> {
  const ids = Array.from(selectedIds.value)
  if (!ids.length) return
  try {
    await rematchRecipesBulk(ids)
    toast.success(t('webui.recipes.rematchDone', {}))
    await queryClient.invalidateQueries({ queryKey: ['recipes'] })
  } catch (error) {
    toast.error(t('webui.recipes.rematchFailed', { message: (error as Error)?.message || '' }))
  }
}

function openDeleteForSelection(): void {
  actions.openDelete(Array.from(selectedIds.value))
}

function selectAllLoaded(): void {
  const next = new Set(selectedIds.value)
  for (const item of items.value) next.add(item.id)
  selectedIds.value = next
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (menu.open) {
    menu.open = false
    return
  }
  if (ui.filterPanelOpen) return
  if (selectedIds.value.size > 0 || bulkMode.value) {
    selectedIds.value = new Set()
    bulkMode.value = false
  }
}

const ui = useUiStore()
onMounted(() => window.addEventListener('keydown', onWindowKeydown, true))
watch(
  () => route.path,
  () => {
    ui.filterPanelOpen = false
  },
)
onBeforeUnmount(() => {
  ui.filterPanelOpen = false
})

const showFilterPanel = computed({
  get: () => ui.filterPanelOpen,
  set: (open: boolean) => {
    ui.filterPanelOpen = open
  },
})

async function onMoveDropped(recipeId: string, targetRel: string): Promise<void> {
  try {
    const root = await fetchRecipeRootPath()
    const absTarget = targetRel ? `${root.replace(/\/+$/, '')}/${targetRel}` : root
    await moveRecipeTo(recipeId, absTarget)
    actions.onMoveDone(1)
  } catch (error) {
    toast.error(t('webui.recipes.moveFailed', { message: (error as Error)?.message || '' }))
  }
}

</script>

<template>
  <div class="flex min-h-0 flex-1 flex-row bg-ground" data-testid="recipes-view">
    <RecipeFolderRail
      v-if="!sidebar.isNarrow && !sidebar.hidden"
      :selected-folder="query.folder"
      :recursive="query.recursive"
      @select-folder="selectFolder"
      @toggle-recursive="updateQuery({ recursive: !query.recursive })"
      @move-dropped="onMoveDropped"
    />

    <!-- Mobile drawer -->
    <div
      v-if="sidebar.isNarrow && sidebar.mobileDrawerOpen"
      class="fixed inset-0 z-[120]"
      role="dialog"
      aria-modal="true"
      :aria-label="t('sidebar.foldersTitle', {})"
      data-testid="recipe-sidebar-drawer"
    >
      <div class="fixed inset-0 bg-[var(--lm-overlay)]" @click="sidebar.closeDrawer()" />
      <div class="relative flex h-full w-[min(320px,calc(100vw-32px))] flex-col shadow-2xl" style="--folder-rail-w: 100%">
        <RecipeFolderRail
          :selected-folder="query.folder"
          :recursive="query.recursive"
          @select-folder="(path) => { selectFolder(path); sidebar.closeDrawer() }"
          @toggle-recursive="updateQuery({ recursive: !query.recursive })"
          @move-dropped="() => {}"
        />
      </div>
    </div>

    <div ref="masonryWrapEl" class="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref="scrollEl" class="min-h-0 min-w-0 flex-1 overflow-y-auto" data-testid="recipes-scroll-area">
        <div class="mx-auto w-full px-5 pb-28 pt-0 sm:px-7">
          <!-- 1:1 Studio location-bar -->
          <div class="location-bar flex min-h-[38px] flex-wrap items-center justify-between gap-x-3 gap-y-2" :class="{ 'location-bar--sticky': true }" data-testid="recipes-location-bar">
            <h1 class="sr-only">{{ t('header.navigation.recipes', {}) }}</h1>
            <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
              <button
                v-if="sidebar.isNarrow || sidebar.hidden"
                type="button"
                class="grid size-7 flex-none place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
                :data-testid="sidebar.isNarrow ? 'recipe-sidebar-drawer-trigger' : 'recipe-sidebar-restore-button'"
                :aria-label="t('sidebar.showSidebar', {})"
                :title="t('sidebar.showSidebar', {})"
                @click="sidebar.isNarrow ? sidebar.openDrawer() : sidebar.setHidden(false)"
              >
                <PanelLeft :size="14" :stroke-width="1.7" aria-hidden="true" />
              </button>

              <nav class="flex min-w-0 flex-wrap items-center gap-1 leading-tight" :aria-label="t('webui.library.breadcrumbAria', {})">
                <House :size="15" :stroke-width="1.8" class="flex-none text-accent" aria-hidden="true" />
                <button
                  type="button"
                  class="flex-none rounded px-1 py-0.5 transition-colors hover:bg-hover"
                  :class="query.folder === '' ? 'text-[15.5px] font-semibold text-ink-strong' : 'text-sm font-medium text-muted hover:text-ink'"
                  data-testid="recipe-crumb-root"
                  @click="selectFolder('')"
                >
                  {{ t('webui.recipes.recipeRoot', {}) }}
                </button>
                <DropdownMenuRoot v-if="rootChildFolders.length > 0">
                  <DropdownMenuTrigger as-child>
                    <button
                      type="button"
                      class="grid size-5 place-items-center rounded text-subtle hover:bg-hover hover:text-ink"
                      :aria-label="t('webui.folder.switchFolderAria', {})"
                      data-testid="recipe-crumb-switch"
                    >
                      <ChevronDown :size="11" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuContent align="start" :side-offset="4" :collision-padding="10" class="z-[80] max-h-[320px] min-w-[168px] overflow-y-auto rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
                      <DropdownMenuItem
                        v-for="name in rootChildFolders"
                        :key="name"
                        class="flex h-8 cursor-pointer items-center rounded-[7px] px-2 text-xs text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                        :title="name"
                        @select="selectFolder(name)"
                      >
                        <span class="truncate">{{ name }}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenuPortal>
                </DropdownMenuRoot>

                <template v-for="(segment, index) in folderSegments" :key="index">
                  <span class="text-muted" aria-hidden="true">/</span>
                  <button
                    type="button"
                    class="max-w-[180px] truncate rounded px-1 py-0.5 transition-colors hover:bg-hover"
                    :class="index === folderSegments.length - 1 ? 'text-[15.5px] font-semibold text-ink-strong' : 'text-sm font-medium text-muted hover:text-ink'"
                    @click="selectFolder(folderSegments.slice(0, index + 1).join('/'))"
                  >
                    {{ segment }}
                  </button>
                </template>
              </nav>

              <select
                class="h-8 max-w-[180px] rounded-lg border border-line bg-surface px-2 text-xs text-ink outline-none transition focus:border-accent-border"
                :value="query.baseModels.length === 1 ? query.baseModels[0] : ''"
                :aria-label="t('webui.recipes.allBaseModels', {})"
                :title="t('webui.recipes.allBaseModels', {})"
                data-testid="recipes-base-select"
                @change="onBaseModelChange"
              >
                <option value="">{{ t('webui.recipes.allBaseModels', {}) }}</option>
                <option v-for="opt in baseModelsQuery.data.value || []" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>

              <DropdownMenuRoot>
                <DropdownMenuTrigger as-child>
                  <button
                    type="button"
                    class="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-soft transition hover:bg-hover hover:text-ink"
                    :title="t('recipes.controls.sort.title', {})"
                    data-testid="recipes-sort-trigger"
                  >
                    <span>{{ t(currentSortOption.labelKey, {}) }}</span>
                    <ChevronDown :size="12" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent align="end" :side-offset="6" :collision-padding="10" class="z-[80] min-w-[168px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
                    <DropdownMenuRadioGroup :model-value="query.sort">
                      <DropdownMenuRadioItem
                        v-for="opt in RECIPE_SORT_OPTIONS"
                        :key="opt.value"
                        :value="opt.value"
                        class="flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-2 text-xs text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                        :data-testid="`recipes-sort-${opt.value}`"
                        @select="updateQuery({ sort: opt.value })"
                      >
                        <Check v-if="query.sort === opt.value" :size="12" class="text-accent" aria-hidden="true" />
                        <span v-else class="w-3" aria-hidden="true" />
                        <span>{{ t(opt.labelKey, {}) }}</span>
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>

              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition"
                :class="query.favoritesOnly ? 'border-accent-border bg-accent-soft text-accent' : 'border-transparent text-ink-soft hover:bg-hover hover:text-ink'"
                :aria-pressed="query.favoritesOnly ? 'true' : 'false'"
                :title="t('recipes.controls.favorites.title', {})"
                data-testid="recipes-favorites-toggle"
                @click="updateQuery({ favoritesOnly: !query.favoritesOnly })"
              >
                <Star :size="14" :class="query.favoritesOnly ? 'fill-current' : ''" aria-hidden="true" />
                <span>{{ t('recipes.controls.favorites.action', {}) }}</span>
              </button>
            </div>

            <!-- Right 5-slot cluster -->
            <div class="flex flex-none items-center gap-1.5">
              <button
                type="button"
                class="grid size-8 place-items-center rounded-lg text-ink-soft transition hover:bg-hover hover:text-ink disabled:opacity-50"
                :disabled="scanBusy"
                :aria-label="t('webui.recipes.scanNewRecipes', {})"
                :title="t('webui.recipes.scanNewRecipes', {})"
                data-testid="recipes-scan-button"
                @click="runScan(false)"
              >
                <RefreshCw :size="15" :class="scanBusy ? 'animate-spin' : ''" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-medium text-ink-soft transition hover:bg-hover hover:text-ink disabled:opacity-50"
                :disabled="globalRematchBusy"
                :title="t('webui.recipes.rematchAllRecipes', {})"
                data-testid="recipes-rematch-button"
                @click="runGlobalRematch"
              >
                <RotateCw :size="13" aria-hidden="true" />
                <span class="hidden xl:inline">{{ t('webui.recipes.rematchSingle', {}) }}</span>
              </button>
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink transition hover:opacity-90"
                data-testid="toolbar-import"
                @click="importWizardState.openWithSource('', query.folder)"
              >
                <ImagePlus :size="14" :stroke-width="2" aria-hidden="true" />
                <span>{{ t('recipes.controls.import.action', {}) }}</span>
              </button>
              <button
                type="button"
                class="grid size-8 place-items-center rounded-lg border transition"
                :class="bulkMode ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-ink-soft hover:bg-hover hover:text-ink'"
                :aria-label="t('webui.bulk.actionsMenu', {})"
                :aria-pressed="bulkMode ? 'true' : 'false'"
                :title="t('webui.bulk.actionsMenu', {})"
                data-testid="recipes-bulk-toggle"
                @click="setBulkMode(!bulkMode)"
              >
                <ListChecks :size="16" aria-hidden="true" />
              </button>

              <DropdownMenuRoot>
                <DropdownMenuTrigger as-child>
                  <button
                    type="button"
                    class="grid size-8 place-items-center rounded-lg text-ink-soft transition hover:bg-hover hover:text-ink"
                    :aria-label="t('common.actions.menu', {})"
                    :title="t('common.actions.menu', {})"
                    data-testid="recipes-more-menu"
                  >
                    <MoreHorizontal :size="16" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent align="end" :side-offset="6" :collision-padding="10" class="z-[80] w-[228px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
                    <DropdownMenuItem
                      class="flex h-8 cursor-pointer items-center rounded-[7px] px-2.5 text-xs text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                      data-testid="recipes-menu-copy-link"
                      @select="copyViewLink"
                    >
                      {{ t('webui.recipes.copyViewLink', {}) }}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator class="my-1 h-px bg-line" />
                    <p class="m-0 px-2.5 py-1 text-[11px] font-medium text-muted">{{ t('webui.recipes.layout', {}) }}</p>
                    <DropdownMenuRadioGroup :model-value="layoutMode">
                      <DropdownMenuRadioItem value="grid" class="flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-xs text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]" data-testid="recipes-layout-grid" @select="layoutMode = 'grid'">
                        <Check v-if="layoutMode === 'grid'" :size="12" class="text-accent" aria-hidden="true" />
                        <span v-else class="w-3" aria-hidden="true" />
                        <span>{{ t('webui.recipes.layoutGrid', {}) }}</span>
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="masonry" class="flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-xs text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]" data-testid="recipes-layout-masonry" @select="layoutMode = 'masonry'">
                        <Check v-if="layoutMode === 'masonry'" :size="12" class="text-accent" aria-hidden="true" />
                        <span v-else class="w-3" aria-hidden="true" />
                        <span>{{ t('webui.recipes.layoutMasonry', {}) }}</span>
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                    <DropdownMenuSeparator class="my-1 h-px bg-line" />
                    <DropdownMenuItem
                      class="flex h-8 cursor-pointer items-center rounded-[7px] px-2.5 text-xs text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                      data-testid="recipes-menu-scan"
                      @select="runScan(false)"
                    >
                      {{ t('webui.recipes.scanNewRecipes', {}) }}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      class="flex h-8 cursor-pointer items-center rounded-[7px] px-2.5 text-xs text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]"
                      data-testid="recipes-menu-rebuild-cache"
                      @select="runScan(true)"
                    >
                      {{ t('webui.recipes.rebuildCache', {}) }}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>
            </div>
          </div>

          <!-- Bulk selection bar -->
          <div
            v-if="bulkMode || selectedIds.size > 0"
            class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs"
            data-testid="recipes-bulk-bar"
          >
            <div class="flex items-center gap-3">
              <span class="font-medium text-ink-strong">{{ t('webui.recipes.bulkSelected', { count: selectedIds.size }) }}</span>
              <button type="button" class="text-accent hover:underline" @click="selectAllLoaded">
                {{ t('webui.bulk.selectAllLoaded', { count: items.length }) }}
              </button>
              <button type="button" class="text-muted hover:text-ink" @click="setBulkMode(false)">
                {{ t('loras.bulkOperations.clear', {}) }}
              </button>
            </div>
            <div v-if="selectedIds.size" class="flex items-center gap-2">
              <button
                type="button"
                class="inline-flex h-7 items-center gap-1 rounded-md border border-line px-2 font-medium text-ink-soft transition hover:bg-hover hover:text-ink"
                data-testid="recipes-bulk-move"
                @click="openMoveForSelection"
              >
                <FolderInput :size="13" aria-hidden="true" />
                {{ t('common.actions.move', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-7 items-center gap-1 rounded-md border border-line px-2 font-medium text-ink-soft transition hover:bg-hover hover:text-ink"
                data-testid="recipes-bulk-rematch"
                @click="runSelectedRematch"
              >
                <RotateCw :size="13" aria-hidden="true" />
                <span>{{ t('webui.recipes.rematchSingle', {}) }}</span>
              </button>
              <button
                type="button"
                class="inline-flex h-7 items-center gap-1 rounded-md border border-danger/40 bg-danger/10 px-2 font-medium text-danger transition hover:bg-danger/20"
                data-testid="recipes-bulk-delete"
                @click="openDeleteForSelection"
              >
                <Trash2 :size="13" aria-hidden="true" />
                {{ t('common.actions.delete', {}) }}
              </button>
            </div>
          </div>

          <!-- Grid -->
          <div
            v-if="layoutMode === 'grid' && items.length"
            class="grid grid-cols-2 gap-4 pt-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
            data-testid="recipes-grid"
          >
            <RecipeCard
              v-for="recipe in items"
              :key="recipe.id"
              :recipe="recipe"
              :bulk-mode="bulkMode"
              :selected="selectedIds.has(recipe.id)"
              @open="openDetail"
              @toggle-select="toggleSelect"
              @context-menu="onCardContextMenu"
              @favorite="actions.toggleFavorite"
              @share="(r) => actions.shareRecipe(r.id)"
              @send="(r) => actions.sendRecipeSyntax(r.id, 'append')"
              @copy-syntax="(r) => actions.copySyntax(r.id)"
            />
          </div>

          <!-- Masonry -->
          <div
            v-else-if="layoutMode === 'masonry' && items.length"
            class="flex items-start gap-4 pt-4"
            data-testid="recipes-masonry"
          >
            <div
              v-for="(col, colIndex) in masonryColumns"
              :key="colIndex"
              class="flex min-w-0 flex-1 flex-col gap-4"
            >
              <RecipeCard
                v-for="recipe in col"
                :key="recipe.id"
                :recipe="recipe"
                masonry
                :bulk-mode="bulkMode"
                :selected="selectedIds.has(recipe.id)"
                @open="openDetail"
                @toggle-select="toggleSelect"
                @context-menu="onCardContextMenu"
                @favorite="actions.toggleFavorite"
                @share="(r) => actions.shareRecipe(r.id)"
                @send="(r) => actions.sendRecipeSyntax(r.id, 'append')"
                @copy-syntax="(r) => actions.copySyntax(r.id)"
              />
            </div>
          </div>

          <!-- Loading / error / empty states -->
          <div v-if="listQuery.isPending.value" class="py-20 text-center text-xs text-muted">{{ t('common.status.loading', {}) }}</div>
          <div v-else-if="listQuery.isError.value && !items.length" class="flex flex-col items-center gap-3 py-20" data-testid="recipes-error-state">
            <p class="m-0 text-sm text-danger">{{ t('webui.recipes.loadFailed', {}) }}</p>
            <button
              type="button"
              class="inline-flex h-8 items-center rounded-lg border border-line px-3 text-xs font-medium text-ink-soft hover:bg-hover"
              @click="listQuery.refetch()"
            >
              {{ t('common.actions.retry', {}) }}
            </button>
          </div>
          <div v-else-if="!items.length" class="flex flex-col items-center gap-3 py-24" data-testid="recipes-empty-state">
            <p class="m-0 text-[15px] font-semibold text-ink-strong">
              {{
                hasNarrowingRecipeFilter(query)
                  ? t('webui.recipes.emptyFilterTitle', {})
                  : query.folder
                    ? t('webui.recipes.emptyFolderTitle', {})
                    : t('webui.recipes.emptyLibraryTitle', {})
              }}
            </p>
            <button
              v-if="hasNarrowingRecipeFilter(query) || query.folder"
              type="button"
              class="inline-flex h-8 items-center rounded-lg border border-line px-3 text-xs font-medium text-ink-soft hover:bg-hover"
              data-testid="recipes-clear-filters"
              @click="clearFilters"
            >
              {{ t('webui.recipes.clearFilters', {}) }}
            </button>
            <button
              v-else
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-90"
              @click="importWizardState.openWithSource()"
            >
              <ImagePlus :size="14" aria-hidden="true" />
              <span>{{ t('recipes.controls.import.action', {}) }}</span>
            </button>
          </div>

          <!-- Infinite scroll sentinel -->
          <div ref="sentinelEl" class="h-8 w-full" aria-hidden="true" />
          <p v-if="listQuery.isFetchingNextPage.value" class="py-2 text-center text-xs text-muted">{{ t('common.status.loading', {}) }}</p>
        </div>
      </div>
    </div>

    <!-- Context menu -->
    <RecipeContextMenu
      :open="menu.open"
      :x="menu.x"
      :y="menu.y"
      :recipe="menu.recipe"
      :standalone="actions.standalone.value"
      @select="onMenuSelect"
      @close="onMenuClose"
    />

    <!-- Filter drawer -->
    <RecipeFilterPanel
      :open="showFilterPanel"
      :query="query"
      :total="total"
      @apply="(patch) => updateQuery(patch)"
      @close="showFilterPanel = false"
    />

    <!-- Move & Delete & NodeSelector overlays -->
    <RecipeMoveDialog
      :open="actions.moveState.open"
      :recipe-ids="actions.moveState.ids"
      @close="actions.moveState.open = false"
      @moved="(count) => { actions.onMoveDone(count); clearSelection() }"
    />
    <RecipeConfirmDialog
      :open="actions.deleteState.open"
      :title="actions.deleteState.ids.length > 1 ? t('webui.recipes.deleteTitleMany', { count: actions.deleteState.ids.length }) : t('webui.recipes.deleteTitleOne', {})"
      :body="actions.deleteState.ids.length > 1 ? t('webui.recipes.deleteBodyMany', { count: actions.deleteState.ids.length }) : t('recipes.deleteModal.message', {})"
      :note="actions.deleteState.ids.length <= 1 ? t('recipes.deleteModal.note', {}) : ''"
      :busy="actions.deleteState.busy"
      :error="actions.deleteState.error"
      @cancel="actions.deleteState.open = false"
      @confirm="actions.confirmDelete(() => { onContextDeletedSelection(); clearSelection() })"
    />
    <NodeSelectorPopover
      :open="actions.nodeSelector.open"
      :x="actions.nodeSelector.x"
      :y="actions.nodeSelector.y"
      :mode="actions.nodeSelector.mode"
      :elevated="true"
      :nodes="actions.nodeSelectorItems.value"
      :can-send-all="actions.nodeSelectorItems.value.length > 1"
      @select="(keys) => actions.onNodeSelectorSelect(keys)"
      @exclude-class="actions.onNodeExclude"
      @close="actions.nodeSelector.open = false"
    />

    <!-- Detail sheet -->
    <RecipeDetailSheet
      v-if="detailId"
      :recipe-id="detailId"
      @close="closeDetail"
      @deleted="onDetailDeleted"
    />
  </div>
</template>

<style scoped>
.location-bar {
  position: relative;
  z-index: 30;
  margin-left: -20px;
  margin-right: -20px;
  padding: 8px 20px;
  background: var(--lm-ground);
}
.location-bar::after {
  content: '';
  position: absolute;
  left: 20px;
  right: 20px;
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
  .location-bar::after {
    left: 28px;
    right: 28px;
  }
}
</style>
