import type { ModelSourceInfo } from '@/api/lora'
import { t } from '@/i18n'

const SUPPORTED_CIVITAI_PAGE_HOSTS = new Set(['civitai.com', 'civitai.red', 'civitai.green'])
const CIVITARCHIVE_PAGE_HOSTS = new Set(['civitaiarchive.com', 'civarchive.com'])

export interface ParsedRelinkUrl {
  source: 'civitai' | 'civarchive' | null
  modelId: string | null
  modelVersionId: string | null
}

/** Exact classic `classifyModelRelinkUrl` (`static/js/utils/civitaiUtils.js:264`). */
export function classifyModelRelinkUrl(url: string): ParsedRelinkUrl {
  if (!url || typeof url !== 'string') return { source: null, modelId: null, modelVersionId: null }
  let parsedUrl: URL
  try {
    parsedUrl = new URL(url.trim())
  } catch {
    return { source: null, modelId: null, modelVersionId: null }
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { source: null, modelId: null, modelVersionId: null }
  }
  const hostname = parsedUrl.hostname.toLowerCase().replace(/^www\./, '')
  const pathMatch = parsedUrl.pathname.match(/^\/models\/(\d+)(?:\/|$)/)
  if (!pathMatch) return { source: null, modelId: null, modelVersionId: null }
  const modelId = pathMatch[1] || null
  const versionRaw = parsedUrl.searchParams.get('modelVersionId')
  const modelVersionId = versionRaw && /^\d+$/.test(versionRaw) ? versionRaw : null
  if (SUPPORTED_CIVITAI_PAGE_HOSTS.has(hostname)) return { source: 'civitai', modelId, modelVersionId }
  if (CIVITARCHIVE_PAGE_HOSTS.has(hostname)) return { source: 'civarchive', modelId, modelVersionId }
  return { source: null, modelId: null, modelVersionId: null }
}

export type LinkInputResult =
  | { ok: true; kind: 'civitai'; modelId: number; modelVersionId: number | null; source?: 'civarchive' }
  | { ok: true; kind: 'source'; sourceUrl: string }
  | { ok: false; error: string }

export interface LinkPreview {
  valid: boolean
  kind: 'relink' | 'platform' | null
  modelId?: number | null
  versionId?: number | null
  platform?: string | null
  label?: string
  sourceId?: string | null
  errorKey?: string
  errorParams?: Record<string, string>
  errorFallback?: string
}

/**
 * Offline fallback mirrors `py/services/model_sources/registry.py` so provider
 * chips and client-side validation still work if `/api/lm/model-sources` fails.
 */
export const FALLBACK_MODEL_SOURCES: ModelSourceInfo[] = [
  {
    platform: 'huggingface',
    label: 'Hugging Face',
    supports_enrichment: true,
    supports_download: true,
    example_url: 'https://huggingface.co/user/repo',
  },
  {
    platform: 'modelscope',
    label: 'ModelScope',
    supports_enrichment: true,
    supports_download: true,
    example_url: 'https://modelscope.cn/models/user/repo',
  },
  {
    platform: 'modelscope-ai',
    label: 'ModelScope (International)',
    supports_enrichment: true,
    supports_download: true,
    example_url: 'https://www.modelscope.ai/models/user/repo',
  },
  {
    platform: 'tensorart',
    label: 'TensorArt',
    supports_enrichment: false,
    supports_download: false,
    example_url: 'https://tensor.art/models/827823520299086029',
  },
  {
    platform: 'openmodeldb',
    label: 'OpenModelDB',
    supports_enrichment: true,
    supports_download: true,
    example_url: 'https://openmodeldb.info/models/4x-UltraSharp',
  },
]

interface ProviderRule {
  platform: string
  hosts: string[]
  strictPattern: RegExp
}

/**
 * Exact mirror of `ModelSource.strict_url_pattern` for each backend source:
 * `set_hf_url` calls `detect_source(url, strict=True)`, so client-side
 * validation uses the same canonical model-page shapes.
 */
