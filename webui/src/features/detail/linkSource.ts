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

export function parseLinkInput(mode: 'civitai' | 'source', rawUrl: string): LinkInputResult {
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
  try {
    const u = new URL(trimmed)
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) {
      return { ok: false, error: 'Enter a valid http(s) model URL' }
    }
  } catch {
    return { ok: false, error: 'Enter a valid http(s) model URL' }
  }
  return { ok: true, kind: 'source', sourceUrl: trimmed }
}
