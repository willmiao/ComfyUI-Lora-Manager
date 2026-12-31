<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useQueryClient } from '@tanstack/vue-query'
import { ArrowLeft, Check, Image as ImageIcon, Trash2, X } from '@lucide/vue'
import { collectBatchIds, undoDeleteBatch, type DuplicateGroup } from '@/api/lora'
import { createModelApi } from '@/api/modelApi'
import type { LoraModel } from '@/api/types'
import {
  KEEP_ALL,
  buildInitialKeepMap,
  computeCleanupSummary,
  formatReclaimBytes,
  markedPathsForGroup,
  readIgnoredDuplicateHashes,
  setGroupKeepSelection,
  sortDuplicateGroups,
  toggleIgnoredHash,
  writeIgnoredDuplicateHashes,
  type GroupSortMode,
  type KeepMap,
  type KeepStrategy,
} from '@/features/duplicates/duplicatesModel'
import { readLibraryFilters } from '@/features/library/libraryQuery'
import { EMPTY_WILDCARD_MARKER } from '@/features/library/filterState'
import { formatDate, formatFileSize } from '@/lib/format'
import { FALLBACK_PREVIEW_PATH } from '@/lib/media'
import { runtime } from '@/runtime/adapter'
import { useToastStore } from '@/stores/toasts'
import { t } from '@/i18n'
import ModelPreviewFallback from '@/components/ModelPreviewFallback.vue'

const props = withDefaults(
  defineProps<{
    activeFolder?: string
    apiPrefix?: string
  }>(),
  {
    activeFolder: '',
    apiPrefix: 'loras',
  },
)

const emit = defineEmits<{
  close: []
  'models-changed': []
}>()

const toast = useToastStore()
const modelApi = createModelApi(props.apiPrefix)
const queryClient = useQueryClient()
const route = useRoute()

const initialFilters = readLibraryFilters(route?.query ?? {})
const hasInitialFacetFilters = Boolean(
  initialFilters.baseModels.length ||
    initialFilters.modelTypes.length ||
    initialFilters.tagInclude.length ||
    initialFilters.tagExclude.length ||
    initialFilters.favoritesOnly,
)
const scopeMode = ref<'all' | 'folder' | 'filtered'>(hasInitialFacetFilters ? 'filtered' : 'all')
const groups = ref<DuplicateGroup[]>([])
const loading = ref(false)
const errorMsg = ref('')
const verifyBusy = ref(false)
const strategy = ref<KeepStrategy>('first')
const groupSort = ref<GroupSortMode>('reclaim_desc')
const showIgnored = ref(false)
const keepMap = ref<KeepMap>({})
const ignoredHashes = ref<string[]>(readIgnoredDuplicateHashes())
const failedPreviews = ref<Set<string>>(new Set())
/** Paths unmarked after a partial staged delete so only failed items stay selected. */
const unmarkedOverrides = ref<Set<string>>(new Set())

const cleanupBusy = ref(false)
const confirmOpen = ref(false)
const confirmError = ref('')
const dialogRef = ref<HTMLElement | null>(null)

watch(
  ignoredHashes,
  (list) => {
    writeIgnoredDuplicateHashes(list)
  },
  { deep: true },
)

let loadGroupsSeq = 0

async function loadGroups(options: { preserveKeep?: boolean } = {}): Promise<void> {
  const seq = ++loadGroupsSeq
  loading.value = true
  errorMsg.value = ''
  try {
    let opts: Parameters<typeof modelApi.findDuplicates>[0]
    if (scopeMode.value === 'filtered') {
      const filters = readLibraryFilters(route?.query ?? {})
      opts = {
        baseModels: filters.baseModels.filter((b) => b !== EMPTY_WILDCARD_MARKER),
        modelTypes: filters.modelTypes,
        tagInclude: filters.tagInclude,
        tagExclude: filters.tagExclude,
        favoritesOnly: filters.favoritesOnly || undefined,
        folder: filters.folder || undefined,
      }
    } else {
      const folder = scopeMode.value === 'folder' && props.activeFolder ? props.activeFolder : undefined
      opts = { folder }
    }
    const res = await modelApi.findDuplicates(opts)
    if (seq !== loadGroupsSeq) return
    const nextGroups = Array.isArray(res.groups) ? res.groups : []
    groups.value = nextGroups
    if (options.preserveKeep) {
      const nextKeep = buildInitialKeepMap(nextGroups, strategy.value)
      for (const group of nextGroups) {
        const prev = keepMap.value[group.hash]
        if (!prev) continue
        const paths = group.models.map((m) => m.file_path)
        if (prev === KEEP_ALL || paths.includes(prev)) {
          nextKeep[group.hash] = prev
        }
      }
      keepMap.value = nextKeep
    } else {
      unmarkedOverrides.value = new Set()
      keepMap.value = buildInitialKeepMap(nextGroups, strategy.value)
    }
  } catch (e) {
    if (seq !== loadGroupsSeq) return
    errorMsg.value = (e as Error)?.message || t('webui.duplicates.loadFailed', {})
  } finally {
    if (seq === loadGroupsSeq) loading.value = false
  }
}

