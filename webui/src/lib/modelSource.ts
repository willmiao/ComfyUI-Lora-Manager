import type { LoraModel } from '@/api/types'
import type { ModelSourceInfo } from '@/api/lora'

/**
 * External model source resolution mirroring static/js/utils/modelSourceHelpers.js
 * and py/services/model_sources/registry.py so single-card AI enrichment menu
 * gating matches classic behavior.
 */

interface SourceRule {
  platform: string
  label: string
  supportsEnrichment: boolean
  pattern: RegExp
}

const SOURCE_RULES: SourceRule[] = [
  {
    platform: 'huggingface',
    label: 'Hugging Face',
    supportsEnrichment: true,
    pattern: /^https?:\/\/(?:www\.)?huggingface\.co\/([^/?#\s]+\/[^/?#\s]+)/i,
  },
  {
    platform: 'modelscope',
    label: 'ModelScope',
    supportsEnrichment: true,
    pattern: /^https?:\/\/(?:www\.)?modelscope\.(?:cn|com)\/models\/([^/?#\s]+\/[^/?#\s]+)/i,
  },
  {
    platform: 'modelscope-ai',
    label: 'ModelScope (International)',
    supportsEnrichment: true,
    pattern: /^https?:\/\/(?:www\.)?modelscope\.ai\/models\/([^/?#\s]+\/[^/?#\s]+)/i,
  },
  {
    platform: 'tensorart',
    label: 'TensorArt',
    supportsEnrichment: false,
    pattern: /^https?:\/\/(?:www\.)?(?:tensor\.art|tusi\.cn)\/models\/(\d+)/i,
  },
  {
    platform: 'openmodeldb',
    label: 'OpenModelDB',
    supportsEnrichment: true,
    pattern: /^https?:\/\/(?:www\.)?openmodeldb\.info\/models\/([A-Za-z0-9_][A-Za-z0-9_.-]*)/i,
  },
]

export interface EnrichSourceInfo {
  platform: string
  label: string
  supportsEnrichment: boolean
}

export function resolveEnrichSource(
  model: Pick<LoraModel, 'source_url' | 'source_platform' | 'hf_url'> | null | undefined,
  remoteSources?: ModelSourceInfo[],
): EnrichSourceInfo | null {
  if (!model) return null
  const remoteByPlatform = new Map<string, ModelSourceInfo>()
  for (const item of remoteSources || []) {
    const key = String(item?.platform || '').trim().toLowerCase()
    if (key) remoteByPlatform.set(key, item)
  }
  const enrichFor = (platform: string, fallback: boolean): boolean => {
    const remote = remoteByPlatform.get(platform)
    return typeof remote?.supports_enrichment === 'boolean' ? remote.supports_enrichment : fallback
  }

  const declared = String(model.source_platform || '').trim().toLowerCase()
  if (declared) {
    const rule = SOURCE_RULES.find((entry) => entry.platform === declared)
    if (rule) {
      return {
        platform: rule.platform,
        label: remoteByPlatform.get(rule.platform)?.label || rule.label,
        supportsEnrichment: enrichFor(rule.platform, rule.supportsEnrichment),
      }
    }
    const remote = remoteByPlatform.get(declared)
    if (remote) {
      return {
        platform: declared,
        label: remote.label || declared,
        supportsEnrichment: Boolean(remote.supports_enrichment),
      }
    }
  }

  const url = String(model.source_url || model.hf_url || '').trim()
  if (!url) return null
  for (const rule of SOURCE_RULES) {
    if (rule.pattern.test(url)) {
      return {
        platform: rule.platform,
        label: remoteByPlatform.get(rule.platform)?.label || rule.label,
        supportsEnrichment: enrichFor(rule.platform, rule.supportsEnrichment),
      }
    }
  }
  return null
}

export interface EnrichGatingInput {
  disabled: boolean
  /** When disabled: reason shown as menu tooltip and read to screen readers. */
  disabledReason?: string
  /** Right-side hint for clickable but unconfigured items (e.g. `Setup…`). */
  hint?: string
}

/** Classic two-gate logic: source gates `disabled`; LLM config never greys out the item. */
export function enrichSourceMenuState(
  model: Pick<LoraModel, 'source_url' | 'source_platform' | 'hf_url'> | null | undefined,
  remoteSources: ModelSourceInfo[] | undefined,
  translate: (key: string, params: Record<string, unknown> | undefined, fallback: string) => string,
): EnrichGatingInput {
  const source = resolveEnrichSource(model, remoteSources)
  if (!source) {
    return {
      disabled: true,
      disabledReason: translate(
        'toast.contextMenu.enrichNeedsSource',
        {},
        'Link this model to a model source first (Link Model → Link to Model Source)',
      ),
    }
  }
  if (!source.supportsEnrichment) {
    return {
      disabled: true,
      disabledReason: translate(
        'toast.contextMenu.enrichUnsupportedSource',
        { source: source.label },
        `AI enrichment is not available for ${source.label} models`,
      ),
    }
  }
  return { disabled: false }
}
