import { http as defaultHttp, type HttpClient } from './http'
import { runtime } from '@/runtime/adapter'

export interface AppVersionInfo {
  success?: boolean
  version?: string
  has_git?: boolean
  error?: string
}

export interface RecentMainCommit {
  hash: string
  subject: string
  date?: string
}

export interface AppUpdateRelease {
  version?: string
  changelog?: unknown
  published_at?: string
  is_latest?: boolean
}

export interface AppUpdateCheckResult {
  success?: boolean
  current_version?: string
  latest_version?: string
  update_available?: boolean
  changelog?: string | string[]
  releases?: AppUpdateRelease[]
  recent_commits?: RecentMainCommit[]
  has_git?: boolean
  nightly?: boolean
  behind_by?: number
  commit_date?: string
  git_info?: { commit_hash?: string; short_hash?: string; branch?: string; commit_date?: string }
  error?: string
}

export async function fetchAppVersionInfo(client: HttpClient = defaultHttp): Promise<AppVersionInfo> {
  return client.get<AppVersionInfo>('/api/lm/version-info')
}

export async function checkAppUpdates(
  nightly: boolean,
  options: { force?: boolean; client?: HttpClient } = {},
): Promise<AppUpdateCheckResult> {
  const client = options.client ?? defaultHttp
  const query = new URLSearchParams({ nightly: nightly ? 'true' : 'false' })
  if (options.force) query.set('force', 'true')
  return client.get<AppUpdateCheckResult>('/api/lm/check-updates', {
    query,
  })
}

/** Performs the actual plugin code update (git checkout or ZIP replace) on the server. */
export async function performAppUpdate(nightly: boolean): Promise<{ success?: boolean; message?: string; new_version?: string; previous_version?: string; error?: string }> {
  const res = await fetch(runtime.url('/api/lm/perform-update'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nightly }),
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => null) as { success?: boolean; message?: string; new_version?: string; previous_version?: string; error?: string } | null
  if (!res.ok || !data || data.success === false) {
    throw new Error(data?.error || `Update failed (${res.status})`)
  }
  return data
}

/** Switches installed code channel (performs git checkout on server) — never a pure preference toggle. */
export async function switchAppChannel(channel: 'release' | 'nightly'): Promise<{ success?: boolean; new_version?: string; previous_version?: string; error?: string }> {
  const res = await fetch(runtime.url('/api/lm/switch-channel'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel }),
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => null) as { success?: boolean; new_version?: string; previous_version?: string; error?: string } | null
  if (!res.ok || !data || data.success === false) {
    throw new Error(data?.error || `Channel switch failed (${res.status})`)
  }
  return data
}
