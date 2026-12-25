<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { LoaderCircle, X } from '@lucide/vue'
import { t } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import {
  downloadWorkflowFromCivitai,
  fetchCivitaiWorkflowVersionById,
  fetchCivitaiWorkflowVersions,
  fetchWorkflowDownloadProgress,
} from '@/api/workflows'
import type { WorkflowDownloadPayload } from '@/api/workflows'
import type { CivitaiVersion } from '@/api/types'
import {
  buildWorkflowFileParams,
  formatDateShort,
  parseCivitaiInput,
  pickDefaultWorkflowFile,
  resolveMoveTargetPath,
} from '../utils'

const props = withDefaults(
  defineProps<{
    open: boolean
    workflowPath?: string
    defaultFolder?: string
  }>(),
  {
    workflowPath: '',
    defaultFolder: '',
  },
)

const emit = defineEmits<{
  close: []
  downloaded: []
}>()

const ui = useUiStore()
const toasts = useToastStore()

const urlInput = ref('')
const idKind = ref<'model' | 'version'>('model')
const versions = ref<CivitaiVersion[]>([])
const selectedVersionId = ref('')
const selectedFileIndex = ref(0)
const relativePath = ref('')
const loadingVersions = ref(false)
const versionsError = ref('')

const downloading = ref(false)
const progress = ref(0)
const downloadError = ref('')

let pollTimer: ReturnType<typeof setInterval> | null = null

const selectedVersion = computed(() =>
  versions.value.find((v) => String(v.id) === String(selectedVersionId.value)) || null,
)

const versionFiles = computed<Array<Record<string, unknown>>>(() => {
  const files = selectedVersion.value?.files
  return Array.isArray(files) ? (files as Array<Record<string, unknown>>) : []
})

const selectedFile = computed<Record<string, unknown> | null>(
  () => versionFiles.value[selectedFileIndex.value] || null,
)

const modelRoot = computed(() => {
  if (props.workflowPath && props.workflowPath.trim()) return props.workflowPath.trim()
  return typeof ui.settings.workflow_path === 'string' ? ui.settings.workflow_path.trim() : ''
})

watch(
  () => props.open,
  (open) => {
    if (open) {
      relativePath.value = props.defaultFolder || ''
      downloadError.value = ''
    } else {
      stopProgressPolling()
    }
  },
  { immediate: true },
)

watch(
  () => props.defaultFolder,
  (value) => {
    if (props.open) relativePath.value = value || ''
  },
)

