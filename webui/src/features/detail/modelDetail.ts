import type {
  CivitaiImage,
  CivitaiInfo,
  LoraDetailMetadata,
  LoraModel,
  LoraSubtype,
} from '@/api/types'
import { sanitizeDescriptionHtml } from '@/lib/descriptionHtml'
import { getCivitaiTarget, getDisplayName } from '@/lib/model'
import { civitaiThumbnailUrl, isVideoPreviewUrl } from '@/lib/media'
import { parseUsageTips } from '@/lib/syntax'

export interface ModelDetailExample {
  key: string
  url: string
  /** 450px CivitAI derivative for fast gallery tiles; `url` stays the full image. */
  thumbUrl?: string
  width?: number
  height?: number
  nsfwLevel: number
}

/** Normalized read model for the focus view, merged from list + `/details`. */
export interface ModelDetailData {
  filePath: string
  fileName: string
  modelName: string
  title: string
  folder: string
  location: string
  baseModel: string
  subtype: LoraSubtype
  versionName: string
  creatorName: string
  creatorImage: string
  modifiedAt: number | null
  updatedAt: string
  publishedAt: string
  fileSize: number
  sha256: string
  hashStatus: string
  tags: string[]
  triggerWords: string[]
  usageTips: Record<string, unknown>
  notes: string
  descriptionHtml: string
  modelDescriptionHtml: string
  descriptionText: string
  examples: ModelDetailExample[]
  previewUrl: string
  previewIsVideo: boolean
  previewNsfwLevel: number
  favorite: boolean
  updateAvailable: boolean
  quantization: string
  usageCount: number
  versionId: number | null
  modelId: number | null
  civitaiUrl: string | null
  sourceLabel: string | null
  sourceUrl: string | null
  hfUrl: string
  autov3: string
  fromCivitai: boolean
}

function uniqueStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function numericId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function extractExamples(images: CivitaiImage[] | undefined): ModelDetailExample[] {
  if (!Array.isArray(images)) return []
  const out: ModelDetailExample[] = []
  images.forEach((image, index) => {
    if (!image || typeof image.url !== 'string' || !image.url) return
    const type = String(image.type || 'image').toLowerCase()
    if (type === 'video') return
    out.push({
      key: String(image.hash || `${index}-${image.url}`),
      url: image.url,
      thumbUrl: civitaiThumbnailUrl(image.url, 450) || image.url,
      width: typeof image.width === 'number' ? image.width : undefined,
      height: typeof image.height === 'number' ? image.height : undefined,
      nsfwLevel: typeof image.nsfwLevel === 'number' ? image.nsfwLevel : 0,
    })
  })
  return out
}

function plainTextFromHtml(html: string): string {
  if (!html) return ''
  if (typeof document !== 'undefined') {
    const holder = document.createElement('div')
    holder.innerHTML = html
    return (holder.textContent || '').replace(/\s+/g, ' ').trim()
  }
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

function directoryOf(filePath: string): string {
  const index = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return index >= 0 ? filePath.slice(0, index + 1) : ''
}

/**
 * Merge the list item (fast path) with the raw cache entry from `/details`.
 * `raw` wins for full metadata, while list-only fields (sub_type, usage_count,
 * effective favorite) fill gaps because the raw cache entry omits them.
 */
export function normalizeModelDetail(
  initial: LoraModel | null | undefined,
  raw: LoraDetailMetadata | null | undefined,
  displayMode?: string | null,
): ModelDetailData | null {
  if (!initial && !raw) return null
  const list = initial || ({} as Partial<LoraModel>)
  const detail = raw || {}
  const civitai = (detail.civitai || list.civitai || {}) as CivitaiInfo
  const model = (civitai.model || {}) as NonNullable<CivitaiInfo['model']>

  const filePath = String(detail.file_path || list.file_path || '')
  const fileName = String(detail.file_name || list.file_name || '')
  const modelName = String(detail.model_name || list.model_name || '')
  const folder = String(detail.folder ?? list.folder ?? '')
  const baseModel = String(detail.base_model ?? list.base_model ?? civitai.baseModel ?? '')
  const subtype = (list.sub_type || detail.sub_type || 'lora') as LoraSubtype

  const descriptionHtml = sanitizeDescriptionHtml(detail.description || civitai.description || '')
  const modelDescriptionHtml = sanitizeDescriptionHtml(detail.modelDescription || model.description || '')
  const descriptionText = plainTextFromHtml(descriptionHtml || modelDescriptionHtml).slice(0, 320)

  const previewUrl = String(detail.preview_url || list.preview_url || '')
  const modifiedAt =
    typeof detail.modified === 'number'
      ? detail.modified
      : typeof list.modified === 'number'
        ? list.modified
        : null

  const target = getCivitaiTarget({
    ...list,
    civitai,
    source_url: detail.source_url || list.source_url,
    source_platform: detail.source_platform || list.source_platform,
    hf_url: detail.hf_url || list.hf_url,
  } as LoraModel)

  const creator = civitai.creator || {}
  const creatorName = typeof creator.username === 'string' ? creator.username : ''
  const creatorImage = typeof creator.image === 'string' ? creator.image : ''

  const title = getDisplayName(
    { model_name: modelName, file_name: fileName } as LoraModel,
    { model_name_display: displayMode || 'model_name' },
  )

  return {
    filePath,
    fileName,
    modelName,
    title,
    folder,
    location: directoryOf(filePath),
    baseModel,
    subtype,
    versionName: String(civitai.name || list.civitai?.name || ''),
    creatorName,
    creatorImage,
    modifiedAt,
    updatedAt: String(civitai.updatedAt || ''),
    publishedAt: String(civitai.publishedAt || ''),
    fileSize: Number(detail.size ?? list.file_size ?? 0) || 0,
    sha256: String(detail.sha256 || list.sha256 || ''),
    hashStatus: String(detail.hash_status ?? list.hash_status ?? ''),
    tags: uniqueStrings(detail.tags ?? list.tags),
    triggerWords: uniqueStrings([
      ...(Array.isArray(civitai.trainedWords) ? civitai.trainedWords : []),
      ...(Array.isArray(detail.trainedWords) ? detail.trainedWords : []),
      ...(Array.isArray(list.civitai?.trainedWords) ? list.civitai?.trainedWords : []),
    ]),
    usageTips: parseUsageTips(detail.usage_tips ?? list.usage_tips),
    notes: String(detail.notes ?? list.notes ?? ''),
    descriptionHtml,
    modelDescriptionHtml,
    descriptionText,
    examples: extractExamples(civitai.images),
    previewUrl,
    previewIsVideo: isVideoPreviewUrl(previewUrl),
    previewNsfwLevel: Number(detail.preview_nsfw_level ?? list.preview_nsfw_level ?? 0) || 0,
    favorite: Boolean(list.favorite ?? detail.favorite ?? false),
    updateAvailable: Boolean(detail.update_available ?? list.update_available ?? false),
    quantization: String(detail.quantization ?? list.quantization ?? ''),
    usageCount: Number(list.usage_count ?? 0) || 0,
    versionId: numericId(civitai.id),
    modelId: numericId(civitai.modelId ?? civitai.model_id),
    civitaiUrl: target?.url || null,
    sourceLabel: target?.label || null,
    sourceUrl: target?.url || null,
    hfUrl: String(detail.hf_url || list.hf_url || ''),
    autov3: String(detail.autov3 || list.autov3 || ''),
    fromCivitai: Boolean(detail.from_civitai ?? list.from_civitai ?? false),
  }
}
