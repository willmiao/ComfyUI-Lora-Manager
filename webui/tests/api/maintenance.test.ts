import { afterEach, describe, expect, it, vi } from 'vitest'
import { exportBackupZip, fetchBackupStatus, importBackupZip, openBackupLocation } from '@/api/maintenance'
import type { HttpClient } from '@/api/http'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('maintenance backup API helpers', () => {
  it('fetchBackupStatus and openBackupLocation use http client endpoints', async () => {
    const client = {
      get: vi.fn().mockResolvedValue({ success: true, status: { snapshotCount: 4 } }),
      post: vi.fn().mockResolvedValue({ success: true }),
    } as unknown as HttpClient
    const st = await fetchBackupStatus(client)
    expect(st.status?.snapshotCount).toBe(4)
    expect(client.get).toHaveBeenCalledWith('/api/lm/backup/status')
    await openBackupLocation(client)
    expect(client.post).toHaveBeenCalledWith('/api/lm/backup/open-location', { body: {} })
  })

  it('exportBackupZip posts and triggers download with filename from header', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-url')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const clickSpy = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(clickSpy)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'attachment; filename="my-backup.zip"' },
      blob: async () => new Blob(['PK'], { type: 'application/zip' }),
    }))

    const name = await exportBackupZip()
    expect(name).toBe('my-backup.zip')
    expect(clickSpy).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('importBackupZip throws on non-OK or success:false and resolves on success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ success: false, error: 'Bad manifest' }),
    }))
    await expect(importBackupZip(new File(['x'], 'b.zip'))).rejects.toThrow('Bad manifest')

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, restored_files: ['settings.json'] }),
    }))
    const res = await importBackupZip(new File(['x'], 'b.zip'))
    expect(res.restored_files).toEqual(['settings.json'])
    vi.unstubAllGlobals()
  })
})
