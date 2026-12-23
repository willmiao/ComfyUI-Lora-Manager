import type { AppSettings, LoraModel } from '@/api/types'
import { formatFileSize } from './format'

const SUBTYPE_LABELS: Record<string, { badge: string; full: string }> = {
  lora: { badge: 'LORA', full: 'LoRA' },
  locon: { badge: 'LYCORIS', full: 'LyCORIS' },
  dora: { badge: 'DORA', full: 'DoRA' },
  checkpoint: { badge: 'CHECKPOINT', full: 'Checkpoint' },
  diffusion_model: { badge: 'DIFFUSION', full: 'Diffusion Model' },
  embedding: { badge: 'EMBEDDING', full: 'Embedding' },
  vae: { badge: 'VAE', full: 'VAE' },
  upscaler: { badge: 'UPSCALER', full: 'Upscaler' },
  text_encoder: { badge: 'TEXT ENC', full: 'Text Encoder' },
  clip_vision: { badge: 'CLIP VISION', full: 'CLIP Vision' },
  controlnet: { badge: 'CONTROLNET', full: 'ControlNet' },
  workflow: { badge: 'WORKFLOW', full: 'Workflow' },
  wildcard: { badge: 'WILDCARD', full: 'Wildcard' },
}

export function getSubtypeBadge(subType: string | null | undefined): { badge: string; full: string } {
  const key = (subType || 'lora').toLowerCase()
  const known = SUBTYPE_LABELS[key]
  if (known) return known
  return { badge: key.toUpperCase().slice(0, 12), full: subType || 'LoRA' }
}

/** Display name respects the existing `model_name_display` setting. */
export function getDisplayName(model: Pick<LoraModel, 'model_name' | 'file_name'>, settings?: AppSettings): string {
  const useFileName = settings?.model_name_display === 'file_name'
  if (useFileName) return model.file_name || model.model_name || 'Unknown model'
  return model.model_name || model.file_name || 'Unknown model'
}

export function getVersionName(model: LoraModel): string {
  const name = model.civitai?.name
  return typeof name === 'string' ? name.trim() : ''
}

/**
 * The fixed, single-line meta row beneath the artwork:
 * `BASE · VERSION · SIZE`. Version is dropped when the legacy display
 * preference turns it off or when the metadata has no version name.
 */
export function getModelMeta(model: LoraModel, settings?: AppSettings): string {
  const parts = getModelMetaParts(model, settings)
  return [parts.base, ...(parts.version ? [parts.version] : []), ...(parts.size ? [parts.size] : [])].join(' · ')
}

export function folderOf(model: Pick<LoraModel, 'folder'>): string {
  return (model.folder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

/** Full lora path used for syntax: `folder/file_name`. */
export function loraPath(model: Pick<LoraModel, 'folder' | 'file_name'>): string {
  const folder = folderOf(model)
  return folder ? `${folder}/${model.file_name}` : model.file_name
}

export interface CivitaiTarget {
  url: string
  label: string
}

export function getCivitaiTarget(model: LoraModel): CivitaiTarget | null {
  const info = model.civitai as Record<string, unknown> | null | undefined
  const modelId = info?.modelId ?? info?.model_id
  if (modelId !== undefined && modelId !== null) {
    return { url: `https://civitai.com/models/${modelId}${info?.id ? `?modelVersionId=${info.id}` : ''}`, label: 'CivitAI' }
  }
  if (model.source_url) return { url: model.source_url, label: model.source_platform || 'Source' }
  if (model.hf_url) return { url: model.hf_url, label: 'Hugging Face' }
  return null
}

export function hasCivitaiData(model: LoraModel): boolean {
  const info = model.civitai as Record<string, unknown> | null | undefined
  return Boolean(info && (info.modelId ?? info.model_id ?? info.id))
}

export interface ModelMetaParts {
  base: string
  /** Display version after stripping leading base-name tokens (empty if fully redundant). */
  version: string
  /** Original full version string for tooltip. */
  versionFull: string
  size: string
  /** Full un-deduped BASE · VERSION · SIZE string for tooltip. */
  fullText: string
}

/**
 * Strip leading whole tokens of `version` that repeat leading tokens of `base` (never cuts mid-word).
 * Examples:
 *   ('MOSS IMAGE', 'MOSS-Base-Distill-4step') -> 'Base-Distill-4step'
 *   ('Flux.1 D', 'Flux.1 D v5.0') -> 'v5.0'
 *   ('Illustrious', 'Illustrious') -> ''
 *   ('Pony', 'PonyDiffusionXL') -> unchanged (no whole-token boundary match)
 */
export function stripRedundantVersionPrefix(base: string, version: string): string {
  const bTokens = (base.toLowerCase().match(/[a-z0-9]+/g) || [])
  const matches = [...version.matchAll(/[a-z0-9]+/gi)]
  if (!bTokens.length || !matches.length) return version.trim()

  let common = 0
  while (common < bTokens.length && common < matches.length && matches[common]![0].toLowerCase() === bTokens[common]) {
    common++
  }
  if (common === 0) return version.trim()
  if (common >= matches.length) return '' // version is just base tokens repeated

  const lastToken = matches[common - 1]!
  const endOffset = (lastToken.index || 0) + lastToken[0].length
  return version.slice(endOffset).replace(/^[\s\-_.:]+/, '').trim()
}

/**
 * Remove a trailing `[Base]` / `(Base)` annotation when it only repeats the
 * BASE track (e.g. `v1.0 [Illustrious]` with base `Illustrious`).
 */
export function stripRedundantVersionSuffix(base: string, version: string): string {
  const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const baseKey = compact(base)
  if (!baseKey) return version.trim()
  let out = version.trim()
  let changed = true
  while (changed) {
    changed = false
    const match = out.match(/\s*(\[([^\]]+)\]|\(([^)]+)\))\s*$/)
    if (!match) break
    const tag = (match[2] ?? match[3] ?? '').trim()
    if (compact(tag) === baseKey) {
      out = out.slice(0, match.index).trim()
      changed = true
    }
  }
  return out
}

/** Structured 3-part meta for fixed-track layout so Base, Version and Size never truncate as one blob. */
export function getModelMetaParts(model: LoraModel, settings?: AppSettings): ModelMetaParts {
  const base = (model.base_model || 'Unknown').trim().toUpperCase() || 'UNKNOWN'
  const versionFull = settings?.show_version_on_card !== false ? (getVersionName(model) || '').trim() : ''
  const strippedPrefix = versionFull ? stripRedundantVersionPrefix(base, versionFull) : ''
  const version = stripRedundantVersionSuffix(base, strippedPrefix)
  const rawSize = formatFileSize(model.file_size)
  const size = rawSize && rawSize !== '—' ? rawSize : ''
  const fullText = [base, ...(versionFull ? [versionFull] : []), ...(size ? [size] : [])].join(' · ')
  return { base, version, versionFull, size, fullText }
}
