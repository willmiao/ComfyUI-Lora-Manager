import type { ModelDetailData } from './modelDetail'

export const MAX_MODEL_NAME_LENGTH = 100
export const MAX_CREATOR_LENGTH = 64
export const MAX_TRIGGER_PHRASES = 100
export const MAX_TRIGGER_LENGTH = 500

/** Classic-compatible range parser (`0.6-1.0`, `0.6 ~ 1.0`, en/em dashes, `.5`, negatives). */
export const USAGE_RANGE_RE = /^\s*(-?\d*\.?\d+)\s*[-~–—]\s*(-?\d*\.?\d+)\s*$/

export interface MetadataEditorState {
  modelName: string
  versionName: string
  baseModel: string
  fileName: string
  tags: string[]
  notes: string
  triggerWords: string[]
  usageStrength: string
  usageClipStrength: string
  usageRange: string
  usageClipSkip: string
  creator: string
  creatorImage: string
  quant: string
  rating: number
  /**
   * Full authoritative `usage_tips` object. When defined (the wide modal uses this),
   * preset edits merge onto a shallow copy so `strength_min/max` and unknown custom
   * keys survive. Left undefined for the legacy string-field drawer flow.
   */
  usageTipsObject?: Record<string, unknown>
  usageStrengthMin?: string
  usageStrengthMax?: string
  usageExtraTips?: Record<string, unknown>
  modelDescription?: string
  skipMetadataRefresh?: boolean
}

export type MetadataDirtyField =
  | 'modelName'
  | 'versionName'
  | 'baseModel'
  | 'tags'
  | 'notes'
  | 'modelDescription'
  | 'triggerWords'
  | 'usage'
  | 'creator'
  | 'quant'
  | 'rating'
  | 'skipMetadataRefresh'

function tipText(value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  return String(value)
}

export function editorStateFromDetail(
  detail: ModelDetailData,
  extra?: { modelDescription?: string; skipMetadataRefresh?: boolean },
): MetadataEditorState {
  const tips = detail.usageTips || {}
  const rangeText = tipText(tips.strength_range)
  const hydratedRange =
    rangeText ||
    (tips.strength_min !== undefined && tips.strength_max !== undefined && tips.strength_min !== null && tips.strength_max !== null
      ? `${String(tips.strength_min)}-${String(tips.strength_max)}`
      : '')
  return {
    modelName: detail.modelName || detail.title || '',
    versionName: detail.versionName || '',
    baseModel: detail.baseModel || '',
    fileName: stripModelExtension(detail.fileName || ''),
    tags: [...(detail.tags || [])],
    notes: detail.notes || '',
    triggerWords: [...(detail.triggerWords || [])],
    usageStrength: tipText(tips.strength),
    usageClipStrength: tipText(tips.clip_strength ?? tips.clipStrength),
    usageRange: hydratedRange,
    usageClipSkip: tipText(tips.clip_skip),
    creator: detail.creatorName || '',
    creatorImage: detail.creatorImage || '',
    quant: detail.quantization || '',
    rating: Number(detail.previewNsfwLevel || 0),
    modelDescription: extra?.modelDescription ?? '',
    skipMetadataRefresh: Boolean(extra?.skipMetadataRefresh ?? false),
  }
}

export function stripModelExtension(fileName: string): string {
  return (fileName || '').trim().replace(/\.(safetensors|ckpt|pt|pth|bin|gguf)$/i, '')
}

export function fileBaseName(filePath: string): string {
  return (filePath || '').replace(/\\/g, '/').split('/').pop()?.trim() || ''
}

export function fileExtensionFromPath(filePath: string): string {
  const base = fileBaseName(filePath)
  const idx = base.lastIndexOf('.')
  if (idx <= 0 || idx === base.length - 1) return ''
  const ext = base.slice(idx)
  return /^\.[A-Za-z0-9]{1,12}$/.test(ext) ? ext : ''
}

export function fileStemFromPath(filePath: string): string {
  const base = fileBaseName(filePath)
  const ext = fileExtensionFromPath(base)
  return ext ? base.slice(0, -ext.length) : base
}

