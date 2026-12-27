import { reactive } from 'vue'
import {
  cancelDownloadById,
  fetchDownloadProgressSnapshot,
  startCivitaiDownload,
  type UpdateVersionItem,
} from '@/api/lora'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import { t } from '@/i18n'
import { runtime } from '@/runtime/adapter'
import { buildCivitaiModelUrl, civitaiHostFromSettings } from '@/lib/civitaiUrl'
import { runSequentialDownloadBatch, defaultOpenDownloadProgress } from './downloadRunner'
import { buildCivitaiDownloadBody, type DownloadDestinationChoice } from './downloadWizard'
import type { BatchDownloadSummary, DownloadJobSpec } from './downloadUiState'

export interface InlineVersionDownloadState {
  versionId: number
  modelId: number
  taskId: string | null
  status: 'running' | 'completed' | 'error' | 'cancelled' | 'skipped'
  progress: number | null
  bytesLabel: string
  detail: string
  canCancel: boolean
  errorText?: string
  earlyAccess?: boolean
  earlyAccessUrl: string
}

/** Per-version reactive state for direct single-file downloads initiated inside detail Versions. */
export const inlineVersionDownloads = reactive<Record<string, InlineVersionDownloadState>>({})

export function inlineDownloadKey(versionId: number): string {
  return String(versionId)
}

export function dismissInlineVersionDownload(versionId: number | string): void {
  delete inlineVersionDownloads[String(versionId)]
}

export type VersionDownloadMode = 'hidden' | 'files' | 'direct'

/** Approved UX rule: in-library single-file hides Download; in-library multi shows N files; single not-in-library downloads directly. */
export function versionDownloadMode(v: Pick<UpdateVersionItem, 'isInLibrary' | 'fileCount' | 'usageControl'>): VersionDownloadMode {
  if (v.usageControl !== undefined && v.usageControl !== 'Download') return 'hidden'
  if (v.isInLibrary) return v.fileCount && v.fileCount > 1 ? 'files' : 'hidden'
  return v.fileCount && v.fileCount > 1 ? 'files' : 'direct'
}

export interface StartInlineDownloadOptions {
  version: { versionId: number | string; name?: string | null }
  modelId?: number | string | null
  /** Custom state-map key (defaults to String(version.versionId)). Useful for non-version-specific host rows. */
  key?: string
  /** Custom task label (defaults to version.name or Version <id>). */
  label?: string
  destination?: DownloadDestinationChoice
  host?: string
  onSettled?: (summary: BatchDownloadSummary) => void | Promise<void>
  /** Test injection overrides for transport/WS. */
  executeCivitai?: (body: Record<string, unknown>) => Promise<unknown>
  cancelDownload?: (downloadId: string) => Promise<unknown>
  openProgress?: (wsUrl: string, onMessage: (msg: unknown) => void) => () => void
}

/**
 * Start a direct single-file download from detail Versions: shows progress inline in the version row
 * AND as a normal Task Dock download card (z-135 above detail modal), stopping cleanly on Cancel.
 */
