<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  CheckSquare,
  Download,
  Folder as FolderIcon,
  FolderTree as FolderTreeIcon,
  LoaderCircle,
  RefreshCw,
  ScanSearch,
  SlidersHorizontal,
  Star,
} from '@lucide/vue'
import { t } from '@/i18n'
import type { FolderNode } from '@/api/types'
import {
  bulkDeleteModelsForModule,
  fetchBaseModels,
  fetchModelFolders,
  fetchModelList,
  fetchModelRoots,
  fetchModelTypes,
  fetchTopTags,
  fetchUnifiedFolderTree,
  moveModelsToPathBulk,
  scanModelLibrary,
  setModelExcludedState,
  type BaseModelFacet,
  type ModelItem,
  type ModelModulePrefix,
  type ModelTypeFacet,
  type TagFacet,
} from '@/api/modelModules'
import { saveAppSettings, saveModelMetadata, undoDeleteBatch } from '@/api/lora'
import ModulePageShell from '@/components/shared/ModulePageShell.vue'
import FolderTree from '@/components/FolderTree.vue'
import ModelConfirmDialog from '@/features/library/components/ModelConfirmDialog.vue'
import BulkTagsDialog from '@/features/library/components/BulkTagsDialog.vue'
import BulkBaseModelDialog from '@/features/library/components/BulkBaseModelDialog.vue'
import { copyText } from '@/lib/clipboard'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import { mt, subtypeLabel } from './i18n'
import { combineTargetDir, folderDictToNodes, resolveRootForFile } from './utils'
import ModelFamilyCard from './components/ModelFamilyCard.vue'
import ModelFamilyFilterPanel from './components/ModelFamilyFilterPanel.vue'
import ModelFamilyDetailSheet from './components/ModelFamilyDetailSheet.vue'
import ModelDownloadDialog from './components/ModelDownloadDialog.vue'

const props = defineProps<{
  prefix: ModelModulePrefix
}>()

const ui = useUiStore()
const toasts = useToastStore()

const PAGE_SIZE = 40

const items = ref<ModelItem[]>([])
const total = ref(0)
const totalPages = ref(0)
const page = ref(1)
const loading = ref(false)
const errorText = ref('')

const roots = ref<string[]>([])
const rootsLoaded = ref(false)
const folders = ref<string[]>([])
const folderNodes = ref<FolderNode[]>([])
const expandedFolders = ref<Set<string>>(new Set())

const folder = ref('')
const recursive = ref(false)
const searchDraft = ref('')
const search = ref('')
const fuzzySearch = ref(true)
const sortBy = ref('name:asc')
const favoritesOnly = ref(false)
const excludedMode = ref(false)
const selectedModelTypes = ref<string[]>([])
const selectedBaseModels = ref<string[]>([])
const tagInclude = ref<string[]>([])
const tagExclude = ref<string[]>([])
const tagLogic = ref<'any' | 'all'>('any')
const filterPanelOpen = ref(false)

const baseModels = ref<BaseModelFacet[]>([])
const topTags = ref<TagFacet[]>([])
const modelTypeFacets = ref<ModelTypeFacet[]>([])

const bulkMode = ref(false)
const selectedPaths = ref<Set<string>>(new Set())
const bulkTagsOpen = ref(false)
const bulkBaseOpen = ref(false)
const bulkBusy = ref(false)
const bulkDeleteOpen = ref(false)
const bulkDeleteBusy = ref(false)
const bulkMoveOpen = ref(false)
const bulkMoveRel = ref('')
const bulkMoveRoot = ref('')

const downloadOpen = ref(false)
const detailOpen = ref(false)
const detailIndex = ref(-1)

const enablingOther = ref(false)
const enableError = ref('')
const scanning = ref(false)

let searchTimer: ReturnType<typeof setTimeout> | null = null
let listRequestSeq = 0

const titleText = computed(() => {
  if (props.prefix === 'checkpoints') return t('checkpoints.title', {})
  if (props.prefix === 'embeddings') return t('embeddings.title', {})
  return t('other.title', {})
})

