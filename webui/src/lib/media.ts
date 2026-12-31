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

/** Offset used to request a decodable first frame from a paused video. */
export const VIDEO_STILL_FRAME_TIME = 0.001

/**
 * Ask a poster-less video to paint its first frame while paused. WebKit skips
 * decoding a frame for `preload="metadata"` unless the URL carries a time
 * fragment, which leaves paused video previews blank until playback starts.
 */
export function videoFirstFrameUrl(url: string | null | undefined): string {
  if (!url) return ''
  const withoutFragment = String(url).split('#', 1)[0]
  return `${withoutFragment}#t=${VIDEO_STILL_FRAME_TIME}`
}

/**
 * Civitai's image CDN exposes resized derivatives by replacing the
 * `/original=true/` segment with `/width=<n>/`. Use a 450px derivative for
 * gallery tiles / showcase thumbs (100 KB instead of multiple MB) and keep
 * the original URL for the anchor target.
 */
export function civitaiThumbnailUrl(url: string | null | undefined, width = 450): string {
  if (!url || typeof url !== 'string') return ''
  try {
    const parsed = new URL(url)
    if (parsed.hostname !== 'image.civitai.com') return url
    const pixels = Math.max(64, Math.round(width))
    const transformed = parsed.pathname.replace(/\/original=true\//, `/width=${pixels}/`)
    if (transformed === parsed.pathname) return url
    parsed.pathname = transformed
    return parsed.toString()
  } catch {
    return url
  }
}
