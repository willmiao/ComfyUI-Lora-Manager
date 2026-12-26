/**
 * Runtime adapter for the Studio Console SPA.
 *
 * The legacy app patched fetch/XHR/WebSocket globally from an inline bootstrap
 * to support reverse-proxy subpaths. The SPA instead routes every URL through
 * this adapter; nothing below mutates globals. All generated URLs are relative
 * to the manager mount point or include the detected base path explicitly.
 */

export const LEGACY_PAGE_PATHS = [
  '/loras/recipes',
  '/recipes',
  '/loras',
  '/checkpoints',
  '/embeddings',
  '/other',
  '/workflows',
  '/wildcards',
  '/statistics',
] as const

export type LegacyPagePath = (typeof LEGACY_PAGE_PATHS)[number]

export type QueryValue = string | number | boolean | null | undefined
export type QueryInput = URLSearchParams | Record<string, QueryValue | QueryValue[]>

export interface RuntimeAdapterOptions {
  pathname?: string
  search?: string
  href?: string
  isDev?: boolean
}

export interface RuntimeAdapter {
  readonly basePath: string
  readonly isDev: boolean
  /** Current browser path without the base path (always starts with "/"). */
  readonly path: string
  /** Prefix a manager-relative path ("/api/lm/...") with the mount point. */
  url(path: string, query?: QueryInput): string
  /** Resolve a server-provided media URL (already root-relative or absolute). */
  mediaUrl(url: string | null | undefined): string
  /** Resolve a bundled static asset ("loras_static/..."). */
  assetUrl(path: string): string
  /** Locale JSON for client-side i18n. */
  localeUrl(locale: string): string
  /** WebSocket URL for a manager path ("/ws/fetch-progress"). */
  wsUrl(path: string): string
  /** Legacy page URL used by the transition bridge for not-yet-migrated surfaces. */
  legacyUrl(path?: string): string
  /** Route base for vue-router. */
  routerBase(): string
}

function normalizePathname(pathname: string): string {
  const trimmed = (pathname || '/').replace(/\/+$/, '')
  return trimmed || '/'
}

/**
 * Detect the prefix before a known manager page. Mirrors the legacy inline
 * bootstrap's rule so a reverse proxy mount such as `/comfyui` is preserved.
 */
export function detectBasePath(pathname: string): string {
  const path = normalizePathname(pathname)
  for (const page of LEGACY_PAGE_PATHS) {
    if (path === page || path.endsWith(page)) {
      return path.slice(0, path.length - page.length)
    }
  }
  // Deep SPA routes under /loras (future model/recipe paths) still carry the
  // page root; keep them behind the same prefix.
  const deep = path.match(/^(.*?)\/loras\/(?!recipes(?:$|\/)).+/)
  return deep ? deep[1] : ''
}

export function appendQuery(path: string, query?: QueryInput): string {
  if (!query) return path
  const params = new URLSearchParams()
  if (query instanceof URLSearchParams) {
    query.forEach((value, key) => params.append(key, value))
  } else {
    for (const [key, raw] of Object.entries(query)) {
      if (raw === null || raw === undefined || raw === '') continue
      if (Array.isArray(raw)) {
        for (const item of raw) {
          if (item !== null && item !== undefined && item !== '') params.append(key, String(item))
        }
      } else {
        params.append(key, String(raw))
      }
    }
  }
  const qs = params.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function currentLocation(): { pathname: string; search: string; href: string } {
  if (typeof window !== 'undefined' && window.location) {
    return { pathname: window.location.pathname, search: window.location.search, href: window.location.href }
  }
  return { pathname: '/loras', search: '', href: 'http://localhost/loras' }
}

export function createRuntimeAdapter(options: RuntimeAdapterOptions = {}): RuntimeAdapter {
  const loc = currentLocation()
  const pathname = options.pathname ?? loc.pathname
  const search = options.search ?? loc.search
  const href = options.href ?? loc.href
  const isDev = options.isDev ?? Boolean(import.meta.env?.DEV)
  const basePath = detectBasePath(pathname)
  const path = normalizePathname(pathname.slice(basePath.length) || '/')

  const prefix = (input: string): string => {
    if (!input) return basePath || '/'
    if (/^[a-z][a-z0-9+.-]*:/i.test(input) || input.startsWith('//')) return input
    if (!input.startsWith('/')) return input
    if (!basePath) return input
    if (input === basePath || input.startsWith(`${basePath}/`)) return input
    return `${basePath}${input}`
  }

  const url = (input: string, query?: QueryInput): string => appendQuery(prefix(input), query)

  return {
    basePath,
    isDev,
    path,
    url,
    mediaUrl(value) {
      if (!value) return ''
      if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('data:') || value.startsWith('blob:')) return value
      return prefix(value)
    },
    assetUrl(assetPath) {
      return prefix(assetPath.startsWith('/') ? assetPath : `/${assetPath}`)
    },
    localeUrl(locale) {
      return prefix(`/locales/${encodeURIComponent(locale)}.json`)
    },
    wsUrl(input) {
      const query = appendQuery(prefix(input), undefined)
      try {
        const origin = new URL(href)
        const protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:'
        return `${protocol}//${origin.host}${basePath}${query.startsWith(basePath) ? query.slice(basePath.length) : query}`
      } catch {
        return query
      }
    },
    legacyUrl(pathOverride) {
      const target = pathOverride || path
      if (target === '/recipes') {
        return `${basePath}/loras/recipes?ui=legacy`
      }
      if (['loras', 'checkpoints', 'embeddings', 'other', 'workflows', 'wildcards'].some((seg) => target === `/${seg}`)) {
        return `${basePath}${target}?ui=legacy`
      }
      return prefix(target)
    },
    routerBase() {
      return basePath || '/'
    },
  }
}

/** Singleton for the browser app; tests construct their own adapter. */
export const runtime: RuntimeAdapter = createRuntimeAdapter()

export function isLegacyPreviewParam(search: string): boolean {
  const ui = new URLSearchParams(search).get('ui')
  return ui === 'next' || ui === 'legacy'
}
