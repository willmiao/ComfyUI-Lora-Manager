import { http as defaultHttp, type HttpClient } from './http'
import { runtime } from '@/runtime/adapter'

export interface DoctorDiagnosticItem {
  id: string
  title: string
  status: 'ok' | 'warning' | 'error' | string
  summary: string
  details?: string[]
  actions?: { id: string; label: string }[]
}

export interface DoctorDiagnosticsResponse {
  success?: boolean
  app_version?: string
  summary?: {
    status?: string
    issue_count?: number
    warning_count?: number
    error_count?: number
    checked_at?: string
  }
  diagnostics?: DoctorDiagnosticItem[]
  error?: string
}

export interface EnvironmentInfo {
  app_version?: string
  comfyui_version?: string | null
  frontend_version?: string | null
  python_version?: string
  platform?: string
  standalone?: boolean
}

export async function fetchDoctorDiagnostics(client: HttpClient = defaultHttp): Promise<DoctorDiagnosticsResponse> {
  const data = await client.get<DoctorDiagnosticsResponse>('/api/lm/doctor/diagnostics')
  if (!data || data.success === false) throw new Error(data?.error || 'Failed to run diagnostics')
  return data
}

export async function fetchEnvironmentInfo(client: HttpClient = defaultHttp): Promise<EnvironmentInfo> {
  const data = await client.get<{ success?: boolean; environment?: EnvironmentInfo }>('/api/lm/environment')
  return data?.environment || {}
}

export async function repairDoctorCache(client: HttpClient = defaultHttp): Promise<{ success?: boolean; repaired?: unknown[]; error?: string }> {
  const data = await client.post<{ success?: boolean; repaired?: unknown[]; error?: string }>('/api/lm/doctor/repair-cache', { body: {} })
  return data
}

export async function resolveDoctorFilenameConflicts(client: HttpClient = defaultHttp): Promise<{ success?: boolean; count?: number; renamed?: unknown[]; error?: string }> {
  const data = await client.post<{ success?: boolean; count?: number; renamed?: unknown[]; error?: string }>('/api/lm/doctor/resolve-filename-conflicts', { body: {} })
  return data
}

export async function exportDoctorBundleZip(): Promise<string> {
  const res = await fetch(runtime.url('/api/lm/doctor/export-bundle'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    credentials: 'same-origin',
  })
  if (!res.ok) {
    let msg = `Export failed (${res.status})`
    try {
      const j = (await res.json()) as { error?: string }
      if (j?.error) msg = j.error
    } catch { /* keep status message */ }
    throw new Error(msg)
  }
  const blob = await res.blob()
  const disposition = res.headers.get('content-disposition') || ''
  const match = /filename="?([^";]+)"?/i.exec(disposition)
  const filename = match ? match[1].trim() : 'lora-manager-doctor.zip'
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
