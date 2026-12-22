import type { AppSettings, CivitaiImage, CivitaiInfo, PreviewSource } from '@/api/types'
import { getMatureBlurThreshold } from '@/lib/nsfw'
import type { ModelDetailExample } from './modelDetail'

export interface ResolvedPreviewSource {
  /** Key of the example the local preview was generated from, or null for Local preview. */
  key: string | null
  /** True when an explicit persisted source decided the result (heuristic skipped). */
  explicit: boolean
}

/** Validate and narrow a persisted `preview_source` record from the backend. */
export function normalizePreviewSource(raw: unknown): PreviewSource | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const url = typeof record.url === 'string' && record.url ? record.url : undefined
  if (record.type === 'civitai') {
    const index = record.index
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return null
    return url ? { type: 'civitai', index, url } : { type: 'civitai', index }
  }
  if (record.type === 'custom') {
    const id = record.id
    if (typeof id !== 'string' || !id) return null
    return url ? { type: 'custom', id, url } : { type: 'custom', id }
  }
  if (record.type === 'upload') return { type: 'upload' }
  if (record.type === 'external' && url) return { type: 'external', url }
  return null
}

/** Build the wire `preview_source` payload for one normalized example. */
export function exampleToPreviewSource(example: ModelDetailExample): PreviewSource {
  const url = example.remoteUrl || undefined
  if (example.source === 'custom') {
    return url
      ? { type: 'custom', id: example.customId || '', url }
      : { type: 'custom', id: example.customId || '' }
  }
  const index = example.civitaiIndex ?? 0
  return url ? { type: 'civitai', index, url } : { type: 'civitai', index }
}

function nsfwLevelOf(value: unknown): number {
  const parsed = Number.parseInt(String(value ?? 0), 10)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Resolve which example produced the model's local preview file.
 *
 * 1. Explicit `preview_source` persisted in `.metadata.json` wins. `upload` and
 *    `external` are explicitly independent previews and never map to an example.
 * 2. Legacy models without `preview_source` fall back to the exact selection rule
 *    from backend `select_preview_media` on raw `civitai.images` using the current
 *    blur settings, cross-checked against `preview_nsfw_level` and media kind.
 *    When anything disagrees (manual preview swap, changed blur setting), return
 *    `key: null` (Local preview) rather than guessing `images[0]`.
 */
export function resolvePreviewSourceKey(input: {
  previewSource?: unknown
  previewUrl?: string
  previewIsVideo?: boolean
  previewNsfwLevel?: number | null
  examples: ModelDetailExample[]
  civitai?: CivitaiInfo | null
  settings?: AppSettings
}): ResolvedPreviewSource {
  const explicit = normalizePreviewSource(input.previewSource)
  if (explicit) {
    if (explicit.type === 'civitai') {
      const match = input.examples.find(
        (example) => example.source === 'civitai' && example.civitaiIndex === explicit.index,
      )
      return { key: match ? match.key : null, explicit: true }
    }
    if (explicit.type === 'custom') {
      const match = input.examples.find(
        (example) => example.source === 'custom' && example.customId === explicit.id,
      )
      return { key: match ? match.key : null, explicit: true }
    }
    return { key: null, explicit: true }
  }

  if (!input.previewUrl) return { key: null, explicit: false }
  const rawImages = Array.isArray(input.civitai?.images) ? input.civitai.images : []
  const candidates = rawImages
    .map((image, index) => ({ image, index }))
    .filter(
      (entry): entry is { image: CivitaiImage; index: number } =>
        Boolean(entry.image) && typeof entry.image === 'object',
    )
  if (!candidates.length) return { key: null, explicit: false }

  let selected = candidates[0]
  if (input.settings?.blur_mature_content !== false) {
    const threshold = getMatureBlurThreshold(input.settings)
    const safe = candidates.find((entry) => nsfwLevelOf(entry.image.nsfwLevel) < threshold)
    if (safe) {
      selected = safe
    } else {
      for (const candidate of candidates.slice(1)) {
        if (nsfwLevelOf(candidate.image.nsfwLevel) < nsfwLevelOf(selected.image.nsfwLevel)) {
          selected = candidate
        }
      }
    }
  }

  const selectedExample = input.examples.find(
    (example) => example.source === 'civitai' && example.civitaiIndex === selected.index,
  )
  if (!selectedExample) return { key: null, explicit: false }

  if (
    typeof input.previewNsfwLevel === 'number' &&
    Number.isFinite(input.previewNsfwLevel) &&
    input.previewNsfwLevel !== nsfwLevelOf(selected.image.nsfwLevel)
  ) {
    return { key: null, explicit: false }
  }
  if (Boolean(input.previewIsVideo) !== Boolean(selectedExample.isVideo)) {
    return { key: null, explicit: false }
  }

  return { key: selectedExample.key, explicit: false }
}
