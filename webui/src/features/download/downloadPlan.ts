import type { DownloadDestinationChoice, VersionFile, WizardVersion } from './downloadWizard'
import {
  buildCivitaiDownloadBody,
  buildExternalDownloadBody,
  defaultPrimaryRemainingFile,
  filterWeightFiles,
  isDownloadAllowedVersion,
  isFileAlreadyInLibrary,
  remainingWeightFiles,
  resolveLinkedFile,
  selectedExternalFilenamesFor,
  selectedVersionsForItem,
} from './downloadWizard'
import type { DownloadJobSpec } from './downloadUiState'
import { buildCivitaiModelUrl, DEFAULT_CIVITAI_PAGE_HOST } from '@/lib/civitaiUrl'

export interface PlanReviewItem {
  key: string
  enabled: boolean
  title: string
  parsed: {
    family: 'civitai' | 'external'
    modelId?: string
    platform?: string
    repo?: string
    revision?: string
    fileId?: string | null
    rawUrl?: string
    source?: 'civarchive'
  }
  versions: WizardVersion[]
  selectedVersionId: number | null
  selectedVersionIds?: number[]
  selectedFile?: VersionFile | null
  selectedFileIds?: Array<string | number>
  /** Per-version chosen file IDs map (used when adjusting a specific version's variants). */
  filesByVersion?: Record<string, Array<string | number>>
  selectedExternalFilename?: string
  selectedExternalFilenames?: string[]
}

/**
 * Resolve files to download for ONE selected version on a ReviewItem.
 * Priority:
 *  1. Explicit per-version selection `filesByVersion[version.id]` (or single-version `selectedFileIds`).
 *  2. Explicit URL linked `fileId`.
 *  3. Single-version explicit `selectedFile`.
 *  4. Multi-version default: primary remaining file.
 */
export function filesForVersionPlan(
  version: WizardVersion,
  item: Pick<PlanReviewItem, 'selectedFile' | 'selectedFileIds' | 'filesByVersion'> & { parsedFileId?: string | null },
): VersionFile[] {
  const weights = filterWeightFiles(version)
  if (!weights.length) return []

  const explicitIds = item.filesByVersion?.[String(version.id)] ?? item.selectedFileIds
  if (Array.isArray(explicitIds)) {
    const set = new Set(explicitIds.map(String))
    return weights.filter((f) => set.has(String(f.id)) && !isFileAlreadyInLibrary(version, f))
  }

  if (item.parsedFileId) {
    const { file } = resolveLinkedFile(version, item.parsedFileId)
    if (file) return [file]
  }
  if (item.selectedFile && weights.some((w) => String(w.id) === String(item.selectedFile!.id))) {
    return [item.selectedFile]
  }
  const primary = defaultPrimaryRemainingFile(version)
  return primary ? [primary] : []
}

/**
 * Fan out enabled ReviewItems into a flat sequential batch of DownloadJobSpecs:
 * - Single version + multiple checked files -> one job per checked file (classic #1058 sequential loop).
 * - Multiple selected versions -> default primary remaining file per version (or per-version filesByVersion override).
 * - Never falls back to downloading a whole default file when the user unchecked all files of a version.
 */
export function buildReviewDownloadJobs(
  items: PlanReviewItem[],
  destination: DownloadDestinationChoice,
  host: string = DEFAULT_CIVITAI_PAGE_HOST,
): DownloadJobSpec[] {
  const jobs: DownloadJobSpec[] = []
  for (const item of items || []) {
    if (!item.enabled) continue
    if (item.parsed.family === 'external') {
      for (const filename of selectedExternalFilenamesFor(item)) {
        jobs.push({
          sourceUrl: item.parsed.rawUrl || '',
          key: `${item.key}:${filename}`,
          label: `${item.parsed.repo || item.title} · ${filename}`,
          endpoint: 'source',
          body: buildExternalDownloadBody({
            platform: item.parsed.platform || 'huggingface',
            repo: item.parsed.repo || '',
            filename,
            revision: item.parsed.revision,
            destination,
            downloadId: '',
          }),
        })
      }
      continue
    }

    const versions = selectedVersionsForItem(item)
    for (const version of versions) {
      if (!isDownloadAllowedVersion(version)) continue
      if (version.existsLocally && Array.isArray(version.downloadedFiles) && remainingWeightFiles(version).length === 0) {
        // Never auto-download a version whose weight files are all already local.
        continue
      }
      const weightCount = filterWeightFiles(version).length
      const files = filesForVersionPlan(version, {
        selectedFile: versions.length === 1 ? item.selectedFile : null,
        selectedFileIds: versions.length === 1 ? item.selectedFileIds : undefined,
        filesByVersion: item.filesByVersion,
        parsedFileId: item.parsed.fileId && versions.length === 1 ? item.parsed.fileId : null,
      })
      if (weightCount > 0 && !files.length) {
        // User unchecked every file for this version — never silently download default.
        continue
      }
      const fileObjs: Array<VersionFile | null> = weightCount > 0 ? files : [null]
      for (const file of fileObjs) {
        const suffix = weightCount > 1 && file?.name ? ` · ${file.name}` : ''
        const pageUrl = buildCivitaiModelUrl(item.parsed.modelId, version.id, host)
        jobs.push({
          sourceUrl: item.parsed.rawUrl || pageUrl || '',
          key: `${item.key}:v${version.id}:f${file?.id ?? 'default'}`,
          label: `${item.title} — ${version.name || String(version.id)}${suffix}`,
          endpoint: 'civitai',
          earlyAccessUrl: pageUrl || undefined,
          body: buildCivitaiDownloadBody({
            modelId: item.parsed.modelId,
            modelVersionId: version.id,
            file,
            destination,
            downloadId: '',
            source: item.parsed.source,
          }),
        })
      }
    }
  }
  return jobs
}