const isOtherDisabled = computed(() => props.prefix === 'other' && ui.settings.enable_other_models === false)
const showOtherNoPaths = computed(
  () => props.prefix === 'other' && !isOtherDisabled.value && rootsLoaded.value && roots.value.length === 0,
)

const currentDetailItem = computed<ModelItem | null>(() => {
  if (!detailOpen.value || detailIndex.value < 0 || detailIndex.value >= items.value.length) return null
  return items.value[detailIndex.value] || null
})

const selectedCount = computed(() => selectedPaths.value.size)
const selectedList = computed(() => Array.from(selectedPaths.value))

const activePillType = computed(() => (selectedModelTypes.value.length === 1 ? selectedModelTypes.value[0] : ''))

async function loadList(): Promise<void> {
  if (isOtherDisabled.value) {
    items.value = []
    total.value = 0
    return
  }
  const seq = ++listRequestSeq
  loading.value = true
  errorText.value = ''
  try {
    const res = await fetchModelList(
      props.prefix,
      {
        page: page.value,
        pageSize: PAGE_SIZE,
        sortBy: sortBy.value,
        folder: folder.value || undefined,
        recursive: recursive.value,
        search: search.value,
        fuzzySearch: fuzzySearch.value,
        baseModels: selectedBaseModels.value,
        modelTypes: selectedModelTypes.value,
        tagInclude: tagInclude.value,
        tagExclude: tagExclude.value,
        tagLogic: tagLogic.value,
        favoritesOnly: favoritesOnly.value,
      },
      excludedMode.value,
    )
    if (seq !== listRequestSeq) return
    items.value = res.items
    total.value = res.total
    totalPages.value = res.total_pages
  } catch (err) {
    if (seq !== listRequestSeq) return
    errorText.value = (err as Error)?.message || String(err)
  } finally {
    if (seq === listRequestSeq) loading.value = false
  }
}

async function loadMeta(): Promise<void> {
  const p = props.prefix
  const [rootsRes, treeRes, baseRes, tagsRes, typesRes, foldersRes] = await Promise.allSettled([
    fetchModelRoots(p),
    fetchUnifiedFolderTree(p),
    fetchBaseModels(p),
    fetchTopTags(p, 30),
    p === 'other' ? fetchModelTypes(p) : Promise.resolve([]),
    fetchModelFolders(p),
  ])
  if (rootsRes.status === 'fulfilled') roots.value = rootsRes.value
  rootsLoaded.value = true
  if (treeRes.status === 'fulfilled') folderNodes.value = folderDictToNodes(treeRes.value)
  if (baseRes.status === 'fulfilled') baseModels.value = baseRes.value
  if (tagsRes.status === 'fulfilled') topTags.value = tagsRes.value
  if (typesRes.status === 'fulfilled') modelTypeFacets.value = typesRes.value
  if (foldersRes.status === 'fulfilled') folders.value = foldersRes.value
}

async function refreshAll(): Promise<void> {
  await Promise.all([loadMeta(), loadList()])
}

onMounted(() => {
  void loadMeta()
  void loadList()
})

watch(
  [
    folder,
    recursive,
    search,
    fuzzySearch,
    sortBy,
    favoritesOnly,
    excludedMode,
    selectedModelTypes,
    selectedBaseModels,
    tagInclude,
    tagExclude,
    tagLogic,
    page,
  ],
  () => {
    if (detailOpen.value) detailOpen.value = false
    void loadList()
  },
)

watch(
  () => props.prefix,
  () => {
    folder.value = ''
    page.value = 1
    selectedModelTypes.value = []
    selectedBaseModels.value = []
    tagInclude.value = []
    tagExclude.value = []
    selectedPaths.value = new Set()
    detailOpen.value = false
    rootsLoaded.value = false
    void refreshAll()
  },
)

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

function onSearchUpdate(value: string): void {
  searchDraft.value = value
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    search.value = value
  }, 150)
}

function selectFolder(path: string): void {
  folder.value = folder.value === path ? '' : path
  page.value = 1
}

function setTypePill(types: string[]): void {
  selectedModelTypes.value = [...types]
  page.value = 1
}

