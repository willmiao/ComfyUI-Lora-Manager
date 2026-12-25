import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'

const httpMocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), postForm: vi.fn() }))

vi.mock('@/api/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/http')>()
  return { ...actual, http: { get: httpMocks.get, post: httpMocks.post, put: httpMocks.put, delete: httpMocks.delete, postForm: httpMocks.postForm } }
})

import {
  activateWildcard,
  bulkSetWildcardsActive,
  deactivateWildcard,
  fetchWildcardEntryValues,
  fetchWorkflowDocument,
  restoreWorkflowDownloaded,
  sendWorkflowToComfy,
  updateWorkflowFromComfy,
} from '@/api/resourcePages'

describe('resourcePages specialized endpoints', () => {
  beforeEach(() => {
    for (const fn of Object.values(httpMocks)) (fn as Mock).mockReset()
    httpMocks.post.mockResolvedValue({ success: true })
  })

  it('sends workflow to comfy via POST /api/lm/workflows/send-to-comfy', async () => {
    await sendWorkflowToComfy('/w/a.json')
    expect(httpMocks.post).toHaveBeenCalledWith('/api/lm/workflows/send-to-comfy', { body: { file_path: '/w/a.json' } })
  })

  it('fetches workflow document JSON and returns workflow payload', async () => {
    httpMocks.get.mockResolvedValueOnce({ success: true, workflow: { nodes: [], links: [] } })
    const doc = await fetchWorkflowDocument('/w/a.json')
    expect(doc).toEqual({ nodes: [], links: [] })
    const [url, opts] = httpMocks.get.mock.calls[0]
    expect(url).toBe('/api/lm/workflows/content')
    expect(String(opts?.query)).toContain('file_path=')
  })

  it('surfaces update-from-comfy error kind for no_changes', async () => {
    httpMocks.post.mockResolvedValueOnce({ success: false, error: 'no_changes', message: 'Nothing changed' })
    await expect(updateWorkflowFromComfy('/w/a.json')).rejects.toMatchObject({ kind: 'no_changes' })
  })

  it('posts restore workflow request', async () => {
    await restoreWorkflowDownloaded('/w/a.json')
    expect(httpMocks.post).toHaveBeenCalledWith('/api/lm/workflows/restore', { body: { file_path: '/w/a.json' } })
  })

  it('activates/deactivates wildcards and fetches entry values with pagination params', async () => {
    await activateWildcard('/wc/a.txt', 'ns', { hair: 'hair_alias' })
    expect(httpMocks.post).toHaveBeenCalledWith('/api/lm/wildcards/activate', {
      body: { file_path: '/wc/a.txt', namespace: 'ns', aliases: { hair: 'hair_alias' } },
    })
    await deactivateWildcard('/wc/a.txt')
    expect(httpMocks.post).toHaveBeenCalledWith('/api/lm/wildcards/deactivate', { body: { file_path: '/wc/a.txt' } })
    await bulkSetWildcardsActive(['/wc/a.txt', '/wc/b.txt'], false)
    expect(httpMocks.post).toHaveBeenCalledWith('/api/lm/wildcards/bulk-deactivate', {
      body: { file_paths: ['/wc/a.txt', '/wc/b.txt'] },
    })

    httpMocks.get.mockResolvedValueOnce({ key: 'ns/hair', values: ['a', 'b'], total: 2, offset: 0 })
    const vals = await fetchWildcardEntryValues('/wc/a.txt', 'hair', 0, 200)
    expect(vals.values).toEqual(['a', 'b'])
    const [url, opts] = httpMocks.get.mock.calls[0]
    expect(url).toBe('/api/lm/wildcards/entries')
    expect(String(opts?.query)).toContain('key=hair')
    expect(String(opts?.query)).toContain('limit=200')
  })
})
