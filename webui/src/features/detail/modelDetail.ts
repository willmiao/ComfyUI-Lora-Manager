import type {
  CivitaiImage,
  CivitaiInfo,
  ExampleImageFile,
  LoraDetailMetadata,
  LoraModel,
  LoraSubtype,
} from '@/api/types'
import { sanitizeDescriptionHtml } from '@/lib/descriptionHtml'
import { getCivitaiTarget, getDisplayName } from '@/lib/model'
import { civitaiThumbnailUrl, isVideoPreviewUrl } from '@/lib/media'
import { parseUsageTips } from '@/lib/syntax'
import { buildCivitaiModelUrl, buildCivitaiUrl } from '@/lib/civitaiUrl'
import { normalizeBaseModelValue } from '@/lib/baseModel'

export type ExampleSource = 'civitai' | 'custom'

function normalizePlatformKey(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return !raw || raw === 'civitai' ? 'civitai' : raw
}

/** Human-readable ecosystem label for an example's platform key. */
export function examplePlatformLabel(example: Pick<ModelDetailExample, 'source' | 'platform'>): string {
  if (example.source === 'custom' || example.platform === 'custom') return 'CUSTOM'
  switch (normalizePlatformKey(example.platform)) {
    case 'civitai':
      return 'Civitai'
    case 'huggingface':
      return 'Hugging Face'
    case 'modelscope':
      return 'ModelScope'
    case 'modelscope-ai':
      return 'ModelScope'
    case 'tensorart':
      return 'TensorArt'
    case 'openmodeldb':
      return 'OpenModelDB'
    default: {
      const key = normalizePlatformKey(example.platform)
      return key.charAt(0).toUpperCase() + key.slice(1)
    }
  }
}

/** Normalized generation metadata for an example image (Civitai or embedded PNG info). */
export interface ExampleGenerationMeta {
  prompt: string
  negativePrompt: string
  steps: string
  sampler: string
  cfgScale: string
  seed: string
  model: string
  size: string
  clipSkip: string
  raw: Record<string, unknown>
}

export interface ModelDetailExample {
  /** Stable identity: `civitai:<index>` or `custom:<shortId>`. */
  key: string
  /**
   * Storage bucket for wire APIs (`civitai` bucket also stores HF/ModelScope
   * hydrated gallery images; use `platform` for display labels).
   */
  source: ExampleSource
  /** Ecosystem the remote examples belong to: `civitai`, `huggingface`, `modelscope`, ... or `custom`. */
  platform?: string
  /** Position in the original `civitai.images` list (rating API); null for custom. */
  civitaiIndex: number | null
  /** Custom example short id (`civitai.customImages[].id`). */
  customId: string | null
  /** Original Civitai/custom image id from `civitai.images` or `customImages`. */
  imageId?: string | number | null
  /** Displayable media: the local file wins over the remote URL. */
  url: string
  /** Remote original URL when known (Civitai). */
  remoteUrl: string
  /** Local server URL (`/example_images_static/...`) when the file exists on disk. */
  localUrl: string
  /** Local file name (`image_0.jpeg` / `custom_<id>.png`). */
  localFileName: string
  /** True when the entry is a locally retained historical image missing from remote `images`. */
  archivedFromCivitai?: boolean
  /** 450px Civitai derivative for grid tiles; local paths stay local. */
  thumbUrl: string
  /** 240px derivative for filmstrip tiles; local paths stay local. */
  showcaseThumbUrl: string
  isVideo: boolean
  width?: number
  height?: number
  nsfwLevel: number
  meta: ExampleGenerationMeta | null
  /** Unmodified `meta` object sent to recipe parsers. */
  rawMeta?: Record<string, unknown> | null
  /** Matches legacy showcase Create As Recipe visibility (`hasMeta` or core fields). */
  hasGenMeta?: boolean
}

export interface ExampleRatingOption {
  level: number
  labelKey: string
  fallback: string
}

