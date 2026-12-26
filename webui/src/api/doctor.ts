import { http as defaultHttp, type HttpClient } from './http'
import { runtime } from '@/runtime/adapter'
import { getDoctorConsoleEntries } from '@/lib/doctorConsole'

export type DoctorDetail = string | Record<string, unknown>

export interface DoctorDiagnosticItem {
  id: string
  title: string
  status: 'ok' | 'warning' | 'error' | string
  summary: string
  details?: DoctorDetail[]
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

export function getClientAppVersion(): string {
  return typeof document !== 'undefined' ? (document.body?.dataset?.appVersion || '') : ''
}

export async function fetchDoctorDiagnostics(
  client: HttpClient = defaultHttp,
  clientVersion: string = getClientAppVersion(),
): Promise<DoctorDiagnosticsResponse> {
  const data = await client.get<DoctorDiagnosticsResponse>(
    '/api/lm/doctor/diagnostics',
    clientVersion ? { query: { clientVersion } } : undefined,
  )
  if (!data || data.success === false) throw new Error(data?.error || 'Failed to run diagnostics')
  return data
}

export async function fetchEnvironmentInfo(client: HttpClient = defaultHttp): Promise<EnvironmentInfo> {
  const data = await client.get<{ success?: boolean; environment?: EnvironmentInfo }>('/api/lm/environment')
  return data?.environment || {}
}

export async function repairDoctorCache(client: HttpClient = defaultHttp): Promise<{ success?: boolean; repaired?: unknown[]; error?: string }> {
  const data = await client.post<{ success?: boolean; repaired?: unknown[]; error?: string }>('/api/lm/doctor/repair-cache', { body: {} })
  if (data?.success === false) throw new Error(data.error || 'Cache rebuild failed')
  return data
}

export async function resolveDoctorFilenameConflicts(client: HttpClient = defaultHttp): Promise<{ success?: boolean; count?: number; renamed?: unknown[]; error?: string }> {
  const data = await client.post<{ success?: boolean; count?: number; renamed?: unknown[]; error?: string }>('/api/lm/doctor/resolve-filename-conflicts', { body: {} })
  if (data?.success === false) throw new Error(data.error || 'Filename conflict resolution failed')
  return data
}

export async function exportDoctorBundleZip(
  lastDiagnostics?: DoctorDiagnosticsResponse | null,
  fetchImpl?: typeof fetch,
): Promise<string> {
  const doFetch = fetchImpl || ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init))
  const res = await doFetch(runtime.url('/api/lm/doctor/export-bundle'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      summary: lastDiagnostics?.summary || null,
      diagnostics: lastDiagnostics?.diagnostics || [],
      frontend_logs: getDoctorConsoleEntries(),
      client_context: {
        url: typeof window !== 'undefined' ? window.location.href : '',
        user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        language: typeof navigator !== 'undefined' ? navigator.language : '',
        app_version: getClientAppVersion(),
      },
    }),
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
