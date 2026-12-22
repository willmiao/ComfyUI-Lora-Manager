import { describe, expect, it, vi } from 'vitest'
import { ApiError, createHttpClient } from '@/api/http'
import type { RuntimeAdapter } from '@/runtime/adapter'

function makeAdapter(): RuntimeAdapter {
  return { url: (path: string) => `/base${path}` } as unknown as RuntimeAdapter
}

function makeResponse(body: unknown, init: { ok?: boolean; status?: number; statusText?: string } = {}) {
  const { ok = true, status = 200, statusText = 'OK' } = init
  return {
    ok,
    status,
    statusText,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response
}

describe('createHttpClient — multipart', () => {
  it('posts FormData as the raw body without a JSON Content-Type', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(makeResponse({ success: true }))
    const client = createHttpClient(makeAdapter(), fetchImpl as unknown as typeof fetch)
    const form = new FormData()
    form.append('model_hash', 'abc')
    form.append('files', new File(['x'], 'x.png', { type: 'image/png' }))

    const result = await client.postForm<{ success: boolean }>('/api/lm/import-example-images', form)

    expect(result).toEqual({ success: true })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('/base/api/lm/import-example-images')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(init.body).toBe(form)
    expect(init.headers).toEqual({ Accept: 'application/json' })
  })

  it('surfaces backend error messages as ApiError with status', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      makeResponse(
        { success: false, error: 'No example images path configured' },
        { ok: false, status: 400, statusText: 'Bad Request' },
      ),
    )
    const client = createHttpClient(makeAdapter(), fetchImpl as unknown as typeof fetch)
    const error = (await client
      .postForm('/api/lm/import-example-images', new FormData())
      .catch((err) => err)) as ApiError

    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(400)
    expect(error.message).toBe('No example images path configured')
    expect(error.body).toEqual({ success: false, error: 'No example images path configured' })
  })
})