export function validateFileStem(stem: string): string {
  const trimmed = stripModelExtension(stem)
  if (!trimmed) return 'File name is required'
  if (trimmed === '.' || trimmed === '..' || /[\\/:*?"<>|]/.test(trimmed) || /[\u0000-\u001f]/.test(trimmed)) {
    return 'File name contains invalid characters (\\ / : * ? " < > |)'
  }
  return ''
}

export function normalizeTags(tags: string[]): string[] {
  const out: string[] = []
  for (const raw of tags || []) {
    const tag = String(raw || '').trim().toLowerCase()
    if (tag && !out.includes(tag)) out.push(tag)
  }
  return out
}

export function normalizeTriggerWords(words: string[]): string[] {
  const out: string[] = []
  for (const raw of words || []) {
    const word = String(raw || '').trim()
    if (word && !out.includes(word)) out.push(word)
  }
  return out
}

export function parseUsageRange(raw: string): { min: number; max: number } | null {
  const m = USAGE_RANGE_RE.exec(raw || '')
  if (!m) return null
  const min = Number(m[1])
  const max = Number(m[2])
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null
  return { min, max }
}

export function usageTipsFromState(state: MetadataEditorState): Record<string, unknown> {
  if (state.usageTipsObject !== undefined) {
    return { ...state.usageTipsObject }
  }
  const out: Record<string, unknown> = { ...(state.usageExtraTips || {}) }
  for (const key of ['strength', 'clip_strength', 'clipStrength', 'clip_skip', 'strength_min', 'strength_max', 'strength_range']) {
    delete out[key]
  }
  const num = (raw: string): number | null => {
    if (!raw || !raw.trim()) return null
    const n = Number(raw.trim())
    return Number.isFinite(n) ? n : null
  }
  const s = num(state.usageStrength)
  const cs = num(state.usageClipStrength)
  const skip = num(state.usageClipSkip)
  if (s !== null) out.strength = s
  if (cs !== null) out.clip_strength = cs
  if (skip !== null) out.clip_skip = skip
  const range = parseUsageRange(state.usageRange || '')
  if (range) {
    out.strength_min = range.min
    out.strength_max = range.max
  } else {
    const mn = num(state.usageStrengthMin || '')
    const mx = num(state.usageStrengthMax || '')
    if (mn !== null) out.strength_min = mn
    if (mx !== null) out.strength_max = mx
  }
  return out
}

/** Convert numeric strings (`'0.80'`) to numbers recursively for semantic comparison. */
function normalizeComparableTip(value: unknown): unknown {
  if (typeof value === 'number') return Object.is(value, -0) ? 0 : value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed !== '' && Number.isFinite(Number(trimmed))) return Number(trimmed)
    return value
  }
  if (Array.isArray(value)) return value.map(normalizeComparableTip)
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(obj).sort()) out[key] = normalizeComparableTip(obj[key])
    return out
  }
  return value ?? null
}

export function canonicalTipsJson(tips: Record<string, unknown>): string {
  return JSON.stringify(normalizeComparableTip(tips))
}

export function cleanCreatorName(raw: string): string {
  return (raw || '').trim().replace(/^@+/, '').trim().replace(/\s+/g, ' ')
}

function joinKey(arr: string[]): string {
  return arr.join('')
}

export function isMetadataFieldDirty(
  initial: MetadataEditorState,
  current: MetadataEditorState,
  field: MetadataDirtyField,
): boolean {
  switch (field) {
    case 'modelName':
      return current.modelName.trim() !== initial.modelName.trim()
    case 'versionName':
      return current.versionName.trim() !== initial.versionName.trim()
    case 'baseModel':
      return current.baseModel.trim() !== initial.baseModel.trim()
    case 'tags': {
      const a = [...normalizeTags(current.tags)].sort()
      const b = [...normalizeTags(initial.tags)].sort()
      return joinKey(a) !== joinKey(b)
    }
    case 'notes':
      return current.notes !== initial.notes
    case 'modelDescription':
      return (current.modelDescription ?? '') !== (initial.modelDescription ?? '')
    case 'triggerWords':
      return joinKey(normalizeTriggerWords(current.triggerWords)) !== joinKey(normalizeTriggerWords(initial.triggerWords))
    case 'usage':
      return canonicalTipsJson(usageTipsFromState(current)) !== canonicalTipsJson(usageTipsFromState(initial))
    case 'creator': {
      const c = cleanCreatorName(current.creator)
      if (c !== cleanCreatorName(initial.creator)) return true
      return Boolean(c) && (current.creatorImage || '') !== (initial.creatorImage || '')
    }
    case 'quant':
      return current.quant.trim() !== initial.quant.trim()
    case 'rating':
      return Number(current.rating) !== Number(initial.rating)
    case 'skipMetadataRefresh':
      return Boolean(current.skipMetadataRefresh) !== Boolean(initial.skipMetadataRefresh)
  }
}

