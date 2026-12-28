import { describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  classifyAndParseDownloadUrl,
  isDownloadAllowedVersion,
  parseDownloadBatchUrls,
  selectedExternalFilenamesFor,
  selectedVersionsForItem,
  toggleVersionSelectionIds,
  type WizardVersion,
} from '@/features/download/downloadWizard'
import { buildReviewDownloadJobs, type PlanReviewItem } from '@/features/download/downloadPlan'
import { runSequentialDownloadBatch } from '@/features/download/downloadRunner'
import { useTaskStore } from '@/stores/tasks'

const dest = { useDefaultPath: false, rootPath: '/models/loras', subfolder: 'Flux' }

function makePlanItem(overrides: Partial<PlanReviewItem> = {}): PlanReviewItem {
  return {
    key: 'u1',
    enabled: true,
    title: 'Model',
    parsed: { family: 'civitai', modelId: '42' },
    versions: [],
    selectedVersionId: null,
    selectedExternalFilename: '',
    ...overrides,
  }
}

describe('b1 URL parser gaps: bare HF shorthand and OpenModelDB', () => {
  it('parses bare Hugging Face owner/repo shorthand as external huggingface source', () => {
    const r = classifyAndParseDownloadUrl('  some-owner/my.repo_1  ')
    expect(r).toEqual({
      ok: true,
      value: {
        rawUrl: 'some-owner/my.repo_1',
        family: 'external',
        platform: 'huggingface',
        repo: 'some-owner/my.repo_1',
        revision: '',
      },
    })
  })

  it('rejects malformed bare shorthand and keeps unknown hosts unsupported', () => {
    for (const bad of ['owner/repo with spaces', 'owner//repo', '../repo', '.hidden/repo', 'owner/.', 'owner/repo/extra', 'https://unknown.example/owner/repo']) {
      expect(classifyAndParseDownloadUrl(bad).ok).toBe(false)
    }
  })

  it('dedupes bare owner/repo against canonical HF repo URL in batches', () => {
    const res = parseDownloadBatchUrls('owner/repo\nhttps://huggingface.co/owner/repo')
    expect(res.errors).toEqual([])
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({ family: 'external', platform: 'huggingface', repo: 'owner/repo' })
  })

  it('parses OpenModelDB model URLs with platform openmodeldb (supported by backend download-model-source)', () => {
    for (const url of ['https://openmodeldb.info/models/4x-UltraSharp', 'https://www.openmodeldb.info/models/4x-UltraSharp/?foo=1']) {
      const r = classifyAndParseDownloadUrl(url)
      expect(r).toMatchObject({
        ok: true,
        value: { family: 'external', platform: 'openmodeldb', repo: '4x-UltraSharp', revision: '' },
      })
    }
    expect(classifyAndParseDownloadUrl('https://openmodeldb.info/models/')).toMatchObject({ ok: false })
    expect(classifyAndParseDownloadUrl('https://openmodeldb.info/models/4x-UltraSharp/files')).toMatchObject({ ok: false })
  })
})