function clearFilters(): void {
  selectedBaseModels.value = []
  tagInclude.value = []
  tagExclude.value = []
  selectedModelTypes.value = []
  favoritesOnly.value = false
  searchDraft.value = ''
  search.value = ''
}

function openDetail(index: number): void {
  detailIndex.value = index
  detailOpen.value = true
}

function stepDetail(delta: number): void {
  const len = items.value.length
  if (!len) return
  detailIndex.value = (detailIndex.value + delta + len) % len
}

function onDetailUpdated(filePath: string, patch: Record<string, unknown>): void {
  const idx = items.value.findIndex((it) => it.file_path === filePath)
  if (idx >= 0) items.value[idx] = { ...items.value[idx]!, ...patch }
}

function onDetailDeleted(filePath: string): void {
  items.value = items.value.filter((it) => it.file_path !== filePath)
  if (detailIndex.value >= items.value.length) detailIndex.value = items.value.length - 1
}

async function toggleFavoriteCard(item: ModelItem): Promise<void> {
  const next = !item.favorite
  onDetailUpdated(item.file_path, { favorite: next })
  try {
    await saveModelMetadata(item.file_path, { favorite: next }, props.prefix)
  } catch (err) {
    onDetailUpdated(item.file_path, { favorite: item.favorite })
    toasts.error((err as Error)?.message || String(err))
  }
}

async function copyCardName(item: ModelItem): Promise<void> {
  await copyText(item.file_name)
  toasts.success(mt('mfCopied'))
}

async function toggleExcludeCard(item: ModelItem): Promise<void> {
  try {
    await setModelExcludedState(props.prefix, item.file_path, !item.exclude)
    toasts.success(item.exclude ? mt('mfUnexcludedDone') : mt('mfExcludedDone'))
    await loadList()
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  }
}

function toggleBulkMode(): void {
  bulkMode.value = !bulkMode.value
  if (!bulkMode.value) selectedPaths.value = new Set()
}

function toggleSelectPath(fp: string): void {
  const next = new Set(selectedPaths.value)
  if (next.has(fp)) next.delete(fp)
  else next.add(fp)
  selectedPaths.value = next
}

function clearSelection(): void {
  selectedPaths.value = new Set()
}

async function mapWithLimit(list: string[], limit: number, fn: (fp: string) => Promise<unknown>): Promise<void> {
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (cursor < list.length) {
      const fp = list[cursor++]!
      await fn(fp)
    }
  })
  await Promise.all(workers)
}

async function applyBulkTags(payload: { mode: 'append' | 'replace'; tags: string[] }): Promise<void> {
  const paths = selectedList.value
  if (!paths.length || bulkBusy.value) return
  bulkBusy.value = true
  try {
    await mapWithLimit(paths, 4, async (fp) => {
      const existing = items.value.find((it) => it.file_path === fp)?.tags || []
      const tags = payload.mode === 'replace'
        ? payload.tags
        : Array.from(new Set([...existing, ...payload.tags]))
      await saveModelMetadata(fp, { tags }, props.prefix)
    })
    bulkTagsOpen.value = false
    toasts.success(mt('mfBulkUpdated', { count: paths.length }))
    await loadList()
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    bulkBusy.value = false
  }
}

async function applyBulkBaseModel(baseModel: string): Promise<void> {
  const paths = selectedList.value
  if (!paths.length || bulkBusy.value) return
  bulkBusy.value = true
  try {
    await mapWithLimit(paths, 4, (fp) => saveModelMetadata(fp, { base_model: baseModel }, props.prefix))
    bulkBaseOpen.value = false
    toasts.success(mt('mfBulkUpdated', { count: paths.length }))
    await loadList()
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    bulkBusy.value = false
  }
}

async function confirmBulkMove(): Promise<void> {
  const paths = selectedList.value
  const root = bulkMoveRoot.value || resolveRootForFile(paths[0] || '', roots.value)
  const targetDir = combineTargetDir(root, bulkMoveRel.value)
  if (!paths.length || !targetDir || bulkBusy.value) return
  bulkBusy.value = true
  try {
    await moveModelsToPathBulk(props.prefix, paths, targetDir)
    bulkMoveOpen.value = false
    selectedPaths.value = new Set()
    toasts.success(mt('mfBulkMoved', { count: paths.length }))
    await loadList()
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    bulkBusy.value = false
  }
}

