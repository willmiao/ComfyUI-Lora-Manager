import { describe, expect, it, vi } from 'vitest'
import type { HttpClient } from '@/api/http'
import { checkAppUpdates } from '@/api/updater'

describe('updater api', () => {
  it('passes channel and optional force flag to check-updates', async () => {
    const client = { get: vi.fn().mockResolvedValue({ success: true }) } as unknown as HttpClient

    await checkAppUpdates(true, { client })
    expect(client.get).toHaveBeenLastCalledWith('/api/lm/check-updates', {
      query: new URLSearchParams({ nightly: 'true' }),
    })

    await checkAppUpdates(false, { client, force: true })
    expect(client.get).toHaveBeenLastCalledWith('/api/lm/check-updates', {
      query: new URLSearchParams({ nightly: 'false', force: 'true' }),
    })
  })
})
