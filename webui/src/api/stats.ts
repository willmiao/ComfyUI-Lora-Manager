import { http as defaultHttp, type HttpClient } from './http'
import type { DownloadJobSpec } from '@/features/download/downloadUiState'

export type ModelScope = 'all' | 'lora' | 'checkpoint' | 'embedding'
export type ModelKind = 'lora' | 'checkpoint' | 'embedding'
export type StatsTab = 'overview' | 'usage' | 'storage' | 'downloads'

export interface StatsEnvelope<T> {
  success: boolean
  data: T
  error?: string
}

export interface DashboardSummary {
  total_models: number
  lora_count: number
  checkpoint_count: number
  embedding_count: number
  total_size: number
  lora_size: number
  checkpoint_size: number
  embedding_size: number
  total_generations: number
  period_runs: number
  prev_period_runs: number
  never_used_count: number
  never_used_bytes: number
  superseded_count: number
  superseded_bytes: number
}

export interface UsageTimelinePoint {
  date: string
  current: number
  previous: number
  lora: number
  checkpoint: number
  embedding: number
}

export interface BaseModelShare {
  base_model: string
  models: number
  size: number
  runs: number
}

export interface RunBucket {
  bucket: string
  count: number
}

export interface TagRunStat {
  tag: string
  runs: number
  models: number
}

export interface StatsModelItem {
  file_path: string
  sha256: string
  model_type: ModelKind
  name: string
  file_name: string
  version_name: string
  size: number
  base_model: string
  tags: string[]
  folder: string
  preview_url: string
  preview_nsfw_level: number
  version_id: number | null
  model_id: number | null
  modified: number
  runs: number
  active_days: number
  last_used: string | null
  superseded: boolean
  versions_count: number
}

export interface StorageRootStat {
  root: string
  size: number
  models: number
}

export interface StorageFolderStat {
  folder: string
  label: string
  size: number
  models: number
}

export interface DashboardData {
  days: number
  type: string
  summary: DashboardSummary
  usage_timeline: UsageTimelinePoint[]
  run_count_distribution: RunBucket[]
  base_models: BaseModelShare[]
  tags_by_runs: TagRunStat[]
  quiet_models: StatsModelItem[]
  consistent_models: StatsModelItem[]
  storage: {
    by_root: StorageRootStat[]
    top_folders: StorageFolderStat[]
    by_base_model: BaseModelShare[]
  }
}

export interface DashboardModelsPage {
  items: StatsModelItem[]
  total: number
  bytes: number
  limit: number
  offset: number
  filter: string
}

export interface DownloadDailyPoint {
  date: string
  total: number
  lora: number
  checkpoint: number
  embedding: number
}

export interface DownloadFileItem {
  key: string
  model_type: ModelKind
  version_id: number | null
  file_id: number | null
  model_id: number | null
  file_name: string
  name: string
  version_name: string
  base_model: string
  downloaded_at: number
  matched: boolean
  size: number | null
  runs: number | null
  file_path: string
  sha256: string
  preview_url: string
  preview_nsfw_level: number
  source_url: string | null
}

export interface DownloadAttentionItem {
  id: number | null
  download_id: string | null
  model_id: number | null
  model_version_id: number | null
  name: string
  version_name: string
  file_name: string
  status: 'failed' | 'canceled'
  error_kind: string
  error: string
  bytes_downloaded: number
  total_bytes: number | null
  completed_at: number
  file_params: Record<string, unknown> | null
  source_url: string | null
}

export interface DownloadAnalyticsData {
  days: number
  type?: ModelScope
  summary: {
    files: number
    lora: number
    checkpoint: number
    embedding: number
    active_days: number
    used: number
    never_used: number
    unmatched: number
    matched: number
    never_used_bytes: number
  }
  daily: DownloadDailyPoint[]
  after_download: {
    total: number
    used: number
    never_used: number
    unmatched: number
    never_used_bytes: number
  }
  table: {
    items: DownloadFileItem[]
    total: number
    limit: number
    offset: number
    filter: string
  }
  task_log: {
    completed: number
    failed: number
    canceled: number
    bytes_completed: number
    attention: DownloadAttentionItem[]
    attention_total: number
  }
}