export async function startInlineVersionDownload(opts: StartInlineDownloadOptions): Promise<void> {
  const key = opts.key || String(opts.version.versionId)
  const existing = inlineVersionDownloads[key]
  if (existing && (existing.status === 'running' || existing.status === 'completed')) return

  let host = opts.host
  if (!host) {
    try {
      host = civitaiHostFromSettings(useUiStore().settings as { civitai_host?: unknown })
    } catch {
      host = undefined
    }
  }
  const versionUrl = buildCivitaiModelUrl(opts.modelId, opts.version.versionId, host) || ''

  const job: DownloadJobSpec = {
    key: `inline-${key}-${Date.now()}`,
    label: opts.label || opts.version.name || `Version ${opts.version.versionId}`,
    endpoint: 'civitai',
    earlyAccessUrl: versionUrl,
    sourceUrl: versionUrl,
    body: buildCivitaiDownloadBody({
      modelId: opts.modelId ?? null,
      modelVersionId: opts.version.versionId,
      file: null, // omit file_params -> backend selects primary weight Model file for this exact version
      destination: opts.destination || { useDefaultPath: true, rootPath: '', subfolder: '' },
      downloadId: '',
    }),
  }

  const entry: InlineVersionDownloadState = reactive({
    versionId: Number(opts.version.versionId),
    modelId: opts.modelId !== undefined && opts.modelId !== null && opts.modelId !== '' ? Number(opts.modelId) : 0,
    taskId: null,
    status: 'running',
    progress: 0,
    bytesLabel: '',
    detail: t('modals.download.status.preparing', {}),
    canCancel: true,
    earlyAccess: false,
    earlyAccessUrl: job.earlyAccessUrl!,
  }) as InlineVersionDownloadState
  entry.earlyAccess = false
  inlineVersionDownloads[key] = entry

  const realStore = useTaskStore()
  const mirror = (patch: Partial<TaskEntry>) => {
    if (patch.status) entry.status = patch.status === 'paused' ? 'running' : patch.status === 'rate_limited' ? 'error' : patch.status
    if (patch.progress !== undefined) entry.progress = patch.progress ?? null
    if (patch.bytesLabel !== undefined) entry.bytesLabel = patch.bytesLabel || ''
    if (patch.detail !== undefined) entry.detail = patch.detail || ''
    if (patch.errorText !== undefined) entry.errorText = patch.errorText
    if (patch.canCancel !== undefined) entry.canCancel = Boolean(patch.canCancel)
  }

  // Proxy around the real task store so every Task Dock patch mirrors into the inline row state too.
  const taskBridge = {
    upsert(item: TaskEntry) {
      realStore.upsert(item)
      entry.taskId = item.id
      mirror(item)
    },
    patch(id: string, patchVal: Partial<TaskEntry>) {
      realStore.patch(id, patchVal)
      if (entry.taskId === id) mirror(patchVal)
    },
    registerCancelHandler(id: string, handler: () => void | Promise<void>) {
      realStore.registerCancelHandler(id, handler)
    },
    unregisterCancelHandler(id: string) {
      realStore.unregisterCancelHandler(id)
    },
  }

  const summary = await runSequentialDownloadBatch([job], {
    taskStore: taskBridge,
    executeCivitai: opts.executeCivitai || ((body) => startCivitaiDownload(body)),
    executeExternal: async () => ({ success: true }),
    cancelDownload: opts.cancelDownload || ((id) => cancelDownloadById(id)),
    openProgress: opts.openProgress || defaultOpenDownloadProgress,
    wsUrlFor: (id) => runtime.wsUrl(`/ws/download-progress?id=${encodeURIComponent(id)}`),
    pollProgress: async (id) => {
      const snap = await fetchDownloadProgressSnapshot(id)
      return snap && snap.success !== false ? { ...snap, status: (snap.status as string) || 'progress' } : null
    },
  })

  const r = summary.results[0]
  if (r?.skipped) {
    // Structured skip outcome drives inline status (runner already patched detail).
    entry.status = 'skipped'
    if (!entry.detail) entry.detail = t('recipes.batchImport.skipped', {})
  } else if (entry.status === 'running') {
    // Fallback settle status if runner settled without extra patch
    entry.status = r?.ok ? 'completed' : r?.cancelled ? 'cancelled' : 'error'
  }
  entry.earlyAccess = Boolean(entry.status === 'error' && r?.earlyAccess)

  await opts.onSettled?.(summary)

  const delay = entry.status === 'completed' ? 2000 : entry.status === 'cancelled' || entry.status === 'skipped' ? 1200 : 0
  if (delay > 0) {
    setTimeout(() => {
      if (inlineVersionDownloads[key] === entry) delete inlineVersionDownloads[key]
    }, delay)
  }
}
