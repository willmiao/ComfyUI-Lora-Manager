import { runtime } from './adapter'

/**
 * Transition bridge for capabilities not yet migrated to the SPA. Until the
 * matching migration slice lands, the same page is available in the legacy UI
 * through `?ui=legacy`, so no function is silently removed.
 */
export function legacyUrlFor(path = '/loras'): string {
  return runtime.legacyUrl(path)
}

/** Persistent opt-out from the preview: clears the preview cookie and opens classic UI. */
export function exitPreviewUrl(): string {
  return runtime.url('/loras', { ui: 'exit' })
}

export function exitPreview(): void {
  window.location.assign(exitPreviewUrl())
}

export function openLegacy(path = '/loras', options: { newTab?: boolean } = {}): void {
  const url = legacyUrlFor(path)
  if (options.newTab) {
    window.open(url, '_blank', 'noopener,noreferrer')
  } else {
    window.location.assign(url)
  }
}

export function legacyDetailUrl(filePath: string): string {
  const base = runtime.legacyUrl('/loras')
  return `${base}#model=${encodeURIComponent(filePath)}`
}

export function openLegacyDetail(filePath: string, options: { newTab?: boolean } = {}): void {
  const url = legacyDetailUrl(filePath)
  if (options.newTab) window.open(url, '_blank', 'noopener,noreferrer')
  else window.location.assign(url)
}
