<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, onUpdated, ref, watch } from 'vue'
import { Check, Download, Ellipsis, ExternalLink, Image as ImageIcon, RefreshCw, SquareCheck, Trash2, X } from '@lucide/vue'
import {
  collectBatchIds,
  undoDeleteBatch,
  type UpdateVersionItem,
  type UpdateVersionRecord,
} from '@/api/lora'
import { resolveUndoToastDurationMs } from '@/lib/undoToast'
import { createModelApi } from '@/api/modelApi'
import { modelListPrefixKey } from '@/api/queryKeys'
import { filterRichVersions, richVersionBadges } from '@/features/library/updateChecks'
import ModelConfirmDialog from '@/features/library/components/ModelConfirmDialog.vue'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { batchSummaryState } from '@/features/download/downloadUiState'
import {
  dismissInlineVersionDownload,
  inlineVersionDownloads,
  startInlineVersionDownload,
  versionDownloadMode,
  type InlineVersionDownloadState,
} from '@/features/download/inlineVersionDownloads'
import { useTaskStore } from '@/stores/tasks'
import { useQueryClient } from '@tanstack/vue-query'
import { t } from '@/i18n'
import { isVideoPreviewUrl, videoFirstFrameUrl } from '@/lib/media'
import { formatFileSize, formatIsoDate as formatDate } from '@/lib/format'
import { buildCivitaiVersionUrl, civitaiHostFromSettings } from '@/lib/civitaiUrl'
import type { DownloadDestinationChoice } from '@/features/download/downloadWizard'

const props = withDefaults(defineProps<{
  modelId: number | null
  currentVersionId: number | null
  baseModel: string
  currentModelFilePath?: string | null
  currentModelBaseModel?: string | null
  apiPrefix?: string
}>(), {
  currentModelFilePath: '',
  currentModelBaseModel: '',
  apiPrefix: 'loras',
})

const emit = defineEmits<{
  'open-version-wizard': [version: UpdateVersionItem, target: 'review' | 'files' | 'destination']
  'download-versions-batch': [versionIds: number[]]
  'view-local-versions': [payload?: { filterMode?: 'same-base' | 'all'; baseModel?: string }]
  'deleted-local': [filePath: string, replacementFilePath?: string]
  'update-availability': [hasUpdate: boolean]
}>()

const toast = useToastStore()
const uiStore = useUiStore()
const taskStore = useTaskStore()
const queryClient = useQueryClient()
const modelApi = createModelApi(props.apiPrefix)

// Shared row-level action button spec: equal geometry, semantic color only.
const ROW_BTN =
  'lm-version-action-btn inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors'

// Equal-width floor shared across rows, derived from the widest natural button
// content in the current locale (no fixed px width, never clips long labels).
const versionsListEl = ref<HTMLElement | null>(null)
const actionMinW = ref(0)
let measureQueued = false
const actionListStyle = computed(() =>
  actionMinW.value > 0 ? `--lm-version-action-min-w: ${actionMinW.value}px` : '',
)

function measureActionWidths(): void {
  const root = versionsListEl.value
  if (!root) {
    if (actionMinW.value !== 0) actionMinW.value = 0
    return
  }
  const buttons = Array.from(root.querySelectorAll<HTMLElement>('.lm-version-action-btn'))
  let maxW = 0
  for (const btn of buttons) {
    // Measure children rather than button width so min-width never feeds back into growth.
    const kids = Array.from(btn.children) as HTMLElement[]
    let contentW = 0
    for (const kid of kids) contentW += kid.getBoundingClientRect().width
    const cs = getComputedStyle(btn)
    const gapRaw = cs.columnGap && cs.columnGap !== 'normal' ? cs.columnGap : cs.gap
    const gap = parseFloat(gapRaw || '') || 6
    const gaps = Math.max(0, kids.length - 1) * gap
    const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
    const border = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0)
    const naturalW = contentW + gaps + pad + border
    if (naturalW > maxW) maxW = naturalW
  }
  const next = maxW >= 24 ? Math.ceil(maxW) : 0
  if (next !== actionMinW.value) actionMinW.value = next
}

function scheduleMeasureActionWidths(): void {
  if (measureQueued) return
  measureQueued = true
  void nextTick(() => {
    measureQueued = false
    measureActionWidths()
  })
}

onMounted(scheduleMeasureActionWidths)
onUpdated(scheduleMeasureActionWidths)
if (typeof document !== 'undefined' && document.fonts?.ready) {
  void document.fonts.ready.then(() => scheduleMeasureActionWidths())
}

function defaultFilterMode(): 'same-base' | 'all' {
  const strategy = uiStore.settings?.version_grouping
  return strategy === 'any' || strategy === 'all' ? 'all' : 'same-base'
}

const filterMode = ref<'same-base' | 'all'>(defaultFilterMode())
let filterTouched = false
const selectMode = ref(false)
const selectedIds = ref<number[]>([])
const record = ref<UpdateVersionRecord | null>(null)
const failedThumbIds = ref<number[]>([])
const loading = ref(false)
const error = ref('')
const busyAction = ref(false)
const openMenuVersionId = ref<number | null>(null)
const deleteTarget = ref<UpdateVersionItem | null>(null)
const deleteBusy = ref(false)
const deleteError = ref('')

const civitaiHost = computed(() => civitaiHostFromSettings(uiStore.settings as { civitai_host?: unknown }))
const hasUpdate = computed(() => Boolean(record.value?.hasUpdate))
const effectiveCurrentBaseModel = computed(
  () => record.value?.versions.find((v) => v.versionId === props.currentVersionId)?.baseModel || props.baseModel,
)

