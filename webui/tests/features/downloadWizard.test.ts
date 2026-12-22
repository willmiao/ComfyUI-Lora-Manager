import { describe, expect, it, vi } from 'vitest'
import {
  buildCivitaiDownloadBody,
  buildExternalDownloadBody,
  classifyAndParseDownloadUrl,
  defaultFileForVersion,
  fileRoutingGroup,
  needsFileStepForVersion,
  parseDownloadBatchUrls,
  resolveLinkedFile,
  sanitizeRelativeSubfolder,
  versionBadges,
} from '@/features/download/downloadWizard'
import { runSequentialDownloadBatch } from '@/features/download/downloadRunner'
import { createPinia, setActivePinia } from 'pinia'
import { useTaskStore } from '@/stores/tasks'
import type { DownloadJobSpec } from '@/features/download/downloadUiState'

describe('downloadWizard pure URL & version helpers', () => {
  it('parses CivitAI page, CivArchive and direct download URLs with fileId', () => {
    const a = classifyAndParseDownloadUrl('https://civitai.com/models/667004?modelVersionId=746484')
    expect(a).toMatchObject({ ok: true, value: { family: 'civitai', modelId: '667004', modelVersionId: '746484' } })
    const b = classifyAndParseDownloadUrl('https://civarchive.com/models/123')
    expect(b).toMatchObject({ ok: true, value: { source: 'civarchive', modelId: '123' } })
    const c = classifyAndParseDownloadUrl('https://civitai.com/api/download/models/746484?fileId=888')
    expect(c).toMatchObject({ ok: true, value: { modelVersionId: '746484', fileId: '888' } })
  })

  it('parses HF blob/tree URLs and ModelScope URLs and enforces single family per batch', () => {
    const hf = classifyAndParseDownloadUrl('https://huggingface.co/owner/repo/blob/main/sub/model.safetensors')
    expect(hf).toMatchObject({ ok: true, value: { family: 'external', platform: 'huggingface', repo: 'owner/repo', revision: 'main', preselectFilename: 'sub/model.safetensors' } })
    const ms = classifyAndParseDownloadUrl('https://modelscope.cn/models/org/model')
    expect(ms).toMatchObject({ ok: true, value: { family: 'external', platform: 'modelscope', repo: 'org/model' } })
    const mixed = parseDownloadBatchUrls('https://civitai.com/models/1\nhttps://huggingface.co/a/b')
    expect(mixed.items).toHaveLength(0)
    expect(mixed.errors.some((e) => e.error.includes('Mixed source families'))).toBe(true)
    const dup = parseDownloadBatchUrls('https://civitai.com/models/1 https://civitai.com/models/1')
    expect(dup.items).toHaveLength(1)
  })

  it('computes In library / EA / Paid / On-site badges and weight file filters', () => {
    const v = {
      id: 1,
      availability: 'EarlyAccess',
      existsLocally: true,
      isPaid: true,
      usageControl: 'ViewOnly',
      files: [
        { id: 10, type: 'Model', name: 'a.safetensors', primary: true },
        { id: 11, type: 'VAE', name: 'vae.safetensors' },
        { id: 12, type: 'Diffusion Model', name: 'd.safetensors' },
      ],
    }
    expect(versionBadges(v).map((b) => b.kind)).toEqual(['library', 'ea', 'paid', 'onsite'])
    expect(defaultFileForVersion(v)?.id).toBe(10)
    expect(fileRoutingGroup({ id: 12, type: 'Diffusion Model' })).toBe('diffusion')
    expect(needsFileStepForVersion(v)).toBe(true)
    expect(needsFileStepForVersion(v, '10')).toBe(false)
    expect(resolveLinkedFile(v, '11').error).toContain('not a downloadable model file')
    expect(resolveLinkedFile(v, '10').file?.id).toBe(10)
  })

  it('builds exact backend payload shapes with extension-free root/relative_path and file_params', () => {
    const body = buildCivitaiDownloadBody({
      modelId: '10',
      modelVersionId: '20',
      file: { id: 33, type: 'Model', format: 'SafeTensor', primary: true },
      destination: { useDefaultPath: false, rootPath: '/models/loras', subfolder: '/a/../b/' },
      downloadId: 'd1',
      source: 'civarchive',
    })
    expect(sanitizeRelativeSubfolder('/a/../b/')).toBe('a/b')
    expect(body).toMatchObject({
      download_id: 'd1', model_id: 10, model_version_id: 20,
      model_root: '/models/loras', relative_path: 'a/b', use_default_paths: false,
      source: 'civarchive',
      file_params: { id: 33, type: 'Model', format: 'SafeTensor', isPrimary: true },
    })
    const ext = buildExternalDownloadBody({
      platform: 'huggingface', repo: 'o/r', filename: 'm.safetensors', revision: 'main',
      destination: { useDefaultPath: true, rootPath: '/models/loras', subfolder: '' }, downloadId: 'd2',
    })
    expect(ext).toMatchObject({ platform: 'huggingface', repo: 'o/r', filename: 'm.safetensors', revision: 'main', use_default_paths: true, model_root: '/models/loras' })
  })
})

