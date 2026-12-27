import { http as defaultHttp, type HttpClient } from './http'
import { runtime } from '@/runtime/adapter'
import { openDownloadProgressSocket } from '@/lib/wsProgress'

export type RootKind = 'loras' | 'checkpoints' | 'unet' | 'embeddings'

export type OtherSubType = 'vae' | 'upscaler' | 'text_encoder' | 'clip_vision' | 'controlnet'

export async function fetchPriorityTagSuggestions(client: HttpClient = defaultHttp): Promise<string[]> {
  const data = await client.get<{ tags?: unknown }>('/api/lm/priority-tags')
  const raw = data?.tags
  const out: string[] = []
  const pushStr = (v: unknown) => {
    if (typeof v === 'string' && v.trim() && !out.includes(v.trim())) out.push(v.trim())
  }
  if (Array.isArray(raw)) {
    for (const item of raw) pushStr(item)
  } else if (raw && typeof raw === 'object') {
    for (const val of Object.values(raw as Record<string, unknown>)) {
      if (Array.isArray(val)) for (const item of val) pushStr(item)
      else pushStr(val)
    }
  }
  return out
}

export async function fetchRootList(kind: RootKind, client: HttpClient = defaultHttp): Promise<string[]> {
  const path = kind === 'loras' || kind === 'embeddings'
    ? `/api/lm/${kind}/roots`
    : `/api/lm/checkpoints/${kind === 'unet' ? 'unet_roots' : 'checkpoints_roots'}`
  const data = await client.get<Record<string, unknown>>(path)
  const raw = Array.isArray(data?.roots)
    ? data.roots
    : Array.isArray(data?.[`${kind}_roots`])
      ? (data[`${kind}_roots`] as unknown[])
      : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item === 'string' && item.trim() && !seen.has(item.trim())) {
      seen.add(item.trim())
      out.push(item.trim())
    }
  }
  return out
}


export async function fetchOtherRootsBySubtype(client: HttpClient = defaultHttp): Promise<Record<string, string[]>> {
  const data = await client.get<{ roots_by_subtype?: Record<string, unknown> }>('/api/lm/other/roots_by_subtype', {
    query: new URLSearchParams({ available: '1' }),
  })
  const out: Record<string, string[]> = {}
  for (const [key, raw] of Object.entries(data?.roots_by_subtype || {})) {
    if (!Array.isArray(raw)) continue
    out[key] = raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
  }
  return out
}

export interface MetadataArchiveStatusInfo {
  isAvailable: boolean
  isEnabled: boolean
  databaseSize?: number
  databasePath?: string
}

export async function fetchMetadataArchiveStatus(client: HttpClient = defaultHttp): Promise<MetadataArchiveStatusInfo> {
  const data = await client.get<{
    isAvailable?: boolean
    isEnabled?: boolean
    databaseSize?: number
    databasePath?: string
  }>('/api/lm/metadata-archive-status')
  return {
    isAvailable: Boolean(data?.isAvailable),
    isEnabled: Boolean(data?.isEnabled),
    databaseSize: typeof data?.databaseSize === 'number' ? data.databaseSize : undefined,
    databasePath: typeof data?.databasePath === 'string' ? data.databasePath : undefined,
  }
}

export interface PathValidationResult {
  success?: boolean
  path?: string
  exists?: boolean
  is_directory?: boolean
  readable?: boolean
  writable?: boolean
  error?: string | null
  error_code?: string | null
}

export async function validateDirectoryPath(path: string, client: HttpClient = defaultHttp): Promise<PathValidationResult> {
  return client.post<PathValidationResult>('/api/lm/validate-path', {
    body: { path, expect: 'directory' },
  })
}

export async function openSidecarLocation(client: HttpClient = defaultHttp): Promise<{ success?: boolean; error?: string }> {
  return client.post<{ success?: boolean; error?: string }>('/api/lm/sidecars/open-location', { body: {} })
}

export interface SidecarMigrationPayload {
  direction: 'to_centralized' | 'to_alongside' | 'relocate_root'
  force: true
  old_root?: string
}

export async function migrateSidecars(
  payload: SidecarMigrationPayload,
): Promise<{ success?: boolean; moved?: number; skipped?: number; conflicts?: number; errors?: number; error_count?: number; models_processed?: number; error?: string }> {
  const res = await fetch(runtime.url('/api/lm/sidecars/migrate'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => null) as { success?: boolean; moved?: number; skipped?: number; conflicts?: number; errors?: number; error_count?: number; models_processed?: number; error?: string } | null
  if (!res.ok || !data || data.success === false) {
    throw new Error(data?.error || `Sidecar migration failed (${res.status})`)
  }
  return data
}

export async function removeMetadataArchive(client: HttpClient = defaultHttp): Promise<void> {
  const data = await client.post<{ success?: boolean; error?: string }>('/api/lm/remove-metadata-archive', { body: {} })
  if (!data || data.success === false) throw new Error(data?.error || 'Failed to remove metadata archive')
}

export async function startMetadataArchiveDownload(
  onProgress?: (message: string) => void,
): Promise<void> {
  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `ma-${Date.now()}-${Math.random().toString(36).slice(2)}`
  let socket: { close: () => void } | null = null
  try {
    if (typeof WebSocket !== 'undefined') {
      const url = `${runtime.wsUrl('/ws/download-progress')}?id=${encodeURIComponent(id)}`
      socket = openDownloadProgressSocket(url, (msg) => {
        if (msg?.type !== 'metadata_archive_download') return
        const text = typeof msg.message === 'string' ? msg.message : (typeof msg.stage === 'string' ? msg.stage : '')
        if (text) onProgress?.(text)
      })
    }
  } catch {
    socket = null
  }

  try {
    const res = await fetch(`${runtime.url('/api/lm/download-metadata-archive')}?download_id=${encodeURIComponent(id)}`, {
      method: 'POST',
      credentials: 'same-origin',
    })
    const data = await res.json().catch(() => null) as { success?: boolean; error?: string } | null
    if (!res.ok || !data || data.success === false) {
      throw new Error(data?.error || `Download failed (${res.status})`)
    }
  } finally {
    socket?.close()
  }
}