describe('b1 On-site only version guards and external multi-job plan', () => {
  const onsite: WizardVersion = { id: 11, name: 'onsite', usageControl: 'DownloadOnSiteOnly', files: [{ id: 1, name: 'o.safetensors', type: 'Model', primary: true }] }
  const onsite2: WizardVersion = { id: 12, name: 'onsite2', usageControl: 'ViewOnly', files: [{ id: 2, name: 'o2.safetensors', type: 'Model', primary: true }] }
  const allowed: WizardVersion = { id: 21, name: 'ok', usageControl: 'Download', files: [{ id: 3, name: 'ok.safetensors', type: 'Model', primary: true }] }
  const unrestricted: WizardVersion = { id: 22, name: 'free', files: [{ id: 4, name: 'f.safetensors', type: 'Model', primary: true }] }

  it('buildReviewDownloadJobs never emits jobs for disallowed versions', () => {
    const direct = makePlanItem({ versions: [onsite, allowed], selectedVersionId: 11, selectedVersionIds: [11] })
    expect(buildReviewDownloadJobs([direct], dest)).toEqual([])

    const mixed = makePlanItem({ versions: [onsite, onsite2, allowed, unrestricted], selectedVersionId: 11, selectedVersionIds: [11, 12, 21, 22] })
    const jobs = buildReviewDownloadJobs([mixed], dest)
    expect(jobs.map((j) => j.body.model_version_id)).toEqual([21, 22])

    const fallback = makePlanItem({ versions: [onsite, allowed], selectedVersionId: null, selectedVersionIds: undefined })
    // Legacy fallback first-version selection must also be blocked for On-site.
    expect(buildReviewDownloadJobs([fallback], dest)).toEqual([])
  })

  it('selectedVersionsForItem returns empty for explicit empty selection and toggle refuses On-site versions', () => {
    expect(selectedVersionsForItem({ versions: [onsite, allowed], selectedVersionIds: [], selectedVersionId: null })).toEqual([])
    expect(toggleVersionSelectionIds([onsite, allowed], [21], onsite)).toEqual([21])
  })

  it('allows an explicit canDownload grant for a Generation-Only version', () => {
    const ownGeneration: WizardVersion = {
      ...onsite,
      id: 13,
      name: 'creator-owned',
      usageControl: 'Generation',
      canDownload: true,
    }
    expect(isDownloadAllowedVersion(ownGeneration)).toBe(true)
    expect(isDownloadAllowedVersion({ ...onsite, usageControl: 'Generation' })).toBe(false)
  })

  it('fans out external selectedExternalFilenames into one sequential source job per file and migrates legacy string', () => {
    const item = makePlanItem({
      parsed: { family: 'external', platform: 'huggingface', repo: 'org/repo', revision: 'main', rawUrl: 'https://huggingface.co/org/repo' },
      selectedExternalFilenames: ['sub/a.safetensors', 'b.safetensors'],
      selectedExternalFilename: 'sub/a.safetensors',
    })
    const jobs = buildReviewDownloadJobs([item], dest)
    expect(jobs).toHaveLength(2)
    expect(jobs.map((j) => j.key)).toEqual(['u1:sub/a.safetensors', 'u1:b.safetensors'])
    expect(jobs.every((j) => j.endpoint === 'source')).toBe(true)
    expect(jobs.map((j) => j.body.filename)).toEqual(['sub/a.safetensors', 'b.safetensors'])
    expect(jobs[1]!.body).toMatchObject({ platform: 'huggingface', repo: 'org/repo', revision: 'main', model_root: '/models/loras', relative_path: 'Flux' })

    expect(selectedExternalFilenamesFor({ selectedExternalFilename: 'legacy.safetensors' })).toEqual(['legacy.safetensors'])
    const legacyJobs = buildReviewDownloadJobs([{ ...item, selectedExternalFilenames: undefined, selectedExternalFilename: 'legacy.safetensors' }], dest)
    expect(legacyJobs).toHaveLength(1)
    expect(legacyJobs[0]!.body.filename).toBe('legacy.safetensors')

    expect(buildReviewDownloadJobs([{ ...item, selectedExternalFilenames: [] }], dest)).toEqual([])
  })

  it('external OpenModelDB jobs carry platform openmodeldb and flat repo id for backend', () => {
    const item = makePlanItem({
      parsed: { family: 'external', platform: 'openmodeldb', repo: '4x-UltraSharp', revision: '', rawUrl: 'https://openmodeldb.info/models/4x-UltraSharp' },
      selectedExternalFilenames: ['4x-UltraSharp.pth', '4x-UltraSharp.safetensors'],
    })
    const jobs = buildReviewDownloadJobs([item], dest)
    expect(jobs).toHaveLength(2)
    expect(jobs.map((j) => j.body)).toEqual([
      expect.objectContaining({ platform: 'openmodeldb', repo: '4x-UltraSharp', filename: '4x-UltraSharp.pth' }),
      expect.objectContaining({ platform: 'openmodeldb', repo: '4x-UltraSharp', filename: '4x-UltraSharp.safetensors' }),
    ])
  })

  it('runner executes multi-file external jobs sequentially with each job filename', async () => {
    setActivePinia(createPinia())
    const item = makePlanItem({
      parsed: { family: 'external', platform: 'huggingface', repo: 'org/repo', rawUrl: 'https://huggingface.co/org/repo' },
      selectedExternalFilenames: ['a.safetensors', 'b.safetensors'],
    })
    const jobs = buildReviewDownloadJobs([item], dest)
    const seen: Array<{ filename: unknown; downloadId: unknown }> = []
    let running = 0
    const executeExternal = vi.fn(async (body: Record<string, unknown>) => {
      running++
      expect(running).toBe(1)
      seen.push({ filename: body.filename, downloadId: body.download_id })
      await new Promise((r) => setTimeout(r, 5))
      running--
      return { success: true }
    })
    const close = vi.fn()
    const summary = await runSequentialDownloadBatch(jobs, {
      taskStore: useTaskStore(),
      executeCivitai: vi.fn(),
      executeExternal,
      cancelDownload: vi.fn(),
      openProgress: () => close,
      wsUrlFor: (id) => `ws://test/${id}`,
      downloadIdFor: (_j, i) => `ext-dl-${i}`,
    })
    expect(summary).toMatchObject({ total: 2, succeeded: 2, failed: 0 })
    expect(seen).toEqual([
      { filename: 'a.safetensors', downloadId: 'ext-dl-0' },
      { filename: 'b.safetensors', downloadId: 'ext-dl-1' },
    ])
    expect(close).toHaveBeenCalledTimes(2)
  })
})