watch(
  () => [props.activeFolder, scopeMode.value, route?.query] as const,
  () => {
    if (scopeMode.value === 'folder' && !props.activeFolder) {
      scopeMode.value = 'all'
      return
    }
    void loadGroups({ preserveKeep: false })
  },
  { immediate: true, deep: true },
)

function applyStrategy(event?: Event): void {
  const nextValue = (event?.target as HTMLSelectElement | null)?.value as KeepStrategy | undefined
  if (nextValue) strategy.value = nextValue
  unmarkedOverrides.value = new Set()
  keepMap.value = buildInitialKeepMap(groups.value, strategy.value)
}

const summary = computed(() => {
  const base = computeCleanupSummary(groups.value, keepMap.value, ignoredHashes.value)
  const overrides = unmarkedOverrides.value
  if (!overrides.size) return base
  const markedPaths = base.markedPaths.filter((p) => !overrides.has(p))
  const markedSet = new Set(markedPaths)
  let markedBytes = 0
  for (const g of groups.value) {
    if (ignoredHashes.value.includes(g.hash)) continue
    for (const m of g.models) {
      if (markedSet.has(m.file_path)) markedBytes += Number(m.file_size || 0)
    }
  }
  return { ...base, markedPaths, markedCount: markedPaths.length, markedBytes }
})
const cleanupSummary = summary

const nonIgnoredGroups = computed(() =>
  groups.value.filter((g) => !ignoredHashes.value.includes(g.hash)),
)

/** Non-ignored visible groups (kept under `visibleGroups` name per workspace contract). */
const visibleGroups = nonIgnoredGroups

const displayedGroups = computed(() => {
  const list = showIgnored.value ? groups.value : nonIgnoredGroups.value
  return sortDuplicateGroups(list, groupSort.value, keepMap.value)
})

const ignoredInCurrentCount = computed(
  () => groups.value.filter((g) => ignoredHashes.value.includes(g.hash)).length,
)

const allVisiblePaths = computed(() => {
  const paths: string[] = []
  const seen = new Set<string>()
  for (const g of visibleGroups.value) {
    for (const m of g.models) {
      if (m.file_path && !seen.has(m.file_path)) {
        seen.add(m.file_path)
        paths.push(m.file_path)
      }
    }
  }
  return paths
})

function markedPathsInGroup(group: DuplicateGroup): string[] {
  const overrides = unmarkedOverrides.value
  return markedPathsForGroup(group, keepMap.value).filter((p) => !overrides.has(p))
}

function isMarkedForDelete(group: DuplicateGroup, filePath: string): boolean {
  return markedPathsInGroup(group).includes(filePath)
}

/** Effective kept file for a group; never labels index 0 when keep selection moved elsewhere. */
function isKeptCandidate(group: DuplicateGroup, model: LoraModel): boolean {
  const sel = keepMap.value[group.hash]
  if (!sel || sel === KEEP_ALL) return false
  const paths = group.models.map((m) => m.file_path)
  const validKeep = paths.includes(sel) ? sel : paths[0]
  return model.file_path === validKeep
}

function candidateMetaLine(model: LoraModel): string {
  const parts: string[] = []
  if (model.base_model) parts.push(String(model.base_model))
  const rawMod = Number(model.modified || 0)
  // `modified` is unix seconds (guard against millisecond sources just in case).
  const seconds = rawMod > 1e12 ? Math.floor(rawMod / 1000) : rawMod
  const dateLabel = formatDate(seconds)
  if (dateLabel) parts.push(dateLabel)
  return parts.join(' · ')
}

/**
 * Split a path into a stable location label (drive or network share) and a
 * compact parent-directory tail. Keeping the location label outside the
 * truncated part lets duplicate cards distinguish copies on different drives.
 */
