import { describe, expect, it, vi } from 'vitest'
import {
  STATS_ENDPOINTS,
  buildDownloadRetryJob,
  fetchDownloadAnalytics,
  fetchStatsDashboard,
  fetchStatsModels,
  type DownloadAttentionItem,
} from '@/api/stats'
import type { HttpClient } from '@/api/http'

describe('stats api client and retry builder', () => {
  function mockClient(returnData: unknown): HttpClient {
    return {
      get: vi.fn(async () => ({ success: true, data: returnData })),
      post: vi.fn(),
      put: vi.fn(),
      postForm: vi.fn(),
    } as unknown as HttpClient
  }

  it('fetchStatsDashboard unwraps data envelope with query params', async () => {
    const client = mockClient({ days: 7 })
    const res = await fetchStatsDashboard({ days: 7, type: 'lora' }, client)
    expect(res.days).toBe(7)
    expect(client.get).toHaveBeenCalledWith(STATS_ENDPOINTS.dashboard, {
      query: { days: 7, type: 'lora' },
    })
  })

  it('fetchStatsModels passes filter and pagination params', async () => {
    const client = mockClient({ items: [], total: 0 })
    await fetchStatsModels({ filter: 'never_used', limit: 8, offset: 16 }, client)
    expect(client.get).toHaveBeenCalledWith(STATS_ENDPOINTS.models, {
      query: expect.objectContaining({ filter: 'never_used', limit: 8, offset: 16, type: 'all' }),
    })
  })

  it('fetchDownloadAnalytics uses downloads endpoint', async () => {
    const client = mockClient({ days: 30 })
    await fetchDownloadAnalytics({ days: 30, type: 'lora' }, client)
    expect(client.get).toHaveBeenCalledWith('/api/lm/stats/download-analytics', {
      query: { days: 30, type: 'lora', filter: 'all', limit: 8, offset: 0 },
    })
  })

  it('buildDownloadRetryJob uses version/model IDs and preserved file_params', () => {
    const item: DownloadAttentionItem = {
      id: 12,
      download_id: 'dl-12',
      model_id: 77,
      model_version_id: 88,
      name: 'Anime in real',
      version_name: 'v2.0',
      file_name: 'x.safetensors',
      status: 'failed',
      error_kind: 'payment_required',
      error: 'This model requires payment.',
      bytes_downloaded: 0,
      total_bytes: 100,
      completed_at: 1700000000,
      file_params: { id: 55, fileName: 'x.safetensors' },
      source_url: 'https://civitai.com/models/77?modelVersionId=88',
    }
    const job = buildDownloadRetryJob(item)
    expect(job).not.toBeNull()
    expect(job!.endpoint).toBe('civitai')
    expect(job!.body.model_id).toBe(77)
    expect(job!.body.model_version_id).toBe(88)
    expect(job!.body.file_params).toEqual({ id: 55, fileName: 'x.safetensors' })
    expect(job!.body.use_default_paths).toBe(true)
    expect(job!.label).toBe('Anime in real · v2.0')

    expect(buildDownloadRetryJob({ ...item, model_id: null, model_version_id: null })).toBeNull()
  })
})
