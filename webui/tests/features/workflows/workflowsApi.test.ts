import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  bulkDeleteWorkflows,
  cleanWorkflowStem,
  createWorkflow,
  deleteWorkflow,
  downloadWorkflowFromCivitai,
  excludeWorkflow,
  fetchCivitaiWorkflowVersionById,
  fetchCivitaiWorkflowVersions,
  fetchExcludedWorkflows,
  fetchWorkflowBaseModels,
  fetchWorkflowContent,
  fetchWorkflowDownloadProgress,
  fetchWorkflowFolders,
  fetchWorkflowMetadata,
  fetchWorkflowRoots,
  fetchWorkflowTopTags,
  fetchWorkflows,
  moveWorkflow,
  renameWorkflow,
  replaceWorkflowPreview,
  saveWorkflowContent,
  saveWorkflowMetadata,
  scanWorkflows,
  sendWorkflowToComfy,
  unexcludeWorkflow,
} from '@/api/workflows'
import type { HttpClient } from '@/api/http'
import {
  computeNodeClassCounts,
  parseCivitaiInput,
  pickDefaultWorkflowFile,
  resolveMoveTargetPath,
  validateWorkflowFileStem,
} from '@/features/workflows/utils'

type MockClient = HttpClient & {
  get: ReturnType<typeof vi.fn>
  post: ReturnType<typeof vi.fn>
  put: ReturnType<typeof vi.fn>
  postForm: ReturnType<typeof vi.fn>
}

function makeClient(): MockClient {
  return {
    get: vi.fn().mockResolvedValue({}),
    post: vi.fn().mockResolvedValue({ success: true }),
    put: vi.fn().mockResolvedValue({ success: true }),
    postForm: vi.fn().mockResolvedValue({ success: true, preview_url: '/p.webp' }),
  } as unknown as MockClient
}