export function computeMetadataDiff(
  initial: MetadataEditorState,
  current: MetadataEditorState,
): { patch: Record<string, unknown>; dirtyCount: number; hasChanges: boolean } {
  const patch: Record<string, unknown> = {}
  const civitaiPatch: Record<string, unknown> = {}
  let dirtyCount = 0

  if (isMetadataFieldDirty(initial, current, 'modelName')) {
    dirtyCount += 1
    const modelName = current.modelName.trim()
    if (modelName && modelName.length <= MAX_MODEL_NAME_LENGTH) patch.model_name = modelName
  }
  if (isMetadataFieldDirty(initial, current, 'versionName')) {
    dirtyCount += 1
    const versionName = current.versionName.trim()
    if (versionName) civitaiPatch.name = versionName
  }
  if (isMetadataFieldDirty(initial, current, 'baseModel')) {
    dirtyCount += 1
    patch.base_model = current.baseModel.trim()
  }
  if (isMetadataFieldDirty(initial, current, 'tags')) {
    dirtyCount += 1
    patch.tags = normalizeTags(current.tags)
  }
  if (isMetadataFieldDirty(initial, current, 'notes')) {
    dirtyCount += 1
    patch.notes = current.notes
  }
  if (isMetadataFieldDirty(initial, current, 'modelDescription')) {
    dirtyCount += 1
    patch.modelDescription = current.modelDescription ?? ''
  }
  if (isMetadataFieldDirty(initial, current, 'triggerWords')) {
    dirtyCount += 1
    civitaiPatch.trainedWords = normalizeTriggerWords(current.triggerWords)
  }
  if (isMetadataFieldDirty(initial, current, 'usage')) {
    dirtyCount += 1
    patch.usage_tips = JSON.stringify(usageTipsFromState(current))
  }
  if (isMetadataFieldDirty(initial, current, 'creator')) {
    dirtyCount += 1
    const creator = cleanCreatorName(current.creator)
    civitaiPatch.creator = creator
      ? { username: creator, image: current.creatorImage || null, source: 'manual' }
      : null
  }
  if (isMetadataFieldDirty(initial, current, 'quant')) {
    dirtyCount += 1
    patch.quantization = current.quant.trim() || null
  }
  if (isMetadataFieldDirty(initial, current, 'rating')) {
    dirtyCount += 1
    patch.preview_nsfw_level = Number(current.rating)
  }
  if (isMetadataFieldDirty(initial, current, 'skipMetadataRefresh')) {
    dirtyCount += 1
    patch.skip_metadata_refresh = Boolean(current.skipMetadataRefresh)
  }

  if (Object.keys(civitaiPatch).length > 0) patch.civitai = civitaiPatch
  return { patch, dirtyCount, hasChanges: dirtyCount > 0 }
}

export interface MetadataValidationErrors {
  modelName?: string
  versionName?: string
  creator?: string
  usageNumbers?: string
  usageRange?: string
}

export function validateMetadataDraft(draft: MetadataEditorState): MetadataValidationErrors {
  const errors: MetadataValidationErrors = {}
  const name = draft.modelName.trim()
  if (!name) errors.modelName = 'Model name is required'
  else if (name.length > MAX_MODEL_NAME_LENGTH) errors.modelName = 'Model name must be 100 characters or fewer'
  if (!draft.versionName.trim()) errors.versionName = 'Version name cannot be empty'
  if (cleanCreatorName(draft.creator).length > MAX_CREATOR_LENGTH) {
    errors.creator = 'Creator name is too long (max 64 characters)'
  }
  const numericFields = [draft.usageStrength, draft.usageClipStrength, draft.usageClipSkip]
  if (numericFields.some((v) => v.trim() !== '' && !Number.isFinite(Number(v.trim())))) {
    errors.usageNumbers = 'Strength and clip-skip values must be numbers'
  }
  if (draft.usageRange.trim() && !parseUsageRange(draft.usageRange)) {
    errors.usageRange = 'Range must look like 0.6-1.0'
  }
  return errors
}

export function hasValidationErrors(errors: MetadataValidationErrors): boolean {
  return Boolean(
    errors.modelName || errors.versionName || errors.creator || errors.usageNumbers || errors.usageRange,
  )
}
