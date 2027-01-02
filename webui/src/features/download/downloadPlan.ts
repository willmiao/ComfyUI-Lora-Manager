import type { DownloadDestinationChoice, VersionFile, WizardVersion } from './downloadWizard'
import {
  buildCivitaiDownloadBody,
  buildExternalDownloadBody,
  defaultPrimaryRemainingFile,
  downloadedFileIdsForVersion,
  filterWeightFiles,
  isDownloadAllowedVersion,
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
    const downloadedIds = downloadedFileIdsForVersion(version)
    return weights.filter((f) => set.has(String(f.id)) && !downloadedIds.has(String(f.id)))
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
 * Lightweight job count for ONE enabled ReviewItem without constructing job bodies, labels or URLs.
 * Used by Review reactivity (Next disabled state, footer summary) to avoid running buildReviewDownloadJobs repeatedly.
 */
export function countReviewItemJobs(item: PlanReviewItem): number {
  if (!item.enabled) return 0
  if (item.parsed.family === 'external') return selectedExternalFilenamesFor(item).length

  const versions = selectedVersionsForItem(item)
  let count = 0
  for (const version of versions) {
    if (!isDownloadAllowedVersion(version)) continue
    if (version.existsLocally && Array.isArray(version.downloadedFiles) && remainingWeightFiles(version).length === 0) continue
    const weightCount = filterWeightFiles(version).length
    if (weightCount > 0) {
      count += versionFilesForPlan(version, versions.length, item).length
    } else {
      count += 1
    }
  }
  return count
}

/** True when an active multi/single version selection explicitly unchecked every weight file of a version. */
export function hasEmptySelectedVersionFiles(
  item: Pick<PlanReviewItem, 'versions' | 'selectedVersionIds' | 'selectedVersionId' | 'filesByVersion'>,
): boolean {
  return selectedVersionsForItem(item).some((version) => {
    const weightCount = filterWeightFiles(version).length
    if (!weightCount) return false
    const explicit = item.filesByVersion?.[String(version.id)]
    if (!Array.isArray(explicit) || explicit.length > 0) return false
    return remainingWeightFiles(version).length > 0
  })
}

function versionFilesForPlan(version: WizardVersion, versionCount: number, item: PlanReviewItem): VersionFile[] {
  return filesForVersionPlan(version, {
    selectedFile: versionCount === 1 ? item.selectedFile : null,
    selectedFileIds: versionCount === 1 ? item.selectedFileIds : undefined,
    filesByVersion: item.filesByVersion,
    parsedFileId: item.parsed.fileId && versionCount === 1 ? item.parsed.fileId : null,
  })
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
      const files = versionFilesForPlan(version, versions.length, item)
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
