import type { DownloadJobSpec } from '@/features/download/downloadUiState'
import { buildCivitaiDownloadBody } from '@/features/download/downloadWizard'
import {
  buildSaveMetadata,
  isLoraDownloadableMissing,
  loraDisplayName,
  loraVersionId,
  prepareLorasForSave,
} from './recipeFormat'
import type {
  RecipeImportJobSpec,
  RecipeImportResultItem,
  RecipeImportSummary,
  RecipeLoraEntry,
} from './recipeTypes'

export interface ImportTaskPatch {
  status?: 'running' | 'completed' | 'cancelled' | 'error'
  progress?: number | null
  canCancel?: boolean
  currentLabel?: string
  detail?: string
  counters?: { ok?: number; fail?: number; skip?: number }
  actionLabel?: string
}

export interface ImportTaskStoreLike {
  upsert(entry: Record<string, unknown> & { id: string }): void
  patch(id: string, patch: ImportTaskPatch): void
  registerCancelHandler(id: string, handler: () => void | Promise<void>): void
  unregisterCancelHandler(id: string): void
  registerActionHandler(id: string, handler: () => void): void
}

export interface RecipeImportEngineDeps {
  taskStore: ImportTaskStoreLike
  saveRecipe: (params: {
    name: string
    tags: string[]
    metadata: Record<string, unknown>
    imageBase64?: string
    imageFile?: File
    extension?: string
  }, signal?: AbortSignal) => Promise<string>
  runDownloadJobs: (jobs: DownloadJobSpec[]) => Promise<unknown>
  onSummaryReady: (summary: RecipeImportSummary) => void
  onBatchSaved: () => void
  messages: {
    taskTitle: string
    summaryActionLabel: string
    cancellingText: string
    saveFailedText: string
  }
  batchTaskId?: string
  downloadJobs?: (specs: DownloadJobSpec[]) => void
}

const DEFAULT_TASK_ID = 'recipe-import-batch'

/** Build native DownloadJobSpec list from user-chosen missing LoRAs (deduped by model version/hash). */
export function buildMissingLoraDownloadJobs(items: Array<{
  loras: RecipeLoraEntry[]
  loraRoot: string
  loraRelativePath: string
  loraUseDefaultPath?: boolean
}>): DownloadJobSpec[] {
  const seen = new Set<string>()
  const jobs: DownloadJobSpec[] = []
  for (const group of items) {
    for (const lora of group.loras || []) {
      if (!lora || !isLoraDownloadableMissing(lora)) continue
      const vid = loraVersionId(lora)
      const key = String(vid || lora.hash || lora.name || lora.file_name || '')
      if (!key || seen.has(key)) continue
      if (!vid && !lora.modelId) continue
      seen.add(key)
      const subfolder = group.loraRelativePath || ''
      jobs.push({
        key: `recipe-lora-${key}`,
        label: loraDisplayName(lora),
        endpoint: 'civitai',
        body: buildCivitaiDownloadBody({
          modelId: lora.modelId,
          modelVersionId: vid,
          destination: { useDefaultPath: Boolean(group.loraUseDefaultPath), rootPath: group.loraRoot, subfolder },
          downloadId: '',
        }),
      })
    }
  }
  return jobs
}

function metadataWithExcludedDeleted(analysis: RecipeImportJobSpec['analysis'], sourcePath = '') {
  const loras = prepareLorasForSave(Array.isArray(analysis.loras) ? analysis.loras : [])
  return buildSaveMetadata(analysis as Record<string, unknown>, loras, sourcePath)
}

const SAVE_MEDIA_EXTENSIONS = new Set(['.mp4', '.webm', '.png', '.jpg', '.jpeg', '.webp'])

/** Prefer authoritative `analysis.extension` (video files on page URLs lack a file suffix). */
export function resolveRecipeSaveExtension(analysis: RecipeImportJobSpec['analysis'], source: string): string {
  const raw = typeof analysis.extension === 'string' ? analysis.extension.trim().toLowerCase() : ''
  const ext = raw.startsWith('.') ? raw : raw ? `.${raw}` : ''
  if (SAVE_MEDIA_EXTENSIONS.has(ext)) return ext === '.jpeg' ? '.jpg' : ext
  return inferRecipeExtensionFromUrl(source)
}

/**
 * Run a sequential recipe import batch using a single TaskStore batch card with live counters.
 * Mirrors runBatchDownloadJobs semantics: cancel disables the button immediately and shows
 * "Cancelling…" before the loop settles into cancelled; partial failures open the summary.
 */