function stopProgressPolling(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function onUrlInput(): void {
  const parsed = parseCivitaiInput(urlInput.value)
  if (parsed.versionId && !parsed.modelId) idKind.value = 'version'
  else if (parsed.modelId && !parsed.versionId) idKind.value = 'model'
}

function defaultFileIndexFor(version: CivitaiVersion | null): number {
  if (!version || !Array.isArray(version.files)) return 0
  const files = version.files as Array<Record<string, unknown>>
  const preferred = pickDefaultWorkflowFile(files)
  const idx = preferred ? files.indexOf(preferred) : 0
  return idx >= 0 ? idx : 0
}

function applyVersions(list: CivitaiVersion[], preferredVersionId?: string): void {
  versions.value = Array.isArray(list) ? list : []
  if (!versions.value.length) {
    selectedVersionId.value = ''
    selectedFileIndex.value = 0
    versionsError.value = t('modulePages.workflowsNoVersions', {})
    return
  }
  const preferred =
    preferredVersionId &&
    versions.value.find((v) => String(v.id) === String(preferredVersionId))
  const chosen = preferred || versions.value[0]!
  selectedVersionId.value = String(chosen.id)
  selectedFileIndex.value = defaultFileIndexFor(chosen)
}

async function loadVersions(): Promise<void> {
  const raw = urlInput.value.trim()
  versionsError.value = ''
  downloadError.value = ''
  if (!raw) {
    versionsError.value = t('modals.download.errors.invalidUrl', {})
    return
  }
  const parsed = parseCivitaiInput(raw)
  const explicitKind = idKind.value
  loadingVersions.value = true
  try {
    if (explicitKind === 'version' || (parsed.versionId && !parsed.modelId)) {
      const versionId = parsed.versionId || (/^\d+$/.test(raw) ? raw : '')
      if (!versionId) throw new Error('Missing version ID')
      const version = await fetchCivitaiWorkflowVersionById(versionId)
      applyVersions([version], String(version.id))
      idKind.value = 'version'
      return
    }

    const modelId = parsed.modelId || raw
    if (!/^\d+$/.test(String(modelId))) {
      throw new Error('Invalid model or version ID')
    }
    try {
      const list = await fetchCivitaiWorkflowVersions(modelId)
      applyVersions(list, parsed.versionId)
      idKind.value = 'model'
    } catch (listError) {
      // A bare numeric input may be a version ID rather than a model ID; or a
      // modelVersionId link may belong to a resource whose type check failed.
      const fallbackVersionId = parsed.versionId || (/^\d+$/.test(raw) ? raw : '')
      if (!fallbackVersionId) throw listError
      const version = await fetchCivitaiWorkflowVersionById(fallbackVersionId)
      applyVersions([version], String(version.id))
      selectedVersionId.value = String(version.id)
    }
  } catch (error) {
    versions.value = []
    selectedVersionId.value = ''
    const params = { message: (error as Error)?.message || String(error) }
    versionsError.value = t('modulePages.workflowsLoadVersionsError', params)
  } finally {
    loadingVersions.value = false
  }
}

function onVersionChange(): void {
  selectedFileIndex.value = defaultFileIndexFor(selectedVersion.value)
}

function toNumericId(value: number | string | undefined): number | string {
  if (value === undefined || value === null || value === '') return ''
  const n = Number(value)
  return Number.isFinite(n) ? n : String(value)
}

function startProgressPolling(downloadId: string): void {
  stopProgressPolling()
  pollTimer = setInterval(() => {
    void fetchWorkflowDownloadProgress(downloadId).then((snap) => {
      if (snap && typeof snap.progress === 'number' && Number.isFinite(snap.progress)) {
        progress.value = Math.max(0, Math.min(100, Math.round(snap.progress)))
      }
    })
  }, 1000)
}

async function startDownload(): Promise<void> {
  if (downloading.value) return
  const version = selectedVersion.value
  const file = selectedFile.value
  if (!version || !file) {
    downloadError.value = t('modulePages.workflowsDownloadNeedVersion', {})
    return
  }
  const root = modelRoot.value
  if (!root) {
    downloadError.value = t('workflows.modals.move.noRoots', {})
    return
  }

  let cleanRelative = relativePath.value.trim().replace(/^[/\\]+|[/\\]+$/g, '')
  try {
    resolveMoveTargetPath(root, cleanRelative)
  } catch {
    downloadError.value = t('modulePages.workflowsMoveInvalid', {})
    return
  }

  const parsed = parseCivitaiInput(urlInput.value)
  const versionModelId = (version as Record<string, unknown>).modelId as number | string | undefined
  const rawModelId =
    idKind.value === 'version' ? undefined : toNumericId(versionModelId ?? parsed.modelId)

  const downloadId = `wf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const payload: WorkflowDownloadPayload = {
    ...(rawModelId !== '' && rawModelId !== undefined ? { model_id: rawModelId } : {}),
    model_version_id: toNumericId(version.id),
    model_root: root,
    relative_path: cleanRelative,
    use_default_paths: false,
    use_save_dir_as_root: false,
    download_id: downloadId,
    file_params: buildWorkflowFileParams(file),
  }

  downloading.value = true
  progress.value = 0
  downloadError.value = ''
  startProgressPolling(downloadId)
  try {
    const result = await downloadWorkflowFromCivitai(payload)
    if (result.cancelled) {
      toasts.info(t('toast.downloads.downloadStopped', {}))
      return
    }
    progress.value = 100
    toasts.success(t('modulePages.workflowsDownloadSuccess', {}))
    emit('downloaded')
    emit('close')
  } catch (error) {
    const params = { message: (error as Error)?.message || String(error) }
    downloadError.value = t('modulePages.workflowsDownloadFailedMsg', params)
    toasts.error(downloadError.value)
  } finally {
    stopProgressPolling()
    downloading.value = false
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape' && !downloading.value) {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  stopProgressPolling()
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[96] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      data-testid="workflow-download-overlay"
      @click.self="!downloading && emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="workflow-download-title"
        class="w-[min(620px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]"
        data-testid="workflow-download-dialog"
      >
        <div class="flex items-center justify-between gap-3">
          <h2 id="workflow-download-title" class="text-[16px] font-semibold text-ink">
            {{ t('modulePages.workflowsDownloadTitle', {}) }}
          </h2>
          <button
            type="button"
            class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-40"
            :disabled="downloading"
            :aria-label="t('common.actions.close', {})"
            data-testid="download-dialog-close"
            @click="emit('close')"
          >
            <X :size="17" />
          </button>
        </div>

        <div class="mt-4">
          <label class="mb-1.5 block text-[12px] font-medium text-ink-soft">{{ t('modulePages.workflowsDownloadUrlLabel', {}) }}</label>
          <div class="flex flex-wrap items-center gap-2">
            <input
              v-model="urlInput"
              type="text"
              class="h-9 min-w-[200px] flex-1 rounded-lg border border-line bg-ground px-3 text-[12.5px] text-ink outline-none focus:border-accent-border"
              :placeholder="t('modulePages.workflowsDownloadUrlPlaceholder', {})"
              data-testid="civitai-url-input"
              @input="onUrlInput"
              @keydown.enter.prevent="loadVersions"
            >
            <select
              v-model="idKind"
              class="h-9 rounded-lg border border-line bg-ground px-2 text-[12px] text-ink outline-none"
              :title="t('modulePages.workflowsDownloadUrlLabel', {})"
              data-testid="civitai-id-kind"
            >
              <option value="model">{{ t('modulePages.workflowsIdKindModel', {}) }}</option>
              <option value="version">{{ t('modulePages.workflowsIdKindVersion', {}) }}</option>
            </select>
            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-50"
              :disabled="loadingVersions || downloading"
              data-testid="load-versions-btn"
              @click="loadVersions"
            >
              <LoaderCircle v-if="loadingVersions" :size="14" class="animate-spin" />
              {{ loadingVersions ? t('modulePages.workflowsFetchingVersions', {}) : t('modulePages.workflowsFetchVersions', {}) }}
            </button>
          </div>
        </div>

        <p v-if="versionsError" role="alert" class="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="download-versions-error">
          {{ versionsError }}
        </p>

        <div v-if="versions.length" class="mt-4 grid gap-3">
          <div>
            <label class="mb-1.5 block text-[12px] font-medium text-ink-soft">{{ t('modulePages.workflowsVersionLabel', {}) }}</label>
            <select
              v-model="selectedVersionId"
              class="h-9 w-full rounded-lg border border-line bg-ground px-3 text-[12.5px] text-ink outline-none"
              data-testid="download-version-select"
              @change="onVersionChange"
            >
              <option v-for="version in versions" :key="version.id" :value="String(version.id)">
                {{ version.name || String(version.id) }} — {{ formatDateShort(version.publishedAt || version.createdAt) || t('common.status.unknown', {}) }}
              </option>
            </select>
            <p v-if="selectedVersion" class="mt-1 text-[11.5px] text-muted" data-testid="selected-version-meta">
              {{ selectedVersion.baseModel || '' }}
              {{ selectedVersion.publishedAt || selectedVersion.createdAt ? ' · ' + formatDateShort(selectedVersion.publishedAt || selectedVersion.createdAt) : '' }}
            </p>
          </div>

          <div>
            <label class="mb-1.5 block text-[12px] font-medium text-ink-soft">{{ t('modulePages.workflowsFileLabel', {}) }}</label>
            <select
              v-model.number="selectedFileIndex"
              class="h-9 w-full rounded-lg border border-line bg-ground px-3 text-[12.5px] text-ink outline-none"
              data-testid="download-file-select"
            >
              <option v-for="(file, index) in versionFiles" :key="String(file.id ?? index)" :value="index">
                {{ String(file.name || index) }} · {{ String(file.type || '') }}
              </option>
            </select>
          </div>
        </div>

        <div class="mt-4">
          <label class="mb-1.5 block text-[12px] font-medium text-ink-soft">{{ t('modulePages.workflowsTargetSubfolder', {}) }}</label>
          <input
            v-model="relativePath"
            type="text"
            class="h-9 w-full rounded-lg border border-line bg-ground px-3 text-[12.5px] text-ink outline-none focus:border-accent-border"
            :placeholder="t('modulePages.workflowsMovePlaceholder', {})"
            :title="t('modulePages.workflowsMoveHint', {})"
            :disabled="downloading"
            data-testid="download-subfolder"
          >
        </div>

        <div v-if="downloading" class="mt-4" data-testid="download-progress-box">
          <div class="mb-1.5 flex justify-between text-[12px] font-medium text-ink-soft">
            <span>{{ t('modulePages.workflowsDownloadProgress', { progress }) }}</span>
          </div>
          <div class="h-2 w-full overflow-hidden rounded-full bg-accent/15">
            <div class="h-full bg-accent transition-all" :style="{ width: `${progress}%` }" data-testid="download-progress-bar" />
          </div>
        </div>

        <p v-if="downloadError" role="alert" class="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="download-error">
          {{ downloadError }}
        </p>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            class="h-9 rounded-lg border border-line-strong px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
            :disabled="downloading"
            data-testid="download-cancel-btn"
            @click="emit('close')"
          >
            {{ t('common.actions.cancel', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-[12.5px] font-semibold text-accent-ink disabled:opacity-50"
            :disabled="downloading || !versions.length"
            data-testid="start-download-btn"
            @click="startDownload"
          >
            <LoaderCircle v-if="downloading" :size="14" class="animate-spin" />
            {{ t('modals.download.download', {}) }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
