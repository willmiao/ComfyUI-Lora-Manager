<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Copy,
  Download,
  EyeOff,
  Folder,
  LoaderCircle,
  PanelLeft,
  RefreshCw,
  Send,
  Star,
  Trash2,
  Upload,
} from '@lucide/vue'
import { t } from '@/i18n'
import { runtime } from '@/runtime/adapter'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import { saveAppSettings } from '@/api/lora'
import {
  bulkDeleteWorkflows,
  createWorkflow,
  fetchWorkflowBaseModels,
  fetchWorkflowFolders,
  fetchWorkflowRoots,
  fetchWorkflowTopTags,
  fetchWorkflows,
  fetchWorkflowContent,
  saveWorkflowMetadata,
  scanWorkflows,
  sendWorkflowToComfy,
  unexcludeWorkflow,
} from '@/api/workflows'
import type { WorkflowDocument, WorkflowItem, WorkflowSortBy } from '@/api/workflows'
import ModulePageShell from '@/components/shared/ModulePageShell.vue'
import MediaCard from '@/components/shared/MediaCard.vue'
import WorkflowDetailDialog from './components/WorkflowDetailDialog.vue'
import WorkflowDownloadDialog from './components/WorkflowDownloadDialog.vue'
import { folderDepth, folderDisplayName, shouldBlurWorkflowPreview } from './utils'

const PAGE_SIZE = 36

const ui = useUiStore()
const toasts = useToastStore()

const pathDraft = ref('')
const pathSaving = ref(false)
const enabling = ref(false)

const search = ref('')
const sortBy = ref<WorkflowSortBy>('name:asc')
const folder = ref('')
const favoritesOnly = ref(false)
const excludedMode = ref(false)
const baseModelFilter = ref('')
const tagInclude = ref<string[]>([])
const folderSidebarOpen = ref(true)

const items = ref<WorkflowItem[]>([])
const total = ref(0)
const page = ref(1)
const totalPages = ref(1)
const loading = ref(false)
const errorText = ref('')
const scanning = ref(false)

const roots = ref<string[]>([])
const folders = ref<string[]>([])
const baseModels = ref<string[]>([])
const topTags = ref<string[]>([])

const selectedPaths = ref<Set<string>>(new Set())
const bulkDeleteOpen = ref(false)
const bulkDeleting = ref(false)

const detailOpen = ref(false)
const detailItem = ref<WorkflowItem | null>(null)
const downloadOpen = ref(false)

const importInput = ref<HTMLInputElement | null>(null)

let listRequestSeq = 0
let searchTimer: ReturnType<typeof setTimeout> | null = null
let lastBootKey = ''

const featureEnabled = computed(() => Boolean(ui.settings.enable_workflows))
const workflowPath = computed(() =>
  typeof ui.settings.workflow_path === 'string' ? ui.settings.workflow_path.trim() : '',
)
const libraryReady = computed(() => featureEnabled.value && Boolean(workflowPath.value))
const rootPath = computed(() => roots.value[0] || workflowPath.value)
const selectedCount = computed(() => selectedPaths.value.size)
const detailIndex = computed(() => {
  const current = detailItem.value
  if (!current) return -1
  return items.value.findIndex((entry) => entry.file_path === current.file_path)
})
const detailHasPrev = computed(() => detailIndex.value > 0)
const detailHasNext = computed(
  () => detailIndex.value >= 0 && detailIndex.value < items.value.length - 1,
)
const sortedFolders = computed(() => [...folders.value].sort((a, b) => a.localeCompare(b)))
const visibleTopTags = computed(() => topTags.value.slice(0, 10))
const pageInfoText = computed(() => {
  const params = { page: page.value, total: totalPages.value }
  return t('modulePages.workflowsPageInfo', params)
})

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error || 'Unknown error')
}

