import { http as defaultHttp, type HttpClient } from './http'
import { runtime } from '@/runtime/adapter'

export interface BackupSnapshot {
  name?: string
  path?: string
  size?: number
  mtime?: number
  is_auto?: boolean
}

export interface BackupStatusInfo {
  backupDir?: string
  enabled?: boolean
  retentionCount?: number
  snapshotCount?: number
  latestSnapshot?: string | { name?: string; mtime?: number } | null
}

export async function fetchBackupStatus(
  client: HttpClient = defaultHttp,
): Promise<{ success?: boolean; status?: BackupStatusInfo; snapshots?: BackupSnapshot[] }> {
  return client.get<{ success?: boolean; status?: BackupStatusInfo; snapshots?: BackupSnapshot[] }>('/api/lm/backup/status')
}

export async function openBackupLocation(
  client: HttpClient = defaultHttp,
): Promise<{ success?: boolean; error?: string }> {
  return client.post<{ success?: boolean; error?: string }>('/api/lm/backup/open-location', { body: {} })
}

export async function exportBackupZip(): Promise<string> {
  const res = await fetch(runtime.url('/api/lm/backup/export'), {
    method: 'POST',
    credentials: 'same-origin',
  })
  if (!res.ok) {
    const msg = await res.text().catch(() => '')
    throw new Error(msg || `Export failed (${res.status})`)
  }
  const blob = await res.blob()
  const disposition = res.headers.get('content-disposition') || ''
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)
  const filename = (match && decodeURIComponent(match[1].trim())) || 'lora-manager-backup.zip'

  if (typeof document !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
    const url = URL.createObjectURL(blob)
    try {
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }
  return filename
}

export async function importBackupZip(file: File): Promise<{ success?: boolean; restored_files?: string[]; error?: string }> {
  const res = await fetch(runtime.url('/api/lm/backup/import'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: file,
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => null) as { success?: boolean; restored_files?: string[]; error?: string } | null
  if (!res.ok || !data || data.success === false) {
    throw new Error(data?.error || `Import failed (${res.status})`)
  }
  return data
}
