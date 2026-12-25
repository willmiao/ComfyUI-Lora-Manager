<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  Layers,
  LoaderCircle,
  RefreshCw,
  Settings2,
  Sparkles,
  Square,
  Upload,
  Zap,
} from '@lucide/vue'
import ModulePageShell from '@/components/shared/ModulePageShell.vue'
import MediaCard from '@/components/shared/MediaCard.vue'
import type { WildcardConflict, WildcardResource } from '@/api/wildcards'
import {
  activateWildcard,
  bulkActivateWildcards,
  bulkDeactivateWildcards,
  deactivateWildcard,
  fetchWildcardFolders,
  fetchWildcards,
  importWildcardFiles,
  scanWildcards,
  updateWildcardSettings,
} from '@/api/wildcards'
import { t } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import WildcardActivateDialog from './components/WildcardActivateDialog.vue'
import WildcardDetailDialog from './components/WildcardDetailDialog.vue'
import WildcardManualPanel from './components/WildcardManualPanel.vue'
import {
  errorMessageOf,
  extractWildcardFailure,
  isConflictFailure,
  wildcardDisplayTitle,
  wildcardFormatLabel,
  wildcardPreviewImage,
} from './utils'

type SearchMode = 'resource' | 'keys'
type SortMode = 'name' | 'modified' | 'keys'

interface CardBadge {
  text: string
  tone: 'accent' | 'neutral'
}

const PAGE_SIZE = 36

const ui = useUiStore()
const toast = useToastStore()

const wildcardsEnabled = computed(() => Boolean(ui.settings.enable_wildcards))
const wildcardPath = computed(() => {
  const raw = ui.settings.wildcard_path
  return typeof raw === 'string' ? raw.trim() : ''
})
const canBrowse = computed(() => wildcardsEnabled.value && Boolean(wildcardPath.value))

const items = ref<WildcardResource[]>([])
const total = ref(0)
const page = ref(1)
const totalPages = ref(1)
const loading = ref(false)
const errorText = ref('')
const folders = ref<string[]>([])

const searchInput = ref('')
const searchMode = ref<SearchMode>('resource')
const sortBy = ref<SortMode>('name')
const selectedFolder = ref('')

const enabling = ref(false)
const pathDraft = ref('')
const savingPath = ref(false)

const importing = ref(false)
const scanning = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const bulkMode = ref(false)
const bulkBusy = ref(false)
const selectedPaths = ref<string[]>([])
const busyPaths = ref<string[]>([])

const detailResource = ref<WildcardResource | null>(null)
const activateTarget = ref<WildcardResource | null>(null)
const activateInitialConflicts = ref<WildcardConflict[]>([])
const activateInitialError = ref('')
const manualOpen = ref(false)

const importDisabled = computed(() => !canBrowse.value || importing.value)
const importButtonTitle = computed(() =>
  canBrowse.value
    ? t('modulePages.wildcardsImportFiles', {})
    : t('modulePages.wildcardsImportDisabledReason', {}),
)
const searchPlaceholder = computed(() =>
  searchMode.value === 'keys'
    ? t('wildcards.search.wildcardKeys', {})
    : t('wildcards.search.resourceName', {}),
)
const pageInfoText = computed(() => {
  const params = { page: page.value, totalPages: totalPages.value }
  return t('modulePages.wildcardsPageInfo', params)
})
const selectedCountText = computed(() => {
  const count = selectedPaths.value.length
  return t('modulePages.wildcardsSelectedCount', { count })
})

let listSeq = 0

async function loadList(): Promise<void> {
  if (!canBrowse.value) return
  const seq = ++listSeq
  loading.value = true
  errorText.value = ''
  try {
    const res = await fetchWildcards({
      page: page.value,
      page_size: PAGE_SIZE,
      sort_by: sortBy.value === 'modified' ? 'date:desc' : 'name',
      search: searchInput.value.trim() || undefined,
      folder: selectedFolder.value || undefined,
      search_wildcard_keys: searchMode.value === 'keys',
    })
    if (seq !== listSeq) return
    let list = Array.isArray(res.items) ? res.items : []
    if (sortBy.value === 'keys') {
      list = [...list].sort((a, b) => (b.entry_count || 0) - (a.entry_count || 0))
    }
    items.value = list
    total.value = typeof res.total === 'number' ? res.total : list.length
    totalPages.value = Math.max(1, typeof res.total_pages === 'number' ? res.total_pages : 1)
  } catch (error) {
    if (seq !== listSeq) return
    errorText.value = errorMessageOf(error)
    items.value = []
    total.value = 0
  } finally {
    if (seq === listSeq) loading.value = false
  }
}

