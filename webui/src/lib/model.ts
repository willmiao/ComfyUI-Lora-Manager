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

export type SubtypeBadgeMode = 'non-dominant' | 'all' | 'none'

const COMPACT_SUBTYPE_BADGES: Record<string, string> = {
  lora: 'LORA',
  locon: 'LYCO',
  dora: 'DORA',
  checkpoint: 'CKPT',
  diffusion_model: 'DM',
  embedding: 'EMB',
  vae: 'VAE',
  upscaler: 'UPS',
  text_encoder: 'TE',
  clip_vision: 'CV',
  controlnet: 'CN',
  workflow: 'WF',
  wildcard: 'WLD',
}

/**
 * Compact top-left card badge label, or null when the subtype badge is hidden.
 * - `non-dominant` (LoRAs page): hides `LORA`, keeps existing badge labels for others.
 * - `all` (Checkpoints page): shows `CKPT` / `DM` so neither subtype dominates.
 * - `none` (Embeddings page): hides subtype badges entirely.
 */
export function getCardSubtypeBadge(
  subType: string | null | undefined,
  mode: SubtypeBadgeMode = 'non-dominant',
): string | null {
  if (mode === 'none') return null
  if (mode === 'non-dominant') {
    const badge = getSubtypeBadge(subType).badge
    return badge === 'LORA' ? null : badge
  }
  const key = (subType || 'lora').toLowerCase()
  return COMPACT_SUBTYPE_BADGES[key] || getSubtypeBadge(key).badge.slice(0, 6)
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
  const parts: string[] = []
  const base = (model.base_model || 'Unknown').trim().toUpperCase()
  parts.push(base)
  if (settings?.show_version_on_card !== false) {
    const version = getVersionName(model)
    if (version) parts.push(version)
  }
  const size = formatFileSize(model.file_size)
  if (size && size !== '—') parts.push(size)
  return parts.join(' · ')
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
  /** Full base model name (original casing) for tooltips. */
  baseFull: string
  /** Display version after stripping leading base-name tokens (empty if fully redundant). */
  version: string
  /** Original full version string for tooltip. */
  versionFull: string
  size: string
  /** Full un-deduped BASE · VERSION · SIZE string for tooltip. */
  fullText: string
}

/**
 * Compact Wan Video family label that keeps the recognizable brand word and the
 * distinguishing generation/task/resolution tokens:
 *   `Wan Video 2.2 I2V-A14B` -> `Wan2.2 I2V`
 *   `Wan Video 2.2 TI2V-5B` -> `Wan2.2 TI2V`
 *   `Wan Video 14B I2V 720p` -> `Wan14B I2V 720p`
 * Returns null for non-Wan base models so their formatting stays unchanged.
 * Never fabricate a `2.1` generation number for `Wan Video 14B ...` labels.
 */
export function getWanVideoBaseLabel(baseModel: string): string | null {
  const raw = (baseModel || '').trim()
  if (!/^wan[\s_-]+video(?=$|[\s_-])/i.test(raw)) return null

  const rest = raw.replace(/^wan[\s_-]+video[\s_-]*/i, '').trim()
  if (!rest) return 'Wan Video'

  const versionMatch = /(?:^|[\s_-])v?(\d+\.\d+)(?![\dB])/i.exec(rest)
  const sizeMatch = /(?:^|[\s_-])(?:a)?(\d+(?:\.\d+)?b)(?![a-z0-9])/i.exec(rest)
  const taskMatch = /(?:^|[\s_-])(ti2v|t2v|i2v)(?=$|[\s_-])/i.exec(rest)
  const resMatch = /\b(480p|720p)\b/i.exec(rest)

  let head = 'Wan'
  if (versionMatch) head = `Wan${versionMatch[1]}`
  else if (sizeMatch) head = `Wan${sizeMatch[1].toUpperCase()}`

  return [
    head,
    taskMatch ? taskMatch[1].toUpperCase() : '',
    resMatch ? resMatch[1].toLowerCase() : '',
  ].filter(Boolean).join(' ')
}

/** Strip leading chunks of a Wan version name that repeat tokens already in the Wan base label. */
function stripWanVersionPrefix(baseFull: string, version: string): string {
  const baseLower = baseFull.toLowerCase()
  const baseVersionNums = new Set<string>()
  for (const match of baseLower.matchAll(/\d+\.\d+/g)) baseVersionNums.add(match[0])
  const has14B = baseLower.includes('a14b') || /(^|[^a-z0-9])14b/.test(baseLower)
  const has5B = /(^|[^a-z0-9])5b/.test(baseLower)
  const baseTasks = new Set<string>()
  for (const task of ['ti2v', 't2v', 'i2v']) {
    if (baseLower.includes(task)) baseTasks.add(task)
  }

  let rest = version.trim()
  for (let step = 0; step < 8 && rest; step++) {
    // Whole-word brand/family tokens, plus `Wan` glued directly to a dotted version (`Wan2.2`).
    // Never split compact tokens like `wan22` or `video8`.
    let matched = /^(?:wan|video)(?=$|[\s\-_.:])|^wan(?=\d+\.\d+)/i.exec(rest)
    if (!matched) {
      const numMatch = /^(\d+\.\d+)(?=$|[\s\-_:])/i.exec(rest)
      if (numMatch && baseVersionNums.has(numMatch[1])) matched = numMatch
    }
    if (!matched) {
      const taskMatch = /^(ti2v|t2v|i2v)(?=$|[\s\-_.:])/i.exec(rest)
      if (taskMatch && baseTasks.has(taskMatch[1].toLowerCase())) matched = taskMatch
    }
    if (!matched) {
      const sizeMatch = /^(a14b|14b|5b)(?=$|[\s\-_.:])/i.exec(rest)
      if (sizeMatch) {
        const token = sizeMatch[1].toLowerCase()
        if ((token === '5b' && has5B) || ((token === '14b' || token === 'a14b') && has14B)) {
          matched = sizeMatch
        }
      }
    }
    if (!matched) break
    rest = rest.slice(matched[0].length).replace(/^[\s\-_.:]+/, '')
  }
  return rest
}

