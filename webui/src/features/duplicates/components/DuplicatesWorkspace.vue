<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useQueryClient } from '@tanstack/vue-query'
import { Image as ImageIcon, Trash2, X } from '@lucide/vue'
import {
  bulkDeleteModelsByPath,
  collectBatchIds,
  fetchDuplicateGroups,
  undoDeleteBatch,
  verifyDuplicateHashes,
  type DuplicateGroup,
} from '@/api/lora'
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

const props = withDefaults(
  defineProps<{
    activeFolder?: string
  }>(),
  {
    activeFolder: '',
  },
)

const emit = defineEmits<{
  close: []
  'models-changed': []
}>()

const toast = useToastStore()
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
    let opts: Parameters<typeof fetchDuplicateGroups>[0]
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
    const res = await fetchDuplicateGroups(opts)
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
    errorMsg.value = (e as Error)?.message || t('webui.duplicates.loadFailed', {}, 'Could not load duplicates')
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
      fileName: m?.file_name || p.split('/').pop() || p,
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
        const res = await verifyDuplicateHashes(groupPaths)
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
        t(
          'webui.duplicates.verifyMismatch',
          { count: mismatched.size },
          '{count} file(s) had mismatched hashes — reloaded',
        ),
      )
    } else if (allVerified && failedGroups === 0) {
      toast.success(
        t('webui.duplicates.verifySuccess', {}, 'All checked files verified with matching SHA256 hashes'),
      )
    }

    if (failedGroups > 0) {
      toast.error(
        t(
          'webui.duplicates.verifyFailedGroups',
          { count: failedGroups },
          'Hash verification failed for {count} group(s)',
        ),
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
    const res = await bulkDeleteModelsByPath(paths)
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
    void queryClient.invalidateQueries({ queryKey: ['loras'] })
    await loadGroups({ preserveKeep: true })

    if (partial) {
      // Unmark succeeded paths in current state and keep the dialog open on failures.
      const nextOverrides = new Set(unmarkedOverrides.value)
      for (const p of deletedPaths) nextOverrides.add(p)
      unmarkedOverrides.value = nextOverrides
      const partialMsg = t(
        'webui.duplicates.deletePartial',
        { deleted: deletedCount, failed: failedCount },
        `${deletedCount} staged, ${failedCount} failed — review failures`,
      )
      confirmError.value = failedResults[0]?.error
        ? `${partialMsg} (${failedResults[0].error})`
        : partialMsg
    } else {
      confirmOpen.value = false
      confirmError.value = ''
    }

    const stagedMessage =
      deletedCount === 1
        ? t('webui.duplicates.stagedToastOne', {}, '1 duplicate file staged for deletion')
        : t('webui.duplicates.stagedToastMany', { count: deletedCount }, `${deletedCount} duplicate files staged for deletion`)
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
        actionLabel: t('toast.undo.action', {}, 'Undo'),
        onAction: async () => {
          try {
            for (const id of batchIds) await undoDeleteBatch(id)
            await loadGroups({ preserveKeep: true })
            await queryClient.invalidateQueries({ queryKey: ['loras'] })
            emit('models-changed')
            toast.success(
              t('webui.duplicates.undoSuccess', {}, 'Restored deleted duplicate files'),
            )
          } catch (e) {
            toast.error(
              (e as Error)?.message || t('webui.duplicates.undoFailed', {}, 'Could not undo delete'),
            )
          }
        },
      })
    } else if (!partial) {
      toast.success(stagedMessage)
    }
    if (partial) {
      toast.warning(
        t(
          'webui.duplicates.deletePartial',
          { deleted: deletedCount, failed: failedCount },
          `${deletedCount} staged, ${failedCount} failed — review failures`,
        ),
      )
    }
    if (cacheStale) {
      toast.warning(
        t(
          'webui.duplicates.cacheUpdateFailed',
          {},
          'Files moved to trash, but the library cache could not be updated — run Rebuild Cache to refresh the list.',
        ),
      )
    }
  } catch (e) {
    confirmError.value = (e as Error)?.message || t('webui.duplicates.deleteFailed', {}, 'Delete failed')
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
    <!-- Summary / header card -->
    <div class="rounded-xl border border-line-strong bg-surface p-4" data-testid="dup-summary-bar">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0 space-y-1">
          <h2 class="text-sm font-semibold text-ink">{{ t('loras.controls.duplicates.title', {}, 'Find duplicates') }}</h2>
          <p data-testid="dup-summary-text" class="text-xs text-ink-soft">
            {{ t('webui.duplicates.summaryLine', { groups: summary.visibleGroups, copies: summary.extraCopiesCount, bytes: formatReclaimBytes(summary.potentialBytes) }, '{groups} groups · {copies} extra copies · {bytes} reclaimable') }}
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
            {{ loading ? t('webui.duplicates.refreshing', {}, 'Refreshing…') : t('common.actions.refresh', {}, 'Refresh') }}
          </button>
          <button
            type="button"
            data-testid="dup-back"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
            @click="emit('close')"
          >
            {{ t('webui.duplicates.backToLibrary', {}, '← Back to library') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Toolbar -->
    <div class="flex flex-wrap items-center gap-2" data-testid="dup-toolbar">
      <select
        v-model="scopeMode"
        data-testid="dup-scope-select"
        :aria-label="t('webui.duplicates.scopeLabel', {}, 'Duplicate scope')"
        class="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
      >
        <option value="all">{{ t('webui.duplicates.scopeAll', {}, 'All library') }}</option>
        <option value="folder" :disabled="!activeFolder">{{ t('webui.duplicates.scopeFolder', {}, 'Current folder') }}</option>
        <option value="filtered" data-testid="duplicates-scope-filtered">{{ t('webui.duplicates.scopeFiltered', {}, 'Current filter') }}</option>
      </select>

      <select
        v-model="strategy"
        data-testid="dup-strategy-select"
        :aria-label="t('webui.duplicates.strategyLabel', {}, 'Keep strategy')"
        class="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
        @change="applyStrategy"
      >
        <option value="first">{{ t('webui.duplicates.strategyFirst', {}, 'Original (recommended)') }}</option>
        <option value="newest">{{ t('webui.duplicates.strategyNewest', {}, 'Newest modified') }}</option>
        <option value="largest">{{ t('webui.duplicates.strategyLargest', {}, 'Largest file') }}</option>
        <option value="shortest_path">{{ t('webui.duplicates.strategyShortestPath', {}, 'Shortest path') }}</option>
        <option value="shortest_name">{{ t('webui.duplicates.strategyShortestName', {}, 'Shortest filename') }}</option>
      </select>

      <select
        v-model="groupSort"
        data-testid="dup-sort-select"
        :aria-label="t('webui.duplicates.sortLabel', {}, 'Sort duplicate groups')"
        class="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
      >
        <option value="reclaim_desc">{{ t('webui.duplicates.sortReclaim', {}, 'Most space first') }}</option>
        <option value="count_desc">{{ t('webui.duplicates.sortCount', {}, 'Most copies') }}</option>
        <option value="hash">{{ t('webui.duplicates.sortHash', {}, 'By hash') }}</option>
      </select>

      <button
        type="button"
        data-testid="dup-verify"
        :disabled="verifyBusy || loading || !allVisiblePaths.length"
        class="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
        @click="onVerify()"
      >
        {{ verifyBusy ? t('webui.duplicates.verifying', {}, 'Verifying…') : t('webui.duplicates.verifyHashes', {}, 'Verify hashes') }}
      </button>

      <button
        type="button"
        data-testid="dup-toggle-ignored"
        :aria-pressed="showIgnored"
        :class="showIgnored ? 'border-accent-border bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft hover:text-ink'"
        class="ml-auto inline-flex h-8 items-center rounded-lg border px-3 text-xs font-medium transition-colors"
        @click="showIgnored = !showIgnored"
      >
        {{ showIgnored ? t('webui.duplicates.hideIgnored', {}, 'Hide ignored') : t('webui.duplicates.showIgnored', { count: ignoredInCurrentCount }, 'Show ignored ({count})') }}
      </button>
    </div>

    <!-- Body states -->
    <p v-if="loading && !groups.length" data-testid="dup-loading" class="rounded-xl border border-line bg-surface p-6 text-center text-xs text-muted">
      {{ t('webui.duplicates.scanning', {}, 'Scanning library for duplicate hashes…') }}
    </p>

    <div v-else-if="errorMsg && !groups.length" data-testid="dup-error" class="space-y-3 rounded-xl border border-danger/30 bg-danger/10 p-6 text-center text-xs text-danger">
      <p>{{ errorMsg }}</p>
      <button
        type="button"
        data-testid="dup-retry"
        class="inline-flex h-8 items-center rounded-lg border border-danger/30 bg-surface px-3 text-xs font-medium text-ink hover:bg-hover"
        @click="loadGroups()"
      >
        {{ t('modals.autoOrganizePreview.retry', {}, 'Retry') }}
      </button>
    </div>

    <div v-else-if="!displayedGroups.length" data-testid="dup-empty" class="rounded-xl border border-line bg-surface p-8 text-center text-xs text-muted">
      <p>{{ t('webui.duplicates.empty', {}, 'No duplicate groups found in this scope.') }}</p>
      <p v-if="ignoredInCurrentCount > 0 && !showIgnored" class="mt-1 text-[11px] text-subtle">
        {{ t('webui.duplicates.ignoredHidden', { count: ignoredInCurrentCount }, '{count} ignored groups hidden') }}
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
            <span class="font-mono text-xs font-semibold text-ink" :title="group.hash">{{ group.hash.slice(0, 12) }}…</span>
            <span class="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] text-ink-soft">{{ t('webui.duplicates.copiesCount', { count: group.models.length }, '{count} copies') }}</span>
            <span data-testid="dup-group-marked-size" class="text-[11px] text-muted">{{ t('webui.duplicates.groupMarkedLabel', { size: formatReclaimBytes(groupMarkedSize(group)) }, `Marked ${formatReclaimBytes(groupMarkedSize(group))}`) }}</span>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid="dup-keep-all"
              :data-hash="group.hash"
              class="inline-flex h-7 items-center rounded-md border border-line bg-surface px-2.5 text-[11px] font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              @click="toggleKeepAllForGroup(group)"
            >
              {{ keepMap[group.hash] === KEEP_ALL ? t('webui.duplicates.defaultKeep', {}, 'Default keep') : t('webui.duplicates.keepAll', {}, 'Keep all') }}
            </button>
            <button
              type="button"
              data-testid="dup-ignore-group"
              :data-hash="group.hash"
              class="inline-flex h-7 items-center rounded-md border border-line bg-surface px-2.5 text-[11px] font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              @click="toggleIgnore(group.hash)"
            >
              {{ ignoredHashes.includes(group.hash) ? t('modals.model.versions.actions.unignore', {}, 'Unignore') : t('webui.duplicates.ignoreGroup', {}, 'Ignore group') }}
            </button>
          </div>
        </div>

        <div class="mt-3 flex flex-wrap gap-3 pb-1">
          <div
            v-for="model in group.models"
            :key="model.file_path"
            data-testid="dup-candidate"
            :data-file-path="model.file_path"
            :data-keep="keepMap[group.hash] === model.file_path ? 'true' : 'false'"
            :data-marked="isMarkedForDelete(group, model.file_path) ? 'true' : 'false'"
            class="min-w-[200px] flex-[1_1_200px] cursor-pointer rounded-xl border p-2.5 transition-colors"
            :class="[
              keepMap[group.hash] === model.file_path
                ? 'border-accent bg-accent-soft/30'
                : isMarkedForDelete(group, model.file_path)
                  ? 'border-coral/40 bg-coral/10'
                  : 'border-line',
            ]"
            @click="selectKeep(group.hash, model.file_path)"
          >
            <div class="relative">
              <img
                :src="previewSrcOf(model)"
                :alt="model.model_name || model.file_name"
                class="h-28 w-full rounded-lg bg-surface-2 object-cover object-top"
                loading="lazy"
                @error="onImgError(model)"
              >
              <span
                v-if="Number(model.preview_nsfw_level || 0) >= 4"
                class="absolute right-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white"
              >NSFW</span>
              <span
                v-if="keepMap[group.hash] === model.file_path"
                data-testid="dup-keep-badge"
                class="absolute left-1.5 top-1.5 rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-ink shadow-sm"
              >{{ t('webui.duplicates.keepBadge', {}, 'Keep') }}</span>
              <span
                v-else-if="isMarkedForDelete(group, model.file_path)"
                data-testid="dup-marked-badge"
                class="absolute left-1.5 top-1.5 rounded-md bg-coral px-1.5 py-0.5 text-[10px] font-semibold text-coral-ink shadow-sm"
              >{{ t('webui.duplicates.markedBadge', {}, 'Marked') }}</span>
            </div>

            <div class="mt-2 space-y-0.5">
              <div class="truncate text-xs font-medium text-ink" :title="model.model_name || model.file_name">
                {{ model.model_name || model.file_name }}
              </div>
              <div class="truncate font-mono text-[11px] text-muted" :title="model.file_name">{{ model.file_name }}</div>
              <div class="truncate font-mono text-[11px] text-subtle" :title="model.file_path">{{ model.file_path }}</div>
              <div
                v-if="candidateMetaLine(model)"
                data-testid="dup-candidate-meta"
                class="truncate text-[11px] text-muted"
                :title="candidateMetaLine(model)"
              >{{ candidateMetaLine(model) }}</div>
            </div>

            <div class="mt-2 flex items-center justify-between gap-1.5">
              <span class="text-[11px] text-ink-soft">{{ formatFileSize(model.file_size) }}</span>
              <span
                v-if="isKeptCandidate(group, model)"
                data-testid="dup-original-label"
                class="text-[11px] font-semibold text-accent"
              >{{ t('webui.duplicates.originalLabel', {}, 'Original') }}</span>
              <span
                v-else-if="!isKeepAll(group)"
                data-testid="dup-copy-label"
                class="text-[11px] text-muted"
              >{{ t('webui.duplicates.copyLabel', {}, 'Copy') }}</span>
            </div>

            <button
              type="button"
              data-testid="dup-keep-candidate"
              class="mt-2 inline-flex h-6 w-full items-center justify-center rounded-md border text-[11px] font-medium transition-colors disabled:opacity-50"
              :class="keepMap[group.hash] === model.file_path
                ? 'border-accent-border bg-accent-soft text-ink-strong'
                : 'border-line bg-surface text-ink-soft hover:bg-hover hover:text-ink'"
              @click.stop="selectKeep(group.hash, model.file_path)"
            >
              {{ keepMap[group.hash] === model.file_path ? t('webui.duplicates.keepingThisFile', {}, 'Keeping this file') : t('webui.duplicates.keepInstead', {}, 'Keep instead') }}
            </button>
          </div>
        </div>
      </section>
    </div>

    <!-- Sticky bottom cleanup bar -->
    <div
      class="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-strong bg-surface/95 p-3.5 shadow-[var(--lm-menu-shadow)] backdrop-blur"
      data-testid="dup-cleanup-bar"
    >
      <div class="flex min-w-0 items-center gap-3">
        <div
          data-testid="dup-marked-count-badge"
          class="grid size-7 flex-none place-items-center rounded-md bg-coral font-mono text-xs font-bold tabular-nums text-coral-ink"
        >{{ cleanupSummary.markedCount }}</div>
        <div class="min-w-0 space-y-0.5">
          <div data-testid="dup-marked-summary" class="text-xs font-medium text-ink">
            <template v-if="cleanupSummary.markedCount > 0">
              {{ t('webui.duplicates.markedSummary', { count: cleanupSummary.markedCount, bytes: formatReclaimBytes(cleanupSummary.markedBytes) }, '{count} files marked for deletion · {bytes} reclaimable') }}
            </template>
            <template v-else>
              {{ t('webui.duplicates.nothingMarkedSummary', {}, 'No files marked — every visible group keeps all files or review selections') }}
            </template>
          </div>
          <p class="text-xs text-muted">{{ t('webui.duplicates.cleanupSafetySubline', {}, 'Safety invariant: at least 1 file kept per group · Staged delete with 20s Undo') }}</p>
        </div>
      </div>
      <button
        type="button"
        data-testid="dup-preview-cleanup"
        :disabled="cleanupSummary.markedCount === 0 || cleanupBusy"
        class="inline-flex h-[34px] items-center rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
        @click="openConfirm()"
      >
        {{ t('webui.duplicates.previewCleanup', { count: cleanupSummary.markedCount }, 'Preview cleanup ({count})') }}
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
                <Trash2 :size="18" :stroke-width="1.8" />
              </div>
              <div class="min-w-0">
                <h3 class="lm-t-h2 font-semibold text-ink">{{ t('webui.duplicates.confirmTitle', {}, 'Confirm duplicate cleanup') }}</h3>
                <p class="mt-1 lm-t-base text-ink-soft">
                  {{ t('webui.duplicates.confirmSubtitle', { count: cleanupSummary.markedCount, bytes: formatReclaimBytes(cleanupSummary.markedBytes) }, '{count} files will be staged for deletion ({bytes}). They stay recoverable via Undo for 20 seconds.') }}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="dup-confirm-close"
              aria-label="Close"
              :disabled="cleanupBusy"
              class="grid size-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"
              @click="closeConfirm()"
            >
              <X :size="16" :stroke-width="2" aria-hidden="true" />
            </button>
          </div>
          <p class="mt-2 rounded-lg border border-accent-border bg-accent-soft px-3 py-2 lm-t-xs text-ink-soft">
            {{ t('webui.duplicates.confirmSafetyNote', {}, 'One file stays kept in every marked group; ignored groups and unmarked copies are left untouched.') }}
          </p>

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
                <ImageIcon :size="14" :stroke-width="1.6" />
              </div>
              <div class="min-w-0 flex-1">
                <div data-testid="dup-confirm-item-name" class="truncate text-xs font-semibold text-ink">{{ item.fileName }}</div>
                <div data-testid="dup-confirm-item-path" class="mt-0.5 break-all font-mono text-[11px] leading-snug text-muted">{{ item.path }}</div>
              </div>
              <span data-testid="dup-confirm-item-size" class="flex-none font-mono text-xs tabular-nums text-ink-soft">{{ item.sizeLabel }}</span>
            </li>
          </ul>

          <p v-if="confirmError" data-testid="dup-confirm-error" class="mb-2 text-xs text-danger">{{ confirmError }}</p>

          <div class="mt-auto flex flex-wrap items-center justify-between gap-3 pt-1">
            <p data-testid="dup-confirm-footer-note" class="text-xs text-muted">
              <template v-if="ignoredInCurrentCount > 0">
                {{ t('webui.duplicates.footerNoteWithIgnored', { count: ignoredInCurrentCount }, `${ignoredInCurrentCount} ignored groups excluded · Library refreshes after cleanup`) }}
              </template>
              <template v-else>
                {{ t('webui.duplicates.footerNote', {}, 'Library refreshes after cleanup') }}
              </template>
            </p>
            <div class="ml-auto flex items-center gap-2">
              <button
                type="button"
                data-testid="dup-confirm-cancel"
                :disabled="cleanupBusy"
                class="inline-flex h-9 items-center rounded-lg border border-line bg-surface px-3.5 lm-t-sm font-medium text-ink transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
                @click="closeConfirm()"
              >
                {{ t('common.actions.cancel', {}, 'Cancel') }}
              </button>
              <button
                type="button"
                data-testid="dup-confirm-accept"
                :disabled="cleanupBusy"
                class="inline-flex h-9 items-center rounded-lg bg-accent px-4 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-50"
                @click="onConfirmDelete()"
              >
                {{ cleanupBusy ? t('webui.duplicates.movingToDelete', {}, 'Moving to staged delete…') : t('webui.duplicates.confirmDelete', {}, 'Delete marked duplicates') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
