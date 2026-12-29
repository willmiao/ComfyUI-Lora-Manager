import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'

const httpMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  postForm: vi.fn(),
}))

vi.mock('@/api/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/http')>()
  return {
    ...actual,
    http: {
      get: httpMocks.get,
      post: httpMocks.post,
      put: httpMocks.put,
      delete: httpMocks.delete,
      postForm: httpMocks.postForm,
    },
  }
})

import { createModelApi, defaultModelTypeForPrefix } from '@/api/modelApi'
import { modelDetailPrefixKey, modelDetailQueryKey, modelFolderTreeKey, modelListPrefixKey } from '@/api/queryKeys'
import { FOLDER_TREE_QUERY_KEY } from '@/api/queryKeys'

describe('createModelApi generic model prefixes', () => {
  beforeEach(() => {
    for (const fn of Object.values(httpMocks)) (fn as Mock).mockReset()
    httpMocks.get.mockResolvedValue({ items: [], total: 0, page: 1, total_pages: 1 })
    httpMocks.post.mockResolvedValue({ success: true, new_file_path: '/e/b.safetensors', folder_path: '/e/sub' })
    httpMocks.put.mockResolvedValue({ success: true })
  })

  it('routes list, details, metadata and save-metadata to the given prefix', async () => {
    const ckpt = createModelApi('checkpoints')
    await ckpt.list({ page: 2, page_size: 60, sort_by: 'name:asc' })
    expect(httpMocks.get).toHaveBeenCalledWith(
      '/api/lm/checkpoints/list',
      expect.objectContaining({ query: expect.any(URLSearchParams) }),
    )

    await ckpt.details('/models/ckpt.safetensors')
    expect(httpMocks.get).toHaveBeenLastCalledWith(
      '/api/lm/checkpoints/details',
      expect.objectContaining({ query: expect.any(URLSearchParams) }),
    )

    await ckpt.saveMetadata('/models/ckpt.safetensors', { notes: 'ckpt note', tags: ['anime'] })
    expect(httpMocks.post).toHaveBeenLastCalledWith('/api/lm/checkpoints/save-metadata', {
      body: { file_path: '/models/ckpt.safetensors', notes: 'ckpt note', tags: ['anime'] },
    })

    const emb = createModelApi('embeddings')
    await emb.folderIndex()
    expect(httpMocks.get).toHaveBeenLastCalledWith(
      '/api/lm/embeddings/folder-index',
      expect.objectContaining({ query: expect.any(URLSearchParams) }),
    )
  })

  it('routes lightweight list-paths to the given prefix and normalizes the response', async () => {
    httpMocks.get.mockResolvedValueOnce({ paths: ['/e/a.safetensors', '', 3, '/e/b.safetensors'], total: 2 })
    const result = await createModelApi('embeddings').listPaths({
      page: 1,
      page_size: 60,
      sort_by: 'name:asc',
      search: 'demo',
      favorites_only: true,
    })
    expect(result).toEqual({ paths: ['/e/a.safetensors', '/e/b.safetensors'], total: 2 })
    expect(httpMocks.get).toHaveBeenLastCalledWith(
      '/api/lm/embeddings/list-paths',
      expect.objectContaining({ query: expect.any(URLSearchParams) }),
    )
    const query = (httpMocks.get.mock.calls.at(-1)![1] as { query: URLSearchParams }).query
    expect(query.get('search')).toBe('demo')
    expect(query.get('favorites_only')).toBe('true')
  })

  it('routes lifecycle, folder, scan, tags and update endpoints per prefix', async () => {
    const emb = createModelApi('embeddings')
    await emb.scan({ fullRebuild: true })
    expect(httpMocks.get).toHaveBeenLastCalledWith(
      '/api/lm/embeddings/scan',
      expect.objectContaining({ query: expect.any(URLSearchParams) }),
    )
    await emb.deleteModel('/e/a.safetensors')
    expect(httpMocks.post).toHaveBeenLastCalledWith('/api/lm/embeddings/delete', { body: { file_path: '/e/a.safetensors' } })
    await emb.setExcluded('/e/a.safetensors', true)
    expect(httpMocks.post).toHaveBeenLastCalledWith('/api/lm/embeddings/exclude', { body: { file_path: '/e/a.safetensors' } })
    await emb.renameFile('/e/a.safetensors', 'b')
    expect(httpMocks.post).toHaveBeenLastCalledWith('/api/lm/embeddings/rename', { body: { file_path: '/e/a.safetensors', new_file_name: 'b' } })
    await emb.createFolder('/e/sub')
    expect(httpMocks.post).toHaveBeenLastCalledWith('/api/lm/embeddings/create-folder', { body: { folder_path: '/e/sub' } })
  })

  it('defaults example download model_types from the library prefix', async () => {
    await createModelApi('checkpoints').startExampleImagesDownload(['h1'], false)
    expect(httpMocks.post).toHaveBeenLastCalledWith('/api/lm/download-example-images', {
      body: { force: false, model_types: ['checkpoint'], model_hashes: ['h1'] },
    })
    await createModelApi('embeddings').startExampleImagesDownload(['h2'], true)
    expect(httpMocks.post).toHaveBeenLastCalledWith('/api/lm/download-example-images', {
      body: { force: true, model_types: ['embedding'], model_hashes: ['h2'] },
    })
    await createModelApi('loras').startExampleImagesDownload(['h3'], false)
    expect(httpMocks.post).toHaveBeenLastCalledWith('/api/lm/download-example-images', {
      body: { force: false, model_types: ['lora'], model_hashes: ['h3'] },
    })
    expect(defaultModelTypeForPrefix('other')).toBe('other')
  })

  it('fetches ComfyUI relative paths from prefix-scoped relative-paths', async () => {
    httpMocks.get.mockResolvedValueOnce({ relative_paths: ['sdxl/alpha.safetensors', 'beta/alpha.safetensors'] })
    const paths = await createModelApi('checkpoints').relativePaths('alpha', 10)
    expect(paths).toEqual(['sdxl/alpha.safetensors', 'beta/alpha.safetensors'])
    expect(httpMocks.get).toHaveBeenLastCalledWith(
      '/api/lm/checkpoints/relative-paths',
      { query: expect.any(URLSearchParams) },
    )
    const params = (httpMocks.get.mock.calls[0]![1] as { query: URLSearchParams }).query
    expect(params.get('search')).toBe('alpha')
  })

  it('keeps legacy LoRA query keys and namespaces other prefixes', () => {
    expect(modelListPrefixKey('loras')).toEqual(['loras', 'list'])
    expect(modelListPrefixKey('checkpoints')).toEqual(['checkpoints', 'list'])
    expect(modelFolderTreeKey('loras')).toBe(FOLDER_TREE_QUERY_KEY)
    expect(modelFolderTreeKey('checkpoints')).toEqual(['folder-tree', 'checkpoints'])
    expect(modelDetailQueryKey('loras', '/a')).toEqual(['lora', 'detail', '/a'])
    expect(modelDetailQueryKey('embeddings', '/a')).toEqual(['model-detail', 'embeddings', '/a'])
    expect(modelDetailPrefixKey('loras')).toEqual(['lora', 'detail'])
  })
})
