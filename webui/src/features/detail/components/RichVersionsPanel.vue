<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, RefreshCw } from '@lucide/vue'
import {
  collectBatchIds,
  deleteModelByPath,
  fetchLoraUpdateVersionsRecord,
  setModelUpdateIgnored,
  setVersionUpdateIgnored,
  undoDeleteBatch,
  type UpdateVersionItem,
  type UpdateVersionRecord,
} from '@/api/lora'
import { filterRichVersions, richVersionBadges } from '@/features/library/updateChecks'
import ModelConfirmDialog from '@/features/library/components/ModelConfirmDialog.vue'
import { useToastStore } from '@/stores/toasts'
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

const props = defineProps<{
  modelId: number | null
  currentVersionId: number | null
  baseModel: string
}>()

const emit = defineEmits<{
  'open-version-wizard': [version: UpdateVersionItem, target: 'review' | 'files' | 'destination']
  'download-versions-batch': [versionIds: number[]]
  'view-local-versions': []
  'deleted-local': [filePath: string]
}>()

const toast = useToastStore()
const taskStore = useTaskStore()
const queryClient = useQueryClient()

const filterMode = ref<'same-base' | 'all'>('all')
const selectMode = ref(false)
const selectedIds = ref<number[]>([])
const record = ref<UpdateVersionRecord | null>(null)
const loading = ref(false)
const error = ref('')
const busyAction = ref(false)
const deleteTarget = ref<UpdateVersionItem | null>(null)
const deleteBusy = ref(false)
const deleteError = ref('')

const filtered = computed(() =>
  filterRichVersions(record.value?.versions || [], filterMode.value, props.baseModel),
)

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
    const next = await fetchLoraUpdateVersionsRecord(requestedId, refresh)
    if (props.modelId === requestedId) record.value = next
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
    deleteTarget.value = null
    selectMode.value = false
    selectedIds.value = []
    void load(false)
  },
  { immediate: true },
)

function formatSize(bytes?: number | null): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return ''
  return `${(bytes / 1048576).toFixed(1)} MB`
}

function formatDate(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()
}

function isInlineBusyForRow(v: UpdateVersionItem): boolean {
  return inlineFor(v)?.status === 'running'
}

function inlineFor(v: UpdateVersionItem): InlineVersionDownloadState | null {
  return inlineVersionDownloads[String(v.versionId)] || null
}

function showInlineProgress(v: UpdateVersionItem): boolean {
  const st = inlineFor(v)
  if (!st) return false
  if (st.status === 'running') return true
  return st.status === 'completed' && !v.isInLibrary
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
    onSettled: async () => {
      await Promise.all([
        load(false),
        queryClient.invalidateQueries({ queryKey: ['loras', 'list'] }),
      ])
    },
  })
}

function onCancelInline(st: InlineVersionDownloadState): void {
  if (st.taskId) void taskStore.cancelTask(st.taskId)
}

function badgeClass(kind: string): string {
  switch (kind) {
    case 'library':
      return 'lm-badge lm-badge-library'
    case 'ea':
      return 'lm-badge lm-badge-ea'
    case 'paid':
      return 'lm-badge lm-badge-paid'
    default:
      return 'lm-badge lm-badge-muted'
  }
}

function civitaiVersionUrl(v: UpdateVersionItem): string {
  return `https://civitai.com/models/${props.modelId}?modelVersionId=${v.versionId}`
}

function eaBuzz(v: UpdateVersionItem): number {
  const buzz = Number((v as UpdateVersionItem & { priceBuzz?: number }).priceBuzz || 0)
  return Number.isFinite(buzz) ? buzz : 0
}

function isRowSelectableForBatch(v: UpdateVersionItem): boolean {
  return versionDownloadMode(v) !== 'hidden'
}

