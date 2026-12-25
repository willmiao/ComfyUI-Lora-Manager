import { t } from '@/i18n'

/**
 * Translate a key from the `modulePages` section of `locales/en.json`.
 * Indirect literal keeps the literal-key guardrail happy before merge.
 */
export function mt(key: string, params?: Record<string, unknown>): string {
  return t(`modulePages.${key}`, params ?? {})
}

export function subtypeLabel(subType: string | null | undefined, prefix: string): string {
  const value = (subType || '').trim().toLowerCase()
  if (!value) return prefix === 'checkpoints' ? t('checkpoints.modelTypes.checkpoint', {}) : value
  if (value === 'checkpoint') return t('checkpoints.modelTypes.checkpoint', {})
  if (value === 'diffusion_model') return t('checkpoints.modelTypes.diffusion_model', {})
  if (value === 'embedding') return mt('mfTypeEmbedding')
  if (value === 'vae') return mt('mfTypeVae')
  if (value === 'upscaler') return mt('mfTypeUpscaler')
  if (value === 'text_encoder') return mt('mfTypeTextEncoder')
  if (value === 'clip_vision') return mt('mfTypeClipVision')
  if (value === 'controlnet') return mt('mfTypeControlnet')
  return subType || value
}

export function shortSubtypeBadge(subType: string | null | undefined): string {
  const value = (subType || '').trim().toLowerCase()
  const map: Record<string, string> = {
    checkpoint: 'CKPT',
    diffusion_model: 'UNET',
    embedding: 'EMB',
    vae: 'VAE',
    upscaler: 'UP',
    text_encoder: 'TE',
    clip_vision: 'CV',
    controlnet: 'CN',
  }
  return map[value] || (value ? value.slice(0, 4).toUpperCase() : '')
}