describe('api/workflows.ts contracts', () => {
  let client: MockClient

  beforeEach(() => {
    client = makeClient()
  })

  it('builds list queries and switches between /list and /excluded URLs', async () => {
    client.get.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 36, total_pages: 0 })
    await fetchWorkflows(
      {
        page: 2,
        pageSize: 36,
        sortBy: 'date:desc',
        search: 'flux',
        folder: 'anime/sub',
        tagInclude: ['a', 'b'],
        tagExclude: ['bad'],
        baseModel: ['Flux.1', 'SDXL'],
        favoritesOnly: true,
      },
      client,
    )
    expect(client.get).toHaveBeenCalledWith('/api/lm/workflows/list', expect.any(Object))
    let query = client.get.mock.calls[0]![1].query as URLSearchParams
    expect(query.get('page')).toBe('2')
    expect(query.get('page_size')).toBe('36')
    expect(query.get('sort_by')).toBe('date:desc')
    expect(query.get('search')).toBe('flux')
    expect(query.get('folder')).toBe('anime/sub')
    expect(query.getAll('tag_include')).toEqual(['a', 'b'])
    expect(query.getAll('tag_exclude')).toEqual(['bad'])
    expect(query.getAll('base_model')).toEqual(['Flux.1', 'SDXL'])
    expect(query.get('favorites_only')).toBe('true')
    expect(query.get('recursive')).toBe('true')

    await fetchWorkflows({ excluded: true }, client)
    expect(client.get).toHaveBeenLastCalledWith('/api/lm/workflows/excluded', expect.any(Object))

    await fetchExcludedWorkflows({ search: 'x' }, client)
    expect(client.get).toHaveBeenLastCalledWith('/api/lm/workflows/excluded', expect.any(Object))
    query = client.get.mock.calls[2]![1].query as URLSearchParams
    expect(query.get('search')).toBe('x')
  })

  it('wraps folder/root/facet/scan endpoints and returns unwrapped lists', async () => {
    client.get
      .mockResolvedValueOnce({ roots: ['/lib/wf'] })
      .mockResolvedValueOnce({ folders: ['a', 'b/c'] })
      .mockResolvedValueOnce({ base_models: ['Flux.1'] })
      .mockResolvedValueOnce({ tags: ['portrait'] })
      .mockResolvedValueOnce({ status: 'success' })

    expect(await fetchWorkflowRoots(client)).toEqual(['/lib/wf'])
    expect(await fetchWorkflowFolders(client)).toEqual(['a', 'b/c'])
    expect(client.get.mock.calls[1]![1].query).toEqual({ include_empty: true })
    expect(await fetchWorkflowBaseModels(50, client)).toEqual(['Flux.1'])
    expect(await fetchWorkflowTopTags(30, client)).toEqual(['portrait'])
    expect(await scanWorkflows(false, client)).toEqual({ status: 'success' })
    expect(client.get.mock.calls[4]![0]).toBe('/api/lm/workflows/scan')
    expect(client.get.mock.calls[4]![1].query).toEqual({ full_rebuild: 'false' })
  })

  it('calls metadata, content, save-metadata, and PUT content with exact field names', async () => {
    client.get
      .mockResolvedValueOnce({ success: true, metadata: { model_name: 'N', modelDescription: 'D' } })
      .mockResolvedValueOnce({ success: true, workflow: { nodes: [] } })
    client.put.mockResolvedValueOnce({ success: true, sha256: 'next-sha' })

    expect(await fetchWorkflowMetadata('/lib/a.json', client)).toMatchObject({ model_name: 'N' })
    expect(client.get.mock.calls[0]![0]).toBe('/api/lm/workflows/metadata')
    expect((client.get.mock.calls[0]![1].query as URLSearchParams).get('file_path')).toBe('/lib/a.json')

    expect(await fetchWorkflowContent('/lib/a.json', client)).toEqual({ nodes: [] })
    expect(client.get.mock.calls[1]![0]).toBe('/api/lm/workflows/content')

    await saveWorkflowMetadata('/lib/a.json', { modelDescription: 'Updated', tags: ['t'], favorite: true }, client)
    expect(client.post.mock.calls[0]![0]).toBe('/api/lm/workflows/save-metadata')
    expect(client.post.mock.calls[0]![1].body).toEqual({
      file_path: '/lib/a.json',
      modelDescription: 'Updated',
      tags: ['t'],
      favorite: true,
    })

    const saved = await saveWorkflowContent('/lib/a.json', { nodes: [1] }, 'sha-old', client)
    expect(saved.sha256).toBe('next-sha')
    expect(client.put.mock.calls[0]![0]).toBe('/api/lm/workflows/content')
    expect(client.put.mock.calls[0]![1].body).toEqual({
      file_path: '/lib/a.json',
      workflow: { nodes: [1] },
      base_sha256: 'sha-old',
    })
  })

  it('calls send-to-comfy and create endpoints', async () => {
    await sendWorkflowToComfy('/lib/a.json', client)
    expect(client.post.mock.calls[0]![0]).toBe('/api/lm/workflows/send-to-comfy')
    expect(client.post.mock.calls[0]![1].body).toEqual({ file_path: '/lib/a.json' })

    await createWorkflow('Imported', { nodes: [] }, client)
    expect(client.post.mock.calls[1]![0]).toBe('/api/lm/workflows/create')
    expect(client.post.mock.calls[1]![1].body).toEqual({ name: 'Imported', workflow: { nodes: [] } })
  })

  it('replace preview posts multipart with preview_file before model_path', async () => {
    const file = new File(['img-bytes'], 'cover.png', { type: 'image/png' })
    await replaceWorkflowPreview('/lib/a.json', file, 2, client)
    expect(client.postForm).toHaveBeenCalledTimes(1)
    const [path, formData] = client.postForm.mock.calls[0]! as [string, FormData]
    expect(path).toBe('/api/lm/workflows/replace-preview')
    expect(Array.from(formData.keys())).toEqual(['preview_file', 'model_path', 'nsfw_level'])
    expect(formData.get('model_path')).toBe('/lib/a.json')
    expect(formData.get('nsfw_level')).toBe('2')
    expect((formData.get('preview_file') as File).name).toBe('cover.png')

    await replaceWorkflowPreview('/lib/a.json', file, null, client)
    const secondForm = client.postForm.mock.calls[1]![1] as FormData
    expect(Array.from(secondForm.keys())).toEqual(['preview_file', 'model_path'])
  })

  it('rename strips .json extension and move sends absolute target_path', async () => {
    await renameWorkflow('/lib/old.json', 'New Name.json', client)
    expect(client.post.mock.calls[0]![0]).toBe('/api/lm/workflows/rename')
    expect(client.post.mock.calls[0]![1].body).toEqual({
      file_path: '/lib/old.json',
      new_file_name: 'New Name',
    })
    expect(cleanWorkflowStem('foo.JSON')).toBe('foo')

    await moveWorkflow('/lib/old.json', '/lib/workflows/sub', client)
    expect(client.post.mock.calls[1]![0]).toBe('/api/lm/workflows/move_model')
    expect(client.post.mock.calls[1]![1].body).toEqual({
      file_path: '/lib/old.json',
      target_path: '/lib/workflows/sub',
    })
  })

  it('exclude/unexclude/delete/bulk-delete call their verified endpoints without undo', async () => {
    await excludeWorkflow('/lib/a.json', client)
    await unexcludeWorkflow('/lib/a.json', client)
    await deleteWorkflow('/lib/a.json', client)
    await bulkDeleteWorkflows(['/lib/a.json', '/lib/b.json'], client)
    expect(client.post.mock.calls.map((c) => c[0])).toEqual([
      '/api/lm/workflows/exclude',
      '/api/lm/workflows/unexclude',
      '/api/lm/workflows/delete',
      '/api/lm/workflows/bulk-delete',
    ])
    expect(client.post.mock.calls[3]![1].body).toEqual({
      file_paths: ['/lib/a.json', '/lib/b.json'],
    })
  })

  it('uses verified workflows-prefixed CivitAI version routes and download/progress routes', async () => {
    client.get
      .mockResolvedValueOnce([{ id: 11, name: 'v1' }])
      .mockResolvedValueOnce({ id: 11, name: 'v1', files: [] })
      .mockResolvedValueOnce({ success: true, progress: 42 })
    client.post.mockResolvedValueOnce({ success: true, download_id: 'dl-1' })

    expect(await fetchCivitaiWorkflowVersions(123, client)).toHaveLength(1)
    expect(client.get.mock.calls[0]![0]).toBe('/api/lm/workflows/civitai/versions/123')

    expect((await fetchCivitaiWorkflowVersionById(11, client)).id).toBe(11)
    expect(client.get.mock.calls[1]![0]).toBe('/api/lm/workflows/civitai/model/version/11')

    const payload = {
      model_id: 123,
      model_version_id: 11,
      model_root: '/lib/workflows',
      relative_path: '',
      use_default_paths: false as const,
      use_save_dir_as_root: false as const,
      download_id: 'dl-1',
    }
    await downloadWorkflowFromCivitai(payload, client)
    expect(client.post.mock.calls[0]![0]).toBe('/api/lm/download-model')
    expect(client.post.mock.calls[0]![1].body).toEqual(payload)

    expect(await fetchWorkflowDownloadProgress('dl-1', client)).toMatchObject({ progress: 42 })
    expect(client.get.mock.calls[2]![0]).toBe('/api/lm/download-progress/dl-1')
  })
})

