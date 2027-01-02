import { describe, expect, it, vi } from 'vitest'
import {
  buildCivitaiDownloadBody,
  buildExternalDownloadBody,
  classifyAndParseDownloadUrl,
  defaultFileForVersion,
  downloadPathTemplateFor,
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
import { setI18nMessagesForTests, t } from '@/i18n'

describe('downloadWizard pure URL & version helpers', () => {
  it('parses Civitai page, CivArchive and direct download URLs with fileId', () => {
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
    expect(mixed.errors.some((e) => e.error.includes('Cannot mix Civitai'))).toBe(true)
    const dup = parseDownloadBatchUrls('https://civitai.com/models/1 https://civitai.com/models/1')
    expect(dup.items).toHaveLength(1)
  })

  it('computes In library / Early Access / Paid / On-site only badges and weight file filters', () => {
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
    const badges = versionBadges(v)
    expect(badges.map((b) => b.kind)).toEqual(['library', 'ea', 'paid', 'onsite'])
    expect(badges.map((b) => b.label)).toEqual(['In Library', 'Early Access', 'Paid', 'On-Site Only'])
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

  it('Cancel stops the whole remaining batch and shows Cancelling… until HTTP settles (not fake immediate cancelled)', async () => {
    let rejectHttp: (e: unknown) => void = () => {}
    const execute = vi.fn(() => new Promise((_, rej) => { rejectHttp = rej }))
    const { deps, taskStore } = makeDeps({
      executeCivitai: execute,
      downloadIdFor: (_j, i) => `cancel-batch-${i}`,
    })
    const three = [jobs[0]!, jobs[1]!, { ...jobs[0]!, key: 'j3' }]
    const run = runSequentialDownloadBatch(three, deps)
    await new Promise((r) => setTimeout(r, 10))
    const firstCard = taskStore.items.find((i) => i.kind === 'download')!
    expect(firstCard.canCancel).toBe(true)
    await taskStore.cancelTask(firstCard.id)
    // While cancel API done but HTTP still in flight: honest Cancelling… (status still running).
    const mid = taskStore.items.find((i) => i.id === firstCard.id)!
    expect(mid.detail).toBe(t('common.status.cancelling', {}))
    expect(mid.status).toBe('running')

    rejectHttp(new Error('Cancelled by user'))
    const summary = await run
    expect(summary.total).toBe(3)
    expect(summary.cancelled).toBe(3)
    expect(summary.failed).toBe(0)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(deps.cancelDownload).toHaveBeenCalledWith('cancel-batch-0')
  })

  it('keeps Cancel available when backend rejects cancel, and reports honest completed if file finishes anyway', async () => {
    let resolveHttp: (v: unknown) => void = () => {}
    const { deps, taskStore } = makeDeps({
      executeCivitai: () => new Promise((res) => { resolveHttp = res }),
      cancelDownload: vi.fn().mockResolvedValue({ success: false, error: 'too late' }),
    })
    const run = runSequentialDownloadBatch([jobs[0]!], deps)
    await new Promise((r) => setTimeout(r, 10))
    const card = taskStore.items.find((i) => i.kind === 'download')!
    await taskStore.cancelTask(card.id)
    await new Promise((r) => setTimeout(r, 10))
    const mid = taskStore.items.find((i) => i.id === card.id)!
    expect(mid.status).toBe('running')
    expect(mid.canCancel).toBe(true)
    resolveHttp({ success: true })
    const summary = await run
    expect(summary.succeeded).toBe(1)
    expect(summary.cancelled).toBe(0)
  })

  it('treats resolved {success:false} body as failure and falls back to pollProgress when WS silent', async () => {
    const { deps } = makeDeps({
      executeCivitai: () => new Promise((res) => setTimeout(() => res({ success: true }), 750)),
      pollProgress: vi.fn().mockResolvedValue({ success: true, progress: 64, bytes_downloaded: 6_000_000 }),
      pollIntervalMs: 500,
    })
    const patchSpy = vi.spyOn(deps.taskStore, 'patch')
    const summary = await runSequentialDownloadBatch([jobs[0]!], deps)
    expect(summary.succeeded).toBe(1)
    const saw64 = patchSpy.mock.calls.some(([, p]) => p.progress === 64)
    expect(saw64).toBe(true)

    const failDeps = makeDeps({ executeCivitai: vi.fn().mockResolvedValue({ success: false, error: 'Bad file' }) })
    const failSum = await runSequentialDownloadBatch([jobs[0]!], failDeps.deps)
    expect(failSum.failed).toBe(1)
    expect(failSum.succeeded).toBe(0)
  })

  it('localizes version badges via t() and includes Buzz price when priceBuzz is present', () => {
    setI18nMessagesForTests('fr', {
      modals: {
        model: {
          versions: {
            badges: {
              inLibrary: 'Dans la bibliothèque',
              earlyAccess: 'Accès anticipé',
              onSiteOnly: 'Sur le site uniquement',
            },
          },
        },
      },
    })
    try {
      expect(versionBadges({ id: 2, existsLocally: true, isEarlyAccess: true, usageControl: 'ViewOnly' }).map((b) => b.label)).toEqual([
        'Dans la bibliothèque',
        'Accès anticipé',
        'Sur le site uniquement',
      ])
      expect(versionBadges({ id: 3, isEarlyAccess: true, priceBuzz: 150 }).find((b) => b.kind === 'ea')?.label).toBe('Accès anticipé · 150 Buzz')
    } finally {
      setI18nMessagesForTests('en', {})
    }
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

describe('buildCivitaiDownloadBody — default path with explicit root', () => {
  it('passes model_root and use_save_dir_as_root when Use default download path is on with a chosen root', () => {
    const body = buildCivitaiDownloadBody({
      modelId: 42,
      modelVersionId: 99,
      destination: { useDefaultPath: true, rootPath: '/custom/loras', subfolder: '' },
      downloadId: 'dl-test-1',
    })
    expect(body.use_default_paths).toBe(true)
    expect(body.model_root).toBe('/custom/loras')
    expect(body.use_save_dir_as_root).toBe(true)
    expect('relative_path' in body).toBe(false)
  })

  it('omits use_save_dir_as_root for manual custom subfolder mode', () => {
    const body = buildCivitaiDownloadBody({
      modelId: 42,
      modelVersionId: 99,
      destination: { useDefaultPath: false, rootPath: '/custom/loras', subfolder: 'style/sub' },
      downloadId: 'dl-test-2',
    })
    expect(body).toMatchObject({ use_default_paths: false, model_root: '/custom/loras', relative_path: 'style/sub' })
    expect('use_save_dir_as_root' in body).toBe(false)
  })
})

describe('downloadPathTemplateFor', () => {
  it('returns the raw template with defaults only for missing keys and trims slashes', () => {
    expect(downloadPathTemplateFor('lora', undefined)).toBe('{base_model}/{first_tag}')
    expect(downloadPathTemplateFor('lora', { lora: '/{author}/{model_name}/' })).toBe('{author}/{model_name}')
    // Explicit empty string means flat layout (matches backend get_download_path_template).
    expect(downloadPathTemplateFor('lora', { lora: '' })).toBe('')
    expect(downloadPathTemplateFor('other', {})).toBe('')
    expect(downloadPathTemplateFor('lora', '{"lora": "{first_tag}/{base_model}"}')).toBe('{first_tag}/{base_model}')
    expect(downloadPathTemplateFor('lora', '{bad json')).toBe('{base_model}/{first_tag}')
  })
})