function collectBatchIds(data: { batch_id?: string; batch_ids?: string[] }): string[] {
  const ids: string[] = []
  if (data.batch_id) ids.push(data.batch_id)
  for (const id of data.batch_ids || []) if (id && !ids.includes(id)) ids.push(id)
  return ids
}

async function confirmBulkDelete(): Promise<void> {
  const paths = selectedList.value
  if (!paths.length || bulkDeleteBusy.value) return
  bulkDeleteBusy.value = true
  try {
    const res = await bulkDeleteModelsForModule(props.prefix, paths)
    const ids = collectBatchIds(res)
    bulkDeleteOpen.value = false
    selectedPaths.value = new Set()
    await loadList()
    toasts.success(mt('mfBulkDeleted', { count: paths.length }), {
      duration: ids.length ? 20000 : 3600,
      fixedDeadline: ids.length > 0,
      ...(ids.length
        ? {
            actionLabel: mt('mfUndo'),
            onAction: async () => {
              try {
                for (const id of ids) await undoDeleteBatch(id)
                toasts.info(mt('mfUndone'))
                await loadList()
              } catch (err) {
                toasts.error((err as Error)?.message || String(err))
              }
            },
          }
        : {}),
    })
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    bulkDeleteBusy.value = false
  }
}

async function runScan(): Promise<void> {
  if (scanning.value) return
  scanning.value = true
  try {
    await scanModelLibrary(props.prefix, false)
    toasts.success(mt('mfScanDone'))
    await refreshAll()
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    scanning.value = false
  }
}

function openLibrarySettings(): void {
  ui.openSettings('library')
}

async function enableOtherModels(): Promise<void> {
  if (enablingOther.value) return
  enablingOther.value = true
  enableError.value = ''
  try {
    await saveAppSettings({ enable_other_models: true })
    ui.setSettings({ ...ui.settings, enable_other_models: true })
    await refreshAll()
  } catch (err) {
    enableError.value = (err as Error)?.message || t('other.disabled.enableFailed', {})
    toasts.error(enableError.value)
  } finally {
    enablingOther.value = false
  }
}

const otherDisabledTitle = computed(() => t('other.disabled.title', {}))
const otherDisabledDesc = computed(() => t('other.disabled.description', {}))
const otherDisabledHint = computed(() => t('other.disabled.hint', {}))
const otherNoPathsTitle = computed(() => t('other.noPaths.title', {}))
const otherNoPathsDesc = computed(() =>
  ui.settings.standalone_mode ? t('other.noPaths.descriptionStandalone', {}) : t('other.noPaths.descriptionComfyUI', {}),
)
const otherNoPathsHint = computed(() =>
  ui.settings.standalone_mode ? t('other.noPaths.hintStandalone', {}) : t('other.noPaths.hintComfyUI', {}),
)

const topTagSuggestions = computed(() => topTags.value.map((tg) => tg.tag))

function openBulkMove(): void {
  bulkMoveRel.value = ''
  bulkMoveRoot.value = resolveRootForFile(selectedList.value[0] || '', roots.value)
  bulkMoveOpen.value = true
}
</script>