function toggleSelectMode(): void {
  selectMode.value = !selectMode.value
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

function selectAllVersions(): void {
  selectedIds.value = filtered.value.filter(isRowSelectableForBatch).map((v) => v.versionId)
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
    const next = await setModelUpdateIgnored(id, !record.value.shouldIgnore)
    if (next) record.value = next
    else await load(false)
  } catch (err) {
    toast.error(
      err instanceof Error
        ? err.message
        : t('webui.detail.versions.ignoreModelFailed', {}, 'Could not update model ignore setting'),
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
    const next = await setVersionUpdateIgnored(id, v.versionId, !v.shouldIgnore)
    if (next) record.value = next
    else await load(false)
  } catch (err) {
    toast.error(
      err instanceof Error
        ? err.message
        : t('webui.detail.versions.ignoreVersionFailed', {}, 'Could not update version ignore setting'),
    )
  } finally {
    busyAction.value = false
  }
}

function openDelete(v: UpdateVersionItem): void {
  deleteError.value = ''
  deleteTarget.value = v
}

function cancelDelete(): void {
  if (deleteBusy.value) return
  deleteTarget.value = null
  deleteError.value = ''
}

async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value
  if (!target || !target.filePath || deleteBusy.value) return
  const path = target.filePath
  deleteBusy.value = true
  deleteError.value = ''
  try {
    const res = await deleteModelByPath(path)
    const batchIds = collectBatchIds(res)
    deleteTarget.value = null
    toast.info(t('webui.detail.versions.deletedStagedAll', {}, 'Removed from library — model file and sidecars staged for 20s undo'), {
      duration: 20000,
      actionLabel: t('toast.undo.action', {}, 'Undo'),
      onAction: async () => {
        try {
          for (const id of batchIds) await undoDeleteBatch(id)
          toast.success(t('webui.detail.versions.restored', {}, 'Restored local file'))
          await load(false)
          emit('deleted-local', path)
        } catch {
          toast.error(t('webui.detail.versions.undoFailed', {}, 'Could not undo delete'))
        }
      },
    })
    emit('deleted-local', path)
    await load(false)
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : String(err)
  } finally {
    deleteBusy.value = false
  }
}

watch(() => batchSummaryState.summary, (s) => {
  if (s) void load(false)
})
</script>

