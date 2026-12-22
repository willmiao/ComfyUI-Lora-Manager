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
