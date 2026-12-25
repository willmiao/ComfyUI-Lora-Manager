<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Star,
  RefreshCw,
  Upload,
  Folder,
  CheckSquare,
  Trash2,
  Plus,
  X,
  PanelLeftClose,
  PanelLeftOpen,
} from '@lucide/vue'
import ModulePageShell from '@/components/shared/ModulePageShell.vue'
import RecipeCard from './components/RecipeCard.vue'
import RecipeDetailDialog from './components/RecipeDetailDialog.vue'
import RecipeImportDialog from './components/RecipeImportDialog.vue'
import {
  fetchRecipes,
  fetchTopTags,
  fetchBaseModels,
  fetchFolders,
  scanRecipes,
  updateRecipe,
  bulkDeleteRecipes,
  undoDelete,
  fetchRecipeSyntax,
  type BaseModelOption,
  type RecipeListQuery,
  type RecipeSummary,
  type RecipeSortBy,
  type TopTagItem,
} from '@/api/recipes'
import { updateLoraCode } from '@/api/workflow'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { buildLoraSyntax, copyTextToClipboard, errorMessageOf } from './utils'

const PAGE_SIZE = 40

const toasts = useToastStore()
const ui = useUiStore()

const items = ref<RecipeSummary[]>([])
const loading = ref(false)
const scanning = ref(false)
const errorText = ref('')
const total = ref(0)
const page = ref(1)
const pageSize = ref(PAGE_SIZE)
const totalPages = ref(1)

const search = ref('')
const sortBy = ref<RecipeSortBy | string>('date:desc')
const favoriteOnly = ref(false)
const baseModel = ref('')
const availability = ref('')
const hasWorkflow = ref(false)
const folder = ref('')
const includeTags = ref<string[]>([])
const excludeTags = ref<string[]>([])

const tagInput = ref('')
const tagMode = ref<'include' | 'exclude'>('include')

const topTags = ref<TopTagItem[]>([])
const baseModels = ref<BaseModelOption[]>([])
const folders = ref<string[]>([])
const foldersVisible = ref(true)

const selectMode = ref(false)
const selectedIds = ref<Set<string>>(new Set())
const unblurredIds = ref<Set<string>>(new Set())
const bulkConfirmOpen = ref(false)
const bulkDeleting = ref(false)
const bulkBatchId = ref<string | null>(null)

const importOpen = ref(false)
const detailOpen = ref(false)
const selectedIndex = ref(-1)
const activeSummary = ref<RecipeSummary | null>(null)

let requestSeq = 0
let searchTimer: ReturnType<typeof setTimeout> | null = null

const pageTitle = computed(() => t('recipes.title', {}))
const totalCountText = computed(() => String(total.value || 0))
const hotTags = computed(() => topTags.value.slice(0, 15))
const sortedFolders = computed(() =>
  [...folders.value].filter((f) => typeof f === 'string' && f.length > 0).sort((a, b) => a.localeCompare(b)),
)

const hasActiveFilters = computed(
  () =>
    Boolean(search.value.trim()) ||
    favoriteOnly.value ||
    Boolean(baseModel.value) ||
    Boolean(availability.value) ||
    hasWorkflow.value ||
    Boolean(folder.value) ||
    includeTags.value.length > 0 ||
    excludeTags.value.length > 0,
)

const selectedCountText = computed(() => {
  const params = { count: selectedIds.value.size }
  return t('modulePages.recipesBulkSelected', params)
})

const bulkConfirmText = computed(() => {
  const params = { count: selectedIds.value.size }
  return t('modulePages.recipesBulkDeleteConfirm', params)
})

const totalPagesDisplay = computed(() => Math.max(1, totalPages.value))

const hasDetailPrev = computed(() => selectedIndex.value > 0 && Boolean(items.value[selectedIndex.value - 1]))
const hasDetailNext = computed(
  () =>
    selectedIndex.value >= 0 &&
    selectedIndex.value < items.value.length - 1 &&
    Boolean(items.value[selectedIndex.value + 1]),
)