const filtered = computed(() =>
  filterRichVersions(record.value?.versions || [], filterMode.value, effectiveCurrentBaseModel.value),
)

const hasAnyVersions = computed(() => (record.value?.versions?.length ?? 0) > 0)
const isFilteredEmpty = computed(() => !filtered.value.length && hasAnyVersions.value)

const localDividerIndex = computed<number | null>(() => {
  const list = filtered.value
  const firstRemoteIdx = list.findIndex((v) => !v.isInLibrary)
  if (firstRemoteIdx <= 0) return null
  const hasLocalAbove = list.slice(0, firstRemoteIdx).some((v) => v.isInLibrary)
  const hasRemoteBelow = list.slice(firstRemoteIdx).some((v) => !v.isInLibrary)
  return hasLocalAbove && hasRemoteBelow ? firstRemoteIdx : null
})

const maxLocalVersionIdByBase = computed<Map<string, number>>(() => {
  const map = new Map<string, number>()
  for (const v of record.value?.versions || []) {
    if (!v.isInLibrary) continue
    const key = String(v.baseModel ?? '').trim().toLowerCase()
    const prev = map.get(key)
    if (prev === undefined || v.versionId > prev) map.set(key, v.versionId)
  }
  return map
})

function maxLocalVersionIdFor(v: UpdateVersionItem): number | null {
  const key = String(v.baseModel ?? '').trim().toLowerCase()
  return maxLocalVersionIdByBase.value.get(key) ?? null
}

watch(
  () => record.value,
  (next) => {
    emit('update-availability', Boolean(next?.hasUpdate))
  },
)

defineExpose({ hasUpdate })

const eligibleCount = computed(() => filtered.value.filter(isRowSelectableForBatch).length)

const allEligibleSelected = computed(() => {
  const ids = filtered.value.filter(isRowSelectableForBatch).map((v) => v.versionId)
  return ids.length > 0 && ids.every((id) => selectedIds.value.includes(id))
})

watch(
  () => uiStore.settings?.version_grouping,
  () => {
    if (!filterTouched) filterMode.value = defaultFilterMode()
  },
)

function setFilterMode(mode: 'same-base' | 'all'): void {
  filterTouched = true
  filterMode.value = mode
}

async function load(refresh = false): Promise<void> {
  if (props.modelId === null) {
    record.value = null
    error.value = ''
    loading.value = false
    return
  }
  const requestedId = props.modelId
  loading.value = true
  error.value = ''
  try {
    const next = await modelApi.updateVersionsRecord(requestedId, refresh)
    if (props.modelId === requestedId) {
      record.value = next
      const validIds = new Set(next.versions.map((v) => v.versionId))
      selectedIds.value = selectedIds.value.filter((id) => validIds.has(id))
    }
  } catch (err) {
    if (props.modelId === requestedId) {
      error.value = err instanceof Error ? err.message : String(err)
    }
  } finally {
    if (props.modelId === requestedId) loading.value = false
  }
}

watch(
  () => props.modelId,
  () => {
    record.value = null
    error.value = ''
    openMenuVersionId.value = null
    deleteTarget.value = null
    selectMode.value = false
    selectedIds.value = []
    void load(false)
  },
  { immediate: true },
)

function formatSize(bytes?: number | null): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return ''
  return formatFileSize(bytes)
}

function inlineFor(v: UpdateVersionItem): InlineVersionDownloadState | null {
  return inlineVersionDownloads[String(v.versionId)] || null
}

function showInlineProgress(v: UpdateVersionItem): boolean {
  return inlineFor(v)?.status === 'running'
}

function inlineErrorFor(v: UpdateVersionItem): InlineVersionDownloadState | null {
  const st = inlineFor(v)
  return st && st.status === 'error' ? st : null
}

function onDirectDownload(v: UpdateVersionItem): void {
  if (props.modelId === null) return
  void startInlineVersionDownload({
    version: v,
    modelId: props.modelId,
    destination: resolveInlineDestination(v),
    host: civitaiHost.value,
    onSettled: async () => {
      await Promise.all([
        load(false),
        queryClient.invalidateQueries({ queryKey: modelListPrefixKey(props.apiPrefix) }),
      ])
      // Never let a settled 'completed' state mask row action buttons after reload.
      if (inlineFor(v)?.status === 'completed') dismissInlineVersionDownload(v.versionId)
    },
  })
}

function hasDownloadPathTemplate(value: unknown): boolean {
  if (typeof value === 'string') return Boolean(value.trim())
  if (Array.isArray(value)) return value.length > 0
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((entry) =>
      typeof entry === 'string' ? Boolean(entry.trim()) : Boolean(entry),
    )
  }
  return false
}

function normalizeSlashes(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

function configuredModelRoots(settings: Record<string, unknown>): string[] {
  const roots: string[] = []
  const collect = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) roots.push(value.trim())
    else if (Array.isArray(value)) for (const item of value) collect(item)
  }
  for (const key of ['default_lora_root', 'default_checkpoint_root', 'default_unet_root', 'default_embedding_root']) {
    collect(settings[key])
  }
  for (const key of ['folder_paths', 'extra_folder_paths']) {
    const group = settings[key]
    if (group && typeof group === 'object' && !Array.isArray(group)) {
      for (const value of Object.values(group as Record<string, unknown>)) collect(value)
    } else {
      collect(group)
    }
  }
  return roots
}