function currentListParams() {
  return {
    page: page.value,
    pageSize: PAGE_SIZE,
    sortBy: sortBy.value,
    search: search.value,
    folder: folder.value,
    tagInclude: tagInclude.value,
    baseModel: baseModelFilter.value ? [baseModelFilter.value] : [],
    favoritesOnly: favoritesOnly.value,
    excluded: excludedMode.value,
    recursive: true,
  }
}

async function loadList(): Promise<void> {
  if (!libraryReady.value) return
  const seq = ++listRequestSeq
  loading.value = true
  errorText.value = ''
  try {
    const res = await fetchWorkflows(currentListParams())
    if (seq !== listRequestSeq) return
    items.value = res.items
    total.value = res.total
    totalPages.value = Math.max(1, res.total_pages || Math.ceil(res.total / PAGE_SIZE))
    page.value = res.page || page.value
  } catch (error) {
    if (seq !== listRequestSeq) return
    const params = { message: errorMessage(error) }
    errorText.value = t('modulePages.workflowsLoadFailed', params)
  } finally {
    if (seq === listRequestSeq) loading.value = false
  }
}

async function loadFacets(): Promise<void> {
  if (!libraryReady.value) return
  const [rootsRes, foldersRes, baseRes, tagsRes] = await Promise.allSettled([
    fetchWorkflowRoots(),
    fetchWorkflowFolders(),
    fetchWorkflowBaseModels(),
    fetchWorkflowTopTags(),
  ])
  if (rootsRes.status === 'fulfilled') roots.value = rootsRes.value
  if (foldersRes.status === 'fulfilled') folders.value = foldersRes.value
  if (baseRes.status === 'fulfilled') baseModels.value = baseRes.value
  if (tagsRes.status === 'fulfilled') topTags.value = tagsRes.value
}

async function bootstrapLibrary(force = false): Promise<void> {
  if (!libraryReady.value) return
  const key = `${featureEnabled.value}:${workflowPath.value}`
  if (!force && lastBootKey === key) return
  lastBootKey = key
  await Promise.all([loadFacets(), loadList()])
}

function maybeBootstrap(): void {
  if (libraryReady.value) void bootstrapLibrary(false)
}

watch([featureEnabled, workflowPath], () => {
  if (!libraryReady.value) {
    lastBootKey = ''
    return
  }
  maybeBootstrap()
})

onMounted(() => {
  pathDraft.value = workflowPath.value
  maybeBootstrap()
})

onBeforeUnmount(() => {
  if (searchTimer !== null) clearTimeout(searchTimer)
})

async function enableFeature(): Promise<void> {
  if (enabling.value) return
  enabling.value = true
  try {
    await saveAppSettings({ enable_workflows: true })
    ui.setSettings({ ...ui.settings, enable_workflows: true })
  } catch {
    toasts.error(t('workflows.disabled.enableFailed', {}))
  } finally {
    enabling.value = false
  }
}

async function saveWorkflowPath(): Promise<void> {
  const path = pathDraft.value.trim()
  if (!path || pathSaving.value) return
  pathSaving.value = true
  try {
    await saveAppSettings({ workflow_path: path })
    ui.setSettings({ ...ui.settings, workflow_path: path })
    toasts.success(t('modulePages.workflowsPathSaved', {}))
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('modulePages.workflowsSaveFailed', params))
  } finally {
    pathSaving.value = false
  }
}

function onSearchUpdate(value: string): void {
  search.value = value
  if (searchTimer !== null) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    searchTimer = null
    page.value = 1
    void loadList()
  }, 200)
}

function onSortChange(): void {
  page.value = 1
  void loadList()
}

function onBaseModelChange(): void {
  page.value = 1
  void loadList()
}

function toggleFavorites(): void {
  favoritesOnly.value = !favoritesOnly.value
  page.value = 1
  void loadList()
}

function toggleExcluded(): void {
  excludedMode.value = !excludedMode.value
  folder.value = ''
  selectedPaths.value = new Set()
  page.value = 1
  void loadList()
}