<template>
  <div class="space-y-3" data-testid="rich-versions-panel">
    <div
      v-if="modelId === null"
      class="rounded-xl border border-line bg-surface p-4 text-sm text-muted"
      data-testid="rich-versions-no-model"
    >
      {{ t('webui.detail.versions.noModelId', {}, 'This model has no CivitAI model ID for version tracking.') }}
    </div>

    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="inline-flex rounded-lg border border-line bg-surface p-0.5" role="group" :aria-label="t('webui.detail.versions.filterLabel', {}, 'Version filter')">
          <button
            type="button"
            class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
            :class="filterMode === 'same-base' ? 'bg-accent-soft text-accent' : 'text-ink-soft hover:text-ink'"
            :aria-pressed="filterMode === 'same-base'"
            data-testid="versions-filter-same-base"
            @click="filterMode = 'same-base'"
          >
            {{ t('modals.model.versions.filters.state.showSameBase', {}, 'Same base') }}
          </button>
          <button
            type="button"
            class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
            :class="filterMode === 'all' ? 'bg-accent-soft text-accent' : 'text-ink-soft hover:text-ink'"
            :aria-pressed="filterMode === 'all'"
            data-testid="versions-filter-all"
            @click="filterMode = 'all'"
          >
            {{ t('header.filter.all', {}, 'All') }}
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover disabled:opacity-45"
            :class="selectMode ? 'border-accent-border text-accent' : ''"
            :aria-pressed="selectMode"
            data-testid="versions-select-toggle"
            @click="toggleSelectMode"
          >
            {{ selectMode ? t('webui.detail.versions.exitSelection', {}, 'Exit selection') : t('webui.detail.versions.selectVersions', {}, 'Select versions') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover disabled:opacity-45"
            :disabled="modelId == null"
            :title="t('webui.detail.versions.viewLocalTooltip', {}, 'Filter library to local versions of this model')"
            data-testid="versions-view-local"
            @click="emit('view-local-versions')"
          >
            {{ t('webui.detail.versions.viewLocal', {}, 'View local versions') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover disabled:opacity-45"
            :class="record?.shouldIgnore ? 'border-accent-border text-accent' : ''"
            :aria-pressed="record?.shouldIgnore ? 'true' : 'false'"
            :disabled="busyAction || !record"
            data-testid="versions-ignore-model"
            @click="toggleIgnoreModel"
          >
            {{ record?.shouldIgnore ? t('webui.detail.versions.ignoredModel', {}, 'Ignored model') : t('webui.detail.versions.ignoreModel', {}, 'Ignore model') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover disabled:opacity-45"
            :disabled="loading"
            :title="t('webui.detail.versions.refreshTooltip', {}, 'Refresh versions from CivitAI')"
            data-testid="rich-versions-refresh"
            @click="load(true)"
          >
            <RefreshCw :size="13" :class="loading ? 'animate-spin' : ''" aria-hidden="true" />
            <span>{{ t('common.actions.refresh', {}, 'Refresh') }}</span>
          </button>
        </div>
      </div>

      <p v-if="loading && !record" class="py-4 text-center text-sm text-muted" data-testid="rich-versions-loading">
        {{ t('webui.detail.versions.loading', {}, 'Loading versions…') }}
      </p>

      <div
        v-else-if="error && !record"
        class="space-y-2 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
        data-testid="rich-versions-error"
      >
        <p>{{ error }}</p>
        <button
          type="button"
          class="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink"
          data-testid="rich-versions-retry"
          @click="load(false)"
        >
          {{ t('modals.autoOrganizePreview.retry', {}, 'Retry') }}
        </button>
      </div>

      <template v-else>
        <p v-if="error" class="text-xs text-danger">{{ error }}</p>
        <p v-if="!filtered.length" class="py-4 text-center text-sm text-muted">
          {{ t('webui.detail.versions.empty', {}, 'No versions match this filter.') }}
        </p>
        <div
          v-if="selectMode"
          class="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2/60 p-2 text-xs"
          data-testid="versions-multi-bar"
        >
          <span class="font-medium">{{ selectedIds.length }} {{ t('webui.detail.versions.selectedLabel', {}, 'selected') }}</span>
          <button
            type="button"
            class="font-medium text-accent hover:underline"
            data-testid="versions-select-all"
            @click="selectAllVersions"
          >{{ t('webui.detail.versions.selectAll', {}, 'Select all') }}</button>
          <button
            type="button"
            class="ml-auto inline-flex h-7 items-center rounded-lg bg-accent px-2.5 text-xs font-semibold text-white disabled:pointer-events-none disabled:opacity-45"
            :disabled="selectedIds.length === 0"
            data-testid="versions-download-selected"
            @click="downloadSelectedVersions"
          >{{ t('webui.detail.versions.downloadSelected', {}, 'Download selected') }} ({{ selectedIds.length }})</button>
        </div>
        <ul class="space-y-2.5" data-testid="rich-versions-list">
          <li
            v-for="v in filtered"
            :key="v.versionId"
            class="rounded-xl border p-3"
            :class="[
              v.versionId === currentVersionId ? 'border-accent-border bg-accent-soft/40' : 'border-line bg-surface',
            ]"
            :data-version-id="v.versionId"
            :data-current="v.versionId === currentVersionId ? 'true' : 'false'"
            data-testid="rich-version-row"
          >
            <div class="flex items-start gap-3">
              <input
                v-if="selectMode"
                type="checkbox"
                class="mt-1 size-4 flex-none accent-current"
                data-testid="version-select-checkbox"
                :data-version-id="v.versionId"
                :checked="selectedIds.includes(v.versionId)"
                :disabled="!isRowSelectableForBatch(v)"
                @change="toggleSelectVersion(v)"
              >
              <img
                v-if="v.previewUrl"
                :src="v.previewUrl"
                alt=""
                class="size-12 flex-none rounded-lg object-cover"
                loading="lazy"
              >
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-sm font-semibold text-ink-strong">{{ v.name }}</span>
                  <span
                    v-if="v.versionId === currentVersionId"
                    class="lm-badge lm-badge-current"
                  >
                    {{ t('recipes.batchImport.current', {}, 'Current') }}
                  </span>
                  <span
                    v-for="b in richVersionBadges(v)"
                    :key="b.kind"
                    :data-testid="'rich-badge-' + b.kind"
                    :class="badgeClass(b.kind)"
                  >
                    <Check v-if="b.kind === 'library'" :size="11" :stroke-width="2.6" aria-hidden="true" />
                    <span>{{ b.label }}</span>
                  </span>
                </div>
                <p class="mt-0.5 text-xs text-muted">
                  <span>{{ v.baseModel }}</span>
                  <span v-if="formatDate(v.releasedAt)"> · {{ formatDate(v.releasedAt) }}</span>
                  <span v-if="formatSize(v.sizeBytes)"> · {{ formatSize(v.sizeBytes) }}</span>
                  <span
                    v-if="v.isEarlyAccess && !v.isInLibrary && eaBuzz(v) > 0"
                    data-testid="version-buzz-price"
                    class="text-[11px] font-medium text-amber"
                  > · {{ eaBuzz(v) }} Buzz</span>
                </p>
              </div>
            </div>

            <!-- Direct inline download progress (embedded right in the version row) -->
            <div v-if="showInlineProgress(v)" class="mt-2 w-full rounded-lg border border-accent-border bg-accent-soft/30 p-2.5" data-testid="version-download-progress" :data-version-id="v.versionId">
              <div class="flex items-center justify-between gap-2 text-xs font-medium text-ink">
                <span>{{ inlineFor(v)?.status === 'completed' ? t('webui.detail.versions.finalizing', {}, 'Updating library…') : (inlineFor(v)?.detail || t('webui.detail.versions.downloading', {}, 'Downloading…')) }}</span>
                <div class="flex items-center gap-2">
                  <span v-if="inlineFor(v)?.progress !== null" class="font-mono text-[11px]">{{ Math.round(inlineFor(v)?.progress ?? 0) }}%</span>
                  <button
                    type="button"
                    class="rounded border border-line-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
                    data-testid="version-download-cancel"
                    :disabled="inlineFor(v)?.canCancel === false"
                    @click="onCancelInline(inlineFor(v)!)"
                  >{{ inlineFor(v)?.canCancel === false ? t('webui.download.cancelling', {}, 'Cancelling…') : t('webui.tasks.cancel', {}, 'Cancel') }}</button>
                </div>
              </div>
              <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-ground">
                <div
                  class="h-full rounded-full bg-accent transition-[width] duration-200"
                  :class="{ 'w-full animate-pulse': inlineFor(v)?.progress === null }"
                  :style="inlineFor(v)?.progress !== null ? { width: `${Math.min(100, Math.max(0, inlineFor(v)?.progress ?? 0))}%` } : undefined"
                />
              </div>
              <p v-if="inlineFor(v)?.bytesLabel" class="mt-1 font-mono text-[11px] text-muted">{{ inlineFor(v)?.bytesLabel }}</p>
            </div>

            <div class="flex flex-wrap items-center gap-2 pt-2">
              <!-- Inline download error (stays until dismissed or retried; Download button below retries) -->
              <div v-if="inlineErrorFor(v)" class="mb-1 flex w-full items-start justify-between gap-2 rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-2 text-xs text-danger" data-testid="version-download-error">
                <div>
                  <span>{{ inlineErrorFor(v)?.errorText }}</span>
                  <a
                    v-if="inlineErrorFor(v)?.earlyAccess"
                    :href="inlineErrorFor(v)?.earlyAccessUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="ml-2 font-semibold underline underline-offset-2"
                    data-testid="version-download-ea-link"
                  >{{ t('webui.download.unlockOnCivitai', {}, 'Unlock on CivitAI') }}</a>
                </div>
                <button type="button" class="shrink-0 font-bold leading-none hover:opacity-75" data-testid="version-download-error-dismiss" @click="dismissInlineVersionDownload(v.versionId)">×</button>
              </div>

              <!-- Single-file not in library: direct inline Download + secondary To folder… wizard entry -->
              <template v-if="!selectMode && !showInlineProgress(v) && versionDownloadMode(v) === 'direct'">
                <button
                  type="button"
                  class="inline-flex h-7 items-center rounded-lg bg-accent px-2.5 text-xs font-semibold text-white disabled:pointer-events-none disabled:opacity-45"
                  :data-version-id="v.versionId"
                  data-testid="version-download"
                  @click="onDirectDownload(v)"
                >{{ t('modals.download.download', {}, 'Download') }}</button>
                <button
                  type="button"
                  class="inline-flex h-7 items-center rounded-lg px-1.5 text-xs font-medium text-accent hover:underline"
                  :data-version-id="v.versionId"
                  data-testid="version-download-to-folder"
                  :title="t('webui.download.customFolderHint', {}, 'Open download wizard to pick destination folder')"
                  @click="emit('open-version-wizard', v, 'destination')"
                >{{ t('webui.download.toFolder', {}, 'To folder…') }}</button>
                <a
                  v-if="v.isEarlyAccess && !v.isInLibrary"
                  :href="civitaiVersionUrl(v)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex h-7 items-center text-xs font-medium text-amber hover:underline"
                  data-testid="version-ea-unlock-link"
                >{{ t('webui.download.unlockOnCivitai', {}, 'Unlock on CivitAI') }}</a>
              </template>

              <!-- Multi-file: N files secondary outline entry into wizard File step (also for in-library multi-file) -->
              <button
                v-else-if="!selectMode && !showInlineProgress(v) && versionDownloadMode(v) === 'files'"
                type="button"
                class="inline-flex h-7 items-center rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover disabled:pointer-events-none disabled:opacity-45"
                :data-mode="'files'"
                :data-version-id="v.versionId"
                data-testid="version-download"
                :title="v.isInLibrary ? t('webui.detail.versions.filesPartialHint', {}, 'Some variants are already local — choose remaining files to download') : t('webui.detail.versions.filesChooseHint', {}, 'Choose file variants to download')"
                @click="emit('open-version-wizard', v, 'files')"
              >{{ v.fileCount }} {{ t('modals.download.fileSelection.files', {}, 'files') }}</button>
              <a
                v-if="!selectMode && !showInlineProgress(v) && versionDownloadMode(v) === 'hidden' && !v.isInLibrary"
                :href="civitaiVersionUrl(v)"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex h-7 items-center rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink-soft hover:bg-hover"
                data-testid="version-open-civitai"
              >{{ t('webui.detail.versions.openOnCivitai', {}, 'Open on CivitAI') }}</a>
              <button
                v-if="v.isInLibrary && v.filePath"
                type="button"
                class="inline-flex h-7 items-center rounded-lg border border-line px-2.5 text-xs font-medium text-danger hover:bg-hover"
                :data-version-id="v.versionId"
                data-testid="version-delete-local"
                :title="t('webui.detail.versions.deleteWithSidecarsHint', {}, 'Delete model file and its metadata/preview sidecars from your library (20s undo)')"
                :disabled="isInlineBusyForRow(v)"
                @click="openDelete(v)"
              >
                {{ t('modals.model.versions.actions.delete', {}, 'Delete') }}
              </button>
              <button
                type="button"
                class="inline-flex h-7 items-center rounded-lg border border-line px-2.5 text-xs font-medium text-ink-soft hover:bg-hover disabled:opacity-45"
                :disabled="busyAction || isInlineBusyForRow(v)"
                :data-version-id="v.versionId"
                :data-ignored="v.shouldIgnore ? 'true' : 'false'"
                data-testid="version-ignore"
                @click="toggleIgnoreVersion(v)"
              >
                {{ v.shouldIgnore ? t('webui.detail.versions.unignoreVersion', {}, 'Unignore version') : t('webui.detail.versions.ignoreVersion', {}, 'Ignore version') }}
              </button>
            </div>
          </li>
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