<template>
  <!-- Other models: disabled-by-default onboarding card -->
  <section
    v-if="isOtherDisabled"
    class="flex h-full flex-1 items-center justify-center bg-ground p-6"
    data-testid="mf-other-disabled"
  >
    <div class="w-[min(520px,100%)] rounded-[14px] border border-line bg-surface p-6 text-center shadow-[var(--lm-shadow)]">
      <FolderTreeIcon :size="28" class="mx-auto text-accent" aria-hidden="true" />
      <h2 class="mt-3 text-[16px] font-semibold text-ink">{{ otherDisabledTitle }}</h2>
      <p class="mt-2 text-[13px] leading-relaxed text-ink-soft">{{ otherDisabledDesc }}</p>
      <p class="mt-2 text-[11.5px] text-muted">{{ otherDisabledHint }}</p>
      <p v-if="enableError" class="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger" role="alert">
        {{ enableError }}
      </p>
      <div class="mt-5 flex items-center justify-center gap-2">
        <button
          type="button"
          class="inline-flex h-9 items-center gap-2 rounded-[10px] bg-accent px-4 text-[12.5px] font-semibold text-accent-ink disabled:opacity-50"
          :disabled="enablingOther"
          data-testid="mf-enable-other"
          @click="enableOtherModels"
        >
          <LoaderCircle v-if="enablingOther" :size="14" class="animate-spin" />
          {{ t('other.disabled.enableButton', {}) }}
        </button>
        <button
          type="button"
          class="h-9 rounded-[10px] border border-line-strong px-4 text-[12.5px] font-medium text-ink hover:bg-hover"
          @click="openLibrarySettings"
        >
          {{ t('other.noPaths.openSettings', {}) }}
        </button>
      </div>
    </div>
  </section>

  <!-- Other models enabled but no roots -->
  <section
    v-else-if="showOtherNoPaths"
    class="flex h-full flex-1 items-center justify-center bg-ground p-6"
    data-testid="mf-other-no-paths"
  >
    <div class="w-[min(560px,100%)] rounded-[14px] border border-line bg-surface p-6 text-center shadow-[var(--lm-shadow)]">
      <FolderIcon :size="28" class="mx-auto text-accent" aria-hidden="true" />
      <h2 class="mt-3 text-[16px] font-semibold text-ink">{{ otherNoPathsTitle }}</h2>
      <p class="mt-2 text-[13px] leading-relaxed text-ink-soft">{{ otherNoPathsDesc }}</p>
      <p class="mt-2 text-[12px] text-muted">{{ otherNoPathsHint }}</p>
      <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          class="h-9 rounded-[10px] bg-accent px-4 text-[12.5px] font-semibold text-accent-ink"
          data-testid="mf-nopaths-open-settings"
          @click="openLibrarySettings"
        >
          {{ t('other.noPaths.openSettings', {}) }}
        </button>
        <button
          type="button"
          class="h-9 rounded-[10px] border border-line-strong px-4 text-[12.5px] font-medium text-ink hover:bg-hover"
          @click="refreshAll"
        >
          {{ t('common.actions.refresh', {}) }}
        </button>
      </div>
    </div>
  </section>

  <ModulePageShell
    v-else
    :title="titleText"
    :count-text="mt('mfModelsCount', { count: total })"
    :search-value="searchDraft"
    :search-placeholder="mt('mfSearchPlaceholder')"
    :loading="loading"
    :error-text="errorText"
    :empty="items.length === 0"
    :empty-title="mt('mfEmptyTitle')"
    :test-id="`mf-${prefix}`"
    @update:search-value="onSearchUpdate"
    @retry="loadList"
  >
    <template #actions>
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink"
        data-testid="mf-action-download"
        @click="downloadOpen = true"
      >
        <Download :size="14" /> {{ mt('mfDownload') }}
      </button>
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-3 text-[12px] font-medium transition-colors"
        :class="bulkMode ? 'border-accent-border bg-accent-soft text-accent' : 'border-line-strong bg-surface text-ink hover:bg-hover'"
        :aria-pressed="bulkMode"
        data-testid="mf-action-bulk"
        @click="toggleBulkMode"
      >
        <CheckSquare :size="14" /> {{ bulkMode ? mt('mfBulkExit') : mt('mfBulkSelect') }}
      </button>
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-50"
        :disabled="scanning"
        data-testid="mf-action-scan"
        @click="runScan"
      >
        <ScanSearch :size="14" :class="scanning ? 'animate-pulse' : ''" /> {{ mt('mfScan') }}
      </button>
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover"
        data-testid="mf-action-refresh"
        @click="refreshAll"
      >
        <RefreshCw :size="14" /> {{ t('common.actions.refresh', {}) }}
      </button>
    </template>

    <template #filters>
      <select
        v-model="sortBy"
        :aria-label="mt('mfSortLabel')"
        :title="mt('mfSortLabel')"
        class="h-9 rounded-[10px] border border-line bg-[var(--lm-input)] px-2.5 text-[12px] text-ink outline-none"
        data-testid="mf-sort-select"
      >
        <option value="name:asc">{{ mt('mfSortNameAsc') }}</option>
        <option value="name:desc">{{ mt('mfSortNameDesc') }}</option>
        <option value="date:desc">{{ mt('mfSortDateDesc') }}</option>
        <option value="date:asc">{{ mt('mfSortDateAsc') }}</option>
        <option value="size:desc">{{ mt('mfSortSizeDesc') }}</option>
        <option v-if="prefix === 'checkpoints'" value="usage:desc">{{ mt('mfSortUsageDesc') }}</option>
      </select>

      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-3 text-[12px] font-medium transition-colors"
        :class="favoritesOnly ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
        :aria-pressed="favoritesOnly"
        data-testid="mf-filter-favorites"
        @click="favoritesOnly = !favoritesOnly"
      >
        <Star :size="14" :class="favoritesOnly ? 'fill-accent' : ''" /> {{ mt('mfFavorites') }}
      </button>

      <button
        type="button"
        class="inline-flex h-9 items-center rounded-[10px] border px-3 text-[12px] font-medium transition-colors"
        :class="excludedMode ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
        :aria-pressed="excludedMode"
        data-testid="mf-filter-excluded"
        @click="excludedMode = !excludedMode"
      >
        {{ mt('mfExcluded') }}
      </button>

      <label class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line px-2.5 text-[11.5px] text-ink-soft" :title="mt('mfFuzzySearch')">
        <input v-model="fuzzySearch" type="checkbox" data-testid="mf-fuzzy-toggle" />
        {{ mt('mfFuzzySearch') }}
      </label>

      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-3 text-[12px] font-medium transition-colors"
        :class="filterPanelOpen ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
        :aria-pressed="filterPanelOpen"
        data-testid="mf-filter-panel-toggle"
        @click="filterPanelOpen = !filterPanelOpen"
      >
        <SlidersHorizontal :size="14" /> {{ mt('mfFilters') }}
      </button>
    </template>

    <template v-if="prefix !== 'embeddings'" #toolbar>
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          class="rounded-full border px-3 py-1 text-[12px] font-medium transition-colors"
          :class="!activePillType ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
          data-testid="mf-type-all"
          @click="setTypePill([])"
        >
          {{ mt('mfAll') }}
        </button>
        <template v-if="prefix === 'checkpoints'">
          <button
            type="button"
            class="rounded-full border px-3 py-1 text-[12px] font-medium transition-colors"
            :class="activePillType === 'checkpoint' ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
            data-testid="mf-type-checkpoint"
            @click="setTypePill(['checkpoint'])"
          >
            {{ t('checkpoints.modelTypes.checkpoint', {}) }}
          </button>
          <button
            type="button"
            class="rounded-full border px-3 py-1 text-[12px] font-medium transition-colors"
            :class="activePillType === 'diffusion_model' ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
            data-testid="mf-type-diffusion_model"
            @click="setTypePill(['diffusion_model'])"
          >
            {{ t('checkpoints.modelTypes.diffusion_model', {}) }}
          </button>
        </template>
        <template v-else-if="prefix === 'other'">
          <button
            v-for="ft in modelTypeFacets"
            :key="ft.type"
            type="button"
            class="rounded-full border px-3 py-1 text-[12px] font-medium transition-colors"
            :class="activePillType === ft.type ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
            :data-testid="`mf-type-${ft.type}`"
            @click="setTypePill(activePillType === ft.type ? [] : [ft.type])"
          >
            {{ subtypeLabel(ft.type, 'other') }}
          </button>
        </template>
      </div>
    </template>

    <div class="space-y-4">
      <ModelFamilyFilterPanel
        v-if="filterPanelOpen"
        :base-models="baseModels"
        :top-tags="topTags"
        :selected-base-models="selectedBaseModels"
        :tag-include="tagInclude"
        :tag-exclude="tagExclude"
        :tag-logic="tagLogic"
        @update:selected-base-models="selectedBaseModels = $event; page = 1"
        @update:tag-include="tagInclude = $event; page = 1"
        @update:tag-exclude="tagExclude = $event; page = 1"
        @update:tag-logic="tagLogic = $event"
        @clear="clearFilters"
      />

      <div class="flex items-start gap-4">
        <!-- Left folder sidebar -->
        <aside class="w-[220px] shrink-0 space-y-2 max-lg:w-[180px]" data-testid="mf-folder-sidebar">
          <button
            type="button"
            class="flex h-8 w-full items-center gap-2 rounded-lg border px-2.5 text-left text-[12px] font-medium transition-colors"
            :class="!folder ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
            data-testid="mf-all-folders"
            @click="folder = ''"
          >
            <FolderIcon :size="14" /> {{ mt('mfAllFolders') }}
          </button>
          <FolderTree
            :nodes="folderNodes"
            :selected-path="folder"
            :expanded="expandedFolders"
            :max-height="'min(52vh, 440px)'"
            node-test-id="mf-folder-node"
            expand-test-id="mf-folder-expand"
            :empty-label="mt('mfAllFolders')"
            @update:expanded="expandedFolders = $event"
            @select="selectFolder"
          />
          <label class="flex items-center gap-2 px-1 text-[11.5px] text-ink-soft">
            <input v-model="recursive" type="checkbox" data-testid="mf-recursive-toggle" />
            {{ mt('mfRecursive') }}
          </label>
        </aside>

        <!-- Card grid -->
        <div class="min-w-0 flex-1 space-y-4">
          <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5" data-testid="mf-card-grid">
            <ModelFamilyCard
              v-for="(item, idx) in items"
              :key="item.file_path"
              :item="item"
              :prefix="prefix"
              :bulk-mode="bulkMode"
              :selected="selectedPaths.has(item.file_path)"
              @open="bulkMode ? toggleSelectPath(item.file_path) : openDetail(idx)"
              @toggle-select="toggleSelectPath(item.file_path)"
              @toggle-favorite="toggleFavoriteCard(item)"
              @copy-name="copyCardName(item)"
              @toggle-exclude="toggleExcludeCard(item)"
            />
          </div>

          <div v-if="totalPages > 1" class="flex items-center justify-center gap-3 pt-2" data-testid="mf-pagination">
            <button
              type="button"
              class="h-8 rounded-lg border border-line-strong px-3 text-[12px] text-ink disabled:opacity-40"
              :disabled="page <= 1"
              @click="page = Math.max(1, page - 1)"
            >
              {{ t('common.actions.previous', {}) }}
            </button>
            <span class="text-[12px] text-muted">{{ page }} / {{ totalPages }}</span>
            <button
              type="button"
              class="h-8 rounded-lg border border-line-strong px-3 text-[12px] text-ink disabled:opacity-40"
              :disabled="page >= totalPages"
              @click="page = Math.min(totalPages, page + 1)"
            >
              {{ t('common.actions.next', {}) }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <template #emptyActions>
      <button
        type="button"
        class="h-9 rounded-[10px] bg-accent px-4 text-[12.5px] font-semibold text-accent-ink"
        data-testid="mf-empty-open-settings"
        @click="openLibrarySettings"
      >
        {{ t('other.noPaths.openSettings', {}) }}
      </button>
      <button
        type="button"
        class="h-9 rounded-[10px] border border-line-strong bg-surface px-4 text-[12.5px] font-medium text-ink hover:bg-hover"
        data-testid="mf-empty-scan"
        @click="runScan"
      >
        {{ mt('mfScan') }}
      </button>
    </template>
  </ModulePageShell>

  <!-- Bulk selection floating bar -->
  <div
    v-if="bulkMode && selectedCount > 0"
    class="fixed bottom-5 left-1/2 z-[80] flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-[14px] border border-line-strong bg-surface px-4 py-2.5 shadow-[var(--lm-shadow)]"
    data-testid="mf-bulk-bar"
  >
    <span class="text-[12.5px] font-semibold text-ink" data-testid="mf-bulk-count">
      {{ mt('mfModelsSelected', { count: selectedCount }) }}
    </span>
    <button type="button" class="h-8 rounded-lg border border-line-strong px-3 text-[12px] text-ink hover:bg-hover" data-testid="mf-bulk-tags" @click="bulkTagsOpen = true">
      {{ mt('mfBulkTags') }}
    </button>
    <button type="button" class="h-8 rounded-lg border border-line-strong px-3 text-[12px] text-ink hover:bg-hover" data-testid="mf-bulk-base" @click="bulkBaseOpen = true">
      {{ mt('mfBulkBaseModel') }}
    </button>
    <button type="button" class="h-8 rounded-lg border border-line-strong px-3 text-[12px] text-ink hover:bg-hover" data-testid="mf-bulk-move" @click="openBulkMove">
      {{ t('common.actions.move', {}) }}
    </button>
    <button type="button" class="h-8 rounded-lg bg-danger px-3 text-[12px] font-semibold text-white" data-testid="mf-bulk-delete" @click="bulkDeleteOpen = true">
      {{ t('common.actions.delete', {}) }}
    </button>
    <button type="button" class="h-8 rounded-lg px-2.5 text-[12px] text-muted hover:text-ink" data-testid="mf-bulk-clear" @click="clearSelection">
      {{ mt('mfClearSelection') }}
    </button>
  </div>

  <!-- Bulk dialogs -->
  <BulkTagsDialog
    :open="bulkTagsOpen"
    :count="selectedCount"
    :suggestions="topTagSuggestions"
    :busy="bulkBusy"
    @apply="applyBulkTags"
    @close="bulkTagsOpen = false"
  />
  <BulkBaseModelDialog
    :open="bulkBaseOpen"
    :count="selectedCount"
    :base-models="baseModels"
    :busy="bulkBusy"
    @apply="applyBulkBaseModel"
    @close="bulkBaseOpen = false"
  />
  <ModelConfirmDialog
    :open="bulkDeleteOpen"
    kind="bulk-delete"
    :count="selectedCount"
    :busy="bulkDeleteBusy"
    @confirm="confirmBulkDelete"
    @cancel="bulkDeleteOpen = false"
  />

  <Teleport to="body">
    <div v-if="bulkMoveOpen" class="fixed inset-0 z-[95] flex items-center justify-center bg-[var(--lm-overlay)] p-4" @click.self="bulkMoveOpen = false">
      <div class="w-[min(440px,100%)] rounded-[14px] border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]" data-testid="mf-bulk-move-dialog">
        <h3 class="text-[14px] font-semibold text-ink">{{ mt('mfMoveDialogTitle') }}</h3>
        <div class="mt-3 space-y-2">
          <select v-model="bulkMoveRoot" class="h-9 w-full rounded-lg border border-line bg-[var(--lm-input)] px-2 font-mono text-[11.5px] text-ink" data-testid="mf-bulk-move-root">
            <option v-for="r in roots" :key="r" :value="r">{{ r }}</option>
          </select>
          <input v-model="bulkMoveRel" type="text" :placeholder="mt('mfTargetFolder')" class="h-9 w-full rounded-lg border border-line bg-[var(--lm-input)] px-3 text-[12.5px] text-ink" data-testid="mf-bulk-move-rel">
        </div>
        <div class="mt-4 flex justify-end gap-2">
          <button type="button" class="h-9 rounded-lg border border-line-strong px-4 text-[12.5px] text-ink" @click="bulkMoveOpen = false">
            {{ t('common.actions.cancel', {}) }}
          </button>
          <button type="button" class="h-9 rounded-lg bg-accent px-4 text-[12.5px] font-semibold text-accent-ink" data-testid="mf-bulk-move-confirm" @click="confirmBulkMove">
            {{ t('common.actions.move', {}) }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <ModelFamilyDetailSheet
    :open="detailOpen"
    :item="currentDetailItem"
    :prefix="prefix"
    :roots="roots"
    :folders="folders"
    @close="detailOpen = false"
    @prev="stepDetail(-1)"
    @next="stepDetail(1)"
    @updated="onDetailUpdated"
    @deleted="onDetailDeleted"
    @refresh-list="loadList"
  />

  <ModelDownloadDialog
    :open="downloadOpen"
    :prefix="prefix"
    :roots="roots"
    @close="downloadOpen = false"
    @downloaded="loadList"
  />
</template>