function buildListQuery(): RecipeListQuery {
  const query: RecipeListQuery = {
    page: page.value,
    page_size: pageSize.value,
    sort_by: sortBy.value,
  }
  if (search.value.trim()) query.search = search.value.trim()
  if (favoriteOnly.value) query.favorite = true
  if (baseModel.value) query.base_models = baseModel.value
  if (folder.value) query.folder = folder.value
  if (availability.value) query.lora_availability = availability.value
  if (hasWorkflow.value) query.has_workflow = true
  if (includeTags.value.length) query.tag_include = [...includeTags.value]
  if (excludeTags.value.length) query.tag_exclude = [...excludeTags.value]
  return query
}

async function loadRecipes(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  errorText.value = ''
  try {
    const res = await fetchRecipes(buildListQuery())
    if (seq !== requestSeq) return
    items.value = Array.isArray(res?.items) ? res.items : []
    total.value = Number(res?.total ?? items.value.length)
    totalPages.value = Math.max(1, Number(res?.total_pages || Math.ceil(total.value / pageSize.value) || 1))
    page.value = Number(res?.page || page.value)
  } catch (error) {
    if (seq !== requestSeq) return
    errorText.value = errorMessageOf(error)
    items.value = []
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

async function loadAuxData(): Promise<void> {
  const [tagsRes, modelsRes, foldersRes] = await Promise.allSettled([
    fetchTopTags(30),
    fetchBaseModels(50),
    fetchFolders(),
  ])
  if (tagsRes.status === 'fulfilled' && Array.isArray(tagsRes.value)) topTags.value = tagsRes.value
  if (modelsRes.status === 'fulfilled' && Array.isArray(modelsRes.value)) baseModels.value = modelsRes.value
  if (foldersRes.status === 'fulfilled' && Array.isArray(foldersRes.value)) folders.value = foldersRes.value
}

function onSearchUpdate(value: string): void {
  search.value = value
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    searchTimer = null
    page.value = 1
    void loadRecipes()
  }, 200)
}

function onFilterChanged(): void {
  page.value = 1
  void loadRecipes()
}

function goPage(nextPage: number): void {
  if (nextPage < 1 || nextPage > totalPagesDisplay.value || nextPage === page.value) return
  page.value = nextPage
  void loadRecipes()
}

function selectFolder(value: string): void {
  folder.value = value
  page.value = 1
  void loadRecipes()
}

function toggleFavoriteFilter(): void {
  favoriteOnly.value = !favoriteOnly.value
  onFilterChanged()
}

function toggleHasWorkflow(): void {
  hasWorkflow.value = !hasWorkflow.value
  onFilterChanged()
}

function toggleTagInclude(tag: string): void {
  const clean = tag.trim()
  if (!clean) return
  if (includeTags.value.includes(clean)) {
    includeTags.value = includeTags.value.filter((entry) => entry !== clean)
  } else {
    includeTags.value = [...includeTags.value, clean]
    excludeTags.value = excludeTags.value.filter((entry) => entry !== clean)
  }
  onFilterChanged()
}

function removeIncludeTag(tag: string): void {
  includeTags.value = includeTags.value.filter((entry) => entry !== tag)
  onFilterChanged()
}

function removeExcludeTag(tag: string): void {
  excludeTags.value = excludeTags.value.filter((entry) => entry !== tag)
  onFilterChanged()
}

function addTagFilter(): void {
  const value = tagInput.value.trim()
  if (!value) return
  tagInput.value = ''
  if (tagMode.value === 'exclude') {
    if (!excludeTags.value.includes(value)) excludeTags.value = [...excludeTags.value, value]
    includeTags.value = includeTags.value.filter((entry) => entry !== value)
  } else {
    if (!includeTags.value.includes(value)) includeTags.value = [...includeTags.value, value]
    excludeTags.value = excludeTags.value.filter((entry) => entry !== value)
  }
  onFilterChanged()
}