/**
 * Target the current model's containing directory: backend uses model_root as save_dir and appends
 * relative_path when use_default_paths is false. Cross-base with a download path template falls back
 * to default paths (classic ModelVersionsTab rule).
 */
function resolveInlineDestination(v: UpdateVersionItem): DownloadDestinationChoice {
  const defaultDestination: DownloadDestinationChoice = { useDefaultPath: true, rootPath: '', subfolder: '' }
  const settings = (uiStore.settings || {}) as Record<string, unknown>
  const currentBase = String(props.currentModelBaseModel || effectiveCurrentBaseModel.value || props.baseModel || '')
    .trim()
    .toLowerCase()
  const targetBase = String(v.baseModel || '').trim().toLowerCase()
  if (hasDownloadPathTemplate(settings.download_path_templates) && currentBase && targetBase && currentBase !== targetBase) {
    return defaultDestination
  }

  const filePath = normalizeSlashes(String(props.currentModelFilePath || '').trim())
  if (!filePath) return defaultDestination
  const lastSlash = filePath.lastIndexOf('/')
  const parentDir = lastSlash > 0 ? filePath.slice(0, lastSlash) : ''
  if (!parentDir) return defaultDestination

  const fileLower = filePath.toLowerCase()
  let matchedRoot = ''
  for (const rawRoot of configuredModelRoots(settings)) {
    const root = normalizeSlashes(rawRoot)
    const rootLower = root.toLowerCase()
    if ((fileLower === rootLower || fileLower.startsWith(`${rootLower}/`)) && root.length > matchedRoot.length) {
      matchedRoot = root
    }
  }
  if (!matchedRoot) return { useDefaultPath: false, rootPath: parentDir, subfolder: '' }

  const relativeFile = filePath.slice(matchedRoot.length).replace(/^\/+/, '')
  const relSlash = relativeFile.lastIndexOf('/')
  return {
    useDefaultPath: false,
    rootPath: matchedRoot,
    subfolder: relSlash > 0 ? relativeFile.slice(0, relSlash) : '',
  }
}

function onCancelInline(st: InlineVersionDownloadState): void {
  if (st.taskId) void taskStore.cancelTask(st.taskId)
}

function badgesFor(v: UpdateVersionItem): Array<{ kind: string; label: string }> {
  const badges = richVersionBadges(
    v,
    (key, params, fallback) => t(key, params, fallback),
    { maxLocalVersionId: maxLocalVersionIdFor(v) },
  )
  if (v.versionId === props.currentVersionId) return badges.filter((b) => b.kind !== 'library')
  return badges
}

function badgeClass(kind: string): string {
  const base = 'lm-t-badge inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 font-medium leading-4'
  switch (kind) {
    case 'library':
    case 'free':
      return `${base} border-success/30 bg-success/15 text-success`
    case 'newer':
      // Amber text label, distinct from pill badges like Downloaded.
      return 'lm-t-micro inline-flex items-center font-medium text-amber'
    case 'ignored':
      // Quiet muted status text; ignored rows already dim to 0.55 opacity.
      return 'lm-t-micro inline-flex items-center font-medium text-muted'
    case 'ea':
      return `${base} border-amber/30 bg-amber/15 text-amber`
    case 'paid':
      return `${base} border-amber/30 bg-amber/10 text-amber`
    default:
      return `${base} border-line bg-surface-2 text-ink-soft`
  }
}

function isOnSiteOnly(v: UpdateVersionItem): boolean {
  return Boolean(v.usageControl && v.usageControl !== 'Download')
}

function civitaiVersionUrl(v: UpdateVersionItem): string {
  return buildCivitaiVersionUrl(props.modelId, v.versionId, civitaiHost.value) || ''
}

function eaBuzz(v: UpdateVersionItem): number {
  const buzz = Number((v as UpdateVersionItem & { priceBuzz?: number }).priceBuzz || 0)
  return Number.isFinite(buzz) ? buzz : 0
}

function buzzTooltip(v: UpdateVersionItem): string {
  const dateLabel = formatDate(v.earlyAccessEndsAt)
  const base = v.isEarlyAccess
    ? dateLabel
      ? t('modals.model.versions.badges.earlyAccessTooltipUntil', { date: dateLabel })
      : t('modals.model.versions.badges.earlyAccessTooltip', {})
    : t('modals.model.versions.badges.paidTooltip', {})
  const parts = [base]
  const listPrice = Number((v as UpdateVersionItem & { listPriceBuzz?: number }).listPriceBuzz)
  if (Number.isFinite(listPrice) && listPrice > eaBuzz(v)) {
    parts.push(
      t('modals.model.versions.badges.priceSaleTooltip', { list: listPrice.toLocaleString() }),
    )
  }
  if ((v as UpdateVersionItem & { acceptsBlueBuzz?: boolean }).acceptsBlueBuzz) {
    parts.push(t('modals.model.versions.badges.priceBlueBuzzTooltip', {}))
  }
  return parts.join(' · ')
}

function isRowSelectableForBatch(v: UpdateVersionItem): boolean {
  return !v.isInLibrary && versionDownloadMode(v) !== 'hidden'
}

function selectDisabledReason(v: UpdateVersionItem): string {
  if (isRowSelectableForBatch(v)) return ''
  if (isOnSiteOnly(v)) {
    return t('modals.model.versions.actions.downloadNotAllowedTooltip', {})
  }
  return t('modals.download.alreadyInLibrary', {})
}

function toggleSelectMode(): void {
  selectMode.value = !selectMode.value
  openMenuVersionId.value = null
  if (!selectMode.value) selectedIds.value = []
}