function selectFolder(path: string): void {
  if (folder.value === path) return
  folder.value = path
  page.value = 1
  void loadList()
}

function toggleTag(tag: string): void {
  const next = tagInclude.value.includes(tag)
    ? tagInclude.value.filter((entry) => entry !== tag)
    : [...tagInclude.value, tag]
  tagInclude.value = next
  page.value = 1
  void loadList()
}

function clearTags(): void {
  if (!tagInclude.value.length) return
  tagInclude.value = []
  page.value = 1
  void loadList()
}

function prevPage(): void {
  if (page.value <= 1 || loading.value) return
  page.value -= 1
  void loadList()
}

function nextPage(): void {
  if (page.value >= totalPages.value || loading.value) return
  page.value += 1
  void loadList()
}

async function onScan(): Promise<void> {
  if (scanning.value) return
  scanning.value = true
  try {
    await scanWorkflows(false)
    await bootstrapLibrary(true)
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('modulePages.workflowsScanFailed', params))
  } finally {
    scanning.value = false
  }
}

function onImportClick(): void {
  if (ui.standalone) {
    toasts.info(t('modulePages.workflowsImportStandaloneHint', {}))
    return
  }
  importInput.value?.click()
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('File read failed'))
    reader.readAsText(file)
  })
}

async function onImportFiles(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length || ui.standalone) return
  let imported = 0
  let lastError = ''
  for (const file of files) {
    try {
      const text = await readFileText(file)
      const parsed = JSON.parse(text) as WorkflowDocument
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Workflow JSON must be an object')
      }
      const stem = file.name.replace(/\.json$/i, '') || 'Imported workflow'
      await createWorkflow(stem, parsed)
      imported += 1
    } catch (error) {
      lastError = errorMessage(error)
    }
  }
  if (imported > 0) {
    toasts.success(t('modulePages.workflowsImportDone', { count: imported }))
    await bootstrapLibrary(true)
  }
  if (lastError) {
    toasts.error(t('modulePages.workflowsImportInvalid', { message: lastError }))
  }
}

function cardBadges(wf: WorkflowItem): Array<{ text: string; tone?: 'accent' | 'neutral' | 'warn' | 'danger' }> {
  const badges: Array<{ text: string; tone?: 'accent' | 'neutral' | 'warn' | 'danger' }> = []
  if (wf.base_model) badges.push({ text: String(wf.base_model), tone: 'neutral' })
  badges.push({
    text: String(wf.workflow_format || 'ui').toLowerCase() === 'api' ? 'API' : 'UI',
    tone: 'accent',
  })
  return badges
}

function cardPreview(wf: WorkflowItem): string {
  return runtime.mediaUrl(wf.preview_url)
}

function cardBlurred(wf: WorkflowItem): boolean {
  return shouldBlurWorkflowPreview(wf.preview_nsfw_level, ui.settings.blur_mature_content)
}

function cardSubtitle(wf: WorkflowItem): string {
  const nodes = t('modulePages.workflowsNodesUnit', { count: Number(wf.node_count || 0) })
  return `${nodes} · ${wf.folder || t('modulePages.workflowsRootFolder', {})}`
}

function patchLocalItem(filePath: string, patch: Partial<WorkflowItem>): void {
  items.value = items.value.map((entry) =>
    entry.file_path === filePath ? { ...entry, ...patch } : entry,
  )
  if (detailItem.value && detailItem.value.file_path === filePath) {
    detailItem.value = { ...detailItem.value, ...patch }
  }
}

async function toggleCardFavorite(wf: WorkflowItem): Promise<void> {
  const next = !Boolean(wf.favorite)
  patchLocalItem(wf.file_path, { favorite: next })
  try {
    await saveWorkflowMetadata(wf.file_path, { favorite: next })
  } catch (error) {
    patchLocalItem(wf.file_path, { favorite: !next })
    const params = { message: errorMessage(error) }
    toasts.error(t('modulePages.workflowsSaveFailed', params))
  }
}