function clearFilters(): void {
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = null
  }
  search.value = ''
  favoriteOnly.value = false
  baseModel.value = ''
  availability.value = ''
  hasWorkflow.value = false
  folder.value = ''
  includeTags.value = []
  excludeTags.value = []
  page.value = 1
  void loadRecipes()
}

async function refreshFromDisk(): Promise<void> {
  if (scanning.value) return
  scanning.value = true
  try {
    await scanRecipes(false)
    toasts.success(t('toast.recipes.refreshComplete', {}))
    await Promise.all([loadAuxData(), loadRecipes()])
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.refreshFailed', params))
  } finally {
    scanning.value = false
  }
}

async function toggleFavorite(item: RecipeSummary): Promise<void> {
  const next = !item.favorite
  try {
    await updateRecipe(item.id, { favorite: next })
    const idx = items.value.findIndex((entry) => entry.id === item.id)
    if (idx >= 0) items.value[idx] = { ...items.value[idx], favorite: next }
    if (activeSummary.value?.id === item.id) {
      activeSummary.value = { ...activeSummary.value, favorite: next }
    }
  } catch (error) {
    const params = { error: errorMessageOf(error) }
    toasts.error(t('toast.recipes.updateFailed', params))
  }
}

async function resolveItemSyntax(item: RecipeSummary): Promise<string> {
  try {
    const syntax = await fetchRecipeSyntax(item.id)
    if (syntax) return syntax
  } catch {
    // Fall back to local syntax assembly below.
  }
  return (item.loras || []).map((l) => buildLoraSyntax(l)).join(' ')
}