function toggleSelectVersion(v: UpdateVersionItem): void {
  if (!isRowSelectableForBatch(v)) return
  if (selectedIds.value.includes(v.versionId)) {
    selectedIds.value = selectedIds.value.filter((id) => id !== v.versionId)
  } else {
    selectedIds.value = [...selectedIds.value, v.versionId]
  }
}

function toggleSelectAllVersions(): void {
  if (allEligibleSelected.value) {
    const eligible = new Set(filtered.value.filter(isRowSelectableForBatch).map((v) => v.versionId))
    selectedIds.value = selectedIds.value.filter((id) => !eligible.has(id))
    return
  }
  const ids = filtered.value.filter(isRowSelectableForBatch).map((v) => v.versionId)
  const merged = new Set([...selectedIds.value, ...ids])
  selectedIds.value = [...merged]
}

function downloadSelectedVersions(): void {
  if (!selectedIds.value.length) return
  emit('download-versions-batch', [...selectedIds.value])
  selectMode.value = false
  selectedIds.value = []
}

async function toggleIgnoreModel(): Promise<void> {
  const id = props.modelId
  if (id === null || !record.value || busyAction.value) return
  busyAction.value = true
  try {
    const next = await modelApi.setModelUpdateIgnored(id, !record.value.shouldIgnore)
    if (next) record.value = next
    else await load(false)
    await invalidateUpdateQueries()
  } catch (err) {
    toast.error(
      err instanceof Error
        ? err.message
        : t('webui.detail.versions.ignoreModelFailed', {}),
    )
  } finally {
    busyAction.value = false
  }
}

async function toggleIgnoreVersion(v: UpdateVersionItem): Promise<void> {
  const id = props.modelId
  if (id === null || busyAction.value) return
  busyAction.value = true
  try {
    const next = await modelApi.setVersionUpdateIgnored(id, v.versionId, !v.shouldIgnore)
    if (next) record.value = next
    else await load(false)
    await invalidateUpdateQueries()
  } catch (err) {
    toast.error(
      err instanceof Error
        ? err.message
        : t('webui.detail.versions.ignoreVersionFailed', {}),
    )
  } finally {
    busyAction.value = false
  }
}

async function invalidateUpdateQueries(): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: modelListPrefixKey(props.apiPrefix) }),
    queryClient.invalidateQueries({ queryKey: [props.apiPrefix || 'loras', 'updates-count'] }),
  ])
}

function toggleVersionMenu(versionId: number): void {
  openMenuVersionId.value = openMenuVersionId.value === versionId ? null : versionId
}

function closeVersionMenu(restoreFocus = false): void {
  const closingId = openMenuVersionId.value
  openMenuVersionId.value = null
  if (restoreFocus && closingId !== null) {
    void nextTick(() => {
      document
        .querySelector<HTMLButtonElement>(`[data-testid="version-more"][data-version-id="${closingId}"]`)
        ?.focus()
    })
  }
}

function onVersionMenuIgnoreClick(v: UpdateVersionItem): void {
  closeVersionMenu(false)
  void toggleIgnoreVersion(v)
}

function onVersionMenuDocPointerDown(event: Event): void {
  const target = event.target instanceof Element ? event.target : null
  if (!target?.closest('[data-version-more-menu]')) closeVersionMenu(false)
}

function onVersionMenuDocKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && openMenuVersionId.value !== null) {
    event.stopPropagation()
    closeVersionMenu(true)
  }
}

function removeVersionMenuListeners(): void {
  document.removeEventListener('pointerdown', onVersionMenuDocPointerDown, true)
  document.removeEventListener('keydown', onVersionMenuDocKeydown, true)
}

watch(openMenuVersionId, (id) => {
  removeVersionMenuListeners()
  if (id !== null) {
    document.addEventListener('pointerdown', onVersionMenuDocPointerDown, true)
    document.addEventListener('keydown', onVersionMenuDocKeydown, true)
  }
})

onBeforeUnmount(removeVersionMenuListeners)

function openDelete(v: UpdateVersionItem): void {
  deleteError.value = ''
  deleteTarget.value = v
}

function cancelDelete(): void {
  if (deleteBusy.value) return
  deleteTarget.value = null
  deleteError.value = ''
}

function emitDeletedLocal(path: string, replacementPath?: string): void {
  if (replacementPath) emit('deleted-local', path, replacementPath)
  else emit('deleted-local', path)
}

async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value
  if (!target || !target.filePath || deleteBusy.value) return
  const path = target.filePath
  const deletedBase = String(target.baseModel ?? '').trim().toLowerCase()
  const candidates = (record.value?.versions || []).filter(
    (item) => item.isInLibrary && Boolean(item.filePath) && item.filePath !== path,
  )
  const sameBaseCandidate = candidates.find(
    (item) => String(item.baseModel ?? '').trim().toLowerCase() === deletedBase,
  )
  const replacementPath = (sameBaseCandidate || candidates[0])?.filePath || undefined
  deleteBusy.value = true
  deleteError.value = ''
  try {
    const res = await modelApi.deleteModel(path)
    const batchIds = collectBatchIds(res)
    deleteTarget.value = null
    toast.info(t('webui.detail.versions.deletedStagedAll', {}), {
      duration: resolveUndoToastDurationMs(res),
      fixedDeadline: true,
      actionLabel: t('toast.undo.action', {}),
      onAction: async () => {
        try {
          for (const id of batchIds) await undoDeleteBatch(id)
          toast.success(t('webui.detail.versions.restored', {}))
          await load(false)
          emitDeletedLocal(path, replacementPath)
        } catch {
          toast.error(t('webui.duplicates.undoFailed', {}))
        }
      },
    })
    emitDeletedLocal(path, replacementPath)
    await load(false)
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : String(err)
  } finally {
    deleteBusy.value = false
  }
}

