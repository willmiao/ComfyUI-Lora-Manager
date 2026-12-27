import { ApiError } from '@/api/http'
import { buildCivitaiModelUrl, DEFAULT_CIVITAI_PAGE_HOST } from '@/lib/civitaiUrl'
import { buildCivitaiDownloadBody } from '@/features/download/downloadWizard'
import type { DownloadJobSpec } from '@/features/download/downloadUiState'
import { fetchCivitaiModelByHash } from './recipeApi'
import { isRecipeResourceDownloadable, loraVersionId, loraDisplayName, stripWeightExtension } from './recipeFormat'
import type { RecipeLoraEntry } from './recipeTypes'


/** Mirrors classic `isUnresolvableDownloadError` (`static/js/utils/uiHelpers.js`). */
export function isUnresolvableDownloadError(message: string | undefined | null): boolean {
  if (!message) return false
  return /(not found|no longer available|deleted|removed|404|410|gone)/i.test(String(message))
}

/** A by-hash lookup failure means the hash cannot be resolved (404 from backend), not a transient outage. */
export function isUnresolvableHashLookupError(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status
  if (status === 404) return true
  if (status === 0 || status === 401 || status === 429 || (typeof status === 'number' && status >= 500)) return false
  const message = (error as { message?: string } | null)?.message || ''
  return isUnresolvableDownloadError(message)
}

/**
 * Extract a reconnect target name from user free text: accepts `<lora:name:weight>` syntax
 * and strips model-weight extensions, matching classic RecipeModal reconnect behavior.
 */
export function normalizeReconnectTargetName(raw: string): string {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return ''
  const loraMatch = trimmed.match(/<lora:([^:>]+)(?::[^>]+)?>/)
  const candidate = (loraMatch ? loraMatch[1] : trimmed).trim()
  return stripWeightExtension(candidate).trim()
}

export interface ResolvedDownloadTarget {
  modelId: number | string | null
  versionId: string | number
}

export function extractHashVersionTarget(info: Record<string, unknown> | null | undefined): ResolvedDownloadTarget | null {
  if (!info || info.error) return null
  const rawId = info.id
  const versionId =
    rawId !== undefined && rawId !== null && String(rawId).trim() !== '' && Number(rawId) !== 0 ? (rawId as string | number) : null
  if (!versionId) return null
  const modelObj = info.model && typeof info.model === 'object' ? (info.model as Record<string, unknown>) : null
  const rawModelId = info.modelId ?? info.model_id ?? modelObj?.id ?? null
  const modelId =
    rawModelId !== undefined && rawModelId !== null && String(rawModelId).trim() !== '' && Number(rawModelId) !== 0
      ? (rawModelId as number | string)
      : null
  return { modelId, versionId }
}

/**
 * Resolve identifiers needed for a direct CivitAI download. A bare version id is enough
 * (backend resolves model id & type from version metadata); hash-only entries are looked up via API.
 */
export async function resolveResourceDownloadTarget(entry: {
  modelId?: number | string | null
  modelVersionId?: number | string | null
  id?: unknown
  hash?: string
}): Promise<ResolvedDownloadTarget> {
  const vid = loraVersionId(entry as RecipeLoraEntry)
  if (vid !== null && vid !== undefined && String(vid) !== '') {
    return { modelId: entry.modelId ?? null, versionId: vid }
  }
  const hash = String(entry.hash || '').trim()
  if (!hash) throw new Error('Missing model version id and hash')
  const info = await fetchCivitaiModelByHash(hash)
  const target = extractHashVersionTarget(info)
  if (!target) {
    throw new ApiError('Model version not found on CivitAI (404)', 404)
  }
  return target
}

/**
 * Aggregate downloadable missing LoRAs across multiple recipes with deduplication
 * (same key formula as `buildRecipeMissingLoraJobs`). Used by the recipe bulk
 * "Download missing LoRAs" confirmation dialog so displayed counts match the batch.
 */
export function collectRecipeMissingLoraStats(
  recipes: Array<{ loras?: RecipeLoraEntry[] }>,
): { uniqueCount: number; totalMissingCount: number; previewNames: string[]; uniqueLoras: RecipeLoraEntry[] } {
  const seen = new Set<string>()
  const uniqueLoras: RecipeLoraEntry[] = []
  let totalMissingCount = 0

  for (const recipe of recipes || []) {
    for (const lora of recipe?.loras || []) {
      if (!isRecipeResourceDownloadable(lora) || lora.exclude) continue
      const key = String(loraVersionId(lora) || lora.hash || '').trim().toLowerCase()
      if (!key) continue
      totalMissingCount++
      if (!seen.has(key)) {
        seen.add(key)
        uniqueLoras.push(lora)
      }
    }
  }

  return {
    uniqueCount: uniqueLoras.length,
    totalMissingCount,
    previewNames: uniqueLoras.map((l) => loraDisplayName(l)),
    uniqueLoras,
  }
}

/**
 * Build default-path CivitAI DownloadJobSpecs for downloadable, non-excluded missing LoRAs.
 * Deduplicates by version id (or hash while resolving). Hash-only entries are resolved on demand.
 */
export async function buildRecipeMissingLoraJobs(
  loras: RecipeLoraEntry[],
  opts: {
    host?: string
    onUnresolvableHash?: (loraIndex: number) => Promise<void> | void
  } = {},
): Promise<{ jobs: DownloadJobSpec[]; loraIndexByJobKey: Map<string, number> }> {
  const host = opts.host || DEFAULT_CIVITAI_PAGE_HOST
  const seen = new Set<string>()
  const candidates: Array<{ index: number; lora: RecipeLoraEntry }> = []

  for (let index = 0; index < (loras || []).length; index++) {
    const lora = loras[index]
    if (!isRecipeResourceDownloadable(lora) || lora.exclude) continue
    const vid = loraVersionId(lora)
    const dedupeKey = String(vid || lora.hash || '').trim().toLowerCase()
    if (!dedupeKey || seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    candidates.push({ index, lora })
  }

  // Resolve hash-only candidates in parallel so batch startup stays fast.
  const resolvedList = await Promise.all(
    candidates.map(async ({ index, lora }) => {
      try {
        return await resolveResourceDownloadTarget(lora)
      } catch (error) {
        if (isUnresolvableHashLookupError(error)) {
          try {
            await opts.onUnresolvableHash?.(index)
          } catch {
            // Ignore persistence failure for an unresolvable hash; it stays skipped.
          }
        }
        return null
      }
    }),
  )

  const jobs: DownloadJobSpec[] = []
  const loraIndexByJobKey = new Map<string, number>()
  for (let i = 0; i < candidates.length; i++) {
    const resolved = resolvedList[i]
    if (!resolved) continue
    const { modelId, versionId } = resolved
    const lora = candidates[i]!.lora
    const index = candidates[i]!.index

    const pageUrl = buildCivitaiModelUrl(modelId, versionId, host) || undefined
    const jobKey = `recipe-missing-${String(versionId)}`
    loraIndexByJobKey.set(jobKey, index)
    jobs.push({
      key: jobKey,
      label: loraDisplayName(lora),
      endpoint: 'civitai',
      earlyAccessUrl: pageUrl,
      sourceUrl: pageUrl,
      body: buildCivitaiDownloadBody({
        modelId,
        modelVersionId: versionId,
        file: null,
        destination: { useDefaultPath: true, rootPath: '', subfolder: '' },
        downloadId: '',
      }),
    })
  }

  return { jobs, loraIndexByJobKey }
}