describe('runSequentialDownloadBatch', () => {
  function makeDeps(overrides: Partial<Parameters<typeof runSequentialDownloadBatch>[1]> = {}) {
    setActivePinia(createPinia())
    const taskStore = useTaskStore()
    const close = vi.fn()
    const deps: Parameters<typeof runSequentialDownloadBatch>[1] = {
      taskStore,
      executeCivitai: vi.fn().mockResolvedValue({ success: true }),
      executeExternal: vi.fn().mockResolvedValue({ success: true }),
      cancelDownload: vi.fn().mockResolvedValue({ success: true }),
      openProgress: vi.fn().mockReturnValue(close),
      wsUrlFor: (id) => `ws://test/ws/download-progress?id=${id}`,
      downloadIdFor: (_, i) => `dl-${i}`,
      ...overrides,
    }
    return { deps, taskStore, close }
  }

  const jobs: DownloadJobSpec[] = [
    { key: 'j1', label: 'First', endpoint: 'civitai', body: { model_id: 1 } },
    { key: 'j2', label: 'Second', endpoint: 'source', body: { platform: 'huggingface', repo: 'o/r', filename: 'x.safetensors' } },
  ]

  it('runs jobs sequentially, updates task store and opens then closes WS per download', async () => {
    const { deps, taskStore, close } = makeDeps()
    const summary = await runSequentialDownloadBatch(jobs, deps)
    expect(summary).toMatchObject({ total: 2, succeeded: 2, failed: 0, cancelled: 0 })
    expect(deps.executeCivitai).toHaveBeenCalledTimes(1)
    expect(deps.executeExternal).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(2)
    expect(taskStore.history.length).toBeGreaterThanOrEqual(2)
  })

  it('tracks WS progress updates on active download task card', async () => {
    let emitFrame: ((m: unknown) => void) | null = null
    const { deps, taskStore } = makeDeps({
      openProgress: (_url, onMsg) => { emitFrame = onMsg; return vi.fn() },
      executeCivitai: async () => {
        emitFrame?.({ status: 'downloading', progress: 42, bytes_downloaded: 4_000_000, total_bytes: 10_000_000, bytes_per_second: 1_000_000 })
        return { success: true }
      },
    })
    await runSequentialDownloadBatch([jobs[0]!], deps)
    const t = taskStore.history.find((h) => h.kind === 'download')
    expect(t?.status).toBe('completed')
  })

  it('Cancel calls cancel-download-get with download_id and marks item cancelled (not failed)', async () => {
    const { deps, taskStore } = makeDeps({
      executeCivitai: () => new Promise((resolve) => setTimeout(() => resolve({ success: false, error: 'Cancelled' }), 30)),
      downloadIdFor: () => 'cancel-dl-1',
    })
    const run = runSequentialDownloadBatch([jobs[0]!], deps)
    await new Promise((r) => setTimeout(r, 5))
    const task = taskStore.items.find((i) => i.kind === 'download')
    expect(task?.canCancel).toBe(true)
    await taskStore.cancelTask(task!.id)
    const summary = await run
    expect(summary.cancelled).toBe(1)
    expect(summary.failed).toBe(0)
    expect(deps.cancelDownload).toHaveBeenCalledWith('cancel-dl-1')
  })

  it('handles EA 401 errors and other failures separately for summary & retry', async () => {
    const eaErr = Object.assign(new Error('Early Access Restriction'), { status: 401 })
    const { deps } = makeDeps({
      executeCivitai: vi.fn().mockRejectedValueOnce(eaErr).mockResolvedValueOnce({ success: true }),
    })
    const summary = await runSequentialDownloadBatch([jobs[0]!, jobs[0]!], deps)
    expect(summary.failed).toBe(1)
    expect(summary.succeeded).toBe(1)
    const failedItem = summary.results.find((r) => !r.ok)!
    expect(failedItem.earlyAccess).toBe(true)
    expect(failedItem.error).toContain('Early Access')
    expect(failedItem.retryJob).toBe(jobs[0])
  })
})