async function cardOpenInComfy(wf: WorkflowItem): Promise<void> {
  try {
    await sendWorkflowToComfy(wf.file_path)
    toasts.success(t('workflows.sendToComfy.success', {}))
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('workflows.sendToComfy.failed', params))
  }
}

async function copyWorkflowJson(filePath: string): Promise<void> {
  try {
    const workflow = await fetchWorkflowContent(filePath)
    await navigator.clipboard.writeText(JSON.stringify(workflow, null, 2))
    toasts.success(t('modulePages.workflowsCopied', {}))
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('workflows.copyWorkflow.failed', params))
  }
}

async function cardUnexclude(wf: WorkflowItem): Promise<void> {
  try {
    await unexcludeWorkflow(wf.file_path)
    items.value = items.value.filter((entry) => entry.file_path !== wf.file_path)
    total.value = Math.max(0, total.value - 1)
    toasts.success(t('modulePages.workflowsUnexcludeDone', {}))
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('modulePages.workflowsSaveFailed', params))
  }
}

function toggleSelect(filePath: string): void {
  const next = new Set(selectedPaths.value)
  if (next.has(filePath)) next.delete(filePath)
  else next.add(filePath)
  selectedPaths.value = next
}

function selectAllLoaded(): void {
  const next = new Set(selectedPaths.value)
  const allSelected = items.value.every((wf) => next.has(wf.file_path))
  for (const wf of items.value) {
    if (allSelected) next.delete(wf.file_path)
    else next.add(wf.file_path)
  }
  selectedPaths.value = next
}

async function confirmBulkDelete(): Promise<void> {
  if (bulkDeleting.value || selectedCount.value === 0) return
  bulkDeleting.value = true
  try {
    const paths = Array.from(selectedPaths.value)
    await bulkDeleteWorkflows(paths)
    bulkDeleteOpen.value = false
    selectedPaths.value = new Set()
    toasts.success(t('modulePages.workflowsDeleteDone', {}))
    await loadList()
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('workflows.modals.delete.failed', params))
  } finally {
    bulkDeleting.value = false
  }
}

function openDetail(wf: WorkflowItem): void {
  detailItem.value = { ...wf }
  detailOpen.value = true
}

function onDetailNavigate(delta: number): void {
  const nextIndex = detailIndex.value + delta
  if (nextIndex < 0 || nextIndex >= items.value.length) return
  detailItem.value = { ...items.value[nextIndex]! }
}

function onDetailItemUpdated(filePath: string, patch: Record<string, unknown>): void {
  patchLocalItem(filePath, patch as Partial<WorkflowItem>)
}

async function onDetailRemoved(filePath: string): Promise<void> {
  const nextSelected = new Set(selectedPaths.value)
  nextSelected.delete(filePath)
  selectedPaths.value = nextSelected
  detailOpen.value = false
  detailItem.value = null
  await loadList()
  if (!items.value.length && page.value > 1) {
    page.value -= 1
    await loadList()
  }
}
</script>