function splitDuplicatePath(filePath: string): { root: string; directory: string } {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  parts.pop() // file name is rendered separately

  let root = ''
  let directoryParts = parts
  if (/^[A-Za-z]:$/.test(parts[0] || '')) {
    root = parts[0]!
    directoryParts = parts.slice(1)
  } else if (normalized.startsWith('//') && parts.length >= 2) {
    root = `//${parts[0]}/${parts[1]}`
    directoryParts = parts.slice(2)
  } else if (normalized.startsWith('/')) {
    root = '/'
    directoryParts = parts
  }

  const directory = directoryParts.length > 3
    ? `…/${directoryParts.slice(-3).join('/')}`
    : directoryParts.join('/')
  return { root, directory }
}

function pathRoot(filePath: string): string {
  return splitDuplicatePath(filePath).root
}

function shortPathDirectory(filePath: string): string {
  return splitDuplicatePath(filePath).directory
}

/** Real filename with extension (backend `file_name` may omit `.safetensors`). */
function displayFileName(m: LoraModel): string {
  const base = String(m.file_path || '').replace(/\\/g, '/').split('/').filter(Boolean).pop()
  return base || m.file_name || m.model_name || ''
}

function groupMarkedSize(group: DuplicateGroup): number {
  const marked = new Set(markedPathsInGroup(group))
  return group.models.reduce(
    (acc, m) => acc + (marked.has(m.file_path) ? Number(m.file_size || 0) : 0),
    0,
  )
}

function selectKeep(hash: string, filePath: string): void {
  unmarkedOverrides.value = new Set()
  keepMap.value = setGroupKeepSelection(keepMap.value, hash, filePath)
}

function isKeepAll(group: DuplicateGroup): boolean {
  return keepMap.value[group.hash] === KEEP_ALL
}

function toggleKeepAllForGroup(group: DuplicateGroup): void {
  unmarkedOverrides.value = new Set()
  if (isKeepAll(group)) {
    const fallback = buildInitialKeepMap([group], strategy.value)[group.hash] || group.models[0]?.file_path || ''
    keepMap.value = setGroupKeepSelection(keepMap.value, group.hash, fallback)
  } else {
    keepMap.value = setGroupKeepSelection(keepMap.value, group.hash, KEEP_ALL)
  }
}

function toggleIgnore(hash: string): void {
  ignoredHashes.value = toggleIgnoredHash(ignoredHashes.value, hash)
  writeIgnoredDuplicateHashes(ignoredHashes.value)
}

function previewSrcOf(m: LoraModel): string {
  if (failedPreviews.value.has(m.file_path)) return FALLBACK_PREVIEW_PATH
  return m.preview_url ? runtime.mediaUrl(m.preview_url) : FALLBACK_PREVIEW_PATH
}

function isPreviewFallback(m: LoraModel): boolean {
  return !m.preview_url || failedPreviews.value.has(m.file_path)
}

const modelByPath = computed(() => {
  const map = new Map<string, LoraModel>()
  for (const g of groups.value) {
    for (const m of g.models) map.set(m.file_path, m)
  }
  return map
})

const manifestItems = computed(() =>
  cleanupSummary.value.markedPaths.map((p) => {
    const m = modelByPath.value.get(p)
    return {
      path: p,
      model: m || null,
      fileName: m ? displayFileName(m) : p.split('/').pop() || p,
      sizeLabel: formatFileSize(m ? Number(m.file_size || 0) : 0),
      thumbUrl: m?.preview_url && !failedPreviews.value.has(p) ? runtime.mediaUrl(m.preview_url) : '',
    }
  }),
)

function onImgError(m: LoraModel): void {
  if (failedPreviews.value.has(m.file_path)) return
  const next = new Set(failedPreviews.value)
  next.add(m.file_path)
  failedPreviews.value = next
}