const PROVIDER_RULES: ProviderRule[] = [
  {
    platform: 'huggingface',
    hosts: ['huggingface.co'],
    strictPattern: /^https?:\/\/(?:www\.)?huggingface\.co\/([^/?#\s]+\/[^/?#\s]+)\/?$/i,
  },
  {
    platform: 'modelscope',
    hosts: ['modelscope.cn', 'modelscope.com'],
    strictPattern:
      /^https?:\/\/(?:www\.)?modelscope\.(?:cn|com)\/models\/([^/?#\s]+\/[^/?#\s]+)\/?(?:(?:summary|files|model-file|readme|community|evaluation))?\/?$/i,
  },
  {
    platform: 'modelscope-ai',
    hosts: ['modelscope.ai'],
    strictPattern:
      /^https?:\/\/(?:www\.)?modelscope\.ai\/models\/([^/?#\s]+\/[^/?#\s]+)\/?(?:(?:summary|files|model-file|readme|community|evaluation))?\/?$/i,
  },
  {
    platform: 'tensorart',
    hosts: ['tensor.art', 'tusi.cn'],
    strictPattern: /^https?:\/\/(?:www\.)?(?:tensor\.art|tusi\.cn)\/models\/(\d+)(?:\/[^/?#\s]+)?\/?$/i,
  },
  {
    platform: 'openmodeldb',
    hosts: ['openmodeldb.info'],
    strictPattern: /^https?:\/\/(?:www\.)?openmodeldb\.info\/models\/([A-Za-z0-9_][A-Za-z0-9_.\-]*)\/?$/i,
  },
]

export function findProviderRuleForHost(hostname: string): ProviderRule | null {
  const host = hostname.toLowerCase().replace(/^www\./, '')
  return PROVIDER_RULES.find((rule) => rule.hosts.includes(host)) || null
}

export function detectLinkPreview(
  mode: 'civitai' | 'source',
  rawUrl: string,
  sources?: ModelSourceInfo[],
): LinkPreview {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) {
    return {
      valid: false,
      kind: null,
      errorKey: 'webui.detail.linkEnterUrl',
      errorFallback: 'Enter a URL',
    }
  }

  if (mode === 'civitai') {
    const classified = classifyModelRelinkUrl(trimmed)
    if (!classified.source || !classified.modelId) {
      return {
        valid: false,
        kind: null,
        errorKey: 'webui.detail.linkInvalidCivitaiUrl',
        errorFallback: 'Expected a model page URL like https://civitai.com/models/12345 (or CivArchive)',
      }
    }
    return {
      valid: true,
      kind: 'relink',
      modelId: Number(classified.modelId),
      versionId: classified.modelVersionId ? Number(classified.modelVersionId) : null,
      platform: classified.source,
      label: classified.source === 'civarchive' ? 'CivArchive' : 'CivitAI',
    }
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(trimmed)
  } catch {
    return {
      valid: false,
      kind: null,
      errorKey: 'webui.detail.linkInvalidHttpUrl',
      errorFallback: 'Enter a valid http(s) model URL',
    }
  }
  if ((parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || !parsedUrl.hostname) {
    return {
      valid: false,
      kind: null,
      errorKey: 'webui.detail.linkInvalidHttpUrl',
      errorFallback: 'Enter a valid http(s) model URL',
    }
  }

  const rule = findProviderRuleForHost(parsedUrl.hostname)
  const activeSources = sources && sources.length ? sources : FALLBACK_MODEL_SOURCES
  const providerInfo = rule ? activeSources.find((s) => s.platform === rule.platform) : undefined
  if (!rule || !providerInfo) {
    return {
      valid: false,
      kind: null,
      platform: rule?.platform ?? null,
      errorKey: 'webui.detail.linkUnsupportedProvider',
      errorFallback: 'Unsupported model URL. Supported providers: Hugging Face, ModelScope, TensorArt, OpenModelDB',
    }
  }

  const match = trimmed.match(rule.strictPattern)
  if (!match) {
    return {
      valid: false,
      kind: null,
      platform: rule.platform,
      label: providerInfo.label || rule.platform,
      errorKey: 'webui.detail.linkInvalidProviderPage',
      errorParams: { label: providerInfo.label || rule.platform },
      errorFallback: `Paste a valid ${providerInfo.label || rule.platform} model page URL (not a direct file or search link)`,
    }
  }

  return {
    valid: true,
    kind: 'platform',
    platform: rule.platform,
    label: providerInfo.label || rule.platform,
    sourceId: match[1] || null,
  }
}

export function parseLinkInput(
  mode: 'civitai' | 'source',
  rawUrl: string,
  sources?: ModelSourceInfo[],
): LinkInputResult {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) return { ok: false, error: 'Enter a URL' }
  if (mode === 'civitai') {
    const classified = classifyModelRelinkUrl(trimmed)
    if (!classified.source || !classified.modelId) {
      return {
        ok: false,
        error: 'Expected a model page URL like https://civitai.com/models/12345 (or CivArchive)',
      }
    }
    const result: Extract<LinkInputResult, { ok: true; kind: 'civitai' }> = {
      ok: true,
      kind: 'civitai',
      modelId: Number(classified.modelId),
      modelVersionId: classified.modelVersionId ? Number(classified.modelVersionId) : null,
    }
    if (classified.source === 'civarchive') result.source = 'civarchive'
    return result
  }
  const preview = detectLinkPreview('source', trimmed, sources)
  if (!preview.valid) {
    return {
      ok: false,
      error: t(preview.errorKey || '', preview.errorParams, preview.errorFallback || 'Enter a valid http(s) model URL'),
    }
  }
  return { ok: true, kind: 'source', sourceUrl: trimmed }
}
