import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/http'
import type { HttpClient } from '@/api/http'
import {
  activateWildcard,
  fetchWildcards,
  importWildcardFiles,
  scanWildcards,
  updateWildcardSettings,
} from '@/api/wildcards'
import { saveAppSettings } from '@/api/lora'

vi.mock('@/api/lora', () => ({
  saveAppSettings: vi.fn().mockResolvedValue({ success: true }),
}))

function fakeClient(): HttpClient {
  return {
    get: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 36, total_pages: 0 }),
    post: vi.fn().mockResolvedValue({ success: true }),
    put: vi.fn().mockResolvedValue({ success: true }),
    postForm: vi.fn().mockResolvedValue({ success: true, resources: [] }),
  }
}

describe('wildcards API module', () => {
  it('passes search_wildcard_keys query and list params to http.get', async () => {
    const client = fakeClient()
    await fetchWildcards({ page: 2, page_size: 200, sort_by: 'date:desc', search: 'hero', search_wildcard_keys: true }, client)
    expect(client.get).toHaveBeenCalledWith('/api/lm/wildcards/list', {
      query: expect.objectContaining({
        page: 2,
        page_size: 100,
        sort_by: 'date:desc',
        search: 'hero',
        search_wildcard_keys: true,
      }),
    })
  })

  it('posts activate body and throws on HTTP 200 success:false', async () => {
    const client = fakeClient()
    await activateWildcard('/wild/a.txt', 'ns', { a: 'b' }, client)
    expect(client.post).toHaveBeenCalledWith('/api/lm/wildcards/activate', {
      body: { file_path: '/wild/a.txt', namespace: 'ns', aliases: { a: 'b' } },
    })

    const badClient = fakeClient()
    badClient.post = vi.fn().mockResolvedValue({ success: false, error: 'Denied' })
    await expect(activateWildcard('/wild/a.txt', '', {}, badClient)).rejects.toThrow('Denied')
  })

  it('imports multiple files via postForm with field name file', async () => {
    const client = fakeClient()
    const files = [new File(['a'], 'a.txt'), new File(['b'], 'b.yaml')]
    await importWildcardFiles(files, client)
    expect(client.postForm).toHaveBeenCalledTimes(1)
    const [url, form] = vi.mocked(client.postForm).mock.calls[0] as [string, FormData]
    expect(url).toBe('/api/lm/wildcards/import')
    expect(form.getAll('file')).toHaveLength(2)
  })

  it('scans via POST and falls back to GET on 405', async () => {
    const client = fakeClient()
    client.post = vi.fn().mockRejectedValue(new ApiError('Method Not Allowed', 405))
    client.get = vi.fn().mockResolvedValue({ status: 'success' })
    const res = await scanWildcards(client)
    expect(res.status).toBe('success')
    expect(client.post).toHaveBeenCalledWith('/api/lm/wildcards/scan', { body: {} })
    expect(client.get).toHaveBeenCalledWith('/api/lm/wildcards/scan')
  })

  it('delegates settings patches to saveAppSettings', async () => {
    await updateWildcardSettings({ enable_wildcards: true })
    expect(saveAppSettings).toHaveBeenCalledWith({ enable_wildcards: true })
  })
})
