export const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov', '.mkv']

export function extractMediaExtension(value: unknown): string {
  if (value == null) return ''
  let candidate = String(value)
  const queryIndex = candidate.search(/[?#]/)
  if (queryIndex !== -1) candidate = candidate.slice(0, queryIndex)
  try {
    candidate = decodeURIComponent(candidate)
  } catch {
    /* malformed escape: keep raw value */
  }
  const lastDot = candidate.lastIndexOf('.')
  if (lastDot === -1) return ''
  const extension = candidate.slice(lastDot).toLowerCase()
  if (extension.includes('/') || extension.includes('\\')) return ''
  return extension
}

function collectCandidates(url: string): Set<string> {
  const candidates = new Set<string>()
  const add = (value: unknown) => {
    if (value != null && String(value)) candidates.add(String(value))
  }
  add(url)
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
    add(parsed.pathname)
    parsed.searchParams.forEach((value) => add(value))
  } catch {
    /* rely on raw split below */
  }
  String(url)
    .split(/[?&=]/)
    .forEach((fragment) => add(fragment))
  return candidates
}

export function getPreviewMediaExtension(url: string | null | undefined): string {
  if (!url || typeof url !== 'string') return ''
  for (const candidate of collectCandidates(url)) {
    const extension = extractMediaExtension(candidate)
    if (extension) return extension
  }
  return ''
}

export function isVideoPreviewUrl(url: string | null | undefined): boolean {
  return VIDEO_EXTENSIONS.includes(getPreviewMediaExtension(url))
}

export const FALLBACK_PREVIEW_PATH = '/loras_static/images/no-preview.png'
