import { describe, expect, it, vi } from 'vitest'
import {
  deleteExampleImage,
  fetchExampleImageFiles,
  importExampleImages,
  replacePreview,
  setExampleNsfwLevel,
  setPreviewFromUrl,
} from '@/api/lora'
import type { HttpClient } from '@/api/http'

function mockClient(overrides: Partial<HttpClient> = {}): HttpClient {
  return {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    postForm: vi.fn(),
    ...overrides,
  } as unknown as HttpClient
}

describe('example media API helpers', () => {
  it('lists local example files by model hash', async () => {
    const files = [{ name: 'custom_abc.png', path: '/example_images_static/x/custom_abc.png', extension: '.png', is_video: false }]
    const get = vi.fn().mockResolvedValue({ success: true, files })
    const result = await fetchExampleImageFiles('hash-1', mockClient({ get }))
    expect(result).toEqual(files)
    expect(get).toHaveBeenCalledWith('/api/lm/example-image-files', {
      query: expect.any(URLSearchParams),
      signal: undefined,
    })
    const query = get.mock.calls[0][1].query as URLSearchParams
    expect(query.get('model_hash')).toBe('hash-1')
  })

  it('throws when example files are unavailable', async () => {
    const get = vi.fn().mockResolvedValue({ success: false, error: 'No example images path configured', files: [] })
    await expect(fetchExampleImageFiles('hash-1', mockClient({ get }))).rejects.toThrow('No example images path configured')
  })

  it('sets a preview from a remote URL', async () => {
    const post = vi.fn().mockResolvedValue({ success: true, preview_url: '/api/lm/previews?path=p.png', preview_nsfw_level: 4 })
    const result = await setPreviewFromUrl('/models/a.safetensors', 'https://image.civitai.com/a.jpeg', 4, mockClient({ post }))
    expect(result.preview_url).toBe('/api/lm/previews?path=p.png')
    expect(post).toHaveBeenCalledWith('/api/lm/loras/set-preview-from-url', {
      body: {
        model_path: '/models/a.safetensors',
        image_url: 'https://image.civitai.com/a.jpeg',
        nsfw_level: 4,
      },
    })
  })

  it('uploads local bytes as a preview using multipart form data', async () => {
    const postForm = vi.fn().mockResolvedValue({ success: true, preview_url: '/api/lm/previews?path=p.webp', preview_nsfw_level: 2 })
    const blob = new Blob(['image-bytes'], { type: 'image/png' })
    await replacePreview('/models/a.safetensors', blob, 2, 'custom_abc.png', mockClient({ postForm }))
    expect(postForm).toHaveBeenCalledWith('/api/lm/loras/replace-preview', expect.any(FormData))
    const form = postForm.mock.calls[0][1] as FormData
    expect(form.get('model_path')).toBe('/models/a.safetensors')
    expect(form.get('nsfw_level')).toBe('2')
    expect(form.get('preview_file')).toBeInstanceOf(Blob)
    expect(form.get('preview_source')).toBeNull()
  })

  it('sends preview_source provenance for explicit example preview updates', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    await setPreviewFromUrl(
      '/models/a.safetensors',
      'https://image.civitai.com/2.jpeg',
      2,
      mockClient({ post }),
      { type: 'civitai', index: 2, url: 'https://image.civitai.com/2.jpeg' },
    )
    expect(post).toHaveBeenCalledWith('/api/lm/loras/set-preview-from-url', {
      body: {
        model_path: '/models/a.safetensors',
        image_url: 'https://image.civitai.com/2.jpeg',
        nsfw_level: 2,
        preview_source: { type: 'civitai', index: 2, url: 'https://image.civitai.com/2.jpeg' },
      },
    })

    const postForm = vi.fn().mockResolvedValue({ success: true })
    await replacePreview(
      '/models/a.safetensors',
      new Blob(['x'], { type: 'image/png' }),
      1,
      'custom_abc.png',
      mockClient({ postForm }),
      { type: 'custom', id: 'abc' },
    )
    const form = postForm.mock.calls[0][1] as FormData
    expect(JSON.parse(String(form.get('preview_source')))).toEqual({ type: 'custom', id: 'abc' })
  })

  it('updates content rating for custom and Civitai examples', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    const client = mockClient({ post })
    await setExampleNsfwLevel({ modelHash: 'hash', nsfwLevel: 8, source: 'custom', id: 'abc' }, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/example-images/set-nsfw-level', {
      body: { model_hash: 'hash', nsfw_level: 8, source: 'custom', id: 'abc' },
    })
    await setExampleNsfwLevel({ modelHash: 'hash', nsfwLevel: 4, source: 'civitai', index: 3 }, client)
    expect(post).toHaveBeenLastCalledWith('/api/lm/example-images/set-nsfw-level', {
      body: { model_hash: 'hash', nsfw_level: 4, source: 'civitai', index: 3 },
    })
  })

  it('deletes a custom example by short id', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    await deleteExampleImage('hash', 'abc', mockClient({ post }))
    expect(post).toHaveBeenCalledWith('/api/lm/delete-example-image', {
      body: { model_hash: 'hash', short_id: 'abc' },
    })
  })

  it('deletes an archived example by local file without short_id', async () => {
    const post = vi.fn().mockResolvedValue({ success: true })
    await deleteExampleImage('hash', null, mockClient({ post }), {
      localFile: 'image_5.jpg',
      url: 'https://remote/5.jpg',
    })
    expect(post).toHaveBeenCalledWith('/api/lm/delete-example-image', {
      body: { model_hash: 'hash', local_file: 'image_5.jpg', url: 'https://remote/5.jpg' },
    })
  })

  it('imports files with multipart form data and appends hash, path and each file', async () => {
    const postForm = vi.fn().mockResolvedValue({ success: true, files: [] })
    const files = [
      new File(['a'], 'one.png', { type: 'image/png' }),
      new File(['b'], 'two.webp', { type: 'image/webp' }),
    ]
    await importExampleImages({ modelHash: 'hash', modelPath: '/models/a.safetensors', files }, mockClient({ postForm }))
    const form = postForm.mock.calls[0][1] as FormData
    expect(form.get('model_hash')).toBe('hash')
    expect(form.get('model_path')).toBe('/models/a.safetensors')
    expect(form.getAll('files')).toHaveLength(2)
  })

  it('surfaces backend errors from mutations', async () => {
    const post = vi.fn().mockResolvedValue({ success: false, error: 'Only custom images can be deleted' })
    await expect(deleteExampleImage('hash', 'abc', mockClient({ post }))).rejects.toThrow('Only custom images can be deleted')
  })
})
