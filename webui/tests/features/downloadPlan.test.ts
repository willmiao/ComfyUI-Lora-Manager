import { describe, expect, it } from 'vitest'
import { buildReviewDownloadJobs, filesForVersionPlan, type PlanReviewItem } from '@/features/download/downloadPlan'
import type { VersionFile, WizardVersion } from '@/features/download/downloadWizard'

const f = (id: number, name: string, type = 'Model', primary = false): VersionFile => ({ id, name, type, primary, sizeKB: 1024 })
const dest = { useDefaultPath: false, rootPath: '/models/loras', subfolder: 'Flux' }

const item = (overrides: Partial<PlanReviewItem> = {}): PlanReviewItem => ({
  key: 'u1',
  enabled: true,
  title: 'My Model',
  parsed: { family: 'civitai', modelId: '42' },
  versions: [
    { id: 101, name: 'v1', files: [f(1, 'a.safetensors', 'Model', true), f(2, 'b.safetensors', 'Model'), f(3, 'u.safetensors', 'UNet')] } as WizardVersion,
    { id: 102, name: 'v2', files: [f(4, 'c.safetensors', 'Model', true), f(5, 'd.safetensors', 'Model')] } as WizardVersion,
  ],
  selectedVersionId: 101,
  selectedFileIds: [1],
  selectedExternalFilename: '',
  ...overrides,
})

describe('downloadPlan fan-out jobs', () => {
  it('single version with 2 checked files produces 2 jobs in version file order with file names in label and exact file_params', () => {
    const it1 = item({ selectedFileIds: [2, 1] })
    const jobs = buildReviewDownloadJobs([it1], dest)
    expect(jobs).toHaveLength(2)
    expect(jobs.map((j) => (j.body.file_params as { id: number }).id)).toEqual([1, 2])
    expect(jobs[0]!.label).toContain('a.safetensors')
    expect(jobs[1]!.label).toContain('b.safetensors')
    expect(jobs[0]!.body).toMatchObject({ model_id: 42, model_version_id: 101, model_root: '/models/loras', relative_path: 'Flux' })
  })

  it('multi-version selection fans out default primary remaining file per version into one shared destination batch', () => {
    const it1 = item({ selectedVersionIds: [101, 102] })
    const jobs = buildReviewDownloadJobs([it1], dest)
    expect(jobs).toHaveLength(2)
    expect(jobs.map((j) => j.body.model_version_id)).toEqual([101, 102])
    expect(jobs.map((j) => (j.body.file_params as { id: number }).id)).toEqual([1, 4])
    expect(jobs[1]!.label).toContain('v2')
    expect(jobs[1]!.earlyAccessUrl).toContain('modelVersionId=102')
  })

  it('builds CivitAI page and early-access links on the configured host', () => {
    const jobs = buildReviewDownloadJobs([item({ selectedVersionId: 101, selectedFileIds: [1] })], dest, 'civitai.red')
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.sourceUrl).toBe('https://civitai.red/models/42?modelVersionId=101')
    expect(jobs[0]!.earlyAccessUrl).toBe('https://civitai.red/models/42?modelVersionId=101')
  })

  it('never falls back to default file when user explicitly unchecked all files of a version', () => {
    const it1 = item({ filesByVersion: { '101': [] } })
    expect(filesForVersionPlan(it1.versions[0]!, { filesByVersion: { '101': [] } })).toEqual([])
    expect(buildReviewDownloadJobs([it1], dest)).toEqual([])
  })

  it('per-version filesByVersion override expands multiple files for selected versions', () => {
    const it1 = item({ selectedVersionIds: [101, 102], filesByVersion: { '101': [1, 2], '102': [4] } })
    const jobs = buildReviewDownloadJobs([it1], dest)
    expect(jobs.map((j) => (j.body.file_params as { id: number }).id)).toEqual([1, 2, 4])
    expect(new Set(jobs.map((j) => j.key)).size).toBe(3)
  })

  it('respects disabled items and builds external source jobs', () => {
    expect(buildReviewDownloadJobs([item({ enabled: false })], dest)).toEqual([])
    const ext = item({
      parsed: { family: 'external', platform: 'huggingface', repo: 'org/repo', revision: 'main' },
      selectedExternalFilename: 'weights.safetensors',
    })
    const jobs = buildReviewDownloadJobs([ext], dest)
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.endpoint).toBe('source')
    expect(jobs[0]!.body.filename).toBe('weights.safetensors')
  })
})

describe('downloadPlan local-version safety guard', () => {
  it('skips fully in-library single versions while expanding partial multi versions only with remaining files', () => {
    const localSingle = {
      id: 201, name: 'local1', existsLocally: true,
      files: [f(11, 'have.safetensors', 'Model', true)],
      downloadedFiles: [{ fileId: 11 }],
    } as WizardVersion
    const partialMulti = {
      id: 202, name: 'partial', existsLocally: true,
      files: [f(21, 'haveA.safetensors', 'Model', true), f(22, 'needB.safetensors', 'Model')],
      downloadedFiles: [{ fileId: 21 }],
    } as WizardVersion
    const itLocal = item({ versions: [localSingle], selectedVersionIds: [201], selectedVersionId: 201, selectedFileIds: [11] })
    expect(buildReviewDownloadJobs([itLocal], dest)).toEqual([])

    const itPartial = item({ versions: [partialMulti], selectedVersionIds: [202], selectedVersionId: 202, selectedFileIds: [21] })
    const jobs = buildReviewDownloadJobs([itPartial], dest)
    expect(jobs).toEqual([])
    const itPartialDefault = item({ versions: [partialMulti], selectedVersionIds: [202], selectedVersionId: 202, selectedFileIds: undefined })
    expect(buildReviewDownloadJobs([itPartialDefault], dest)).toHaveLength(1)
    expect((buildReviewDownloadJobs([itPartialDefault], dest)[0]!.body.file_params as { id: number }).id).toBe(22)
  })
})