watch(() => [batchSummaryState.summary, batchSummaryState.completedTick], () => {
  void load(false)
})
</script>

<template>
  <div class="space-y-3" data-testid="rich-versions-panel">
    <div
      v-if="modelId === null"
      class="rounded-xl border border-line bg-surface p-3.5 text-xs text-muted"
      data-testid="rich-versions-no-model"
    >
      {{ t('modals.model.versions.missingModelId', {}) }}
    </div>

    <template v-else>
      <!-- F03 multi-select bar replaces the unified toolbar -->
      <div
        v-if="selectMode"
        class="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-accent-border bg-accent-soft/20 px-2.5 py-1.5"
        data-testid="versions-multi-bar"
      >
        <div class="flex items-center gap-2.5">
          <span class="text-xs font-semibold text-ink">
            {{ t('webui.detail.versions.selectedCount', { count: selectedIds.length }) }}
          </span>
          <button
            type="button"
            class="text-xs font-medium text-accent hover:underline"
            data-testid="versions-select-all"
            @click="toggleSelectAllVersions"
          >
            {{ t('modals.download.selectAll', {}) }} ({{ eligibleCount }})
          </button>
        </div>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover"
            data-testid="versions-exit-select"
            @click="toggleSelectMode"
          >
            {{ t('webui.detail.versions.exitSelection', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded-md bg-accent px-2.5 text-xs font-semibold text-accent-ink hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-45"
            :disabled="selectedIds.length === 0"
            data-testid="versions-download-selected"
            @click="downloadSelectedVersions"
          >
            <Download :size="14" :stroke-width="1.8" aria-hidden="true" />
            <span>{{ t('modals.model.versions.actions.download', {}) }} ({{ selectedIds.length }})</span>
          </button>
        </div>
      </div>

      <!-- F02 unified toolbar strip -->
      <div
        v-else
        class="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-line bg-surface-2/60 px-2.5 py-1.5"
        data-testid="versions-toolbar"
      >
        <div class="flex items-center gap-2.5">
          <button
            type="button"
            role="switch"
            class="inline-flex items-center gap-1.5 rounded text-xs text-ink-soft transition-colors hover:text-ink disabled:opacity-45"
            :aria-checked="Boolean(record?.shouldIgnore)"
            :disabled="busyAction || !record"
            :title="t('modals.model.versions.actions.ignoreModelUpdates', {})"
            data-testid="versions-ignore-model"
            @click="toggleIgnoreModel"
          >
            <span
              class="relative inline-block h-4 w-7 rounded-full transition-colors"
              :class="record?.shouldIgnore ? 'bg-accent' : 'bg-line-strong'"
              aria-hidden="true"
            >
              <span
                class="absolute left-[3px] top-[2.5px] size-[11px] rounded-full transition-transform duration-150"
                :class="record?.shouldIgnore ? 'translate-x-[11px] bg-accent-ink' : 'translate-x-0 bg-muted'"
              />
            </span>
            <span>{{ t('webui.detail.versions.ignoreUpdates', {}) }}</span>
          </button>

          <span class="h-4 w-px bg-line" aria-hidden="true" />

          <div
            class="flex rounded-md bg-ground p-0.5"
            role="group"
            :aria-label="t('modals.model.versions.filters.label', {})"
          >
            <button
              type="button"
              class="lm-t-label h-[22px] rounded px-2 transition-colors"
              :class="filterMode === 'same-base' ? 'bg-active font-semibold text-ink' : 'text-muted hover:text-ink'"
              :aria-pressed="filterMode === 'same-base'"
              :title="t('modals.model.versions.filters.tooltip.showSameBaseVersions', {})"
              data-testid="versions-filter-same-base"
              @click="setFilterMode('same-base')"
            >
              {{ t('modals.model.versions.filters.state.showSameBase', {}) }}
            </button>
            <button
              type="button"
              class="lm-t-label h-[22px] rounded px-2 transition-colors"
              :class="filterMode === 'all' ? 'bg-active font-semibold text-ink' : 'text-muted hover:text-ink'"
              :aria-pressed="filterMode === 'all'"
              :title="t('modals.model.versions.filters.tooltip.showAllVersions', {})"
              data-testid="versions-filter-all"
              @click="setFilterMode('all')"
            >
              {{ t('header.filter.all', {}) }}
            </button>
          </div>
        </div>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="inline-flex size-7 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-hover hover:text-ink"
            :aria-label="t('webui.detail.versions.selectVersions', {})"
            :title="t('webui.detail.versions.selectVersions', {})"
            :aria-pressed="selectMode"
            data-testid="versions-select-toggle"
            @click="toggleSelectMode"
          >
            <SquareCheck :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="inline-flex size-7 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            :disabled="loading"
            :aria-label="t('common.actions.refresh', {})"
            :title="t('webui.detail.versions.refreshTooltip', {})"
            data-testid="rich-versions-refresh"
            @click="load(true)"
          >
            <RefreshCw :size="14" :stroke-width="1.8" :class="loading ? 'animate-spin' : ''" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-md px-2 text-xs font-medium text-muted transition-colors hover:text-ink hover:underline disabled:opacity-45"
            :disabled="modelId == null"
            :title="t('modals.model.versions.actions.viewLocalTooltip', {})"
            data-testid="versions-view-local"
            @click="emit('view-local-versions', { filterMode: filterMode, baseModel: effectiveCurrentBaseModel })"
          >
            {{ t('modals.model.versions.actions.viewLocalVersions', {}) }}
          </button>
        </div>
      </div>

      <!-- F03 loading skeleton matching version row geometry -->
      <div v-if="loading && !record" class="space-y-2" role="status" data-testid="rich-versions-loading">
        <span class="sr-only">{{ t('modals.model.loading.versions', {}) }}</span>
        <div
          v-for="n in 3"
          :key="n"
          class="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5"
          data-testid="rich-version-skeleton"
        >
          <div class="h-[60px] w-12 flex-none animate-pulse rounded-lg bg-surface-2" />
          <div class="flex flex-1 flex-col gap-2">
            <div class="h-3 w-1/2 animate-pulse rounded bg-surface-2" />
            <div class="h-2.5 w-4/5 animate-pulse rounded bg-surface-2/70" />
          </div>
        </div>
      </div>

      <!-- F03 load error state -->
      <div
        v-else-if="error && !record"
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/35 bg-danger/10 px-3.5 py-3"
        data-testid="rich-versions-error"
      >
        <p class="min-w-0 text-xs text-danger">{{ error }}</p>
        <button
          type="button"
          class="inline-flex h-7 items-center rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover"
          data-testid="rich-versions-retry"
          @click="load(false)"
        >
          {{ t('modals.autoOrganizePreview.retry', {}) }}
        </button>
      </div>

      <template v-else>
        <p v-if="error" class="text-xs text-danger">{{ error }}</p>

        <!-- F03 empty state: no version history at all vs filtered empty -->
        <div
          v-if="!filtered.length"
          class="rounded-xl border border-dashed border-line-strong bg-surface/50 px-4 py-5 text-center"
          data-testid="rich-versions-empty"
        >
          <p class="text-xs font-semibold text-ink">
            {{ isFilteredEmpty ? t('modals.model.versions.filters.empty', {}) : t('modals.model.versions.empty', {}) }}
          </p>
          <button
            v-if="isFilteredEmpty && filterMode !== 'all'"
            type="button"
            class="mt-3 inline-flex h-7 items-center rounded-md border border-accent-border bg-accent-soft px-2.5 text-xs font-semibold text-accent hover:bg-accent/15"
            data-testid="versions-show-all"
            @click="setFilterMode('all')"
          >
            {{ t('webui.detail.versions.showAllVersions', {}) }}
          </button>
        </div>

        <ul
          v-else
          ref="versionsListEl"
          class="space-y-2"
          :style="actionListStyle"
          data-testid="rich-versions-list"
        >
          <template v-for="(v, idx) in filtered" :key="v.versionId">
            <li
              v-if="idx === localDividerIndex"
              role="separator"
              class="my-1 border-t border-line"
              data-testid="versions-local-divider"
            />
            <li
              class="flex items-center gap-3 rounded-xl border px-3 py-2.5"
            :class="[
              v.versionId === currentVersionId
                ? 'border-accent-border bg-accent-soft/30'
                : selectMode && selectedIds.includes(v.versionId)
                  ? 'border-accent-border bg-accent-soft/15'
                  : 'border-line bg-surface',
              v.shouldIgnore ? 'opacity-[0.55] rich-version-row--ignored' : '',
            ]"
            :data-version-id="v.versionId"
            :data-current="v.versionId === currentVersionId ? 'true' : 'false'"
            data-testid="rich-version-row"
          >
            <span
              v-if="selectMode"
              class="flex flex-none items-center"
              :title="selectDisabledReason(v) || undefined"
            >
              <input
                type="checkbox"
                class="size-4 accent-accent"
                :class="isRowSelectableForBatch(v) ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'"
                :checked="selectedIds.includes(v.versionId)"
                :disabled="!isRowSelectableForBatch(v)"
                :aria-label="v.name"
                data-testid="version-select-checkbox"
                :data-version-id="v.versionId"
                @change="toggleSelectVersion(v)"
              >
            </span>

            <video
              v-if="v.previewUrl && isVideoPreviewUrl(v.previewUrl) && !failedThumbIds.includes(v.versionId)"
              :src="videoFirstFrameUrl(v.previewUrl)"
              muted
              playsinline
              preload="metadata"
              class="h-[60px] w-12 flex-none rounded-lg bg-ground object-cover object-top"
              data-testid="version-thumb-video"
              @error="failedThumbIds = [...failedThumbIds, v.versionId]"
            />
            <img
              v-else-if="v.previewUrl && !failedThumbIds.includes(v.versionId)"
              :src="v.previewUrl"
              alt=""
              class="h-[60px] w-12 flex-none rounded-lg object-cover object-top"
              loading="lazy"
              @error="failedThumbIds = [...failedThumbIds, v.versionId]"
            >
            <div
              v-else
              class="flex h-[60px] w-12 flex-none items-center justify-center rounded-lg bg-surface-2 text-muted"
              aria-hidden="true"
              data-testid="version-thumb-placeholder"
            >
              <ImageIcon :size="16" :stroke-width="1.8" />
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="lm-t-base font-semibold text-ink">{{ v.name }}</span>
                <a
                  :href="civitaiVersionUrl(v)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center justify-center text-muted transition-colors hover:text-accent"
                  :title="t('modals.model.versions.actions.viewVersionOnCivitai', {})"
                  :aria-label="t('modals.model.versions.actions.viewVersionOnCivitai', {})"
                  data-testid="version-civitai-link"
                  @click.stop
                >
                  <ExternalLink :size="14" :stroke-width="1.8" aria-hidden="true" />
                </a>
                <span
                  v-if="v.versionId === currentVersionId"
                  class="lm-t-badge inline-flex items-center rounded-[5px] bg-accent px-1.5 py-0.5 font-semibold leading-4 text-accent-ink"
                  data-testid="rich-badge-current"
                >
                  {{ t('recipes.batchImport.current', {}) }}
                </span>
                <span
                  v-for="b in badgesFor(v)"
                  :key="b.kind"
                  :data-testid="'rich-badge-' + b.kind"
                  :class="badgeClass(b.kind)"
                >
                  <Check v-if="b.kind === 'library'" :size="12" :stroke-width="2" aria-hidden="true" />
                  <span>{{ b.label }}</span>
                </span>
              </div>

              <p class="lm-t-label mt-1 font-sans tabular-nums text-muted">
                <span>{{ v.baseModel }}</span>
                <span v-if="formatDate(v.releasedAt)"> · {{ formatDate(v.releasedAt) }}</span>
                <span v-if="formatSize(v.sizeBytes)" class="lm-num-unit"> · {{ formatSize(v.sizeBytes) }}</span>
                <span
                  v-if="!v.isInLibrary && eaBuzz(v) > 0"
                  data-testid="version-buzz-price"
                  class="text-amber"
                  :title="buzzTooltip(v)"
                > · {{ eaBuzz(v) }} Buzz</span>
              </p>

              <template v-if="!selectMode">
                <!-- F03 slim inline progress replacing action buttons while running -->
                <div
                  v-if="showInlineProgress(v)"
                  class="mt-2"
                  data-testid="version-download-progress"
                  :data-version-id="v.versionId"
                >
                  <div class="flex items-center justify-between gap-2">
                    <div class="lm-t-micro flex min-w-0 items-center gap-2 font-mono">
                      <span v-if="inlineFor(v)?.progress !== null" class="font-semibold text-accent">{{ Math.round(inlineFor(v)?.progress ?? 0) }}%</span>
                      <span v-else class="text-ink-soft">{{ inlineFor(v)?.detail || t('webui.detail.versions.downloading', {}) }}</span>
                      <span v-if="inlineFor(v)?.bytesLabel" class="truncate text-muted">{{ inlineFor(v)?.bytesLabel }}</span>
                    </div>
                    <button
                      type="button"
                      class="lm-t-label inline-flex h-6 flex-none items-center rounded-md border border-line bg-surface px-2 font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
                      data-testid="version-download-cancel"
                      :disabled="inlineFor(v)?.canCancel === false"
                      @click="onCancelInline(inlineFor(v)!)"
                    >{{ inlineFor(v)?.canCancel === false ? t('common.status.cancelling', {}) : t('common.actions.cancel', {}) }}</button>
                  </div>
                  <div class="mt-1.5 h-1 w-full overflow-hidden rounded bg-line">
                    <div
                      class="h-full rounded bg-accent transition-[width] duration-200"
                      :class="{ 'w-full animate-pulse': inlineFor(v)?.progress === null }"
                      :style="inlineFor(v)?.progress !== null ? { width: `${Math.min(100, Math.max(0, inlineFor(v)?.progress ?? 0))}%` } : undefined"
                    />
                  </div>
                </div>

                <!-- F03 dismissible inline error strip with Unlock + Retry -->
                <div
                  v-else-if="inlineErrorFor(v)"
                  class="mt-2 rounded-lg border border-danger/35 bg-danger/10 px-2.5 py-2 text-xs text-danger"
                  data-testid="version-download-error"
                  :data-version-id="v.versionId"
                >
                  <p class="leading-relaxed">{{ inlineErrorFor(v)?.errorText || inlineErrorFor(v)?.detail }}</p>
                  <div class="mt-2 flex flex-wrap items-center gap-1.5">
                    <a
                      v-if="inlineErrorFor(v)?.earlyAccess"
                      :href="inlineErrorFor(v)?.earlyAccessUrl || civitaiVersionUrl(v)"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-7 items-center gap-1 rounded-md border border-amber/40 bg-amber/10 px-2.5 text-xs font-medium text-amber hover:underline"
                      data-testid="version-download-ea-link"
                    >{{ t('webui.download.unlockOnCivitai', {}) }}<ExternalLink :size="12" :stroke-width="2" aria-hidden="true" /></a>
                    <button
                      type="button"
                      class="inline-flex h-7 items-center rounded-md border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover"
                      data-testid="version-download-error-retry"
                      @click="onDirectDownload(v)"
                    >{{ t('modals.autoOrganizePreview.retry', {}) }}</button>
                    <button
                      type="button"
                      class="ml-auto inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
                      :aria-label="t('common.actions.close', {})"
                      data-testid="version-download-error-dismiss"
                      @click="dismissInlineVersionDownload(v.versionId)"
                    ><X :size="14" :stroke-width="1.8" aria-hidden="true" /></button>
                  </div>
                </div>

                <!-- Normal row action buttons inside right column -->
                <div v-else class="mt-2 flex flex-wrap items-center justify-end gap-1.5">
                  <!-- On-site-only: disabled Download with reason -->
                  <template v-if="isOnSiteOnly(v)">
                    <button
                      type="button"
                      disabled
                      :class="[ROW_BTN, 'border-line bg-surface-2 text-muted disabled:cursor-not-allowed disabled:opacity-60']"
                      :title="t('modals.model.versions.actions.downloadNotAllowedTooltip', {})"
                      data-testid="version-download-disabled"
                    >
                      <Download :size="14" :stroke-width="1.8" aria-hidden="true" />
                      <span>{{ t('modals.model.versions.actions.download', {}) }}</span>
                    </button>
                  </template>

                  <!-- In library: Delete + optional N files -->
                  <template v-else-if="v.isInLibrary">
                    <button
                      v-if="v.filePath"
                      type="button"
                      :class="[ROW_BTN, 'border-line-strong bg-surface-2 text-muted hover:border-danger/40 hover:bg-danger/10 hover:text-danger']"
                      :data-version-id="v.versionId"
                      data-testid="version-delete-local"
                      :title="t('modals.model.versions.actions.deleteTooltip', {})"
                      @click="openDelete(v)"
                    >
                      <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
                      <span>{{ t('modals.model.versions.actions.delete', {}) }}</span>
                    </button>
                    <button
                      v-if="versionDownloadMode(v) !== 'hidden' && v.fileCount && v.fileCount > 1"
                      type="button"
                      :class="[ROW_BTN, 'border-line-strong bg-surface-2 text-ink-soft hover:bg-hover hover:text-ink']"
                      :data-mode="'files'"
                      :data-version-id="v.versionId"
                      data-testid="version-download-files"
                      :title="t('modals.model.versions.actions.downloadChooseFilesTooltip', {})"
                      @click="emit('open-version-wizard', v, 'files')"
                    ><span>{{ v.fileCount }} {{ t('modals.download.fileSelection.files', {}) }}</span></button>
                  </template>

                  <!-- Remote downloadable: primary Download (primary weight file) + N files wizard -->
                  <template v-else>
                    <button
                      type="button"
                      :class="[ROW_BTN, 'border-line-strong bg-surface-2 text-ink hover:bg-hover']"
                      :data-version-id="v.versionId"
                      data-testid="version-download"
                      :title="t('modals.model.versions.actions.downloadTooltip', {})"
                      @click="onDirectDownload(v)"
                    >
                      <Download :size="14" :stroke-width="1.8" aria-hidden="true" />
                      <span>{{ t('modals.model.versions.actions.download', {}) }}</span>
                    </button>
                    <button
                      v-if="v.fileCount && v.fileCount > 1"
                      type="button"
                      :class="[ROW_BTN, 'border-line-strong bg-surface-2 text-ink-soft hover:bg-hover hover:text-ink']"
                      :data-mode="'files'"
                      :data-version-id="v.versionId"
                      data-testid="version-download-files"
                      :title="t('modals.model.versions.actions.downloadChooseFilesTooltip', {})"
                      @click="emit('open-version-wizard', v, 'files')"
                    ><span>{{ v.fileCount }} {{ t('modals.download.fileSelection.files', {}) }}</span></button>
                  </template>

                  <!-- Overflow menu holds Ignore / Unignore so ignored rows never show a duplicate Ignore button. -->
                  <div class="relative" data-version-more-menu>
                    <button
                      type="button"
                      class="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
                      :class="openMenuVersionId === v.versionId ? 'bg-hover text-ink' : ''"
                      :aria-label="t('modelCard.actions.moreActions', {})"
                      :title="t('modelCard.actions.moreActions', {})"
                      aria-haspopup="menu"
                      :aria-expanded="openMenuVersionId === v.versionId ? 'true' : 'false'"
                      data-testid="version-more"
                      :data-version-id="v.versionId"
                      @click="toggleVersionMenu(v.versionId)"
                    >
                      <Ellipsis :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <div
                      v-if="openMenuVersionId === v.versionId"
                      role="menu"
                      class="absolute bottom-full right-0 z-30 mb-1 min-w-[150px] rounded-lg border border-line-strong bg-surface p-1 shadow-[var(--lm-menu-shadow)]"
                      data-testid="version-more-menu"
                      :data-version-id="v.versionId"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        class="flex h-7 w-full items-center rounded-md px-2.5 text-left text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
                        :disabled="busyAction"
                        :data-version-id="v.versionId"
                        :data-ignored="v.shouldIgnore ? 'true' : 'false'"
                        :title="v.shouldIgnore
                          ? t('modals.model.versions.actions.unignoreTooltip', {})
                          : t('modals.model.versions.actions.ignoreTooltip', {})"
                        data-testid="version-ignore"
                        @click="onVersionMenuIgnoreClick(v)"
                      >
                        {{ v.shouldIgnore ? t('modals.model.versions.actions.unignore', {}) : t('modals.model.versions.actions.ignore', {}) }}
                      </button>
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </li>
          </template>
        </ul>
      </template>
    </template>

    <ModelConfirmDialog
      :open="Boolean(deleteTarget)"
      kind="delete"
      :model-name="deleteTarget?.name || ''"
      :file-path="deleteTarget?.filePath || ''"
      :size-bytes="deleteTarget?.sizeBytes ?? null"
      :preview-url="deleteTarget?.previewUrl || ''"
      :busy="deleteBusy"
      :error="deleteError"
      @confirm="confirmDelete"
      @cancel="cancelDelete"
    />
  </div>
</template>

<style scoped>
.rich-version-row--ignored {
  opacity: 0.55;
}
.lm-version-action-btn {
  min-width: var(--lm-version-action-min-w, 0px);
}
</style>
