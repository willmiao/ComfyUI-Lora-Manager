import { http } from '@/api/http'
import { t } from '@/i18n'
import { probeExtension } from '@/lib/extensionProbe'
import { delegateReimport, getCivitaiImageInfo } from '@/lib/extensionReimport'
import { useTaskStore } from '@/stores/tasks'

export interface RecipeReimportItem {
  id: string
  title?: string
  source_path?: string
}

export interface RecipeReimportProgress {
  processed: number
  total: number
  label: string
}

export interface RecipeReimportResult {
  completed: number
  failed: number
  cancelled: boolean
}

export interface RecipeReimportDeps {
  probe?: typeof probeExtension
  delegate?: typeof delegateReimport
  postReimport?: (recipeId: string) => Promise<{ success?: boolean } | null>
}

let extensionTaskSeq = 0

/**
 * Re-import recipes via the companion browser extension for Civitai image-page
 * sources (when installed & licensed), falling back to the native re-import
 * endpoint for everything else or when delegation fails. Mirrors legacy
 * `BulkManager.reimportSelectedRecipes`.
 *
 * Progress and cancellation for both phases are tracked in the Task Dock via
 * `useTaskStore()` (extension phase under its own task id, native phase via
 * `runBulkTask`); `opts.isCancelled` additionally stops native dequeuing.
 */
export async function reimportRecipes(
  recipes: RecipeReimportItem[],
  opts: {
    onProgress?: (progress: RecipeReimportProgress) => void
    isCancelled?: () => boolean
  } = {},
  deps: RecipeReimportDeps = {},
): Promise<RecipeReimportResult> {
  const items = (recipes || []).filter((r): r is RecipeReimportItem => Boolean(r?.id))
  const total = items.length
  if (!total) return { completed: 0, failed: 0, cancelled: false }

  const taskStore = useTaskStore()
  const probe = deps.probe ?? probeExtension
  const delegate = deps.delegate ?? delegateReimport
  const postReimport =
    deps.postReimport ??
    ((recipeId: string) =>
      http.post<{ success?: boolean }>(`/api/lm/recipe/${encodeURIComponent(recipeId)}/reimport`, { body: {} }))

  const delegatable: Array<{
    item: RecipeReimportItem
    recipeId: string
    imageId: number
    imageUrl: string
    title: string
  }> = []
  const nativeItems: RecipeReimportItem[] = []
  for (const item of items) {
    const civitaiImage = getCivitaiImageInfo(item.source_path)
    if (civitaiImage) {
      delegatable.push({
        item,
        recipeId: item.id,
        imageId: civitaiImage.imageId,
        imageUrl: civitaiImage.imageUrl,
        title: item.title || '',
      })
    } else {
      nativeItems.push(item)
    }
  }

  let completed = 0
  let failed = 0
  let cancelled = false
  const title = t('loras.contextMenu.reimportMetadata', {})

  if (delegatable.length > 0) {
    let delegated = false
    let extCompleted = 0
    let extFailed = 0
    if (!opts.isCancelled?.()) {
      let extTaskId = ''
      try {
        const p = await probe()
        if (p?.supported && p.licenseValid && !opts.isCancelled?.()) {
          extTaskId = `recipe-reimport-extension-${++extensionTaskSeq}`
          let extCancelRequested = false
          taskStore.upsert({
            id: extTaskId,
            kind: 'bulk',
            title,
            status: 'running',
            progress: 0,
            counters: { ok: 0, fail: 0 },
            canCancel: true,
            createdAt: Date.now(),
          })
          taskStore.registerCancelHandler(extTaskId, () => {
            extCancelRequested = true
            taskStore.patch(extTaskId, { canCancel: false, currentLabel: t('common.status.cancelling', {}) })
          })
          try {
            const batchResult = await delegate(
              delegatable.map(({ recipeId, imageId, imageUrl, title: itemTitle }) => ({
                recipeId,
                imageId,
                imageUrl,
                title: itemTitle,
              })),
              {
                onProgress: (progress) => {
                  const current = Number(progress.current || 0)
                  taskStore.patch(extTaskId, {
                    progress: total ? Math.round((Math.min(total, Math.max(0, current)) / total) * 100) : 100,
                    currentLabel: progress.title || '',
                  })
                  opts.onProgress?.({ processed: Math.min(total, Math.max(0, current)), total, label: progress.title || '' })
                },
              },
            )
            delegated = true
            extCompleted = batchResult.completed
            extFailed = batchResult.failed
            cancelled = extCancelRequested
            taskStore.patch(extTaskId, {
              status: extCancelRequested ? 'cancelled' : extFailed > 0 ? 'error' : 'completed',
              progress: 100,
              canCancel: false,
              counters: { ok: extCompleted, fail: extFailed },
              currentLabel: '',
              ...(extFailed > 0 && !extCancelRequested ? { errorText: `${extFailed} failed` } : {}),
            })
          } finally {
            taskStore.unregisterCancelHandler(extTaskId)
          }
        }
      } catch (error) {
        console.warn('[recipeReimport] extension delegation failed, using native path:', error)
        delegated = false
        extCompleted = 0
        extFailed = 0
        if (extTaskId) {
          taskStore.patch(extTaskId, { status: 'cancelled', canCancel: false, currentLabel: '' })
          taskStore.unregisterCancelHandler(extTaskId)
        }
      }
    }
    if (!delegated) nativeItems.unshift(...delegatable.map((d) => d.item))
    completed += extCompleted
    failed += extFailed
  }

  if (nativeItems.length > 0) {
    const baseDone = completed + failed
    let nativeDone = 0
    const nativeSummary = await taskStore.runBulkTask({
      kind: 'bulk',
      title,
      items: nativeItems,
      concurrency: 1,
      taskIdPrefix: 'recipe-reimport',
      externalShouldCancel: () => Boolean(opts.isCancelled?.()),
      worker: async (item) => {
        try {
          const res = await postReimport(item.id)
          if (!res?.success) {
            const extra = res as { error?: string; message?: string } | null
            throw new Error(extra?.error || extra?.message || `Re-import failed for ${item.id}`)
          }
        } finally {
          nativeDone += 1
          opts.onProgress?.({
            processed: Math.min(total, baseDone + nativeDone),
            total,
            label: item.title || item.id,
          })
        }
      },
    })
    completed += nativeSummary.succeeded
    failed += nativeSummary.failed
    cancelled = cancelled || nativeSummary.cancelled
  }

  return { completed, failed, cancelled: cancelled || Boolean(opts.isCancelled?.()) }
}