describe('workflow feature pure helpers', () => {
  it('parses CivitAI URLs and bare IDs', () => {
    expect(parseCivitaiInput('https://civitai.com/models/12345/foo?modelVersionId=678')).toEqual({
      modelId: '12345',
      versionId: '678',
    })
    expect(parseCivitaiInput('https://civitai.com/models/12345/foo')).toEqual({ modelId: '12345' })
    expect(parseCivitaiInput('678')).toEqual({ modelId: '678' })
  })

  it('validates rename stems and resolves safe move paths', () => {
    expect(validateWorkflowFileStem('Cool Flow.json')).toEqual({ ok: true, stem: 'Cool Flow' })
    expect(validateWorkflowFileStem('a/b.json').ok).toBe(false)
    expect(validateWorkflowFileStem('   ').ok).toBe(false)

    expect(resolveMoveTargetPath('/lib/workflows', 'sub/deep')).toBe('/lib/workflows/sub/deep')
    expect(resolveMoveTargetPath('/lib/workflows/', '')).toBe('/lib/workflows')
    expect(() => resolveMoveTargetPath('/lib/workflows', '../../outside')).toThrow()
  })

  it('prefers Config .json files and counts UI/API node types', () => {
    const files = [
      { id: 1, name: 'bundle.zip', type: 'Archive' },
      { id: 2, name: 'preview.png', type: 'Image' },
      { id: 3, name: 'workflow.json', type: 'Config' },
    ]
    expect(pickDefaultWorkflowFile(files)?.id).toBe(3)

    expect(
      computeNodeClassCounts({ nodes: [{ type: 'KSampler' }, { type: 'KSampler' }, { type: 'VAEDecode' }] }, []),
    ).toEqual([
      { name: 'KSampler', count: 2 },
      { name: 'VAEDecode', count: 1 },
    ])
    expect(computeNodeClassCounts({ '1': { class_type: 'CheckpointLoaderSimple' } }, [])).toEqual([
      { name: 'CheckpointLoaderSimple', count: 1 },
    ])
  })
})