export interface ClearHistoryResult {
  success: boolean
  cleared: number
}

export const STATS_ENDPOINTS = {
  dashboard: '/api/lm/stats/dashboard',
  models: '/api/lm/stats/dashboard-models',
  downloads: '/api/lm/stats/download-analytics',
  historyClear: '/api/lm/downloads/history/clear',
  historyDelete: '/api/lm/downloads/history/delete',
} as const

export async function fetchStatsDashboard(
  params: { days?: number; type?: ModelScope },
  client: HttpClient = defaultHttp,
): Promise<DashboardData> {
  const res = await client.get<StatsEnvelope<DashboardData>>(STATS_ENDPOINTS.dashboard, {
    query: { days: params.days ?? 30, type: params.type ?? 'all' },
  })
  return res.data
}

export async function fetchStatsModels(
  params: {
    type?: ModelScope
    filter?: string
    q?: string
    sort?: string
    root?: string
    limit?: number
    offset?: number
  },
  client: HttpClient = defaultHttp,
): Promise<DashboardModelsPage> {
  const res = await client.get<StatsEnvelope<DashboardModelsPage>>(STATS_ENDPOINTS.models, {
    query: {
      type: params.type ?? 'all',
      filter: params.filter ?? 'all',
      q: params.q || undefined,
      sort: params.sort || undefined,
      root: params.root || undefined,
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
    },
  })
  return res.data
}

export async function fetchDownloadAnalytics(
  params: { days?: number; type?: ModelScope; filter?: string; limit?: number; offset?: number },
  client: HttpClient = defaultHttp,
): Promise<DownloadAnalyticsData> {
  const res = await client.get<StatsEnvelope<DownloadAnalyticsData>>(STATS_ENDPOINTS.downloads, {
    query: {
      days: params.days ?? 30,
      type: params.type || 'all',
      filter: params.filter || 'all',
      limit: params.limit ?? 8,
      offset: params.offset ?? 0,
    },
  })
  return res.data
}

export async function clearCompletedDownloadLog(
  client: HttpClient = defaultHttp,
): Promise<ClearHistoryResult> {
  return client.get<ClearHistoryResult>(STATS_ENDPOINTS.historyClear, {
    query: { status: 'completed' },
  })
}

export async function deleteDownloadHistoryItem(
  id: number,
  client: HttpClient = defaultHttp,
): Promise<{ success: boolean }> {
  return client.get<{ success: boolean }>(STATS_ENDPOINTS.historyDelete, {
    query: { id },
  })
}

/**
 * Build a native DownloadJobSpec for a retained failed/canceled queue row so
 * retries run through the shared sequential runner (TaskDock cards, WS progress,
 * Cancel and Batch Summary) rather than sitting as an un-drained SQLite `queued` row.
 */
export function buildDownloadRetryJob(item: DownloadAttentionItem): DownloadJobSpec | null {
  const body: Record<string, unknown> = {
    use_default_paths: true,
    source: 'retry',
  }
  if (typeof item.model_id === 'number' && item.model_id > 0) body.model_id = item.model_id
  if (typeof item.model_version_id === 'number' && item.model_version_id > 0) {
    body.model_version_id = item.model_version_id
  }
  if (body.model_id === undefined && body.model_version_id === undefined) return null
  if (item.file_params && typeof item.file_params === 'object') {
    body.file_params = item.file_params
  }
  const label = item.version_name ? `${item.name} · ${item.version_name}` : item.name
  return {
    key: `hist-${item.id ?? item.download_id ?? Math.random().toString(36).slice(2, 8)}`,
    label,
    endpoint: 'civitai',
    body,
    sourceUrl: item.source_url || undefined,
  }
}
