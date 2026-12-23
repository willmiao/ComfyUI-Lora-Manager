import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  dismissInlineVersionDownload,
  inlineVersionDownloads,
  startInlineVersionDownload,
  versionDownloadMode,
} from '@/features/download/inlineVersionDownloads'
import { useTaskStore } from '@/stores/tasks'

afterEach(() => {
  for (const k of Object.keys(inlineVersionDownloads)) delete inlineVersionDownloads[k]
})

describe('inlineVersionDownloads direct detail download manager', () => {
  it('versionDownloadMode hides in-library single, shows files for multi and direct for not-in-library single', () => {
    expect(versionDownloadMode({ isInLibrary: true, fileCount: 1 })).toBe('hidden')
    expect(versionDownloadMode({ isInLibrary: true })).toBe('hidden')
    expect(versionDownloadMode({ isInLibrary: true, fileCount: 3 })).toBe('files')
    expect(versionDownloadMode({ isInLibrary: false, fileCount: 1 })).toBe('direct')
    expect(versionDownloadMode({ isInLibrary: false, fileCount: 4 })).toBe('files')
    expect(versionDownloadMode({ isInLibrary: false, fileCount: 1, usageControl: 'ViewOnly' })).toBe('hidden')
    expect(versionDownloadMode({ isInLibrary: false, fileCount: 2, usageControl: 'DownloadOnSiteOnly' })).toBe('hidden')
    expect(versionDownloadMode({ isInLibrary: false, fileCount: 2, usageControl: 'Download' })).toBe('files')
  })

  it('sends exact model_version_id without file_params, mirrors progress and settles cleanly', async () => {
    setActivePinia(createPinia())
    const store = useTaskStore()
    const bodies: Record<string, unknown>[] = []
    let emitMsg: ((m: unknown) => void) | null = null
    const settled = vi.fn()
    const version = { versionId: 555, name: 'v9', baseModel: 'FLUX.1 D', isInLibrary: false, shouldIgnore: false }

    const run = startInlineVersionDownload({
      version, modelId: 42,
      executeCivitai: async (body) => {
        bodies.push(body)
        emitMsg?.({ status: 'downloading', progress: 55, bytes_downloaded: 5_000_000, total_bytes: 10_000_000 })
        await new Promise((r) => setTimeout(r, 10))
        return { success: true }
      },
      cancelDownload: async () => ({ success: true }),
      openProgress: (_url, cb) => { emitMsg = cb; return vi.fn() },
      onSettled: settled,
    })
    expect(inlineVersionDownloads['555']?.status).toBe('running')
    await run
    expect(bodies[0]).toMatchObject({ model_id: 42, model_version_id: 555, use_default_paths: true })
    expect(bodies[0]).not.toHaveProperty('file_params')
    expect(inlineVersionDownloads['555']?.status).toBe('completed')
    expect(settled).toHaveBeenCalledTimes(1)
    expect(store.items.some((t) => t.kind === 'download' && t.status === 'completed')).toBe(true)
  })

  it('marks EA error state with unlock URL and prevents duplicate concurrent start for same version', async () => {
    setActivePinia(createPinia())
    const version = { versionId: 556, name: 'EA', baseModel: 'X', isInLibrary: false, shouldIgnore: false }
    const eaErr = Object.assign(new Error('Early Access Restriction'), { status: 401 })
    const exec = vi.fn().mockRejectedValue(eaErr)
    const opts = { version, modelId: 42, executeCivitai: exec, openProgress: () => vi.fn(), cancelDownload: async () => ({}) }
    await Promise.all([startInlineVersionDownload(opts), startInlineVersionDownload(opts)])
    expect(exec).toHaveBeenCalledTimes(1)
    expect(inlineVersionDownloads['556']?.status).toBe('error')
    expect(inlineVersionDownloads['556']?.earlyAccess).toBe(true)
    expect(inlineVersionDownloads['556']?.earlyAccessUrl).toContain('modelVersionId=556')
    dismissInlineVersionDownload(556)
    expect(inlineVersionDownloads['556']).toBeUndefined()
  })
})