/** Same levels and labels as the legacy content-rating selector. */
export const EXAMPLE_RATING_OPTIONS: readonly ExampleRatingOption[] = [
  { level: 1, labelKey: 'modals.contentRating.levels.pg', fallback: 'PG' },
  { level: 2, labelKey: 'modals.contentRating.levels.pg13', fallback: 'PG13' },
  { level: 4, labelKey: 'modals.contentRating.levels.r', fallback: 'R' },
  { level: 8, labelKey: 'modals.contentRating.levels.x', fallback: 'X' },
  { level: 16, labelKey: 'modals.contentRating.levels.xxx', fallback: 'XXX' },
]

/** Collapse a bitmask level onto the selector's option levels. */
export function normalizedExampleRating(level: number | null | undefined): number {
  const value = typeof level === 'number' && Number.isFinite(level) ? level : 0
  if (value >= 16) return 16
  if (value >= 8) return 8
  if (value >= 4) return 4
  if (value >= 2) return 2
  if (value >= 1) return 1
  return 0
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
  creatorSource: string
  modifiedAt: number | null
  updatedAt: string
  publishedAt: string
  fileSize: number
  sha256: string
  hashStatus: string
  legacyFormat: boolean
  tags: string[]
  triggerWords: string[]
  usageTips: Record<string, unknown>
  notes: string
  descriptionHtml: string
  modelDescription: string
  modelDescriptionHtml: string
  descriptionText: string
  examples: ModelDetailExample[]
  /** Count of examples hidden because `show_only_sfw` filtered them out. */
  hiddenExampleCount: number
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
  civitaiPageUrl: string | null
  sourcePageUrl: string | null
  sourcePageLabel: string | null
  hfUrl: string
  autov3: string
  fromCivitai: boolean
  licenseModel?: Record<string, unknown> | null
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

function textValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/** Civitai / legacy `model_type` / `sub_type` spellings -> canonical subtype keys. */
const MODEL_TYPE_COMPACT_ALIASES: Record<string, string> = {
  lora: 'lora',
  locon: 'locon',
  lycoris: 'locon',
  dora: 'dora',
  checkpoint: 'checkpoint',
  diffusionmodel: 'diffusion_model',
  unet: 'diffusion_model',
  embedding: 'embedding',
  embeddings: 'embedding',
  textualinversion: 'embedding',
  vae: 'vae',
  upscaler: 'upscaler',
  textencoder: 'text_encoder',
  clip: 'text_encoder',
  clipvision: 'clip_vision',
  controlnet: 'controlnet',
  workflow: 'workflow',
  workflows: 'workflow',
  comfyworkflows: 'workflow',
  wildcard: 'wildcard',
  wildcards: 'wildcard',
}

export function normalizeModelTypeKey(value: unknown): string {
  const raw = textValue(value)
  if (!raw) return ''
  const compact = raw.toLowerCase().replace(/[\s_-]+/g, '')
  return MODEL_TYPE_COMPACT_ALIASES[compact] || raw
}

function dimensionValue(value: unknown): number | undefined {
  const numeric = Number(value)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined
}

function formatDimensions(width?: number, height?: number): string {
  return width && height ? `${width}×${height}` : ''
}

/** Parse Civitai `meta` or embedded PNG-info metadata into display strings. */
export function parseExampleMetadata(image: CivitaiImage | null | undefined): ExampleGenerationMeta | null {
  const raw = image?.meta
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const width = dimensionValue(record.width) ?? dimensionValue(image?.width)
  const height = dimensionValue(record.height) ?? dimensionValue(image?.height)

  let size = textValue(record.Size) || textValue(record.size)
  if (size) {
    size = size.replace(/x/i, '×')
  } else {
    size = formatDimensions(width, height)
  }

  const prompt = textValue(record.prompt)
  const negativePrompt = textValue(
    record.negative_prompt ?? record.negativePrompt ?? record.negative,
  )
  const steps = textValue(record.steps)
  const sampler = textValue(record.sampler ?? record.sampler_name)
  const cfgScale = textValue(record.cfg_scale ?? record.cfgScale ?? record.cfg)
  const seed = textValue(record.seed)
  const model = textValue(record.Model ?? record.model)
  const clipSkip = textValue(record.clip_skip ?? record.clipSkip)

  if (
    !prompt &&
    !negativePrompt &&
    !steps &&
    !sampler &&
    !cfgScale &&
    !seed &&
    !model &&
    !clipSkip
  ) {
    return null
  }

  return {
    prompt,
    negativePrompt,
    steps,
    sampler,
    cfgScale,
    seed,
    model,
    size,
    clipSkip,
    raw: record,
  }
}

function localFileByName(files: ExampleImageFile[] | undefined, pattern: RegExp): ExampleImageFile | null {
  if (!Array.isArray(files)) return null
  return files.find((file) => pattern.test(file.name)) ?? null
}

function localFileForCustom(files: ExampleImageFile[] | undefined, id: string): ExampleImageFile | null {
  if (!Array.isArray(files) || !id) return null
  return files.find((file) => file.name.startsWith(`custom_${id}`)) ?? null
}

function localFileForRegular(
  files: ExampleImageFile[] | undefined,
  image: CivitaiImage,
  index: number,
): ExampleImageFile | null {
  if (!Array.isArray(files)) return null
  if (typeof image.localFile === 'string' && image.localFile) {
    return files.find((file) => file.name === image.localFile) ?? null
  }
  if (image.archivedFromCivitai) return null
  return localFileByName(files, new RegExp(`^image_${index}\\.`))
}

function isVideoMedia(image: CivitaiImage, local: ExampleImageFile | null, displayUrl: string): boolean {
  if (local?.is_video) return true
  if (String(image.type || '').toLowerCase() === 'video') return true
  return isVideoPreviewUrl(displayUrl)
}

function makeExample(
  image: CivitaiImage,
  source: ExampleSource,
  civitaiIndex: number | null,
  local: ExampleImageFile | null,
  sourcePlatform = '',
): ModelDetailExample | null {
  const remoteUrl = typeof image.url === 'string' ? image.url : ''
  const localUrl = local?.path || ''
  const url = localUrl || remoteUrl
  if (!url) return null
  const customId = source === 'custom' && typeof image.id === 'string' && image.id ? image.id : null
  if (source === 'custom' && !customId) return null

  const rawMeta =
    image.meta && typeof image.meta === 'object' && !Array.isArray(image.meta)
      ? (image.meta as Record<string, unknown>)
      : null
  const hasGenMeta = Boolean(
    image.hasMeta || (rawMeta && (rawMeta.prompt || rawMeta.seed || rawMeta.resources)),
  )
  const baseThumb = local ? local.path : civitaiThumbnailUrl(remoteUrl, 450) || remoteUrl
  const showcaseThumb = local ? local.path : civitaiThumbnailUrl(remoteUrl, 240) || remoteUrl
  const isVideo = isVideoMedia(image, local, url)

  return {
    key: source === 'custom' ? `custom:${customId}` : `civitai:${civitaiIndex}`,
    source,
    platform:
      source === 'custom'
        ? 'custom'
        : normalizePlatformKey(
            (typeof (image as { platform?: unknown }).platform === 'string' &&
              (image as { platform?: string }).platform?.trim()) ||
              sourcePlatform,
          ),
    civitaiIndex,
    customId,
    imageId:
      typeof image.id === 'number' || (typeof image.id === 'string' && Boolean(image.id))
        ? image.id
        : null,
    url,
    remoteUrl,
    localUrl,
    localFileName: local?.name || '',
    archivedFromCivitai: image.archivedFromCivitai === true,
    thumbUrl: baseThumb || url,
    showcaseThumbUrl: showcaseThumb || url,
    isVideo,
    width: dimensionValue(image.width),
    height: dimensionValue(image.height),
    nsfwLevel: Number(image.nsfwLevel ?? 0) || 0,
    meta: parseExampleMetadata(image),
    rawMeta,
    hasGenMeta,
  }
}

/**
 * Merge regular Civitai images and custom imports into one ordered list.
 * Local files under `example_images_path` win over remote URLs:
 * explicit `localFile` (or legacy `image_<index>.<ext>`) pairs with `images`, and
 * `custom_<id>.<ext>` pairs with `civitai.customImages[].id`.
 */
export function extractExamples(
  civitai: CivitaiInfo | null | undefined,
  files: ExampleImageFile[] | undefined = [],
  sourcePlatform = '',
): ModelDetailExample[] {
  if (!civitai) return []
  const out: ModelDetailExample[] = []

  const regular = Array.isArray(civitai.images) ? civitai.images : []
  regular.forEach((image, index) => {
    if (!image || typeof image !== 'object') return
    const local = localFileForRegular(files, image, index)
    const example = makeExample(image, 'civitai', index, local, sourcePlatform)
    if (example) out.push(example)
  })

  const custom = Array.isArray(civitai.customImages) ? civitai.customImages : []
  custom.forEach((image) => {
    if (!image || typeof image !== 'object') return
    const id = typeof image.id === 'string' ? image.id : ''
    if (!id) return
    const local = localFileForCustom(files, id)
    const example = makeExample(image, 'custom', null, local)
    if (example) out.push(example)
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
 * `exampleFiles` adds local example/custom files and their metadata.
 */
export function normalizeModelDetail(
  initial: LoraModel | null | undefined,
  raw: LoraDetailMetadata | null | undefined,
  displayMode?: string | null,
  exampleFiles?: ExampleImageFile[],
  showOnlySfw = false,
  civitaiHost = '',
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
  const baseModel = normalizeBaseModelValue(
    detail.base_model ?? list.base_model ?? civitai.baseModel ?? '',
  )
  const rawSubtype = detail.sub_type || list.sub_type || detail.model_type || list.model_type || model.type
  const subtype = (normalizeModelTypeKey(rawSubtype) || 'lora') as LoraSubtype

  const descriptionHtml = sanitizeDescriptionHtml(detail.description || civitai.description || '')
  const modelDescriptionRaw = String(detail.modelDescription || '')
  const modelDescriptionHtml = sanitizeDescriptionHtml(modelDescriptionRaw)
  const descriptionText = plainTextFromHtml(descriptionHtml || modelDescriptionHtml).slice(0, 320)

  const previewUrl = String(detail.preview_url || list.preview_url || '')
  const modifiedAt =
    typeof detail.modified === 'number'
      ? detail.modified
      : typeof list.modified === 'number'
        ? list.modified
        : null

  const target = getCivitaiTarget(
    {
      ...list,
      civitai,
      source_url: detail.source_url || list.source_url,
      source_platform: detail.source_platform || list.source_platform,
      hf_url: detail.hf_url || list.hf_url,
    } as LoraModel,
    civitaiHost || undefined,
  )

  const creator = civitai.creator || {}
  const creatorName = typeof creator.username === 'string' ? creator.username : ''
  const creatorImage = typeof creator.image === 'string' ? creator.image : ''
  const creatorSource = String((creator as Record<string, unknown>).source || '')

  const allExamples = extractExamples(
    civitai,
    exampleFiles,
    String(detail.source_platform || list.source_platform || ''),
  )
  const examples = showOnlySfw
    ? allExamples.filter((example) => Number(example.nsfwLevel || 0) < 4)
    : allExamples
  const hiddenExampleCount = allExamples.length - examples.length
  const rawCivitaiTrained = detail.civitai?.trainedWords
  const triggerWordSource = Array.isArray(rawCivitaiTrained)
    ? rawCivitaiTrained
    : Array.isArray(detail.trainedWords)
      ? detail.trainedWords
      : civitai.trainedWords

  const title = getDisplayName(
    { model_name: modelName, file_name: fileName } as LoraModel,
    { model_name_display: displayMode || 'model_name' },
  )

  const modelId = numericId(civitai.modelId ?? civitai.model_id)
  const versionId = numericId(civitai.id)
  const civitaiPageUrl = buildCivitaiModelUrl(modelId, versionId, civitaiHost || undefined)
  const sourcePlatform = String(detail.source_platform || list.source_platform || '').trim().toLowerCase()
  const rawSourceUrl = String(detail.source_url || list.source_url || '').trim()
  const hfUrlValue = String(detail.hf_url || list.hf_url || '').trim()
  const openModelDbRecord = (civitai as Record<string, unknown>).openmodeldb as { url?: unknown } | undefined
  const openModelDbUrl =
    openModelDbRecord && typeof openModelDbRecord.url === 'string' ? openModelDbRecord.url.trim() : ''
  const isCivitaiPageHost = (url: string) => /^https?:\/\/([^/]*\.)?civitai\.(com|red|green)\//i.test(url)
  let sourcePageUrl: string | null = null
  let sourcePageLabel: string | null = null
  if (rawSourceUrl && !isCivitaiPageHost(rawSourceUrl) && rawSourceUrl !== civitaiPageUrl) {
    sourcePageUrl = rawSourceUrl
    sourcePageLabel = examplePlatformLabel({ source: 'civitai', platform: sourcePlatform || 'source' })
  } else if (hfUrlValue && hfUrlValue !== civitaiPageUrl) {
    sourcePageUrl = hfUrlValue
    sourcePageLabel = 'Hugging Face'
  } else if (openModelDbUrl && openModelDbUrl !== civitaiPageUrl) {
    sourcePageUrl = openModelDbUrl
    sourcePageLabel = 'OpenModelDB'
  }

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
    creatorSource,
    modifiedAt,
    updatedAt: String(civitai.updatedAt || ''),
    publishedAt: String(civitai.publishedAt || ''),
    fileSize: Number(detail.size ?? list.file_size ?? 0) || 0,
    sha256: String(detail.sha256 || list.sha256 || ''),
    hashStatus: String(detail.hash_status ?? list.hash_status ?? ''),
    legacyFormat: Boolean(detail.legacy_format ?? list.legacy_format),
    tags: uniqueStrings(detail.tags ?? list.tags),
    triggerWords: uniqueStrings(triggerWordSource),
    usageTips: parseUsageTips(detail.usage_tips ?? list.usage_tips),
    notes: String(detail.notes ?? list.notes ?? ''),
    descriptionHtml,
    modelDescription: modelDescriptionRaw,
    modelDescriptionHtml,
    descriptionText,
    examples,
    hiddenExampleCount,
    previewUrl,
    previewIsVideo: isVideoPreviewUrl(previewUrl),
    previewNsfwLevel: Number(detail.preview_nsfw_level ?? list.preview_nsfw_level ?? 0) || 0,
    favorite: Boolean(list.favorite ?? detail.favorite ?? false),
    updateAvailable: Boolean(detail.update_available ?? list.update_available ?? false),
    quantization: String(detail.quantization ?? list.quantization ?? ''),
    usageCount: Number(list.usage_count ?? 0) || 0,
    versionId,
    modelId,
    civitaiUrl: civitaiPageUrl || target?.url || null,
    sourceLabel: target?.label || null,
    sourceUrl: target?.url || null,
    civitaiPageUrl,
    sourcePageUrl,
    sourcePageLabel,
    hfUrl: String(detail.hf_url || list.hf_url || ''),
    autov3: String(detail.autov3 || list.autov3 || ''),
    fromCivitai: Boolean(detail.from_civitai ?? list.from_civitai ?? false),
    licenseModel: model && Object.keys(model).length > 0 ? (model as Record<string, unknown>) : null,
  }
}
