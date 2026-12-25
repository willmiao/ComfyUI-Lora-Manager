import { describe, expect, it, vi } from 'vitest'
import type { HttpClient } from '@/api/http'
import {
  buildModelListQuery,
  fetchBaseModels,
  fetchModelList,
  fetchModelTypes,
  moveModelToPath,
  moveModelsToPathBulk,
  renameModelFile,
  replaceModelPreview,
} from '@/api/modelModules'
import { folderDictToNodes, parseCivitaiTarget, stripModelExtension, combineTargetDir } from '@/features/models/utils'

function fakeClient(overrides: Partial<HttpClient> = {}): HttpClient {
  return {
    get: vi.fn().mockResolvedValue({}),
    post: vi.fn().mockResolvedValue({ success: true }),
    put: vi.fn().mockResolvedValue({}),
    postForm: vi.fn().mockResolvedValue({ success: true }),
    ...overrides,
  } as unknown as HttpClient
}

describe('modelModules API contracts', () => {
  it('builds list query with fuzzy_search (never fuzzy), repeated model_type and capped page_size', async () => {
    const get = vi.fn().mockResolvedValue({ items: [{ file_name: 'a' }], total: 1, page: 1, page_size: 40, total_pages: 1 })
    const client = fakeClient({ get })
    const res = await fetchModelList(
      'embeddings',
      { search: 'anime', fuzzySearch: true, modelTypes: ['embedding'], pageSize: 500, recursive: true },
      false,
      client,
    )
    expect(res.items).toHaveLength(1)
    const [path, opts] = get.mock.calls[0]!
    expect(path).toBe('/api/lm/embeddings/list')
    const q = (opts as { query: Record<string, unknown> }).query
    expect(q.search).toBe('anime')
    expect(q.fuzzy_search).toBe('true')
    expect(q.fuzzy).toBeUndefined()
    expect(q.model_type).toEqual(['embedding'])
    expect(q.recursive).toBe('true')
    expect(Number(q.page_size)).toBeLessThanOrEqual(100)

    await fetchModelList('other', {}, true, client)
    expect(get.mock.calls[1]![0]).toBe('/api/lm/other/excluded')
  })

  it('uses limit=0 for base-models and limit=100 for model-types', async () => {
    const get = vi.fn().mockImplementation((path: string) => {
      if (path.endsWith('/base-models')) return Promise.resolve({ base_models: [{ name: 'SDXL', count: 2 }] })
      return Promise.resolve({ model_types: [{ type: 'vae', count: 4 }] })
    })
    const client = fakeClient({ get })
    await fetchBaseModels('other', client)
    await fetchModelTypes('other', client)
    expect(get.mock.calls[0]).toEqual(['/api/lm/other/base-models', { query: { limit: 0 } }])
    expect(get.mock.calls[1]).toEqual(['/api/lm/other/model-types', { query: { limit: 100 } }])
  })

  it('replace-preview posts multipart FormData in preview_file then model_path order', async () => {
    const postForm = vi.fn().mockResolvedValue({ success: true, preview_url: '/api/lm/previews/new.png' })
    const client = fakeClient({ postForm })
    const file = new File(['binary'], 'cover.png', { type: 'image/png' })
    await replaceModelPreview('embeddings', '/lib/emb/file.safetensors', file, undefined, client)
    const [url, form] = postForm.mock.calls[0]!
    expect(url).toBe('/api/lm/embeddings/replace-preview')
    const fd = form as FormData
    expect(Array.from(fd.keys())).toEqual(['preview_file', 'model_path'])
    expect(fd.get('model_path')).toBe('/lib/emb/file.safetensors')
  })

  it('move and rename send use_default_paths:false and extensionless new_file_name', async () => {
    const post = vi.fn().mockResolvedValue({ success: true, new_file_path: '/r/sub/new.safetensors' })
    const client = fakeClient({ post })
    await renameModelFile('checkpoints', '/r/old.safetensors', stripModelExtension('new.safetensors'), client)
    expect(post.mock.calls[0]).toEqual([
      '/api/lm/checkpoints/rename',
      { body: { file_path: '/r/old.safetensors', new_file_name: 'new' } },
    ])
    const absDir = combineTargetDir('/r', 'sub/dir')
    await moveModelToPath('checkpoints', '/r/old.safetensors', absDir, client)
    expect(post.mock.calls[1][1]).toEqual({ body: { file_path: '/r/old.safetensors', target_path: '/r/sub/dir', use_default_paths: false } })
    await moveModelsToPathBulk('other', ['/r/a', '/r/b'], absDir, client)
    expect(post.mock.calls[2]).toEqual([
      '/api/lm/other/move_models_bulk',
      { body: { file_paths: ['/r/a', '/r/b'], target_path: '/r/sub/dir', use_default_paths: false } },
    ])
  })

  it('converts nested folder dict to FolderNode[] and parses CivitAI URLs/IDs', () => {
    const nodes = folderDictToNodes({ char: { sub: {} }, animal: {} })
    expect(nodes.map((n) => n.path)).toEqual(['animal', 'char'])
    expect(nodes[1]!.children[0]!.path).toBe('char/sub')
    expect(nodes[0]).toHaveProperty('count')
    expect(nodes[0]).toHaveProperty('name')

    expect(parseCivitaiTarget('https://civitai.com/models/123?modelVersionId=456')).toEqual({ modelId: '123', versionId: '456' })
    expect(parseCivitaiTarget('https://civitai.com/model-versions/789')).toEqual({ versionId: '789' })
    expect(parseCivitaiTarget('555')).toEqual({ modelId: '555' })
    expect(parseCivitaiTarget('not a url')).toBeNull()
    expect(stripModelExtension('My Checkpoint.safetensors')).toBe('My Checkpoint')
    expect(stripModelExtension('plain-name')).toBe('plain-name')
    expect(buildModelListQuery({}).fuzzy_search).toBe('false')
  })
})