<template>
  <ModulePageShell
    :title="t('workflows.title', {})"
    :count-text="libraryReady ? t('modulePages.workflowsTotalCount', { count: total }) : ''"
    :search-value="search"
    :search-placeholder="t('webui.search.placeholder', {})"
    :loading="libraryReady && loading"
    :error-text="libraryReady ? errorText : ''"
    :empty="libraryReady && !loading && !errorText && items.length === 0"
    :empty-title="excludedMode ? t('modulePages.workflowsEmptyExcluded', {}) : t('modulePages.workflowsEmpty', {})"
    :show-search="libraryReady"
    test-id="workflows-view"
    @update:search-value="onSearchUpdate"
    @retry="loadList"
  >
    <template #actions>
      <template v-if="libraryReady">
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
          :title="t('modulePages.workflowsImportHint', {})"
          data-testid="workflows-import-btn"
          @click="onImportClick"
        >
          <Upload :size="14" />
          {{ t('modulePages.workflowsImportJson', {}) }}
        </button>
        <input
          ref="importInput"
          type="file"
          accept=".json,application/json"
          multiple
          class="hidden"
          data-testid="workflows-import-input"
          @change="onImportFiles"
        >
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
          data-testid="workflows-download-btn"
          @click="downloadOpen = true"
        >
          <Download :size="14" />
          {{ t('modals.download.download', {}) }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-50"
          :disabled="scanning"
          data-testid="workflows-scan-btn"
          @click="onScan"
        >
          <RefreshCw :size="14" :class="scanning ? 'animate-spin' : ''" />
          {{ scanning ? t('modulePages.workflowsScanning', {}) : t('modulePages.workflowsScan', {}) }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
          data-testid="workflows-refresh-btn"
          @click="bootstrapLibrary(true)"
        >
          {{ t('common.actions.refresh', {}) }}
        </button>
      </template>
    </template>

    <template #filters>
      <template v-if="libraryReady">
        <button
          type="button"
          class="grid size-9 place-items-center rounded-lg border text-ink-soft hover:bg-hover"
          :class="folderSidebarOpen ? 'border-line bg-surface text-ink' : 'border-line bg-surface'"
          :title="t('modulePages.workflowsCollapseFolders', {})"
          :aria-label="t('modulePages.workflowsCollapseFolders', {})"
          data-testid="workflows-folder-toggle"
          @click="folderSidebarOpen = !folderSidebarOpen"
        >
          <PanelLeft :size="15" />
        </button>
        <select
          v-model="sortBy"
          class="h-9 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none"
          :aria-label="t('webui.library.sortBy', {})"
          data-testid="workflows-sort"
          @change="onSortChange"
        >
          <option value="name:asc">{{ t('modulePages.workflowsSortNameAsc', {}) }}</option>
          <option value="name:desc">{{ t('modulePages.workflowsSortNameDesc', {}) }}</option>
          <option value="date:desc">{{ t('modulePages.workflowsSortDateDesc', {}) }}</option>
          <option value="date:asc">{{ t('modulePages.workflowsSortDateAsc', {}) }}</option>
          <option value="size:desc">{{ t('modulePages.workflowsSortSizeDesc', {}) }}</option>
          <option value="published:desc">{{ t('modulePages.workflowsSortPublished', {}) }}</option>
        </select>
        <select
          v-model="baseModelFilter"
          class="h-9 max-w-[190px] rounded-lg border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none"
          :aria-label="t('header.filter.baseModel', {})"
          data-testid="workflows-base-model-select"
          @change="onBaseModelChange"
        >
          <option value="">{{ t('modulePages.workflowsAllBaseModels', {}) }}</option>
          <option v-for="model in baseModels" :key="model" :value="model">{{ model }}</option>
        </select>
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] font-medium transition-colors"
          :class="favoritesOnly ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:bg-hover'"
          :aria-pressed="favoritesOnly ? 'true' : 'false'"
          data-testid="workflows-favorites-btn"
          @click="toggleFavorites"
        >
          <Star :size="14" :fill="favoritesOnly ? 'currentColor' : 'none'" />
          {{ t('loras.controls.favorites.action', {}) }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] font-medium transition-colors"
          :class="excludedMode ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:bg-hover'"
          :aria-pressed="excludedMode ? 'true' : 'false'"
          data-testid="workflows-excluded-btn"
          @click="toggleExcluded"
        >
          <EyeOff :size="14" />
          {{ t('modulePages.workflowsExcluded', {}) }}
        </button>
        <button
          v-if="selectedCount > 0"
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-3 text-[12.5px] font-medium text-danger hover:bg-danger/20"
          data-testid="workflows-bulk-delete-btn"
          @click="bulkDeleteOpen = true"
        >
          <Trash2 :size="14" />
          {{ t('modulePages.workflowsBulkDelete', { count: selectedCount }) }}
        </button>
      </template>
    </template>

    <template #toolbar>
      <div v-if="libraryReady && visibleTopTags.length" class="flex flex-wrap items-center gap-1.5">
        <button
          v-for="tag in visibleTopTags"
          :key="tag"
          type="button"
          class="rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition-colors"
          :class="tagInclude.includes(tag) ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-ink-soft hover:bg-hover'"
          :aria-pressed="tagInclude.includes(tag) ? 'true' : 'false'"
          data-testid="workflow-top-tag"
          :data-tag="tag"
          @click="toggleTag(tag)"
        >
          {{ tag }}
        </button>
        <button
          v-if="tagInclude.length"
          type="button"
          class="rounded-full px-2 py-0.5 text-[11.5px] font-medium text-accent hover:underline"
          data-testid="workflows-clear-tags"
          @click="clearTags"
        >
          {{ t('common.actions.reset', {}) }}
        </button>
      </div>
    </template>

    <!-- Disabled guide card -->
    <div
      v-if="!featureEnabled"
      class="mx-auto mt-8 max-w-[540px] rounded-2xl border border-line bg-surface p-7 text-center shadow-[var(--lm-shadow)]"
      data-testid="workflows-disabled-card"
    >
      <h3 class="text-[17px] font-semibold text-ink">{{ t('workflows.disabled.title', {}) }}</h3>
      <p class="mt-2.5 text-[13px] leading-relaxed text-ink-soft">{{ t('workflows.disabled.description', {}) }}</p>
      <button
        type="button"
        class="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-accent px-5 text-[13px] font-semibold text-accent-ink disabled:opacity-50"
        :disabled="enabling"
        data-testid="workflows-enable-btn"
        @click="enableFeature"
      >
        {{ t('workflows.disabled.enableButton', {}) }}
      </button>
    </div>

    <!-- Enabled but missing workflow_path -->
    <div
      v-else-if="!workflowPath"
      class="mx-auto mt-8 max-w-[560px] rounded-2xl border border-line bg-surface p-7 shadow-[var(--lm-shadow)]"
      data-testid="workflows-no-path-card"
    >
      <h3 class="text-center text-[17px] font-semibold text-ink">{{ t('workflows.noPaths.title', {}) }}</h3>
      <p class="mt-2.5 text-center text-[13px] leading-relaxed text-ink-soft">{{ t('workflows.noPaths.description', {}) }}</p>
      <label class="mt-5 mb-1.5 block text-[12px] font-medium text-ink-soft">{{ t('settings.folderSettings.workflowFolder', {}) }}</label>
      <input
        v-model="pathDraft"
        type="text"
        class="h-10 w-full rounded-lg border border-line bg-ground px-3 text-[13px] text-ink outline-none focus:border-accent-border"
        :placeholder="t('modulePages.workflowsPathPlaceholder', {})"
        data-testid="workflow-path-input"
        @keydown.enter.prevent="saveWorkflowPath"
      >
      <div class="mt-4 flex items-center justify-between gap-2">
        <button
          type="button"
          class="h-9 rounded-lg border border-line-strong px-3 text-[12.5px] font-medium text-ink-soft hover:bg-hover"
          data-testid="workflow-open-settings-btn"
          @click="ui.openSettings('library', 'workflow_path')"
        >
          {{ t('workflows.noPaths.openSettings', {}) }}
        </button>
        <button
          type="button"
          class="h-9 rounded-lg bg-accent px-4 text-[12.5px] font-semibold text-accent-ink disabled:opacity-50"
          :disabled="!pathDraft.trim() || pathSaving"
          data-testid="workflow-path-save-btn"
          @click="saveWorkflowPath"
        >
          {{ t('common.actions.save', {}) }}
        </button>
      </div>
    </div>

    <!-- Normal library view -->
    <div v-else class="flex items-start gap-4" data-testid="workflows-library">
      <aside
        v-show="folderSidebarOpen"
        class="sticky top-0 max-h-[calc(100vh-230px)] w-[210px] shrink-0 overflow-y-auto rounded-xl border border-line bg-surface p-2"
        data-testid="workflows-folder-sidebar"
      >
        <div class="mb-1.5 flex items-center gap-1.5 px-2 py-1 text-[11.5px] font-semibold text-subtle">
          <Folder :size="13" />
          {{ t('sidebar.foldersTitle', {}) }}
        </div>
        <button
          type="button"
          class="mb-0.5 flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors"
          :class="folder === '' ? 'bg-accent-soft text-accent' : 'text-ink-soft hover:bg-hover'"
          data-testid="folder-all"
          @click="selectFolder('')"
        >
          {{ t('modulePages.workflowsAllFolders', {}) }}
        </button>
        <button
          v-for="entry in sortedFolders"
          :key="entry"
          type="button"
          class="flex w-full items-center truncate rounded-lg py-1.5 pr-2.5 text-left text-[12px] transition-colors"
          :class="folder === entry ? 'bg-accent-soft font-semibold text-accent' : 'text-ink-soft hover:bg-hover'"
          :style="{ paddingLeft: `${10 + folderDepth(entry) * 12}px` }"
          :title="entry"
          data-testid="folder-item"
          :data-folder="entry"
          @click="selectFolder(entry)"
        >
          <span class="truncate">{{ folderDisplayName(entry) }}</span>
        </button>
      </aside>

      <div class="min-w-0 flex-1">
        <div class="mb-3 flex items-center justify-end gap-2">
          <button
            type="button"
            class="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink-soft hover:bg-hover"
            data-testid="workflows-select-all"
            @click="selectAllLoaded"
          >
            {{ t('loras.controls.selectAll.action', {}) }}
          </button>
        </div>

        <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6" data-testid="workflows-grid">
          <MediaCard
            v-for="wf in items"
            :key="wf.file_path"
            :title="wf.model_name || wf.file_name"
            :image-url="cardPreview(wf)"
            :alt="wf.model_name || wf.file_name"
            cover-class="aspect-[4/3]"
            :blurred="cardBlurred(wf)"
            :badges="cardBadges(wf)"
            :tags="wf.tags || []"
            :selected="selectedPaths.has(wf.file_path)"
            @open="openDetail(wf)"
          >
            <template #body>
              <div class="min-w-0 px-0.5">
                <div class="truncate text-[12.5px] font-semibold leading-snug text-ink" :title="wf.model_name || wf.file_name">
                  {{ wf.model_name || wf.file_name }}
                </div>
                <div class="mt-0.5 truncate text-[11.5px] text-subtle" :title="wf.folder || ''">
                  {{ cardSubtitle(wf) }}
                </div>
                <div class="mt-1.5 flex items-center justify-between gap-1" @click.stop>
                  <div class="flex items-center gap-1">
                    <input
                      type="checkbox"
                      class="size-3.5 shrink-0 cursor-pointer accent-[var(--lm-accent)]"
                      :checked="selectedPaths.has(wf.file_path)"
                      :aria-label="t('webui.card.select', {})"
                      data-testid="card-select"
                      @click.stop
                      @change="toggleSelect(wf.file_path)"
                    >
                    <button
                      type="button"
                      class="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink"
                      :class="wf.favorite ? 'text-amber' : 'text-muted'"
                      :title="wf.favorite ? t('modelCard.actions.removeFromFavorites', {}) : t('modelCard.actions.addToFavorites', {})"
                      :aria-label="t('modelCard.actions.addToFavorites', {})"
                      data-testid="card-favorite"
                      @click.stop="toggleCardFavorite(wf)"
                    >
                      <Star :size="14" :fill="wf.favorite ? 'currentColor' : 'none'" />
                    </button>
                    <button
                      v-if="!ui.standalone"
                      type="button"
                      class="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink"
                      :title="t('modelCard.actions.openInComfyUI', {})"
                      :aria-label="t('modelCard.actions.openInComfyUI', {})"
                      data-testid="card-open-comfy"
                      @click.stop="cardOpenInComfy(wf)"
                    >
                      <Send :size="14" />
                    </button>
                    <button
                      type="button"
                      class="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink"
                      :title="t('modelCard.actions.copyWorkflowToClipboard', {})"
                      :aria-label="t('modelCard.actions.copyWorkflowToClipboard', {})"
                      data-testid="card-copy"
                      @click.stop="copyWorkflowJson(wf.file_path)"
                    >
                      <Copy :size="14" />
                    </button>
                  </div>
                  <button
                    v-if="excludedMode"
                    type="button"
                    class="rounded-md border border-line-strong px-2 py-1 text-[11px] font-medium text-ink hover:bg-hover"
                    data-testid="card-unexclude"
                    @click.stop="cardUnexclude(wf)"
                  >
                    {{ t('modulePages.workflowsUnexclude', {}) }}
                  </button>
                </div>
              </div>
            </template>
          </MediaCard>
        </div>

        <div v-if="total > 0 || page > 1" class="mt-6 flex items-center justify-between gap-3 border-t border-line pt-3" data-testid="workflows-pagination">
          <button
            type="button"
            class="inline-flex h-9 items-center rounded-lg border border-line-strong bg-surface px-3.5 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-40"
            :disabled="page <= 1 || loading"
            data-testid="workflows-prev"
            @click="prevPage"
          >
            {{ t('common.actions.previous', {}) }}
          </button>
          <span class="text-[12px] font-medium text-muted" data-testid="workflows-page-info">
            {{ pageInfoText }}
          </span>
          <button
            type="button"
            class="inline-flex h-9 items-center rounded-lg border border-line-strong bg-surface px-3.5 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-40"
            :disabled="page >= totalPages || loading"
            data-testid="workflows-next"
            @click="nextPage"
          >
            {{ t('common.actions.next', {}) }}
          </button>
        </div>
      </div>
    </div>
  </ModulePageShell>

  <WorkflowDetailDialog
    :open="detailOpen"
    :item="detailItem"
    :root-path="rootPath"
    :has-prev="detailHasPrev"
    :has-next="detailHasNext"
    :excluded-view="excludedMode"
    @close="detailOpen = false"
    @navigate="onDetailNavigate"
    @item-updated="onDetailItemUpdated"
    @removed="onDetailRemoved"
    @refresh-list="loadList"
  />

  <WorkflowDownloadDialog
    :open="downloadOpen"
    :workflow-path="rootPath"
    :default-folder="folder"
    @close="downloadOpen = false"
    @downloaded="bootstrapLibrary(true)"
  />

  <Teleport to="body">
    <div
      v-if="bulkDeleteOpen"
      class="fixed inset-0 z-[97] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      data-testid="bulk-delete-overlay"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        class="w-[min(440px,100%)] rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]"
        data-testid="bulk-delete-dialog"
      >
        <h3 class="text-[15px] font-semibold text-ink">{{ t('modulePages.workflowsBulkDeleteTitle', {}) }}</h3>
        <p class="mt-2 text-[13px] leading-relaxed text-ink-soft">
          {{ t('modulePages.workflowsBulkDeleteMessage', { count: selectedCount }) }}
        </p>
        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            class="h-9 rounded-lg border border-line-strong px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover"
            data-testid="bulk-delete-cancel"
            @click="bulkDeleteOpen = false"
          >
            {{ t('common.actions.cancel', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-danger px-3.5 text-[12.5px] font-semibold text-white disabled:opacity-50"
            :disabled="bulkDeleting"
            data-testid="bulk-delete-confirm"
            @click="confirmBulkDelete"
          >
            <LoaderCircle v-if="bulkDeleting" :size="14" class="animate-spin" />
            {{ t('common.actions.delete', {}) }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