async function loadFolders(): Promise<void> {
  try {
    const res = await fetchWildcardFolders()
    folders.value = Array.isArray(res.folders) ? res.folders : []
  } catch {
    folders.value = []
  }
}

function applyUpdatedResource(resource: WildcardResource | undefined, fallbackPath?: string): void {
  if (!resource) return
  const targetPath = resource.file_path || fallbackPath || ''
  items.value = items.value.map((item) => (item.file_path === targetPath ? resource : item))
}

async function onEnable(): Promise<void> {
  if (enabling.value) return
  enabling.value = true
  try {
    const res = await updateWildcardSettings({ enable_wildcards: true })
    const extra = res && typeof res.settings === 'object' && res.settings !== null
      ? (res.settings as Record<string, unknown>)
      : {}
    ui.setSettings({ ...ui.settings, ...extra, enable_wildcards: true })
    page.value = 1
    await Promise.all([loadList(), loadFolders()])
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toast.error(t('wildcards.disabled.enableFailed', params))
  } finally {
    enabling.value = false
  }
}

async function onSavePath(): Promise<void> {
  const value = pathDraft.value.trim()
  if (!value || savingPath.value) return
  savingPath.value = true
  try {
    const res = await updateWildcardSettings({ wildcard_path: value })
    const extra = res && typeof res.settings === 'object' && res.settings !== null
      ? (res.settings as Record<string, unknown>)
      : {}
    ui.setSettings({ ...ui.settings, ...extra, wildcard_path: value })
    page.value = 1
    await Promise.all([loadList(), loadFolders()])
    toast.success(t('wildcards.messages.settingsSaved', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toast.error(t('modulePages.wildcardsSettingsFailed', params))
  } finally {
    savingPath.value = false
  }
}

function onOpenSettings(): void {
  ui.openSettings('library')
}

function onSearchUpdate(value: string): void {
  searchInput.value = value
  page.value = 1
  void loadList()
}

function setSearchMode(mode: SearchMode): void {
  if (searchMode.value === mode) return
  searchMode.value = mode
  page.value = 1
  void loadList()
}

function onSortChange(): void {
  page.value = 1
  void loadList()
}

function onFolderChange(): void {
  page.value = 1
  void loadList()
}

function goToPage(target: number): void {
  const next = Math.min(Math.max(1, target), totalPages.value)
  if (next === page.value) return
  page.value = next
  void loadList()
}

function setBusy(path: string, busy: boolean): void {
  busyPaths.value = busy
    ? Array.from(new Set([...busyPaths.value, path]))
    : busyPaths.value.filter((item) => item !== path)
}

async function onQuickActivate(item: WildcardResource): Promise<void> {
  if (busyPaths.value.includes(item.file_path)) return
  setBusy(item.file_path, true)
  try {
    const res = await activateWildcard(item.file_path)
    applyUpdatedResource(res.resource, item.file_path)
    if (!res.resource) {
      items.value = items.value.map((entry) =>
        entry.file_path === item.file_path ? { ...entry, active: true } : entry,
      )
    }
    toast.success(t('wildcards.messages.activated', {}))
  } catch (error) {
    const failure = extractWildcardFailure(error)
    if (isConflictFailure(failure)) {
      openActivateDialog(item, failure.conflicts, failure.message)
    } else {
      const params = { message: failure.message }
      toast.error(t('modulePages.wildcardsActivateFailed', params))
    }
  } finally {
    setBusy(item.file_path, false)
  }
}

async function onQuickDeactivate(item: WildcardResource): Promise<void> {
  if (busyPaths.value.includes(item.file_path)) return
  setBusy(item.file_path, true)
  try {
    const res = await deactivateWildcard(item.file_path)
    applyUpdatedResource(res.resource, item.file_path)
    if (!res.resource) {
      items.value = items.value.map((entry) =>
        entry.file_path === item.file_path ? { ...entry, active: false } : entry,
      )
    }
    toast.success(t('wildcards.messages.deactivated', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toast.error(t('modulePages.wildcardsDeactivateFailed', params))
  } finally {
    setBusy(item.file_path, false)
  }
}

function openDetail(item: WildcardResource): void {
  detailResource.value = item
}

function onCardOpen(item: WildcardResource): void {
  if (bulkMode.value) toggleSelect(item.file_path)
  else openDetail(item)
}

function openActivateDialog(
  item: WildcardResource,
  conflicts: WildcardConflict[] = [],
  error = '',
): void {
  activateInitialConflicts.value = conflicts
  activateInitialError.value = error
  activateTarget.value = item
}

function onActivateDialogDone(payload: { resource?: WildcardResource }): void {
  if (payload.resource) applyUpdatedResource(payload.resource, activateTarget.value?.file_path)
}

function isSelected(path: string): boolean {
  return selectedPaths.value.includes(path)
}

function toggleSelect(path: string): void {
  if (!bulkMode.value) bulkMode.value = true
  selectedPaths.value = isSelected(path)
    ? selectedPaths.value.filter((p) => p !== path)
    : [...selectedPaths.value, path]
}

function toggleBulkMode(): void {
  bulkMode.value = !bulkMode.value
  if (!bulkMode.value) selectedPaths.value = []
}

function selectAllVisible(): void {
  const visiblePaths = items.value.map((item) => item.file_path)
  const allSelected = visiblePaths.length > 0 && visiblePaths.every((p) => selectedPaths.value.includes(p))
  if (allSelected) {
    selectedPaths.value = selectedPaths.value.filter((p) => !visiblePaths.includes(p))
  } else {
    selectedPaths.value = Array.from(new Set([...selectedPaths.value, ...visiblePaths]))
  }
}

async function runBulk(activate: boolean): Promise<void> {
  const paths = [...selectedPaths.value]
  if (!paths.length || bulkBusy.value) return
  bulkBusy.value = true
  try {
    const res = activate
      ? await bulkActivateWildcards(paths)
      : await bulkDeactivateWildcards(paths)
    if (res.failure_count > 0) {
      const firstError = (res.results || []).find((r) => !r.success)?.error || ''
      const params = { succeeded: res.success_count, failed: res.failure_count, message: firstError }
      if (res.success_count > 0) toast.warning(t('wildcards.bulk.partial', params))
      else toast.error(t('wildcards.bulk.partial', params))
      selectedPaths.value = (res.results || []).filter((r) => !r.success).map((r) => r.file_path)
    } else {
      if (activate) {
        toast.success(t('wildcards.bulk.activated', { count: res.success_count }))
      } else {
        toast.success(t('wildcards.bulk.deactivated', { count: res.success_count }))
      }
      selectedPaths.value = []
    }
    await loadList()
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toast.error(t('wildcards.bulk.failed', params))
  } finally {
    bulkBusy.value = false
  }
}

function triggerImportPicker(): void {
  if (importDisabled.value) return
  fileInput.value?.click()
}

async function onImportChange(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement
  const files = input.files ? Array.from(input.files) : []
  if (!files.length || importing.value) return
  importing.value = true
  try {
    const res = await importWildcardFiles(files)
    const count = Array.isArray(res.resources) ? res.resources.length : files.length
    toast.success(t('modulePages.wildcardsImportSuccess', { count }))
    await Promise.all([loadList(), loadFolders()])
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toast.error(t('modulePages.wildcardsImportFailed', params))
  } finally {
    importing.value = false
    input.value = ''
  }
}

async function onRefreshScan(): Promise<void> {
  if (scanning.value) return
  scanning.value = true
  try {
    await scanWildcards()
    toast.success(t('modulePages.wildcardsScanDone', {}))
    await Promise.all([loadList(), loadFolders()])
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toast.error(t('modulePages.wildcardsScanFailed', params))
  } finally {
    scanning.value = false
  }
}

function cardBadges(item: WildcardResource): CardBadge[] {
  const badges: CardBadge[] = []
  if (item.active) {
    badges.push({ text: t('modulePages.wildcardsActiveBadge', {}), tone: 'accent' })
  }
  badges.push({ text: wildcardFormatLabel(item), tone: 'neutral' })
  return badges
}

function itemKeysLabel(item: WildcardResource): string {
  return t('wildcards.card.keys', { count: item.entry_count || 0 })
}

function onDetailDeleted(): void {
  detailResource.value = null
  void loadList()
}

onMounted(() => {
  if (canBrowse.value) {
    void loadList()
    void loadFolders()
  }
})
</script>

<template>
  <ModulePageShell
    test-id="wildcards-page"
    :title="t('wildcards.title', {})"
    :count-text="canBrowse ? String(total) : ''"
    :search-value="searchInput"
    :search-placeholder="searchPlaceholder"
    :loading="canBrowse && loading"
    :error-text="canBrowse ? errorText : ''"
    :empty="canBrowse && items.length === 0"
    :empty-title="t('modulePages.wildcardsEmptyList', {})"
    :show-search="canBrowse"
    @update:search-value="onSearchUpdate"
    @retry="loadList"
  >
    <template #actions>
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink"
        :class="bulkMode ? 'border-accent-border bg-accent-soft text-ink' : ''"
        data-testid="wildcards-bulk-toggle"
        @click="toggleBulkMode"
      >
        <CheckSquare :size="14" aria-hidden="true" />
        {{ bulkMode ? t('common.actions.done', {}) : t('modulePages.wildcardsBulkToggle', {}) }}
      </button>

      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink"
        data-testid="wildcards-manual-btn"
        @click="manualOpen = true"
      >
        <Layers :size="14" aria-hidden="true" />
        {{ t('modulePages.wildcardsManualPreview', {}) }}
      </button>

      <input
        ref="fileInput"
        type="file"
        multiple
        accept=".zip,.txt,.yaml,.yml,.json"
        class="hidden"
        :disabled="importDisabled"
        data-testid="wildcards-import-input"
        @change="onImportChange"
      />
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink hover:bg-accent/90 disabled:pointer-events-none disabled:opacity-45"
        :disabled="importDisabled"
        :title="importButtonTitle"
        data-testid="wildcards-import-btn"
        @click="triggerImportPicker"
      >
        <LoaderCircle v-if="importing" :size="14" class="animate-spin" aria-hidden="true" />
        <Upload v-else :size="14" aria-hidden="true" />
        {{ importing ? t('modulePages.wildcardsImporting', {}) : t('modulePages.wildcardsImportFiles', {}) }}
      </button>

      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-45"
        :disabled="scanning || !canBrowse"
        data-testid="wildcards-scan-btn"
        @click="onRefreshScan"
      >
        <RefreshCw :size="14" :class="scanning ? 'animate-spin' : ''" aria-hidden="true" />
        {{ scanning ? t('modulePages.wildcardsScanning', {}) : t('modulePages.wildcardsScan', {}) }}
      </button>

      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-45"
        :disabled="loading || !canBrowse"
        data-testid="wildcards-refresh-btn"
        @click="loadList"
      >
        <RefreshCw :size="14" :class="loading ? 'animate-spin' : ''" aria-hidden="true" />
        {{ t('common.actions.refresh', {}) }}
      </button>
    </template>

    <template #filters>
      <div class="flex h-9 items-center rounded-[10px] border border-line bg-surface p-0.5" data-testid="wildcards-search-mode-group">
        <button
          type="button"
          class="rounded-lg px-2.5 py-1 text-[12px] transition-colors"
          :class="searchMode === 'resource' ? 'bg-accent-soft font-semibold text-ink' : 'font-medium text-muted hover:text-ink'"
          data-testid="wildcards-search-mode-resource"
          @click="setSearchMode('resource')"
        >
          {{ t('wildcards.search.resourceName', {}) }}
        </button>
        <button
          type="button"
          class="rounded-lg px-2.5 py-1 text-[12px] transition-colors"
          :class="searchMode === 'keys' ? 'bg-accent-soft font-semibold text-ink' : 'font-medium text-muted hover:text-ink'"
          data-testid="wildcards-search-mode-keys"
          @click="setSearchMode('keys')"
        >
          {{ t('wildcards.search.wildcardKeys', {}) }}
        </button>
      </div>

      <select
        v-model="sortBy"
        :aria-label="t('webui.library.sortBy', {})"
        :title="t('webui.library.sortBy', {})"
        class="h-9 rounded-[10px] border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-2.5 text-[12px] font-medium text-ink outline-none focus:border-accent-border"
        data-testid="wildcards-sort-select"
        @change="onSortChange"
      >
        <option value="name">{{ t('modulePages.wildcardsSortName', {}) }}</option>
        <option value="modified">{{ t('modulePages.wildcardsSortModified', {}) }}</option>
        <option value="keys">{{ t('modulePages.wildcardsSortKeys', {}) }}</option>
      </select>

      <select
        v-model="selectedFolder"
        :aria-label="t('webui.library.allFolders', {})"
        class="h-9 max-w-[200px] rounded-[10px] border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-2.5 text-[12px] font-medium text-ink outline-none focus:border-accent-border"
        data-testid="wildcards-folder-select"
        @change="onFolderChange"
      >
        <option value="">{{ t('webui.library.allFolders', {}) }}</option>
        <option v-for="folder in folders" :key="folder" :value="folder">{{ folder }}</option>
      </select>
    </template>

    <template #emptyActions>
      <button
        v-if="searchInput || selectedFolder"
        type="button"
        class="h-9 rounded-lg border border-line-strong bg-surface px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover"
        data-testid="wildcards-reset-filters"
        @click="() => { searchInput = ''; selectedFolder = ''; page = 1; void loadList() }"
      >
        {{ t('common.actions.reset', {}) }}
      </button>
      <button
        v-else
        type="button"
        class="h-9 rounded-lg border border-line-strong bg-surface px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover"
        @click="onRefreshScan"
      >
        {{ t('modulePages.wildcardsScan', {}) }}
      </button>
    </template>

    <!-- Disabled onboarding -->
    <div
      v-if="!wildcardsEnabled"
      class="mx-auto mt-8 flex max-w-[560px] flex-col items-center rounded-2xl border border-line bg-surface px-8 py-12 text-center shadow-[var(--lm-shadow)]"
      data-testid="wildcards-disabled-card"
    >
      <span class="grid size-14 place-items-center rounded-2xl border border-accent-border bg-accent-soft text-accent">
        <Sparkles :size="26" aria-hidden="true" />
      </span>
      <h3 class="mt-4 text-[17px] font-semibold text-ink-strong">{{ t('wildcards.disabled.title', {}) }}</h3>
      <p class="mt-2 text-[13px] leading-relaxed text-ink-soft">{{ t('wildcards.disabled.description', {}) }}</p>
      <button
        type="button"
        class="mt-6 inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:bg-accent/90 disabled:opacity-50"
        :disabled="enabling"
        data-testid="wildcards-enable-btn"
        @click="onEnable"
      >
        <LoaderCircle v-if="enabling" :size="15" class="animate-spin" aria-hidden="true" />
        <Zap v-else :size="15" aria-hidden="true" />
        {{ t('wildcards.disabled.enableButton', {}) }}
      </button>
      <p class="mt-4 text-[11.5px] text-subtle" :title="t('wildcards.disabled.hint', {})">{{ t('wildcards.disabled.hint', {}) }}</p>
    </div>

    <!-- Missing library folder onboarding -->
    <div
      v-else-if="!wildcardPath"
      class="mx-auto mt-8 flex max-w-[580px] flex-col items-center rounded-2xl border border-line bg-surface px-8 py-12 text-center shadow-[var(--lm-shadow)]"
      data-testid="wildcards-no-paths-card"
    >
      <span class="grid size-14 place-items-center rounded-2xl border border-accent-border bg-accent-soft text-accent">
        <FolderOpen :size="26" aria-hidden="true" />
      </span>
      <h3 class="mt-4 text-[17px] font-semibold text-ink-strong">{{ t('wildcards.noPaths.title', {}) }}</h3>
      <p class="mt-2 text-[13px] leading-relaxed text-ink-soft">{{ t('wildcards.noPaths.description', {}) }}</p>

      <div class="mt-6 w-full text-left">
        <label for="wildcards-path-input" class="mb-1.5 block text-[11.5px] font-medium text-ink-soft">
          {{ t('modulePages.wildcardsPathLabel', {}) }}
        </label>
        <input
          id="wildcards-path-input"
          v-model="pathDraft"
          type="text"
          autocomplete="off"
          :placeholder="t('modulePages.wildcardsPathPlaceholder', {})"
          class="h-10 w-full rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-3 font-mono text-[12.5px] text-ink outline-none focus:border-accent-border"
          data-testid="wildcards-path-input"
          @keydown.enter="onSavePath"
        />
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          class="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-[12.5px] font-semibold text-accent-ink hover:bg-accent/90 disabled:opacity-45"
          :disabled="!pathDraft.trim() || savingPath"
          data-testid="wildcards-path-save"
          @click="onSavePath"
        >
          <LoaderCircle v-if="savingPath" :size="14" class="animate-spin" aria-hidden="true" />
          {{ t('modulePages.wildcardsSavePath', {}) }}
        </button>
        <button
          type="button"
          class="inline-flex h-10 items-center rounded-lg border border-line-strong bg-transparent px-4 text-[12.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink"
          data-testid="wildcards-open-settings-btn"
          @click="onOpenSettings"
        >
          {{ t('wildcards.noPaths.openSettings', {}) }}
        </button>
      </div>
    </div>

    <!-- Main browsing content -->
    <template v-else>
      <div
        v-if="bulkMode"
        class="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5"
        data-testid="wildcards-bulk-bar"
      >
        <div class="flex flex-wrap items-center gap-3">
          <button
            type="button"
            class="rounded-md border border-line-strong px-2 py-1 text-[11.5px] font-medium text-ink-soft hover:bg-hover"
            data-testid="wildcards-select-page"
            @click="selectAllVisible"
          >
            {{ t('modulePages.wildcardsSelectPage', {}) }}
          </button>
          <span class="text-[12.5px] font-medium text-ink" data-testid="wildcards-selected-count">{{ selectedCountText }}</span>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink hover:bg-accent/90 disabled:opacity-45"
            :disabled="!selectedPaths.length || bulkBusy"
            data-testid="wildcards-bulk-activate"
            @click="runBulk(true)"
          >
            <LoaderCircle v-if="bulkBusy" :size="13" class="animate-spin" aria-hidden="true" />
            {{ t('wildcards.bulk.activateAll', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-45"
            :disabled="!selectedPaths.length || bulkBusy"
            data-testid="wildcards-bulk-deactivate"
            @click="runBulk(false)"
          >
            {{ t('wildcards.bulk.deactivateAll', {}) }}
          </button>
        </div>
      </div>

      <div
        v-if="items.length"
        class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
        data-testid="wildcards-grid"
      >
        <MediaCard
          v-for="item in items"
          :key="item.file_path"
          :title="wildcardDisplayTitle(item)"
          :image-url="wildcardPreviewImage(item)"
          :alt="wildcardDisplayTitle(item)"
          :badges="cardBadges(item)"
          :selected="isSelected(item.file_path)"
          cover-class="aspect-[4/5]"
          :data-testid="'wildcard-card'"
          :data-path="item.file_path"
          @open="onCardOpen(item)"
        >
          <template #cover-fallback>
            <div class="flex h-full w-full flex-col items-center justify-center gap-2 bg-surface-2 px-3 text-center">
              <FileText :size="28" class="text-subtle" aria-hidden="true" />
              <span class="rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-soft">
                {{ wildcardFormatLabel(item) }}
              </span>
              <span class="text-[11.5px] text-muted">{{ itemKeysLabel(item) }}</span>
            </div>
          </template>

          <template #overlay>
            <button
              type="button"
              class="grid size-7 place-items-center rounded-lg bg-black/65 text-white backdrop-blur-sm hover:bg-black/80"
              :title="t('wildcards.actions.activateWithOptions', {})"
              :aria-label="t('wildcards.actions.activateWithOptions', {})"
              data-testid="wildcard-card-settings"
              @click.stop="openActivateDialog(item)"
            >
              <Settings2 :size="14" aria-hidden="true" />
            </button>
          </template>

          <template #body>
            <div class="min-w-0 px-0.5">
              <div class="truncate text-[12.5px] font-semibold leading-snug text-ink" :title="wildcardDisplayTitle(item)">
                {{ wildcardDisplayTitle(item) }}
              </div>
              <div class="mt-0.5 truncate text-[11.5px] text-subtle" :title="item.folder || ''" data-testid="wildcard-card-subtitle">
                <span data-testid="wildcard-card-keys">{{ itemKeysLabel(item) }}</span>
                <template v-if="item.folder"> · {{ item.folder }}</template>
              </div>
              <div class="mt-2 flex items-center gap-1.5" @click.stop>
                <button
                  type="button"
                  class="grid size-7 shrink-0 place-items-center rounded-md border border-line text-muted hover:bg-hover hover:text-ink"
                  :class="isSelected(item.file_path) ? 'border-accent-border bg-accent-soft text-accent' : ''"
                  :aria-pressed="isSelected(item.file_path) ? 'true' : 'false'"
                  :aria-label="item.file_name || item.file_path"
                  data-testid="wildcard-card-select"
                  :data-path="item.file_path"
                  @click.stop="toggleSelect(item.file_path)"
                >
                  <CheckSquare v-if="isSelected(item.file_path)" :size="14" />
                  <Square v-else :size="14" />
                </button>
                <button
                  v-if="!item.active"
                  type="button"
                  class="inline-flex h-7 flex-1 items-center justify-center rounded-md bg-accent px-2 text-[11.5px] font-semibold text-accent-ink hover:bg-accent/90 disabled:opacity-50"
                  :disabled="busyPaths.includes(item.file_path)"
                  data-testid="wildcard-card-activate"
                  :data-path="item.file_path"
                  @click.stop="onQuickActivate(item)"
                >
                  {{ t('wildcards.actions.activate', {}) }}
                </button>
                <button
                  v-else
                  type="button"
                  class="inline-flex h-7 flex-1 items-center justify-center rounded-md border border-line-strong bg-surface px-2 text-[11.5px] font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
                  :disabled="busyPaths.includes(item.file_path)"
                  data-testid="wildcard-card-deactivate"
                  :data-path="item.file_path"
                  @click.stop="onQuickDeactivate(item)"
                >
                  {{ t('wildcards.actions.deactivate', {}) }}
                </button>
                <button
                  type="button"
                  class="inline-flex h-7 items-center justify-center rounded-md border border-line-strong bg-surface px-2 text-[11.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink"
                  data-testid="wildcard-card-details"
                  :data-path="item.file_path"
                  @click.stop="openDetail(item)"
                >
                  {{ t('wildcards.actions.details', {}) }}
                </button>
              </div>
            </div>
          </template>
        </MediaCard>
      </div>

      <div
        v-if="total > 0"
        class="mt-6 flex items-center justify-center gap-3 border-t border-line pt-4"
        data-testid="wildcards-pagination"
      >
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink-soft hover:bg-hover disabled:opacity-40"
          :disabled="page <= 1 || loading"
          data-testid="wildcards-page-prev"
          @click="goToPage(page - 1)"
        >
          <ChevronLeft :size="14" aria-hidden="true" />
          {{ t('common.actions.previous', {}) }}
        </button>
        <span class="text-[12px] font-medium text-muted" data-testid="wildcards-page-info">{{ pageInfoText }}</span>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink-soft hover:bg-hover disabled:opacity-40"
          :disabled="page >= totalPages || loading"
          data-testid="wildcards-page-next"
          @click="goToPage(page + 1)"
        >
          {{ t('common.actions.next', {}) }}
          <ChevronRight :size="14" aria-hidden="true" />
        </button>
      </div>
    </template>
  </ModulePageShell>

  <WildcardDetailDialog
    v-if="detailResource"
    :resource="detailResource"
    @close="detailResource = null"
    @updated="(res) => { applyUpdatedResource(res, detailResource?.file_path); detailResource = res }"
    @deleted="onDetailDeleted"
  />

  <WildcardActivateDialog
    v-if="activateTarget"
    :resource="activateTarget"
    :initial-conflicts="activateInitialConflicts"
    :initial-error="activateInitialError"
    @close="activateTarget = null"
    @activated="onActivateDialogDone"
  />

  <WildcardManualPanel v-if="manualOpen" @close="manualOpen = false" />
</template>