async function onVerify(): Promise<void> {
  // The backend compares every path in a request against file_paths[0]'s hash,
  // so verification must run per duplicate group (never across groups).
  const groupPathsList = visibleGroups.value
    .map((g) => Array.from(new Set(g.models.map((m) => m.file_path).filter(Boolean))))
    .filter((paths) => paths.length > 0)
  if (verifyBusy.value || !groupPathsList.length) return
  verifyBusy.value = true
  try {
    const mismatched = new Set<string>()
    const newHashMap: Record<string, string> = {}
    let failedGroups = 0
    let allVerified = true

    for (const groupPaths of groupPathsList) {
      try {
        const res = await modelApi.verifyDuplicates(groupPaths)
        if (res.verified_as_duplicates === false) allVerified = false
        for (const p of res.mismatched_files || []) mismatched.add(p)
        if (res.new_hash_map) Object.assign(newHashMap, res.new_hash_map)
      } catch {
        failedGroups++
        allVerified = false
      }
    }
    if (mismatched.size > 0) {
      await loadGroups({ preserveKeep: true })
      toast.warning(
        t('webui.duplicates.verifyMismatch', { count: mismatched.size }),
      )
    } else if (allVerified && failedGroups === 0) {
      toast.success(
        t('webui.duplicates.verifySuccess', {}),
      )
    }

    if (failedGroups > 0) {
      toast.error(
        t('webui.duplicates.verifyFailedGroups', { count: failedGroups }),
      )
    }
  } finally {
    verifyBusy.value = false
  }
}

function openConfirm(): void {
  if (cleanupSummary.value.markedCount === 0 || cleanupBusy.value) return
  confirmError.value = ''
  confirmOpen.value = true
  void nextTick(() => {
    dialogRef.value?.querySelector<HTMLElement>('button:not([disabled])')?.focus()
  })
}

function closeConfirm(): void {
  if (cleanupBusy.value) return
  confirmOpen.value = false
  confirmError.value = ''
}

