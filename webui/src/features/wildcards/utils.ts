import type { WildcardConflict, WildcardResource } from '@/api/wildcards'
import { ApiError } from '@/api/http'
import { runtime } from '@/runtime/adapter'

export function formatWildcardReference(key: string): string {
  const clean = (key || '').trim()
  if (!clean) return ''
  if (clean.startsWith('__') && clean.endsWith('__') && clean.length > 4) return clean
  return `__${clean}__`
}

export function previewEffectiveKey(namespace: string, sourceKey: string, alias?: string): string {
  const ns = (namespace || '').trim().replace(/^\/+|\/+$/g, '')
  const leaf = (alias || '').trim() || sourceKey
  return ns ? `${ns}/${leaf}` : leaf
}

export function entryEffectiveKey(entry: { key: string; effective_key?: string }): string {
  return entry.effective_key || entry.key
}

export function wildcardFormatLabel(item: WildcardResource): string {
  const raw = (item.wildcard_format || '').trim().toLowerCase()
  if (raw) {
    if (raw.includes('yaml')) return 'YAML'
    if (raw.includes('json')) return 'JSON'
    if (raw.includes('zip')) return 'ZIP'
    if (raw.includes('txt')) return 'TXT'
    return raw.slice(0, 6).toUpperCase()
  }
  const name = (item.file_name || item.file_path || '').toLowerCase()
  if (name.endsWith('.yaml') || name.endsWith('.yml')) return 'YAML'
  if (name.endsWith('.json')) return 'JSON'
  if (name.endsWith('.zip')) return 'ZIP'
  return 'TXT'
}

export function wildcardPreviewImage(item: WildcardResource): string {
  const url = item.preview_url || ''
  if (!url) return ''
  if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) return ''
  return runtime.mediaUrl(url)
}

export function wildcardDisplayTitle(item: WildcardResource): string {
  return item.model_name || item.file_name || item.file_path.split(/[\\/]/).pop() || item.file_path
}

export function errorMessageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return 'Request failed'
}

export function extractWildcardFailure(error: unknown): {
  status: number
  message: string
  conflicts: WildcardConflict[]
} {
  if (error instanceof ApiError || (error && typeof error === 'object' && 'body' in error)) {
    const err = error as { status?: number; message?: string; body?: unknown }
    const body = (err.body && typeof err.body === 'object' ? err.body : {}) as {
      error?: string
      conflicts?: WildcardConflict[]
    }
    return {
      status: typeof err.status === 'number' ? err.status : 0,
      message: body.error || err.message || 'Request failed',
      conflicts: Array.isArray(body.conflicts) ? body.conflicts : [],
    }
  }
  return {
    status: 0,
    message: errorMessageOf(error),
    conflicts: [],
  }
}

export function isConflictFailure(failure: { status: number; conflicts: WildcardConflict[] }): boolean {
  return failure.status === 409 || failure.conflicts.length > 0
}

export function conflictOwnerLabel(owner: unknown): string {
  if (owner && typeof owner === 'object') {
    const rec = owner as { resource_id?: string; source?: string }
    if (rec.source && rec.resource_id && rec.source !== rec.resource_id) {
      return `${rec.source} (${rec.resource_id})`
    }
    return rec.source || rec.resource_id || ''
  }
  return String(owner ?? '')
}