export async function runRecipeImportBatch(
  jobs: RecipeImportJobSpec[],
  deps: RecipeImportEngineDeps,
): Promise<RecipeImportSummary> {
  const taskId = deps.batchTaskId || DEFAULT_TASK_ID
  const taskStore = deps.taskStore
  const total = jobs.length
  const abort = new AbortController()
  let cancelRequested = false
  let stopping = false

  const results: RecipeImportResultItem[] = []
  let okCount = 0
  let failCount = 0
  let skipCount = 0

  const summaryCard = (overrides: Partial<ImportTaskPatch> = {}) => {
    taskStore.patch(taskId, {
      progress: Math.round((results.length / Math.max(1, total)) * 100),
      counters: { ok: okCount, fail: failCount, skip: skipCount },
      ...overrides,
    })
  }

  taskStore.upsert({
    id: taskId,
    kind: 'bulk',
    title: deps.messages.taskTitle,
    status: 'running',
    progress: 0,
    canCancel: true,
    currentLabel: jobs[0]?.title || '',
    detail: `${Math.min(1, total)} of ${total}`,
    counters: { ok: 0, fail: 0, skip: 0 },
    createdAt: Date.now(),
  })
  taskStore.registerCancelHandler(taskId, () => {
    if (stopping) return
    cancelRequested = true
    taskStore.patch(taskId, { canCancel: false, detail: deps.messages.cancellingText })
    abort.abort()
  })

  for (let index = 0; index < jobs.length; index++) {
    const job = jobs[index]!
    if (cancelRequested || abort.signal.aborted) {
      for (const rest of jobs.slice(index)) {
        results.push({
          key: rest.candidateKey,
          label: rest.title,
          ok: false,
          cancelled: true,
          skipped: false,
          sourceUrl: rest.source.startsWith('http') ? rest.source : undefined,
          retryJob: rest,
        })
      }
      summaryCard({ detail: deps.messages.cancellingText })
      break
    }

    summaryCard({
      currentLabel: job.title,
      detail: `${index + 1} of ${total}`,
      progress: Math.round((index / Math.max(1, total)) * 100),
    })

    try {
      const savedId = await deps.saveRecipe(
        {
          name: job.title.trim(),
          tags: job.tags,
          metadata: metadataWithExcludedDeleted(job.analysis, job.source.startsWith('http') ? job.source : ''),
          imageBase64: job.uploadFile ? undefined : job.analysis.image_base64,
          imageFile: job.uploadFile,
          extension: resolveRecipeSaveExtension(job.analysis, job.source),
        },
        abort.signal,
      )
      okCount++
      results.push({
        key: job.candidateKey,
        label: job.title,
        ok: true,
        cancelled: false,
        skipped: false,
        recipeId: savedId,
        sourceUrl: job.source.startsWith('http') ? job.source : undefined,
      })
    } catch (error) {
      const err = error as { name?: string; message?: string }
      if (cancelRequested || err?.name === 'AbortError') {
        for (const rest of jobs.slice(index)) {
          results.push({
            key: rest.candidateKey,
            label: rest.title,
            ok: false,
            cancelled: true,
            skipped: false,
            sourceUrl: rest.source.startsWith('http') ? rest.source : undefined,
            retryJob: rest,
          })
        }
        break
      }
      failCount++
      results.push({
        key: job.candidateKey,
        label: job.title,
        ok: false,
        cancelled: false,
        skipped: false,
        error: err?.message || deps.messages.saveFailedText,
        sourceUrl: job.source.startsWith('http') ? job.source : undefined,
        retryJob: job,
      })
    }
    summaryCard()
  }

  stopping = true
  taskStore.unregisterCancelHandler(taskId)

  const succeeded = results.filter((r) => r.ok).length
  const failed = results.filter((r) => !r.ok && !r.cancelled && !r.skipped).length
  const skipped = results.filter((r) => r.skipped).length
  const cancelled = results.filter((r) => r.cancelled).length
  const summary: RecipeImportSummary = { total, succeeded, failed, skipped, cancelled, results }

  const savedJobsLoras = jobs
    .filter((j) => results.some((r) => r.key === j.candidateKey && r.ok))
    .map((j) => ({
      loras: j.downloadSelectedLoras,
      loraRoot: j.loraRoot,
      loraRelativePath: j.loraRelativePath,
      loraUseDefaultPath: j.loraUseDefaultPath,
    }))
  // Already-saved recipes still get their chosen missing LoRAs even if the remaining saves were cancelled.
  const loraJobs = buildMissingLoraDownloadJobs(savedJobsLoras)

  const hasProblems = failed > 0 || cancelled > 0
  taskStore.patch(taskId, {
    status: cancelled > 0 && failed === 0 ? 'cancelled' : 'completed',
    progress: 100,
    canCancel: false,
    currentLabel: '',
    detail: `${succeeded} of ${total}`,
    counters: { ok: succeeded, fail: failed, skip: skipped + cancelled },
    ...(hasProblems
      ? { actionLabel: deps.messages.summaryActionLabel }
      : { actionLabel: undefined }),
  })

  taskStore.registerActionHandler(taskId, () => {
    deps.onSummaryReady(summary)
  })

  deps.onBatchSaved()

  if (loraJobs.length) {
    void deps.runDownloadJobs(loraJobs)
  }

  if (hasProblems) {
    deps.onSummaryReady(summary)
  }

  return summary
}

/** Pure parser for Source textarea: returns valid lines and per-line error flags. */
export function parseImportSourceLines(raw: string): Array<{ line: number; text: string; type: 'url' | 'path' | null }> {
  const lines = String(raw || '').split(/\r?\n/)
  const out: Array<{ line: number; text: string; type: 'url' | 'path' | null }> = []
  lines.forEach((lineText, idx) => {
    const trimmed = lineText.trim()
    if (!trimmed) return
    let type: 'url' | 'path' | null = null
    if (/^https?:\/\/\S+$/i.test(trimmed)) {
      try {
        const u = new URL(trimmed)
        type = u.hostname.includes('.') ? 'url' : null
      } catch {
        type = null
      }
    } else if (/^\/[^\n]+$/.test(trimmed) || /^[A-Za-z]:[\\/][^\n]+$/.test(trimmed) || /^~\/[^\n]+$/.test(trimmed)) {
      type = 'path'
    }
    out.push({ line: idx + 1, text: trimmed, type })
  })
  return out
}

/** Infer image file extension (including .mp4/.webm video recipes) for save_recipe. */
export function inferRecipeExtensionFromUrl(url: string, fallback = ''): string {
  const clean = url.split('?')[0]?.toLowerCase() || ''
  for (const ext of ['.mp4', '.webm', '.png', '.jpg', '.jpeg', '.webp']) {
    if (clean.endsWith(ext)) return ext === '.jpeg' ? '.jpg' : ext
  }
  return fallback
}
