import { http } from '@/api/http'
import { probeExtension } from '@/lib/extensionProbe'
import { delegateReimport, getCivitaiImageInfo } from '@/lib/extensionReimport'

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

/**
 * Re-import recipes via the companion browser extension for CivitAI image-page
 * sources (when installed & licensed), falling back to the native re-import
 * endpoint for everything else or when delegation fails. Mirrors legacy
 * `BulkManager.reimportSelectedRecipes`.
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
  let completed = 0
  let failed = 0
  if (!total) return { completed: 0, failed: 0, cancelled: false }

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

  if (delegatable.length > 0) {
    let delegated = false
    if (!opts.isCancelled?.()) {
      try {
        const p = await probe()
        if (p?.supported && p.licenseValid) {
          const batchResult = await delegate(
            delegatable.map(({ recipeId, imageId, imageUrl, title }) => ({ recipeId, imageId, imageUrl, title })),
            {
              onProgress: (progress) => {
                const current = Number(progress.current || 0)
                opts.onProgress?.({ processed: Math.min(total, Math.max(0, current)), total, label: progress.title || '' })
              },
            },
          )
          delegated = true
          completed += batchResult.completed
          failed += batchResult.failed
        }
      } catch (error) {
        console.warn('[recipeReimport] extension delegation failed, using native path:', error)
        delegated = false
      }
    }
    if (!delegated) nativeItems.unshift(...delegatable.map((d) => d.item))
  }

  for (const item of nativeItems) {
    if (opts.isCancelled?.()) break
    opts.onProgress?.({ processed: Math.min(total, completed + failed), total, label: item.title || item.id })
    try {
      const res = await postReimport(item.id)
      if (res?.success) completed++
      else failed++
    } catch {
      failed++
    }
    opts.onProgress?.({ processed: Math.min(total, completed + failed), total, label: item.title || item.id })
  }

  return { completed, failed, cancelled: Boolean(opts.isCancelled?.()) }
}
