import { describe, expect, it, vi } from 'vitest'
import type { HttpClient } from '@/api/http'
import { fetchCollectionOverview, fetchModelUsageList, fetchTagAnalytics } from '@/api/stats'

function fakeClient(response: unknown): HttpClient {
  return {
    get: vi.fn().mockResolvedValue(response),
    post: vi.fn(),
    put: vi.fn(),
    postForm: vi.fn(),
  }
}

describe('api/stats', () => {
  it('unwraps { success: true, data } envelopes', async () => {
    const client = fakeClient({ success: true, data: { top_tags: [{ tag: 'x', count: 3 }], total_unique_tags: 1 } })
    const res = await fetchTagAnalytics(client)
    expect(res.total_unique_tags).toBe(1)
    expect(res.top_tags[0]).toEqual({ tag: 'x', count: 3 })
    expect(client.get).toHaveBeenCalledWith('/api/lm/stats/tag-analytics', undefined)
  })

  it('throws when backend returns success: false', async () => {
    const client = fakeClient({ success: false, error: 'boom failure' })
    await expect(fetchCollectionOverview(client)).rejects.toThrow('boom failure')
  })

  it('passes type, sort, limit and offset query params for model-usage-list without days', async () => {
    const client = fakeClient({ success: true, data: { items: [], total: 0, type: 'embedding' } })
    await fetchModelUsageList({ type: 'embedding', sort: 'desc', limit: 50, offset: 100 }, client)
    const call = vi.mocked(client.get).mock.calls[0]!
    expect(call[0]).toBe('/api/lm/stats/model-usage-list')
    const query = (call[1]?.query as URLSearchParams).toString()
    expect(query).toContain('type=embedding')
    expect(query).toContain('sort=desc')
    expect(query).toContain('limit=50')
    expect(query).toContain('offset=100')
    expect(query).not.toContain('days')
  })
})
