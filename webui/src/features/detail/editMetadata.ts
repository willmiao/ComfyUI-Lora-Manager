import type { ModelDetailData } from './modelDetail'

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
}

function tipText(value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  return String(value)
}

export function editorStateFromDetail(detail: ModelDetailData): MetadataEditorState {
  const tips = detail.usageTips || {}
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
    usageRange: tipText(tips.strength_range),
    usageClipSkip: tipText(tips.clip_skip),
    creator: detail.creatorName || '',
    creatorImage: detail.creatorImage || '',
    quant: detail.quantization || '',
    rating: Number(detail.previewNsfwLevel || 0),
  }
}

export function stripModelExtension(fileName: string): string {
  return (fileName || '').trim().replace(/\.(safetensors|ckpt|pt|bin|gguf)$/i, '')
}

export function validateFileStem(stem: string): string {
  const trimmed = stripModelExtension(stem)
  if (!trimmed) return 'File name is required'
  if (trimmed === '.' || trimmed === '..' || /[\\/:*?"<>|]/.test(trimmed)) {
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

const RANGE_RE = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/

export function usageTipsFromState(state: MetadataEditorState): Record<string, number> {
  const out: Record<string, number> = {}
  const num = (raw: string): number | null => {
    if (!raw.trim()) return null
    const n = Number(raw.trim())
    return Number.isFinite(n) ? n : null
  }
  const s = num(state.usageStrength)
  const cs = num(state.usageClipStrength)
  const skip = num(state.usageClipSkip)
  if (s !== null) out.strength = s
  if (cs !== null) out.clip_strength = cs
  if (skip !== null) out.clip_skip = skip
  const m = RANGE_RE.exec(state.usageRange || '')
  if (m) {
    out.strength_min = Number(m[1])
    out.strength_max = Number(m[2])
  }
  return out
}

function cleanCreator(raw: string): string {
  return (raw || '').trim().replace(/^@+/, '').replace(/\s+/g, ' ')
}

function joinKey(arr: string[]): string {
  return arr.join('')
}

export function computeMetadataDiff(
  initial: MetadataEditorState,
  current: MetadataEditorState,
): { patch: Record<string, unknown>; dirtyCount: number; hasChanges: boolean } {
  const patch: Record<string, unknown> = {}
  const civitaiPatch: Record<string, unknown> = {}
  let dirtyCount = 0

  const modelName = current.modelName.trim()
  if (modelName !== initial.modelName.trim()) {
    if (modelName) {
      patch.model_name = modelName
      dirtyCount += 1
    }
  }
  if (current.versionName.trim() !== initial.versionName.trim()) {
    civitaiPatch.name = current.versionName.trim()
    dirtyCount += 1
  }
  if (current.baseModel.trim() !== initial.baseModel.trim()) {
    patch.base_model = current.baseModel.trim()
    dirtyCount += 1
  }
  const tags = normalizeTags(current.tags)
  if (joinKey([...tags].sort()) !== joinKey([...normalizeTags(initial.tags)].sort())) {
    patch.tags = tags
    dirtyCount += 1
  }
  if (current.notes !== initial.notes) {
    patch.notes = current.notes
    dirtyCount += 1
  }
  const words = normalizeTriggerWords(current.triggerWords)
  if (joinKey(words) !== joinKey(normalizeTriggerWords(initial.triggerWords))) {
    civitaiPatch.trainedWords = words
    dirtyCount += 1
  }
  const tips = usageTipsFromState(current)
  const initialTips = usageTipsFromState(initial)
  if (
    current.usageStrength !== initial.usageStrength ||
    current.usageClipStrength !== initial.usageClipStrength ||
    current.usageRange !== initial.usageRange ||
    current.usageClipSkip !== initial.usageClipSkip ||
    JSON.stringify(tips) !== JSON.stringify(initialTips)
  ) {
    patch.usage_tips = JSON.stringify(tips)
    dirtyCount += 1
  }
  const creator = cleanCreator(current.creator)
  if (creator !== cleanCreator(initial.creator)) {
    civitaiPatch.creator = creator
      ? { username: creator, image: current.creatorImage || initial.creatorImage || null, source: 'manual' }
      : null
    dirtyCount += 1
  }
  const quant = current.quant.trim()
  if (quant !== initial.quant.trim()) {
    patch.quantization = quant || null
    dirtyCount += 1
  }
  if (Number(current.rating) !== Number(initial.rating)) {
    patch.preview_nsfw_level = Number(current.rating)
    dirtyCount += 1
  }

  if (Object.keys(civitaiPatch).length > 0) patch.civitai = civitaiPatch
  return { patch, dirtyCount, hasChanges: dirtyCount > 0 }
}

export interface MetadataValidationErrors {
  modelName?: string
  usageNumbers?: string
  usageRange?: string
}

export function validateMetadataDraft(draft: MetadataEditorState): MetadataValidationErrors {
  const errors: MetadataValidationErrors = {}
  if (!draft.modelName.trim()) errors.modelName = 'Model name is required'
  const numericFields = [draft.usageStrength, draft.usageClipStrength, draft.usageClipSkip]
  if (numericFields.some((v) => v.trim() !== '' && !Number.isFinite(Number(v.trim())))) {
    errors.usageNumbers = 'Strength and clip-skip values must be numbers'
  }
  if (draft.usageRange.trim() && !RANGE_RE.test(draft.usageRange)) {
    errors.usageRange = 'Range must look like 0.6-1.0'
  }
  return errors
}

export function hasValidationErrors(errors: MetadataValidationErrors): boolean {
  return Boolean(errors.modelName || errors.usageNumbers || errors.usageRange)
}
