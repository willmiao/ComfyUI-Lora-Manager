import { http as defaultHttp, type HttpClient } from './http'

export type RuntimeLogLevel = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL' | string
export type RuntimeLogLevelFilter = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR'

export interface RuntimeLogEntry {
  id: number
  ts: number
  level: RuntimeLogLevel
  logger: string
  source: string
  message: string
}

export interface RuntimeLogsResponse {
  success: boolean
  entries: RuntimeLogEntry[]
  next_since: number
  last_id: number
  first_id: number
  total_buffered: number
  capacity: number
  reset: boolean
  error?: string
}

export interface FetchRuntimeLogsParams {
  since?: number
  level?: RuntimeLogLevelFilter
  q?: string
  limit?: number
}

export async function fetchRuntimeLogs(
  params: FetchRuntimeLogsParams = {},
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
): Promise<RuntimeLogsResponse> {
  const query: Record<string, string | number> = {
    since: params.since ?? 0,
    limit: params.limit ?? 1000,
  }
  if (params.level) query.level = params.level
  if (params.q) query.q = params.q
  const data = await client.get<RuntimeLogsResponse>('/api/lm/logs', { query, signal })
  if (!data || data.success === false) {
    throw new Error(data?.error || 'Failed to load logs')
  }
  return data
}