async function sendCardRecipe(item: RecipeSummary): Promise<void> {
  if (ui.standalone) {
    toasts.info(t('toast.general.cannotInteractStandalone', {}))
    return
  }
  try {
    const syntax = await resolveItemSyntax(item)
    if (!syntax) return
    await updateLoraCode({ lora_code: syntax, mode: 'append' })
    toasts.success(t('modulePages.recipesSentToComfyui', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.sendToWorkflowFailed', params))
  }
}

async function copyCardSyntax(item: RecipeSummary): Promise<void> {
  try {
    const syntax = await resolveItemSyntax(item)
    if (!syntax) return
    await copyTextToClipboard(syntax)
    toasts.success(t('modulePages.recipesCopied', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.copyFailed', params))
  }
}

function toggleSelectMode(): void {
  selectMode.value = !selectMode.value
  if (!selectMode.value) selectedIds.value = new Set()
}

function toggleSelect(id: string): void {
  const next = new Set(selectedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
}

function toggleUnblur(id: string): void {
  const next = new Set(unblurredIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  unblurredIds.value = next
}

async function confirmBulkDelete(): Promise<void> {
  if (!selectedIds.value.size || bulkDeleting.value) return
  bulkDeleting.value = true
  try {
    const res = await bulkDeleteRecipes(Array.from(selectedIds.value))
    bulkBatchId.value = res?.batch_id || null
    selectedIds.value = new Set()
    selectMode.value = false
    bulkConfirmOpen.value = false
    toasts.success(t('toast.recipes.deletedSuccessfully', {}))
    await loadRecipes()
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.deleteFailed', params))
  } finally {
    bulkDeleting.value = false
  }
}

async function undoBulkDelete(): Promise<void> {
  if (!bulkBatchId.value) return
  try {
    await undoDelete(bulkBatchId.value)
    bulkBatchId.value = null
    toasts.success(t('toast.undo.restored', {}))
    await loadRecipes()
  } catch (error) {
    const params = { error: errorMessageOf(error) }
    toasts.error(t('toast.undo.failed', params))
  }
}

function openDetail(index: number): void {
  const item = items.value[index]
  if (!item) return
  selectedIndex.value = index
  activeSummary.value = item
  detailOpen.value = true
}

function closeDetail(): void {
  detailOpen.value = false
  activeSummary.value = null
}

function goDetailPrev(): void {
  const nextIndex = selectedIndex.value - 1
  const target = nextIndex >= 0 ? items.value[nextIndex] : undefined
  if (!target) return
  selectedIndex.value = nextIndex
  activeSummary.value = target
}

function goDetailNext(): void {
  const nextIndex = selectedIndex.value + 1
  const target = items.value[nextIndex]
  if (!target) return
  selectedIndex.value = nextIndex
  activeSummary.value = target
}

function onDetailUpdated(id: string, patch: Partial<RecipeSummary>): void {
  const idx = items.value.findIndex((entry) => entry.id === id)
  if (idx >= 0) items.value[idx] = { ...items.value[idx], ...patch }
  if (activeSummary.value?.id === id) {
    activeSummary.value = { ...activeSummary.value, ...patch }
  }
}

function onDetailDeleted(payload: { id: string }): void {
  items.value = items.value.filter((entry) => entry.id !== payload.id)
  total.value = Math.max(0, total.value - 1)
}

function onDetailRestored(): void {
  void loadRecipes()
}

function onImportSaved(): void {
  void loadAuxData()
  void loadRecipes()
}

function folderDepth(path: string): number {
  return path.split('/').filter(Boolean).length - 1
}

function folderLeaf(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] || path
}

onMounted(() => {
  void loadRecipes()
  void loadAuxData()
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})
</script>

<template>
  <ModulePageShell
    :title="pageTitle"
    :count-text="totalCountText"
    :search-value="search"
    :search-placeholder="t('modulePages.recipesSearchPlaceholder', {})"
    :loading="loading"
    :error-text="errorText"
    :empty="!loading && !items.length && !errorText"
    :empty-title="t('modulePages.recipesEmpty', {})"
    test-id="recipes-page"
    @update:search-value="onSearchUpdate"
    @retry="loadRecipes"
  >
    <template #actions>
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-3 text-[12px] font-medium transition-colors"
        :class="selectMode ? 'border-accent-border bg-accent-soft text-accent' : 'border-line-strong bg-surface text-ink hover:bg-hover'"
        :aria-pressed="selectMode"
        data-testid="bulk-mode-btn"
        @click="toggleSelectMode"
      >
        <CheckSquare :size="14" aria-hidden="true" />
        <span class="hidden sm:inline">{{ t('modulePages.recipesBulkSelect', {}) }}</span>
      </button>

      <button
        v-if="selectMode && selectedIds.size > 0"
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-danger/40 bg-danger/10 px-3 text-[12px] font-semibold text-danger hover:bg-danger/20"
        data-testid="bulk-delete-btn"
        @click="bulkConfirmOpen = true"
      >
        <Trash2 :size="13" aria-hidden="true" />
        <span>{{ selectedCountText }}</span>
      </button>

      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-50"
        :disabled="scanning"
        data-testid="scan-btn"
        @click="refreshFromDisk"
      >
        <Folder :size="14" aria-hidden="true" />
        <span>{{ t('modulePages.recipesScan', {}) }}</span>
      </button>

      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-50"
        :disabled="loading"
        data-testid="refresh-btn"
        @click="loadRecipes"
      >
        <RefreshCw :size="14" aria-hidden="true" />
        <span class="hidden sm:inline">{{ t('common.actions.refresh', {}) }}</span>
      </button>

      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink hover:opacity-90"
        data-testid="import-btn"
        @click="importOpen = true"
      >
        <Upload :size="14" aria-hidden="true" />
        <span>{{ t('recipes.controls.import.action', {}) }}</span>
      </button>
    </template>

    <template #filters>
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-2.5 text-[12px] font-medium transition-colors"
        :class="favoriteOnly ? 'border-accent-border bg-accent-soft text-accent' : 'border-line-strong bg-surface text-ink-soft hover:bg-hover'"
        :aria-pressed="favoriteOnly"
        data-testid="filter-favorite"
        @click="toggleFavoriteFilter"
      >
        <Star :size="13" :fill="favoriteOnly ? 'currentColor' : 'none'" aria-hidden="true" />
        <span>{{ t('recipes.controls.favorites.action', {}) }}</span>
      </button>

      <select
        v-model="baseModel"
        class="h-9 max-w-[170px] rounded-[10px] border border-line-strong bg-surface px-2 text-[12px] text-ink outline-none focus:border-accent-border"
        :aria-label="t('modulePages.recipesAllBaseModels', {})"
        data-testid="filter-base-model"
        @change="onFilterChanged"
      >
        <option value="">{{ t('modulePages.recipesAllBaseModels', {}) }}</option>
        <option v-for="bm in baseModels" :key="bm.value || bm.name" :value="bm.value || bm.name">
          {{ bm.name }} ({{ bm.count }})
        </option>
      </select>

      <select
        v-model="availability"
        class="h-9 rounded-[10px] border border-line-strong bg-surface px-2 text-[12px] text-ink outline-none focus:border-accent-border"
        :aria-label="t('modulePages.recipesAllAvailability', {})"
        data-testid="filter-availability"
        @change="onFilterChanged"
      >
        <option value="">{{ t('modulePages.recipesAllAvailability', {}) }}</option>
        <option value="ready">{{ t('recipes.status.ready', {}) }}</option>
        <option value="missing">{{ t('modulePages.recipesAvailabilityMissing', {}) }}</option>
      </select>

      <button
        type="button"
        class="inline-flex h-9 items-center rounded-[10px] border px-2.5 text-[12px] font-medium transition-colors"
        :class="hasWorkflow ? 'border-accent-border bg-accent-soft text-accent' : 'border-line-strong bg-surface text-ink-soft hover:bg-hover'"
        :aria-pressed="hasWorkflow"
        data-testid="filter-workflow"
        @click="toggleHasWorkflow"
      >
        {{ t('modulePages.recipesHasWorkflow', {}) }}
      </button>
    </template>

    <template #toolbar>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="grid size-9 shrink-0 place-items-center rounded-[10px] border border-line-strong bg-surface text-muted hover:bg-hover hover:text-ink"
          :title="foldersVisible ? t('modulePages.recipesHideFolders', {}) : t('modulePages.recipesShowFolders', {})"
          :aria-label="foldersVisible ? t('modulePages.recipesHideFolders', {}) : t('modulePages.recipesShowFolders', {})"
          data-testid="toggle-folders-btn"
          @click="foldersVisible = !foldersVisible"
        >
          <PanelLeftClose v-if="foldersVisible" :size="14" aria-hidden="true" />
          <PanelLeftOpen v-else :size="14" aria-hidden="true" />
        </button>

        <select
          v-model="sortBy"
          class="h-9 rounded-[10px] border border-line-strong bg-surface px-2.5 text-[12px] font-medium text-ink outline-none focus:border-accent-border"
          :aria-label="t('recipes.controls.sort.title', {})"
          data-testid="sort-select"
          @change="onFilterChanged"
        >
          <option value="date:desc">{{ t('recipes.controls.sort.dateDesc', {}) }}</option>
          <option value="date:asc">{{ t('recipes.controls.sort.dateAsc', {}) }}</option>
          <option value="name:asc">{{ t('recipes.controls.sort.nameAsc', {}) }}</option>
          <option value="name:desc">{{ t('recipes.controls.sort.nameDesc', {}) }}</option>
          <option value="loras_count:desc">{{ t('recipes.controls.sort.lorasCountDesc', {}) }}</option>
          <option value="loras_count:asc">{{ t('recipes.controls.sort.lorasCountAsc', {}) }}</option>
          <option value="opened:desc">{{ t('recipes.controls.sort.opened', {}) }}</option>
        </select>

        <div class="flex flex-wrap items-center gap-1.5">
          <button
            v-for="entry in hotTags"
            :key="entry.tag"
            type="button"
            class="h-7 rounded-lg border px-2 text-[11px] font-medium transition-colors"
            :class="includeTags.includes(entry.tag) || excludeTags.includes(entry.tag)
              ? includeTags.includes(entry.tag)
                ? 'border-accent-border bg-accent-soft text-accent'
                : 'border-danger/40 bg-danger/10 text-danger'
              : 'border-line bg-surface text-muted hover:text-ink'"
            :data-tag="entry.tag"
            data-testid="hot-tag"
            @click="toggleTagInclude(entry.tag)"
          >
            {{ entry.tag }}
          </button>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-1.5">
          <select
            v-model="tagMode"
            class="h-8 rounded-lg border border-line bg-surface px-1.5 text-[11px] text-ink outline-none"
            data-testid="tag-mode-select"
          >
            <option value="include">{{ t('modulePages.recipesTagInclude', {}) }}</option>
            <option value="exclude">{{ t('modulePages.recipesTagExclude', {}) }}</option>
          </select>
          <input
            v-model="tagInput"
            type="text"
            class="h-8 w-[180px] rounded-lg border border-line bg-[var(--lm-input)] px-2.5 text-[11.5px] text-ink outline-none focus:border-accent-border"
            :placeholder="t('modulePages.recipesTagFilterPlaceholder', {})"
            data-testid="tag-filter-input"
            @keydown.enter.prevent="addTagFilter"
          />
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11.5px] text-ink-soft hover:bg-hover"
            :aria-label="t('common.actions.add', {})"
            data-testid="tag-filter-add"
            @click="addTagFilter"
          >
            <Plus :size="12" aria-hidden="true" />
          </button>

          <button
            v-if="hasActiveFilters"
            type="button"
            class="h-8 rounded-lg border border-line px-2 text-[11px] font-medium text-muted hover:bg-hover hover:text-ink"
            data-testid="clear-filters-btn"
            @click="clearFilters"
          >
            {{ t('modulePages.recipesClearFilters', {}) }}
          </button>
        </div>
      </div>

      <div v-if="includeTags.length || excludeTags.length" class="mt-2 flex flex-wrap items-center gap-1.5">
        <span
          v-for="tg in includeTags"
          :key="`inc-${tg}`"
          class="inline-flex items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent"
          :data-tag="tg"
          data-testid="include-chip"
        >
          {{ tg }}
          <button type="button" :data-tag="tg" data-testid="remove-include-tag" @click="removeIncludeTag(tg)">
            <X :size="10" aria-hidden="true" />
          </button>
        </span>
        <span
          v-for="tg in excludeTags"
          :key="`exc-${tg}`"
          class="inline-flex items-center gap-1 rounded-md border border-danger/40 bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger"
          :data-tag="tg"
          data-testid="exclude-chip"
        >
          -{{ tg }}
          <button type="button" :data-tag="tg" data-testid="remove-exclude-tag" @click="removeExcludeTag(tg)">
            <X :size="10" aria-hidden="true" />
          </button>
        </span>
      </div>
    </template>

    <div class="flex flex-col gap-4">
      <div
        v-if="bulkBatchId"
        class="flex items-center justify-between rounded-[12px] border border-accent-border bg-accent-soft px-3.5 py-2.5 text-[12px] text-ink"
        data-testid="bulk-undo-banner"
      >
        <span>{{ t('toast.recipes.deletedSuccessfully', {}) }}</span>
        <button
          type="button"
          class="h-7 rounded-lg border border-accent-border bg-surface px-2.5 text-[11.5px] font-semibold text-accent"
          data-testid="bulk-undo-btn"
          @click="undoBulkDelete"
        >
          {{ t('toast.undo.action', {}) }}
        </button>
      </div>

      <div class="flex items-start gap-4">
        <aside
          v-if="foldersVisible"
          class="w-[204px] shrink-0 rounded-[12px] border border-line bg-surface p-2 max-lg:hidden"
          data-testid="folder-sidebar"
        >
          <div class="px-2 pb-1.5 pt-1 text-[11px] font-semibold text-muted">
            {{ t('modulePages.recipesFolders', {}) }}
          </div>
          <button
            type="button"
            class="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors"
            :class="folder === '' ? 'bg-accent-soft text-accent' : 'text-ink-soft hover:bg-hover'"
            data-folder=""
            data-testid="folder-item"
            @click="selectFolder('')"
          >
            {{ t('modulePages.recipesAllFolders', {}) }}
          </button>
          <button
            v-for="path in sortedFolders"
            :key="path"
            type="button"
            class="flex w-full items-center gap-1.5 truncate rounded-lg py-1.5 pr-2 text-left text-[12px] transition-colors"
            :class="folder === path ? 'bg-accent-soft font-medium text-accent' : 'text-ink-soft hover:bg-hover'"
            :style="{ paddingLeft: `${10 + folderDepth(path) * 14}px` }"
            :title="path"
            :data-folder="path"
            data-testid="folder-item"
            @click="selectFolder(path)"
          >
            <span class="truncate">{{ folderLeaf(path) }}</span>
          </button>
        </aside>

        <div class="min-w-0 flex-1">
          <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6" data-testid="recipes-grid">
            <RecipeCard
              v-for="(item, idx) in items"
              :key="item.id"
              :item="item"
              :select-mode="selectMode"
              :selected="selectedIds.has(item.id)"
              :unblurred="unblurredIds.has(item.id)"
              @open="openDetail(idx)"
              @toggle-favorite="toggleFavorite"
              @send="sendCardRecipe"
              @copy-syntax="copyCardSyntax"
              @toggle-select="toggleSelect"
              @toggle-unblur="toggleUnblur"
            />
          </div>

          <div class="mt-6 flex items-center justify-center gap-3" data-testid="pagination-bar">
            <button
              type="button"
              class="h-9 rounded-lg border border-line-strong bg-surface px-3.5 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-40"
              :disabled="page <= 1 || loading"
              data-testid="page-prev"
              @click="goPage(page - 1)"
            >
              {{ t('common.actions.previous', {}) }}
            </button>
            <span class="font-mono text-[12px] text-muted" data-testid="page-info">{{ page }} / {{ totalPagesDisplay }}</span>
            <button
              type="button"
              class="h-9 rounded-lg border border-line-strong bg-surface px-3.5 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-40"
              :disabled="page >= totalPagesDisplay || loading"
              data-testid="page-next"
              @click="goPage(page + 1)"
            >
              {{ t('common.actions.next', {}) }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <RecipeDetailDialog
      v-if="detailOpen && activeSummary"
      :item="activeSummary"
      :has-prev="hasDetailPrev"
      :has-next="hasDetailNext"
      @close="closeDetail"
      @prev="goDetailPrev"
      @next="goDetailNext"
      @updated="onDetailUpdated"
      @deleted="onDetailDeleted"
      @restored="onDetailRestored"
    />

    <RecipeImportDialog
      v-if="importOpen"
      @close="importOpen = false"
      @saved="onImportSaved"
    />

    <Teleport to="body">
      <div
        v-if="bulkConfirmOpen"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        data-testid="bulk-confirm-overlay"
      >
        <div role="dialog" aria-modal="true" class="w-full max-w-[400px] rounded-[14px] border border-line bg-surface p-5 shadow-2xl">
          <p class="text-[13.5px] font-semibold text-ink">{{ bulkConfirmText }}</p>
          <div class="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              class="h-9 rounded-lg border border-line-strong bg-surface px-4 text-[12.5px] font-medium text-ink hover:bg-hover"
              data-testid="bulk-cancel-btn"
              @click="bulkConfirmOpen = false"
            >
              {{ t('common.actions.cancel', {}) }}
            </button>
            <button
              type="button"
              class="h-9 rounded-lg bg-danger px-4 text-[12.5px] font-semibold text-white disabled:opacity-50"
              :disabled="bulkDeleting"
              data-testid="bulk-confirm-btn"
              @click="confirmBulkDelete"
            >
              {{ t('common.actions.delete', {}) }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </ModulePageShell>
</template>
