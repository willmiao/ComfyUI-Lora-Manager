import { runtime } from './adapter'

/**
 * Transition bridge for capabilities that intentionally stay on classic pages
 * (bridged via ?ui=legacy inside Settings or Filename Template fallback).
 */
export function legacyUrlFor(path = '/loras'): string {
  return runtime.legacyUrl(path)
}

export function openLegacy(path = '/loras', options: { newTab?: boolean } = {}): void {
  const url = legacyUrlFor(path)
  if (options.newTab) {
    window.open(url, '_blank', 'noopener,noreferrer')
  } else {
    window.location.assign(url)
  }
}