async function onConfirmDelete(): Promise<void> {
  if (cleanupBusy.value) return
  const paths = [...cleanupSummary.value.markedPaths]
  if (!paths.length) return
  cleanupBusy.value = true
  confirmError.value = ''
  try {
    const res = await modelApi.bulkDelete(paths)
    const batchIds = collectBatchIds(res)
    const results = Array.isArray(res.results) ? res.results : null
    const failedResults = results ? results.filter((r) => r && r.success === false) : []
    const deletedCount =
      typeof res.total_deleted === 'number'
        ? res.total_deleted
        : results
          ? results.filter((r) => r && r.success !== false).length
          : paths.length
    const failedCount = results
      ? failedResults.length
      : Math.max(0, paths.length - deletedCount)
    const partial = failedCount > 0
    const cacheStale = res.cache_updated === false

    // Resolve which paths were actually staged so failed items stay marked for retry.
    let deletedPaths: string[] = []
    if (results) {
      const fromResults = results
        .filter((r) => r && r.success !== false && typeof r.file_path === 'string' && r.file_path)
        .map((r) => r.file_path as string)
      if (fromResults.length === deletedCount) {
        deletedPaths = fromResults
      } else {
        const failedSet = new Set(
          failedResults.map((r) => r?.file_path).filter((p): p is string => Boolean(p)),
        )
        deletedPaths = paths.filter((p) => !failedSet.has(p)).slice(0, deletedCount)
      }
    } else if (!partial) {
      deletedPaths = [...paths]
    } else {
      deletedPaths = paths.slice(0, deletedCount)
    }

    emit('models-changed')
    void queryClient.invalidateQueries({ queryKey: [props.apiPrefix] })
    await loadGroups({ preserveKeep: true })

    if (partial) {
      // Unmark succeeded paths in current state and keep the dialog open on failures.
      const nextOverrides = new Set(unmarkedOverrides.value)
      for (const p of deletedPaths) nextOverrides.add(p)
      unmarkedOverrides.value = nextOverrides
      const partialMsg = t('webui.duplicates.deletePartial', { deleted: deletedCount, failed: failedCount })
      confirmError.value = failedResults[0]?.error
        ? `${partialMsg} (${failedResults[0].error})`
        : partialMsg
    } else {
      confirmOpen.value = false
      confirmError.value = ''
    }

    const stagedMessage =
      deletedCount === 1
        ? t('webui.duplicates.stagedToastOne', {})
        : t('webui.duplicates.stagedToastMany', { count: deletedCount })
    // Backend Undo TTL is fixed (~20s): never pause or extend countdown on hover.
    const resRecord = res as Record<string, unknown>
    const rawWindow =
      typeof res.undo_expires_in_ms === 'number'
        ? res.undo_expires_in_ms
        : typeof resRecord.remaining_ms === 'number'
          ? (resRecord.remaining_ms as number)
          : undefined
    const undoDurationMs =
      typeof rawWindow === 'number' && rawWindow > 0
        ? Math.max(500, Math.min(20000, rawWindow))
        : 20000
    if (batchIds.length > 0) {
      toast.info(stagedMessage, {
        duration: undoDurationMs,
        fixedDeadline: true,
        actionLabel: t('toast.undo.action', {}),
        onAction: async () => {
          try {
            for (const id of batchIds) await undoDeleteBatch(id)
            await loadGroups({ preserveKeep: true })
            await queryClient.invalidateQueries({ queryKey: [props.apiPrefix] })
            emit('models-changed')
            toast.success(
              t('webui.duplicates.undoSuccess', {}),
            )
          } catch (e) {
            toast.error(
              (e as Error)?.message || t('webui.duplicates.undoFailed', {}),
            )
          }
        },
      })
    } else if (!partial) {
      toast.success(stagedMessage)
    }
    if (partial) {
      toast.warning(
        t('webui.duplicates.deletePartial', { deleted: deletedCount, failed: failedCount }),
      )
    }
    if (cacheStale) {
      toast.warning(
        t('webui.duplicates.cacheUpdateFailed', {}),
      )
    }
  } catch (e) {
    confirmError.value = (e as Error)?.message || t('webui.duplicates.deleteFailed', {})
  } finally {
    cleanupBusy.value = false
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!confirmOpen.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!cleanupBusy.value) closeConfirm()
    return
  }
  if (event.key === 'Tab') {
    const root = dialogRef.value
    const focusables = root
      ? Array.from(
          root.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        )
      : []
    if (!focusables.length) {
      event.preventDefault()
      return
    }
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement as HTMLElement | null
    if (event.shiftKey && (active === first || !active || !root!.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (active === last || !active || !root!.contains(active))) {
      event.preventDefault()
      first.focus()
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
})
</script>

<template>
  <div class="space-y-4" data-testid="duplicates-workspace">
    <!-- Page header row (lead hides the outer library H1 when duplicates mode is active) -->
    <div class="flex flex-wrap items-center justify-between gap-3" data-testid="dup-summary-bar">
      <div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="lm-t-h1 font-semibold text-ink-strong">{{ t('loras.controls.duplicates.title', {}) }}</h1>
        <p data-testid="dup-summary-text" class="font-mono text-xs text-muted">
          {{ t('webui.duplicates.summaryLine', { groups: showIgnored ? groups.length : summary.visibleGroups, copies: summary.extraCopiesCount, bytes: formatReclaimBytes(summary.potentialBytes) }) }}
        </p>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          data-testid="dup-refresh"
          :disabled="loading"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
          @click="loadGroups()"
        >
          {{ loading ? t('webui.duplicates.refreshing', {}) : t('common.actions.refresh', {}) }}
        </button>
        <button
          type="button"
          data-testid="dup-back"
          :aria-label="t('common.actions.back', {})"
          :title="t('common.actions.back', {})"
          class="grid size-8 place-items-center rounded-lg border border-line bg-surface text-ink-soft transition-colors hover:bg-hover hover:text-ink"
          @click="emit('close')"
        >
          <ArrowLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- Toolbar -->
    <div class="flex flex-wrap items-center gap-2" data-testid="dup-toolbar">
      <select
        v-model="scopeMode"
        data-testid="dup-scope-select"
        :aria-label="t('webui.duplicates.scopeLabel', {})"
        class="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
      >
        <option value="all">{{ t('webui.duplicates.scopeAll', {}) }}</option>
        <option value="folder" :disabled="!activeFolder">{{ t('webui.duplicates.scopeFolder', {}) }}</option>
        <option value="filtered" data-testid="duplicates-scope-filtered">{{ t('webui.duplicates.scopeFiltered', {}) }}</option>
      </select>

      <select
        v-model="strategy"
        data-testid="dup-strategy-select"
        :aria-label="t('webui.duplicates.strategyLabel', {})"
        class="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
        @change="applyStrategy"
      >
        <option value="first">{{ t('webui.duplicates.strategyFirst', {}) }}</option>
        <option value="newest">{{ t('webui.duplicates.strategyNewest', {}) }}</option>
        <option value="largest">{{ t('webui.duplicates.strategyLargest', {}) }}</option>
        <option value="shortest_path">{{ t('webui.duplicates.strategyShortestPath', {}) }}</option>
        <option value="shortest_name">{{ t('webui.duplicates.strategyShortestName', {}) }}</option>
      </select>

      <select
        v-model="groupSort"
        data-testid="dup-sort-select"
        :aria-label="t('webui.duplicates.sortLabel', {})"
        class="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
      >
        <option value="reclaim_desc">{{ t('webui.duplicates.sortReclaim', {}) }}</option>
        <option value="count_desc">{{ t('webui.duplicates.sortCount', {}) }}</option>
        <option value="hash">{{ t('webui.duplicates.sortHash', {}) }}</option>
      </select>

      <button
        type="button"
        data-testid="dup-verify"
        :disabled="verifyBusy || loading || !allVisiblePaths.length"
        class="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
        @click="onVerify()"
      >
        {{ verifyBusy ? t('webui.duplicates.verifying', {}) : t('webui.duplicates.verifyHashes', {}) }}
      </button>

      <button
        type="button"
        data-testid="dup-toggle-ignored"
        :aria-pressed="showIgnored"
        :class="showIgnored ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
        class="ml-auto inline-flex h-8 items-center rounded-lg border px-3 text-xs font-medium transition-colors"
        @click="showIgnored = !showIgnored"
      >
        {{ showIgnored ? t('webui.duplicates.hideIgnored', {}) : t('webui.duplicates.showIgnored', { count: ignoredInCurrentCount }) }}
      </button>
    </div>

    <p v-if="displayedGroups.length" data-testid="dup-identical-note" class="text-xs text-muted">
      {{ t('duplicates.help.identicalHashes') }}
    </p>

    <!-- Body states -->
    <p v-if="loading && !groups.length" data-testid="dup-loading" class="rounded-xl border border-line bg-surface p-6 text-center text-xs text-muted">
      {{ t('webui.duplicates.scanning', {}) }}
    </p>

    <div v-else-if="errorMsg && !groups.length" data-testid="dup-error" class="space-y-3 rounded-xl border border-danger/30 bg-danger/10 p-6 text-center text-xs text-danger">
      <p>{{ errorMsg }}</p>
      <button
        type="button"
        data-testid="dup-retry"
        class="inline-flex h-8 items-center rounded-lg border border-danger/30 bg-surface px-3 text-xs font-medium text-ink hover:bg-hover"
        @click="loadGroups()"
      >
        {{ t('modals.autoOrganizePreview.retry', {}) }}
      </button>
    </div>

    <div v-else-if="!displayedGroups.length" data-testid="dup-empty" class="rounded-xl border border-line bg-surface p-8 text-center text-xs text-muted">
      <p>{{ t('webui.duplicates.empty', {}) }}</p>
      <p v-if="ignoredInCurrentCount > 0 && !showIgnored" class="mt-1 lm-t-micro text-subtle">
        {{ t('webui.duplicates.ignoredHidden', { count: ignoredInCurrentCount }) }}
      </p>
    </div>

    <!-- Group cards -->
    <div v-else class="space-y-3" data-testid="dup-group-list">
      <section
        v-for="group in displayedGroups"
        :key="group.hash"
        data-testid="dup-group-card"
        :data-hash="group.hash"
        :data-ignored="ignoredHashes.includes(group.hash) ? 'true' : 'false'"
        class="rounded-xl border border-line bg-surface p-3.5"
        :class="ignoredHashes.includes(group.hash) ? 'opacity-80' : ''"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span data-testid="dup-group-hash" class="font-mono text-xs text-muted" :title="group.hash">{{ group.hash.slice(0, 8) }}</span>
            <span class="text-xs font-semibold text-ink">{{ t('webui.duplicates.copiesCount', { count: group.models.length }) }}</span>
            <span data-testid="dup-group-marked-size" class="lm-t-micro text-muted">{{ t('webui.duplicates.groupMarkedLabel', { size: formatReclaimBytes(groupMarkedSize(group)) }) }}</span>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid="dup-keep-all"
              :data-hash="group.hash"
              class="inline-flex h-7 items-center rounded-md border border-line bg-surface px-2.5 lm-t-micro font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              @click="toggleKeepAllForGroup(group)"
            >
              {{ isKeepAll(group) ? t('webui.duplicates.defaultKeep', {}) : t('webui.duplicates.keepAll', {}) }}
            </button>
            <button
              type="button"
              data-testid="dup-ignore-group"
              :data-hash="group.hash"
              class="inline-flex h-7 items-center rounded-md border border-line bg-surface px-2.5 lm-t-micro font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              @click="toggleIgnore(group.hash)"
            >
              {{ ignoredHashes.includes(group.hash) ? t('modals.model.versions.actions.unignore', {}) : t('webui.duplicates.ignoreGroup', {}) }}
            </button>
          </div>
        </div>

        <div class="mt-3 grid grid-cols-1 gap-3 pb-1 sm:grid-cols-[repeat(auto-fill,minmax(240px,1fr))]">
          <button
            v-for="model in group.models"
            :key="model.file_path"
            type="button"
            data-testid="dup-candidate"
            :data-file-path="model.file_path"
            :data-keep="isKeptCandidate(group, model) ? 'true' : 'false'"
            :data-marked="isMarkedForDelete(group, model.file_path) ? 'true' : 'false'"
            :aria-pressed="isKeptCandidate(group, model)"
            :aria-label="t('webui.duplicates.keepInstead', {})"
            class="group min-w-0 cursor-pointer rounded-xl border p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            :class="isKeptCandidate(group, model)
              ? 'border-transparent bg-accent-soft/20 ring-2 ring-accent'
              : 'border-line bg-surface hover:border-accent-border'"
            @click="selectKeep(group.hash, model.file_path)"
          >
            <div class="relative h-44 overflow-hidden rounded-md bg-surface-2">
              <img
                v-if="!isPreviewFallback(model)"
                :src="previewSrcOf(model)"
                :alt="model.model_name || model.file_name"
                class="h-full w-full object-cover object-center"
                :class="isKeptCandidate(group, model) ? '' : 'opacity-85'"
                loading="lazy"
                @error="onImgError(model)"
              >
              <ModelPreviewFallback v-else data-testid="dup-candidate-fallback" />
              <span
                v-if="Number(model.preview_nsfw_level || 0) >= 4"
                class="absolute right-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 lm-t-micro font-semibold text-white"
              >NSFW</span>
              <span
                v-if="isKeptCandidate(group, model)"
                data-testid="dup-keep-badge"
                class="absolute left-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-accent text-accent-ink shadow-sm"
                aria-hidden="true"
              >
                <Check :size="12" :stroke-width="2" />
              </span>
              <span
                v-else
                data-testid="dup-keep-hint"
                class="pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-surface/90 px-2 py-0.5 lm-t-micro font-medium text-ink opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
              >{{ t('webui.duplicates.keepBadge', {}) }}</span>
            </div>

            <div class="mt-2 space-y-0.5">
              <div class="flex items-baseline justify-between gap-2">
                <span class="truncate text-xs font-medium text-ink" :title="displayFileName(model)">{{ displayFileName(model) }}</span>
                <span class="lm-num-unit flex-none font-mono lm-t-micro tabular-nums text-muted">{{ formatFileSize(model.file_size) }}</span>
              </div>
              <div data-testid="dup-candidate-location" class="flex min-w-0 items-center gap-1.5">
                <span
                  v-if="pathRoot(model.file_path)"
                  data-testid="dup-candidate-root"
                  class="inline-flex flex-none items-center rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono lm-t-micro font-semibold leading-none text-ink-soft"
                >{{ pathRoot(model.file_path) }}</span>
                <span data-testid="dup-candidate-path" class="min-w-0 truncate lm-t-micro text-muted" :title="model.file_path">{{ shortPathDirectory(model.file_path) }}</span>
              </div>
              <div
                v-if="candidateMetaLine(model)"
                data-testid="dup-candidate-meta"
                class="truncate lm-t-micro text-muted"
                :title="candidateMetaLine(model)"
              >{{ candidateMetaLine(model) }}</div>
            </div>
          </button>
        </div>
      </section>
    </div>

    <!-- Sticky bottom cleanup bar -->
    <div
      class="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-strong bg-surface/95 px-3.5 py-3 shadow-[var(--lm-menu-shadow)] backdrop-blur"
      data-testid="dup-cleanup-bar"
    >
      <div data-testid="dup-marked-summary" class="min-w-0 font-mono text-xs font-medium text-ink">
        {{ t('webui.duplicates.markedSummary', { count: cleanupSummary.markedCount, bytes: formatReclaimBytes(cleanupSummary.markedBytes) }) }}
      </div>
      <button
        type="button"
        data-testid="dup-preview-cleanup"
        :disabled="cleanupSummary.markedCount === 0 || cleanupBusy"
        class="inline-flex h-9 w-full items-center justify-center rounded-lg bg-coral px-4 text-xs font-semibold text-coral-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45 sm:w-auto"
        @click="openConfirm()"
      >
        {{ t('webui.duplicates.previewCleanup', { count: cleanupSummary.markedCount }) }}
      </button>
    </div>

    <!-- Confirmation modal -->
    <Teleport to="body">
      <div
        v-if="confirmOpen"
        class="fixed inset-0 z-[115] grid place-items-center bg-[var(--lm-overlay)] p-4"
        data-testid="dup-confirm-overlay"
        @click.self="closeConfirm()"
      >
        <div
          ref="dialogRef"
          role="dialog"
          aria-modal="true"
          class="flex max-h-[85vh] w-[min(700px,calc(100vw-32px))] flex-col rounded-2xl border border-line-strong bg-surface p-5 text-ink shadow-[var(--lm-menu-shadow)]"
          data-testid="dup-confirm-dialog"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-start gap-3">
              <div data-testid="dup-confirm-trash-badge" class="grid size-10 flex-none place-items-center rounded-xl bg-coral text-coral-ink" aria-hidden="true">
                <Trash2 :size="20" :stroke-width="1.8" />
              </div>
              <div class="min-w-0">
                <h3 class="lm-t-h2 font-semibold text-ink">{{ t('webui.duplicates.confirmTitle', {}) }}</h3>
                <p data-testid="dup-confirm-subtitle" class="mt-1 lm-t-label text-ink-soft">
                  {{ t('webui.duplicates.confirmSubtitle', {}) }}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="dup-confirm-close"
              :aria-label="t('common.actions.close', {})"
              :disabled="cleanupBusy"
              class="grid size-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"
              @click="closeConfirm()"
            >
              <X :size="16" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>

          <ul class="my-3 max-h-72 overflow-y-auto divide-y divide-line rounded-xl border border-line">
            <li
              v-for="item in manifestItems"
              :key="item.path"
              data-testid="dup-confirm-item"
              class="flex items-center gap-3 px-3 py-2"
            >
              <img
                v-if="item.thumbUrl && item.model"
                :src="item.thumbUrl"
                :alt="item.fileName"
                class="h-11 w-9 flex-none rounded bg-surface-2 object-cover"
                loading="lazy"
                @error="onImgError(item.model)"
              >
              <div v-else class="grid h-11 w-9 flex-none place-items-center rounded bg-surface-2 text-subtle" aria-hidden="true">
                <ImageIcon :size="14" :stroke-width="1.8" />
              </div>
              <div class="min-w-0 flex-1">
                <div data-testid="dup-confirm-item-name" class="truncate text-xs font-semibold text-ink">{{ item.fileName }}</div>
                <div class="mt-0.5 flex min-w-0 items-center gap-1.5">
                  <span
                    v-if="pathRoot(item.path)"
                    data-testid="dup-confirm-item-root"
                    class="inline-flex flex-none items-center rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono lm-t-micro font-semibold leading-none text-ink-soft"
                  >{{ pathRoot(item.path) }}</span>
                  <span data-testid="dup-confirm-item-path" class="min-w-0 truncate lm-t-micro text-muted" :title="item.path">{{ shortPathDirectory(item.path) }}</span>
                </div>
              </div>
              <span data-testid="dup-confirm-item-size" class="lm-num-unit flex-none font-mono text-xs tabular-nums text-ink-soft">{{ item.sizeLabel }}</span>
            </li>
          </ul>

          <p v-if="confirmError" data-testid="dup-confirm-error" class="mb-2 text-xs text-danger">{{ confirmError }}</p>

          <div class="mt-auto flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              data-testid="dup-confirm-cancel"
              :disabled="cleanupBusy"
              class="inline-flex h-9 items-center rounded-lg border border-line bg-surface px-3.5 lm-t-label font-medium text-ink transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
              @click="closeConfirm()"
            >
              {{ t('common.actions.cancel', {}) }}
            </button>
            <button
              type="button"
              data-testid="dup-confirm-accept"
              :disabled="cleanupBusy"
              class="inline-flex h-9 items-center rounded-lg bg-coral px-4 lm-t-label font-semibold text-coral-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-50"
              @click="onConfirmDelete()"
            >
              {{ cleanupBusy ? t('webui.duplicates.cleaningUp', {}) : cleanupSummary.markedCount === 1 ? t('webui.duplicates.confirmDeleteOne', {}) : t('webui.duplicates.confirmDelete', { count: cleanupSummary.markedCount }) }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
