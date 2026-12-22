import { describe, expect, it, vi } from 'vitest'
import { fetchCivitaiVersions, fetchLoraDetails, fetchLoraMetadata } from '@/api/lora'
import type { HttpClient } from '@/api/http'
import type { CivitaiVersion, LoraDetailsResponse } from '@/api/types'

function mockClient(get: ReturnType<typeof vi.fn>): HttpClient {
  return { get, post: vi.fn(), put: vi.fn(), postForm: vi.fn() } as unknown as HttpClient
}

describe('detail API helpers', () => {
  it('requests /details by absolute file path', async () => {
    const payload: LoraDetailsResponse = {
      success: true,
      metadata: { file_path: '/models/a.safetensors', model_name: 'A', civitai: { images: [] } },
    }
    const get = vi.fn().mockResolvedValue(payload)
    const signal = new AbortController().signal
    const result = await fetchLoraDetails('/models/a.safetensors', mockClient(get), signal)
    expect(result).toBe(payload)
    expect(get).toHaveBeenCalledWith('/api/lm/loras/details', {
      query: expect.any(URLSearchParams),
      signal,
    })
    const query = get.mock.calls[0][1].query as URLSearchParams
    expect(query.get('name')).toBe('/models/a.safetensors')
  })

  it('requests /metadata by file path', async () => {
    const get = vi.fn().mockResolvedValue({ success: true, metadata: {}, partial: false, offline: false })
    await fetchLoraMetadata('/models/a.safetensors', mockClient(get))
    expect(get.mock.calls[0][0]).toBe('/api/lm/loras/metadata')
    const query = get.mock.calls[0][1].query as URLSearchParams
    expect(query.get('file_path')).toBe('/models/a.safetensors')
  })

  it('fetches CivitAI versions and unwraps the bare array', async () => {
    const versions: CivitaiVersion[] = [{ id: 11, name: 'V1', modelId: 22 }]
    const get = vi.fn().mockResolvedValue(versions)
    const signal = new AbortController().signal
    const result = await fetchCivitaiVersions(22, mockClient(get), signal)
    expect(result).toEqual(versions)
    expect(get).toHaveBeenCalledWith('/api/lm/loras/civitai/versions/22', { signal })
  })

  it('throws a readable error when the versions endpoint returns an error body', async () => {
    const get = vi.fn().mockResolvedValue({ success: false, error: 'CivitAI API key missing' })
    await expect(fetchCivitaiVersions(22, mockClient(get))).rejects.toThrow('CivitAI API key missing')
    const generic = vi.fn().mockResolvedValue({ success: false })
    await expect(fetchCivitaiVersions(22, mockClient(generic))).rejects.toThrow('Could not load CivitAI versions')
  })
})
