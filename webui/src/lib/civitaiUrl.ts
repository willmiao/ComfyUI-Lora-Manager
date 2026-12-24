export const DEFAULT_CIVITAI_PAGE_HOST = 'civitai.com'

const SUPPORTED_CIVITAI_PAGE_HOSTS = new Set(['civitai.com', 'civitai.red', 'civitai.green'])

/** Mirrors classic `normalizeCivitaiPageHost` (`static/js/utils/civitaiUtils.js`), tolerating URL-form values. */
export function normalizeCivitaiPageHost(value?: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return DEFAULT_CIVITAI_PAGE_HOST
  let raw = value.trim().toLowerCase()
  if (raw.includes('://')) {
    try {
      raw = new URL(raw).hostname.toLowerCase()
    } catch {
      return DEFAULT_CIVITAI_PAGE_HOST
    }
  }
  raw = raw.replace(/\/.*$/, '').replace(/:\d+$/, '')
  return SUPPORTED_CIVITAI_PAGE_HOSTS.has(raw) ? raw : DEFAULT_CIVITAI_PAGE_HOST
}

export function civitaiHostFromSettings(settings?: object | null): string {
  return normalizeCivitaiPageHost((settings as { civitai_host?: unknown } | null | undefined)?.civitai_host)
}

function cleanId(value: unknown): string {
  if (value === undefined || value === null) return ''
  const text = String(value).trim()
  return !text || text === '0' ? '' : text
}

export function buildCivitaiModelUrl(
  modelId?: unknown,
  versionId?: unknown,
  host: string = DEFAULT_CIVITAI_PAGE_HOST,
): string | null {
  const pageHost = normalizeCivitaiPageHost(host)
  const mid = cleanId(modelId)
  const vid = cleanId(versionId)
  if (mid) {
    return `https://${pageHost}/models/${encodeURIComponent(mid)}${vid ? `?modelVersionId=${encodeURIComponent(vid)}` : ''}`
  }
  if (vid) return `https://${pageHost}/model-versions/${encodeURIComponent(vid)}`
  return null
}

export function buildCivitaiSearchUrl(query?: unknown, host: string = DEFAULT_CIVITAI_PAGE_HOST): string | null {
  const q = query == null ? '' : String(query).trim()
  return q ? `https://${normalizeCivitaiPageHost(host)}/models?query=${encodeURIComponent(q)}` : null
}

export function buildCivitaiUrl(
  options: { modelId?: unknown; versionId?: unknown; modelName?: unknown; host?: string } = {},
): string | null {
  const host = options.host || DEFAULT_CIVITAI_PAGE_HOST
  return (
    buildCivitaiModelUrl(options.modelId, options.versionId, host) ||
    buildCivitaiSearchUrl(options.modelName, host)
  )
}

export function buildCivitaiVersionUrl(
  modelId: unknown,
  versionId: unknown,
  host: string = DEFAULT_CIVITAI_PAGE_HOST,
): string | null {
  return buildCivitaiModelUrl(modelId, versionId, host)
}
