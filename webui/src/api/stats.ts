import { http as defaultHttp, type HttpClient } from './http'

export type UsageModelType = 'lora' | 'checkpoint' | 'embedding'

export interface CollectionOverview {
  total_models: number
  lora_count: number
  checkpoint_count: number
  embedding_count: number
  lora_size: number
  checkpoint_size: number
  embedding_size: number
  total_size: number
  total_generations: number
  unused_loras: number
  unused_checkpoints: number
  unused_embeddings: number
  model_types_distribution: Record<string, number>
}

export interface UsageModelItem {
  name: string
  usage_count: number
  base_model: string
  preview_url: string
  folder: string
}

export interface UsageTimelinePoint {
  date: string
  lora_usage: number
  checkpoint_usage: number
  embedding_usage: number
  total_usage?: number
}

export interface UsageAnalytics {
  top_loras: UsageModelItem[]
  top_checkpoints: UsageModelItem[]
  top_embeddings: UsageModelItem[]
  usage_timeline: UsageTimelinePoint[]
  total_executions: number
}

export interface ModelUsageListParams {
  type: UsageModelType
  sort?: 'desc' | 'asc'
  limit?: number
  offset?: number
}

export interface ModelUsageListData {
  items: UsageModelItem[]
  total: number
  type: UsageModelType
}

export interface BaseModelDistribution {
  loras: Record<string, number>
  checkpoints: Record<string, number>
  embeddings: Record<string, number>
}

export interface TagCount {
  tag: string
  count: number
}

export interface TagAnalytics {
  top_tags: TagCount[]
  total_unique_tags: number
}

export interface StorageModelItem {
  name: string
  size: number
  usage_count: number
  folder: string
  base_model: string
}

export interface StorageAnalytics {
  loras: StorageModelItem[]
  checkpoints: StorageModelItem[]
  embeddings: StorageModelItem[]
}

export type InsightType = 'warning' | 'info' | 'success' | string

export interface StatInsight {
  type: InsightType
  key: string
  params?: Record<string, string | number>
}

export interface InsightsData {
  insights: StatInsight[]
}

interface Envelope<T> {
  success?: boolean
  data?: T
  error?: string
}

async function getStatsData<T>(path: string, client: HttpClient, query?: URLSearchParams): Promise<T> {
  const body = await client.get<Envelope<T> | T>(path, query ? { query } : undefined)
  if (body && typeof body === 'object' && 'success' in body) {
    const env = body as Envelope<T>
    if (env.success === false || !env.data) {
      throw new Error(env.error || `Failed to load ${path}`)
    }
    return env.data
  }
  return body as T
}

export function fetchCollectionOverview(client: HttpClient = defaultHttp): Promise<CollectionOverview> {
  return getStatsData<CollectionOverview>('/api/lm/stats/collection-overview', client)
}

export function fetchUsageAnalytics(client: HttpClient = defaultHttp): Promise<UsageAnalytics> {
  return getStatsData<UsageAnalytics>('/api/lm/stats/usage-analytics', client)
}

export function fetchModelUsageList(
  params: ModelUsageListParams,
  client: HttpClient = defaultHttp,
): Promise<ModelUsageListData> {
  const query = new URLSearchParams({
    type: params.type,
    sort: params.sort ?? 'desc',
    limit: String(params.limit ?? 50),
    offset: String(params.offset ?? 0),
  })
  return getStatsData<ModelUsageListData>('/api/lm/stats/model-usage-list', client, query)
}

export function fetchBaseModelDistribution(client: HttpClient = defaultHttp): Promise<BaseModelDistribution> {
  return getStatsData<BaseModelDistribution>('/api/lm/stats/base-model-distribution', client)
}

export function fetchTagAnalytics(client: HttpClient = defaultHttp): Promise<TagAnalytics> {
  return getStatsData<TagAnalytics>('/api/lm/stats/tag-analytics', client)
}

export function fetchStorageAnalytics(client: HttpClient = defaultHttp): Promise<StorageAnalytics> {
  return getStatsData<StorageAnalytics>('/api/lm/stats/storage-analytics', client)
}

export function fetchInsights(client: HttpClient = defaultHttp): Promise<InsightsData> {
  return getStatsData<InsightsData>('/api/lm/stats/insights', client)
}