/** Remove noise tags already surfaced as HIGH/LOW badges and redundant trailing task/resolution tokens. */
function cleanWanVersionLabel(baseFull: string, version: string, hasHigh: boolean, hasLow: boolean): string {
  let out = version
  if (hasHigh) out = out.replace(/high[\s_-]*noise/gi, ' ')
  if (hasLow) out = out.replace(/low[\s_-]*noise/gi, ' ')
  out = out
    .replace(/\[\s*\]|\(\s*\)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-_.:–—]+|[\s\-_.:–—]+$/g, '')
    .trim()

  // Drop a leading standalone High/Low only when a badge carries it and real version text follows.
  const headMode = /^(high|low)(?=$|[\s\-_.:])/i.exec(out)
  if (headMode) {
    const kind = headMode[1]!.toLowerCase()
    if ((kind === 'high' && hasHigh) || (kind === 'low' && hasLow)) {
      const tail = out.slice(headMode[0].length).replace(/^[\s\-_.:–—]+/, '').trim()
      if (tail) out = tail
    }
  }

  const baseLower = baseFull.toLowerCase()
  const stripTail = (tokenPattern: string, allow: (tokenLower: string) => boolean): void => {
    const m = new RegExp(`(${tokenPattern})$`, 'i').exec(out)
    if (!m || !allow(m[1]!.toLowerCase())) return
    const start = out.length - m[0].length
    const before = start > 0 ? out[start - 1]! : ''
    const camelBoundary = before >= 'a' && before <= 'z' && m[1]![0] === m[1]![0]!.toUpperCase()
    if (/[a-z]/i.test(before) && !camelBoundary) return
    const head = out.slice(0, start).replace(/[\s\-_.:–—(\[]+$/g, '').trim()
    if (head) out = head
  }
  for (let pass = 0; pass < 5; pass++) {
    const prev = out
    stripTail('480p|720p', (token) => baseLower.includes(token))
    stripTail('ti2v|t2v|i2v', (token) => baseLower.includes(token))
    if (hasHigh) stripTail('high', () => true)
    if (hasLow) stripTail('low', () => true)
    if (out === prev) break
  }
  return out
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

/** Drop trailing `[Base]` tag in version when it duplicates the Base track label (`v1.0 [Illustrious]`). */
export function stripRedundantBaseBracketSuffix(base: string, version: string): string {
  const match = /\s*\[([^\]]+)\]\s*$/.exec(version || '')
  if (!match) return version
  const norm = (text: string): string =>
    text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, '')
  const inner = norm(match[1] || '')
  const b = norm(base || '')
  if (!inner || !b || inner !== b) return version
  return version.slice(0, match.index).trim()
}

/** Structured 3-part meta for fixed-track layout so Base, Version and Size never truncate as one blob. */
export function getModelMetaParts(model: LoraModel, settings?: AppSettings): ModelMetaParts {
  const baseFull = (model.base_model || 'Unknown').trim() || 'UNKNOWN'
  const wanLabel = getWanVideoBaseLabel(baseFull)
  const base = wanLabel ?? (baseFull.toUpperCase() || 'UNKNOWN')
  const versionFull = settings?.show_version_on_card !== false ? (getVersionName(model) || '').trim() : ''
  let version = ''
  if (versionFull) {
    if (wanLabel) {
      const autoTags = Array.isArray(model.auto_tags) ? model.auto_tags.map((tag) => String(tag).toUpperCase()) : []
      const strippedPrefix = stripWanVersionPrefix(baseFull, versionFull)
      const withoutBracket = strippedPrefix ? stripRedundantBaseBracketSuffix(baseFull, strippedPrefix) : ''
      version = withoutBracket
        ? cleanWanVersionLabel(baseFull, withoutBracket, autoTags.includes('HIGH'), autoTags.includes('LOW'))
        : ''
    } else {
      const strippedPrefix = stripRedundantVersionPrefix(base, versionFull)
      version = strippedPrefix ? stripRedundantBaseBracketSuffix(base, strippedPrefix) : ''
    }
  }
  const rawSize = formatFileSize(model.file_size)
  const size = rawSize && rawSize !== '—' ? rawSize : ''
  const fullText = [baseFull, ...(versionFull ? [versionFull] : []), ...(size ? [size] : [])].join(' · ')
  return { base, baseFull, version, versionFull, size, fullText }
}
