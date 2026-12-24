<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Check, Image as ImageIcon, Pencil, X } from '@lucide/vue'
import {
  createModelFolder,
  fetchCivitaiVersionById,
  fetchCivitaiVersionsWithSource,
  fetchDownloadRouting,
  fetchLoraRoots,
  fetchModelSourceFiles,
  fetchUnifiedFolderNodes,
  resolveFolderOnDisk,
  type DownloadRoutingDecision,
} from '@/api/lora'
import type { FolderNode } from '@/api/types'
import FolderTree from '@/components/FolderTree.vue'
import {
  activeRoutingGroupForSelection,
  defaultFileForVersion,
  defaultPrimaryRemainingFile,
  defaultSelectedFileIdsForVersion,
  fileRoutingGroup,
  filterWeightFiles,
  insertPastedUrls,
  isDownloadAllowedVersion,
  isFileAlreadyInLibrary,
  isFileCheckboxDisabled,
  isVersionSelectableForBatch,
  needsFileStepForVersion,
  parseDownloadBatchUrls,
  remainingWeightFiles,
  resolveLinkedFile,
  sanitizeRelativeSubfolder,
  selectedExternalFilenamesFor,
  selectedVersionsForItem,
  toggleFileSelectionIds,
  toggleVersionSelectionIds,
  versionBadges,
  type ParsedDownloadUrl,
  type VersionFile,
  type WizardVersion,
} from '@/features/download/downloadWizard'
import { buildReviewDownloadJobs, filesForVersionPlan } from '@/features/download/downloadPlan'
import { batchSummaryState, downloadWizardState, type DownloadJobSpec } from '@/features/download/downloadUiState'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { readStorage, writeStorage } from '@/runtime/theme'
import { formatFileSize } from '@/lib/format'
import { useToastStore } from '@/stores/toasts'
import { t } from '@/i18n'


type StepKey = 'urls' | 'review' | 'files' | 'destination'

interface ReviewItem {
  key: string
  parsed: ParsedDownloadUrl
  enabled: boolean
  loading: boolean
  error: string
  title: string
  versions: WizardVersion[]
  selectedVersionId: number | null
  selectedVersionIds: number[]
  selectedFile: VersionFile | null
  selectedFileIds: Array<string | number>
  filesByVersion: Record<string, Array<string | number>>
  externalFiles: Array<{ filename: string; size?: number | null }>
  selectedExternalFilename: string
  selectedExternalFilenames: string[]
  skipFileStep?: boolean
}

const LS_USE_DEFAULT_PATH = 'use_default_path_loras'

const toast = useToastStore()
const urlText = ref('')
const urlErrors = ref<Array<{ line: string; error: string }>>([])
const destination = reactive({ useDefaultPath: false, rootPath: '', subfolder: '' })
const roots = ref<string[]>([])
const rootTouched = ref(false)
const routing = ref<DownloadRoutingDecision | null>(null)
const destinationLoading = ref(false)
let destEpoch = 0
let folderResolveSeq = 0
const folderTree = ref<FolderNode[]>([])
const newFolderName = ref('')
const newFolderOpen = ref(false)
const createFolderBusy = ref(false)
const createFolderError = ref('')
const expandedVersions = ref<Record<string, boolean>>({})
const visitedSteps = ref<Set<StepKey>>(new Set(['urls']))
const step = ref<StepKey>('urls')
const reviewItems = ref<ReviewItem[]>([])

let loadGeneration = 0
let wizardNavEpoch = 0

const stepLabels = computed(() => [
  { key: 'urls' as StepKey, testId: 'dl-step-url', label: t('webui.download.wizard.stepUrl', {}, 'URL') },
  { key: 'review' as StepKey, testId: 'dl-step-review', label: t('webui.download.wizard.stepReviewVersion', {}, 'Review & Version') },
  { key: 'files' as StepKey, testId: 'dl-step-files', label: t('webui.download.wizard.stepFiles', {}, 'Files') },
  { key: 'destination' as StepKey, testId: 'dl-step-destination', label: t('webui.download.wizard.stepDestination', {}, 'Destination') },
])

const visibleSteps = computed(() =>
  stepLabels.value.filter((s) => s.key !== 'files' || showFileStep.value || step.value === 'files'),
)

function isVersionChosen(item: ReviewItem, v: WizardVersion): boolean {
  const ids = item.selectedVersionIds.length ? item.selectedVersionIds : (item.selectedVersionId !== null ? [item.selectedVersionId] : [])
  return ids.some((id) => Number(id) === Number(v.id))
}

function wizardBadgeClass(kind: string): string {
  switch (kind) {
    case 'library': return 'lm-badge lm-badge-library'
    case 'ea': return 'lm-badge lm-badge-ea'
    case 'paid': return 'lm-badge lm-badge-paid'
    default: return 'lm-badge lm-badge-muted'
  }
}

function modelNameFromUrl(rawUrl: string, fallbackId?: string): string {
  try {
    const u = new URL(rawUrl)
    const segs = u.pathname.split('/').filter(Boolean)
    const idx = segs.findIndex((s) => s.toLowerCase() === 'models')
    const slug = idx >= 0 && segs[idx + 1] && Number.isNaN(Number(segs[idx + 1])) ? segs[idx + 1]! : ''
    if (slug) return slug.replace(/[-_]+/g, ' ')
  } catch {
    // fall through
  }
  return fallbackId ? `Model ${fallbackId}` : t('settings.aiProvider.model', {}, 'Model')
}

function resolveModelTitle(item: ReviewItem, v: WizardVersion | undefined | null): string {
  const modelObj = v?.model as { name?: unknown } | undefined
  if (reviewItems.value.length === 1 && downloadWizardState.initialModelName) return downloadWizardState.initialModelName
  if (typeof modelObj?.name === 'string' && modelObj.name) return modelObj.name
  return modelNameFromUrl(item.parsed.rawUrl, item.parsed.modelId || (v ? String(v.id) : undefined))
}

function versionSizeLabel(version: WizardVersion): string {
  const modelSize = version['modelSizeKB']
  const primary = defaultFileForVersion(version)
  const sizeKB = (typeof modelSize === 'number' && modelSize > 0 ? modelSize : 0) || primary?.sizeKB || 0
  return sizeKB > 0 ? formatFileSize(sizeKB * 1024) : ''
}

function selectedVersionsOf(item: ReviewItem): WizardVersion[] {
  return selectedVersionsForItem({
    versions: item.versions,
    selectedVersionIds: item.selectedVersionIds,
    selectedVersionId: item.selectedVersionId,
  })
}

function selectedVersionFor(item: ReviewItem): WizardVersion | null {
  return selectedVersionsOf(item)[0] || null
}

function selectSingleVersion(item: ReviewItem, version: WizardVersion): void {
  if (!isDownloadAllowedVersion(version)) {
    toast.warning(t('webui.detail.versions.onsiteOnly', {}, 'Generation on Civitai only'))
    return
  }
  const prevIds = item.selectedVersionIds.length ? item.selectedVersionIds : (item.selectedVersionId !== null ? [item.selectedVersionId] : [])
  const sameSingle = prevIds.length === 1 && Number(prevIds[0]) === Number(version.id)
  item.selectedVersionId = version.id
  item.selectedVersionIds = [Number(version.id)]
  // Clicking the already-selected version must NOT wipe chosen file variants (but reseed when empty).
  if (!sameSingle || currentItemFileIds(item).length === 0) {
    item.selectedFileIds = defaultSelectedFileIdsForVersion(version)
    item.selectedFile = defaultPrimaryRemainingFile(version)
    item.filesByVersion = { ...item.filesByVersion, [String(version.id)]: [...item.selectedFileIds] }
  }
  if (item.error.startsWith('Linked file') || item.error.startsWith('File ')) item.error = ''
  item.parsed.fileId = null
}

function toggleVersionMulti(item: ReviewItem, version: WizardVersion): void {
  if (!isDownloadAllowedVersion(version)) {
    toast.warning(t('webui.detail.versions.onsiteOnly', {}, 'Generation on Civitai only'))
    return
  }
  const current = item.selectedVersionIds.length ? item.selectedVersionIds : (item.selectedVersionId !== null ? [Number(item.selectedVersionId)] : [])
  const next = toggleVersionSelectionIds(item.versions, current, version)
  item.selectedVersionIds = next.map(Number)
  item.selectedVersionId = item.selectedVersionIds[0] ?? version.id
  if (item.selectedVersionIds.length === 1) {
    const only = selectedVersionFor(item)
    if (only) {
      item.selectedFileIds = defaultSelectedFileIdsForVersion(only)
      item.selectedFile = defaultPrimaryRemainingFile(only)
    }
  }
  item.parsed.fileId = null
  if (item.error.startsWith('Linked file') || item.error.startsWith('File ')) item.error = ''
}

function isAllAvailableVersionsChosen(item: ReviewItem): boolean {
  const available = item.versions.filter(isVersionSelectableForBatch).map((v) => Number(v.id))
  return available.length > 1 && available.every((id) => item.selectedVersionIds.map(Number).includes(id))
}

function toggleAllVersionsForItem(item: ReviewItem): void {
  const available = item.versions.filter(isVersionSelectableForBatch).map((v) => Number(v.id))
  if (!available.length) return
  const target = isAllAvailableVersionsChosen(item) ? available.slice(0, 1) : available
  item.selectedVersionIds = target
  item.selectedVersionId = target[0] ?? null
  item.parsed.fileId = null
}

function selectedVersionSummaryLabel(item: ReviewItem): string {
  const vs = selectedVersionsOf(item)
  if (!vs.length) return ''
  if (vs.length === 1) return `${vs[0]!.name || vs[0]!.id}${vs[0]!.baseModel ? ' · ' + vs[0]!.baseModel : ''}`
  return `${vs.length} ${t('webui.download.wizard.versionsSelected', {}, 'versions selected')}: ${vs.map((v) => v.name || v.id).join(', ')}`
}

function isVersionsExpanded(item: ReviewItem): boolean {
  return expandedVersions.value[item.key] ?? reviewItems.value.length <= 1
}

function toggleVersionsExpanded(item: ReviewItem): void {
  expandedVersions.value = { ...expandedVersions.value, [item.key]: !isVersionsExpanded(item) }
}

function toggleItemEnabled(item: ReviewItem, event: Event): void {
  item.enabled = (event.target as HTMLInputElement).checked
}

/** Plan count consistency: items whose selected plan yields 0 jobs are NOT active for download. */
function itemPlanJobs(item: ReviewItem): DownloadJobSpec[] {
  return buildReviewDownloadJobs(
    [{
      key: item.key,
      enabled: true,
      title: item.title,
      parsed: item.parsed,
      versions: item.versions,
      selectedVersionId: item.selectedVersionId,
      selectedVersionIds: item.selectedVersionIds,
      selectedFile: item.selectedFile,
      selectedFileIds: item.selectedFileIds,
      filesByVersion: item.filesByVersion,
      selectedExternalFilename: item.selectedExternalFilename,
      selectedExternalFilenames: item.selectedExternalFilenames,
    }],
    { useDefaultPath: true, rootPath: '', subfolder: '' },
  )
}

const readyReviewItems = computed(() =>
  reviewItems.value.filter((it) => it.enabled && !it.loading && !it.error),
)

const activeSelectedItems = computed(() =>
  readyReviewItems.value.filter((it) => itemPlanJobs(it).length > 0),
)

function itemNeedsFileStep(item: ReviewItem): boolean {
  if (item.skipFileStep) return false
  if (item.parsed.family === 'external') return item.externalFiles.length > 0
  const vs = selectedVersionsOf(item)
  if (vs.length !== 1 || !vs[0]) return false
  return needsFileStepForVersion(vs[0], item.parsed.fileId)
}

// Derive file-step items from ready items (not job-producing items) so unchecking the last file keeps the step and cards visible.
const showFileStep = computed(() => readyReviewItems.value.some((item) => itemNeedsFileStep(item)))
const fileStepItems = computed(() => readyReviewItems.value.filter((item) => itemNeedsFileStep(item)))

const reviewNextDisabled = computed(
  () =>
    reviewItems.value.some((i) => i.enabled && i.loading) ||
    readyReviewItems.value.length === 0 ||
    readyReviewItems.value.some((it) => itemPlanJobs(it).length === 0 && !itemNeedsFileStep(it)),
)

const fileStepIncomplete = computed(() =>
  fileStepItems.value.length === 0 ||
  fileStepItems.value.some((it) => isItemFileSelectionEmpty(it)),
)

function isItemFileSelectionEmpty(item: ReviewItem): boolean {
  if (item.parsed.family === 'external') return selectedExternalFilenamesFor(item).length === 0
  return currentItemFileIds(item).length === 0
}

const availableRoots = computed<string[]>(() => {
  const list = [...roots.value]
  if (routing.value?.resolved_root && !list.includes(routing.value.resolved_root)) {
    list.unshift(routing.value.resolved_root)
  }
  if (destination.rootPath && !list.includes(destination.rootPath)) {
    list.push(destination.rootPath)
  }
  return list
})

const subfolderClean = computed(() => sanitizeRelativeSubfolder(destination.subfolder))

const cleanTargetPath = computed(() => {
  if (destination.useDefaultPath) return routing.value?.resolved_root || ''
  return `${destination.rootPath}${subfolderClean.value ? '/' + subfolderClean.value : ''}`
})

const defaultPathSubLabel = computed(
  () => routing.value?.resolved_root || destination.rootPath || roots.value[0] || '',
)

function jobFileName(job: DownloadJobSpec): string {
  const fp = job.body?.file_params as { id?: unknown; name?: unknown } | undefined
  if (typeof fp?.name === 'string' && fp.name) return fp.name
  if (typeof job.body?.filename === 'string' && job.body.filename) return job.body.filename
  if (fp?.id !== undefined && fp?.id !== null) {
    for (const item of reviewItems.value) {
      for (const v of item.versions) {
        const match = (v.files || []).find((f) => String(f.id) === String(fp.id) && f.name)
        if (match?.name) return match.name
      }
    }
  }
  return ''
}

function jobTargetPreview(job?: DownloadJobSpec): string {
  const dir = destination.useDefaultPath
    ? routing.value?.resolved_root || destination.rootPath || ''
    : cleanTargetPath.value
  const fileName = job ? jobFileName(job) : ''
  const cleanDir = dir.replace(/\/+$/, '')
  if (fileName) return cleanDir ? `${cleanDir}/${fileName}` : fileName
  return cleanDir || t('webui.download.wizard.defaultPathLabel', {}, 'Default download path')
}

const destinationPathForBody = computed(() => ({
  useDefaultPath: destination.useDefaultPath,
  rootPath: destination.rootPath,
  subfolder: destination.subfolder,
}))

const finalJobs = computed<DownloadJobSpec[]>(() =>
  buildReviewDownloadJobs(
    activeSelectedItems.value.map((item) => ({
      key: item.key,
      enabled: item.enabled,
      title: item.title,
      parsed: item.parsed,
      versions: item.versions,
      selectedVersionId: item.selectedVersionId,
      selectedVersionIds: item.selectedVersionIds,
      selectedFile: item.selectedFile,
      selectedFileIds: item.selectedFileIds,
      filesByVersion: item.filesByVersion,
      selectedExternalFilename: item.selectedExternalFilename,
      selectedExternalFilenames: item.selectedExternalFilenames,
    })),
    destinationPathForBody.value,
  ),
)

const nextDisabled = computed(() => {
  if (step.value === 'review') return reviewNextDisabled.value
  if (step.value === 'files') return reviewNextDisabled.value || fileStepIncomplete.value
  if (step.value === 'destination') {
    return (!destination.useDefaultPath && !destination.rootPath) || destinationLoading.value || !finalJobs.value.length
  }
  return false
})

const nextLabel = computed(() => {
  if (step.value === 'review' && nextDisabled.value) {
    const enabledItems = reviewItems.value.filter((i) => i.enabled && !i.loading)
    if (enabledItems.some((i) => i.versions.some((v) => v.existsLocally))) {
      return t('modals.download.alreadyInLibrary', {}, 'Already in library')
    }
    return t('webui.download.wizard.nothingToDownload', {}, 'Nothing to download')
  }
  return step.value === 'destination'
    ? startButtonLabel.value
    : t('common.actions.next', {}, 'Next')
})

const startButtonLabel = computed(() => {
  const n = finalJobs.value.length
  return n === 1
    ? t('webui.download.wizard.downloadOneFile', {}, 'Download 1 file')
    : t('webui.download.wizard.downloadNFiles', { count: n }, `Download ${n} files`)
})

const totalSelectedBytes = computed(() => {
  let bytes = 0
  for (const item of activeSelectedItems.value) {
    if (item.parsed.family === 'external') {
      for (const name of selectedExternalFilenamesFor(item)) {
        const size = item.externalFiles.find((f) => f.filename === name)?.size
        if (typeof size === 'number' && Number.isFinite(size) && size > 0) bytes += size
      }
      continue
    }
    const vs = selectedVersionsOf(item)
    for (const v of vs) {
      const files = filesForVersionPlan(v, {
        selectedFile: vs.length === 1 ? item.selectedFile : null,
        selectedFileIds: vs.length === 1 ? item.selectedFileIds : undefined,
        filesByVersion: item.filesByVersion,
        parsedFileId: item.parsed.fileId && vs.length === 1 ? item.parsed.fileId : null,
      })
      for (const f of files) {
        if (typeof f.sizeKB === 'number' && Number.isFinite(f.sizeKB) && f.sizeKB > 0) bytes += f.sizeKB * 1024
      }
    }
  }
  return bytes
})

const footerSummaryText = computed(() => {
  const n = finalJobs.value.length
  const countText = n === 1
    ? t('webui.download.wizard.fileCountOne', {}, '1 file')
    : t('webui.download.wizard.fileCountMany', { count: n }, `${n} files`)
  const sizeText = totalSelectedBytes.value > 0 ? ` · ${formatFileSize(totalSelectedBytes.value)}` : ''
  return `${countText}${sizeText} · ${t('webui.download.wizard.sequentialDownload', {}, 'sequential download')}`
})

const destinationSummaryTitle = computed(() => {
  const items = activeSelectedItems.value
  const first = items[0]
  if (!first) return ''
  const ver = selectedVersionSummaryLabel(first)
  const head = ver ? `${first.title} · ${ver}` : first.title
  return items.length > 1
    ? `${head} · ${t('webui.download.wizard.selectedItemsCount', { count: items.length }, `${items.length} items`)}`
    : head
})

const destinationThumbUrl = computed(() => {
  for (const item of activeSelectedItems.value) {
    const v = selectedVersionFor(item) as (WizardVersion & { images?: Array<{ url?: unknown }>; imageUrl?: unknown }) | null
    const fromImages = v?.images?.[0]?.url
    if (typeof fromImages === 'string' && fromImages) return fromImages
    if (typeof v?.imageUrl === 'string' && v.imageUrl) return v.imageUrl
  }
  return ''
})

const weightFilesMetaText = computed(() => {
  const n = finalJobs.value.length
  const base = n === 1
    ? t('webui.download.wizard.weightFileOne', {}, '1 file selected')
    : t('webui.download.wizard.weightFilesMany', { count: n }, `${n} files selected`)
  return totalSelectedBytes.value > 0 ? `${base} · ${formatFileSize(totalSelectedBytes.value)}` : base
})

function pathSegments(path: string): string[] {
  return path.split('/')
}

const currentStepIndex = computed(() => visibleSteps.value.findIndex((s) => s.key === step.value))

const backDisabled = computed(() => step.value === 'urls')

function modelTypeForVersion(v: WizardVersion | null | undefined): string {
  const tVal = String(v?.type || (v?.model as { type?: string } | undefined)?.type || '').toLowerCase()
  if (tVal.includes('checkpoint')) return 'checkpoint'
  if (tVal.includes('unet') || tVal.includes('diffusion')) return 'unet'
  if (tVal.includes('other')) return 'other'
  return 'lora'
}

async function loadReviewItems(): Promise<void> {
  const generation = ++loadGeneration
  await Promise.all(
    reviewItems.value.map(async (item) => {
      try {
        if (item.parsed.family === 'external') {
          item.externalFiles = await fetchModelSourceFiles(
            item.parsed.platform || 'huggingface',
            item.parsed.repo || '',
            item.parsed.revision || '',
          )
          const seedFilename =
            (item.parsed.preselectFilename && item.externalFiles.some((f) => f.filename === item.parsed.preselectFilename)
              ? item.parsed.preselectFilename
              : item.externalFiles[0]?.filename) || ''
          item.selectedExternalFilenames = seedFilename ? [seedFilename] : []
          item.selectedExternalFilename = seedFilename
          item.title = item.parsed.repo || item.parsed.rawUrl
          return
        }
        if (item.parsed.modelId) {
          const raw = await fetchCivitaiVersionsWithSource(item.parsed.modelId, item.parsed.source)
          item.versions = raw as unknown as WizardVersion[]
          const explicitMatch = item.parsed.modelVersionId
            ? item.versions.find((v) => String(v.id) === String(item.parsed.modelVersionId))
            : undefined
          const explicit = explicitMatch && isDownloadAllowedVersion(explicitMatch) ? explicitMatch : undefined
          if (explicitMatch && !explicit) {
            // Explicit URL points to an On-site only version: do not auto-select it (or a fallback); let user pick another.
            item.selectedVersionId = null
            item.selectedVersionIds = []
            item.selectedFile = null
            item.selectedFileIds = []
            item.parsed.fileId = null
            item.title = resolveModelTitle(item, explicitMatch)
            toast.warning(t('webui.download.wizard.onSiteUrlNotSelected', {}, 'That version is On-site only and cannot be downloaded. Choose another version.'))
            return
          }
          const chosen = explicit || item.versions.find((v) => isVersionSelectableForBatch(v)) || item.versions.find((v) => isDownloadAllowedVersion(v))
          if (chosen) {
            item.selectedVersionId = Number(chosen.id)
            item.selectedVersionIds = [Number(chosen.id)]
            const linked = resolveLinkedFile(chosen, item.parsed.fileId)
            item.selectedFile = linked.file || defaultPrimaryRemainingFile(chosen)
            item.selectedFileIds = linked.file && !isFileAlreadyInLibrary(chosen, linked.file)
              ? [linked.file.id as string | number]
              : defaultSelectedFileIdsForVersion(chosen)
            if (linked.error) item.error = linked.error
          }
          item.title = resolveModelTitle(item, chosen || explicitMatch || item.versions[0])
        } else if (item.parsed.modelVersionId) {
          const raw = await fetchCivitaiVersionById(item.parsed.modelVersionId)
          item.parsed.modelId = raw.modelId != null ? String(raw.modelId) : undefined
          const rawVersion = raw as unknown as WizardVersion
          let versions: WizardVersion[] = [rawVersion]
          // Enrich direct /api/download/models/<vid> links with full model version list (downloadedFiles, modelTags, existsLocally).
          if (item.parsed.modelId) {
            try {
              const list = (await fetchCivitaiVersionsWithSource(item.parsed.modelId, item.parsed.source)) as unknown as WizardVersion[]
              if (Array.isArray(list) && list.length) {
                versions = [rawVersion, ...list.filter((v) => Number(v.id) !== Number(rawVersion.id))]
              }
            } catch {
              // Enrichment optional — direct version payload still works.
            }
          }
          item.versions = versions
          const version = versions.find((v) => Number(v.id) === Number(rawVersion.id)) || versions[0]!
          item.title = resolveModelTitle(item, version)
          if (!isDownloadAllowedVersion(version)) {
            item.selectedVersionId = null
            item.selectedVersionIds = []
            item.selectedFile = null
            item.selectedFileIds = []
            item.parsed.fileId = null
            toast.warning(t('webui.download.wizard.onSiteUrlNotSelected', {}, 'That version is On-site only and cannot be downloaded. Choose another version.'))
            return
          }
          item.selectedVersionId = Number(version.id)
          item.selectedVersionIds = [Number(version.id)]
          const linked = resolveLinkedFile(version, item.parsed.fileId)
          item.selectedFile = linked.file || defaultPrimaryRemainingFile(version)
          item.selectedFileIds = linked.file && !isFileAlreadyInLibrary(version, linked.file)
            ? [linked.file.id as string | number]
            : defaultSelectedFileIdsForVersion(version)
          if (linked.error) item.error = linked.error
        }
      } catch (e) {
        item.error = (e as Error)?.message || t('webui.download.wizard.loadModelError', {}, 'Failed to load model info')
      } finally {
        if (generation === loadGeneration) item.loading = false
      }
    }),
  )
}

function markVisited(s: StepKey): void {
  if (!visitedSteps.value.has(s)) visitedSteps.value = new Set([...visitedSteps.value, s])
}

function handleUrlsNext(): void {
  const { items, errors } = parseDownloadBatchUrls(urlText.value)
  if (!items.length) {
    urlErrors.value = errors.length
      ? errors
      : [{ line: urlText.value.trim(), error: t('webui.download.wizard.enterUrlError', {}, 'Enter at least one download URL') }]
    return
  }
  // Classic partial-batch rule: syntax-invalid lines show as warnings while valid URLs proceed.
  urlErrors.value = errors
  reviewItems.value = items.map((parsed) => ({
    key: parsed.rawUrl,
    parsed: { ...parsed },
    enabled: true,
    loading: true,
    error: '',
    title: modelNameFromUrl(parsed.rawUrl, (parsed.modelId || parsed.modelVersionId) ?? undefined),
    versions: [],
    selectedVersionId: null,
    selectedVersionIds: [],
    selectedFile: null,
    selectedFileIds: [],
    filesByVersion: {},
    externalFiles: [],
    selectedExternalFilename: '',
    selectedExternalFilenames: [],
    skipFileStep: Boolean(downloadWizardState.skipFileStep),
  }))
  step.value = 'review'
  markVisited('review')
  const navEpoch = wizardNavEpoch
  const pendingAdvance = downloadWizardState.autoAdvance
  void loadReviewItems().then(() => {
    if (navEpoch !== wizardNavEpoch || !downloadWizardState.open || step.value !== 'review') return
    if (pendingAdvance === 'review') {
      downloadWizardState.autoAdvance = ''
      return
    }
    if (pendingAdvance === 'destination') {
      downloadWizardState.autoAdvance = ''
      step.value = 'destination'
      markVisited('destination')
      void prepareDestination()
      return
    }
    if (pendingAdvance !== 'files') return
    downloadWizardState.autoAdvance = ''
    if (!activeSelectedItems.value.length) return
    if (showFileStep.value) {
      step.value = 'files'
      markVisited('files')
    } else {
      step.value = 'destination'
      markVisited('destination')
      void prepareDestination()
    }
  })
}

async function prepareDestination(): Promise<void> {
  const firstCivitai = activeSelectedItems.value.find((it) => it.parsed.family === 'civitai')
  const myEpoch = ++destEpoch
  destinationLoading.value = true
  let payload: Parameters<typeof fetchDownloadRouting>[0]
  if (firstCivitai) {
    const v = selectedVersionFor(firstCivitai)
    const plannedIds = currentItemFileIds(firstCivitai).map(String)
    const plannedTypes = v
      ? filterWeightFiles(v).filter((f) => plannedIds.includes(String(f.id))).map((f) => f.type || 'Model')
      : []
    payload = {
      model_type: modelTypeForVersion(v),
      base_model: v?.baseModel || '',
      file_types: plannedTypes.length ? plannedTypes : (v ? filterWeightFiles(v).map((f) => f.type || 'Model') : ['Model']),
      tags: v && Array.isArray(v.modelTags) ? v.modelTags : [],
      selected_file_type: plannedTypes[0] || null,
    }
  } else {
    payload = { model_type: 'lora', base_model: '', file_types: ['Model'] }
  }
  try {
    const res = await fetchDownloadRouting(payload)
    if (myEpoch !== destEpoch || !downloadWizardState.open) return
    routing.value = res
  } catch {
    if (myEpoch !== destEpoch || !downloadWizardState.open) return
    routing.value = null
  } finally {
    if (myEpoch === destEpoch) destinationLoading.value = false
  }
  if (myEpoch !== destEpoch || !downloadWizardState.open) return
  if (rootTouched.value) return
  if (routing.value?.resolved_root) {
    destination.rootPath = routing.value.resolved_root
  } else if (!destination.rootPath) {
    destination.rootPath = roots.value[0] || ''
  }
  if (!folderTree.value.length) {
    fetchUnifiedFolderNodes()
      .then((nodes) => {
        folderTree.value = nodes
        folderTreeExpanded.value = new Set(collectFolderPaths(nodes))
      })
      .catch(() => { folderTree.value = [] })
  }
}

function handleNext(event?: MouseEvent): void {
  // Ignore second click of native double-click (event.detail === 2) so Review->Files doesn't skip straight to Destination.
  if (event && event.detail > 1) return
  if (nextDisabled.value) return
  if (step.value === 'urls') {
    handleUrlsNext()
  } else if (step.value === 'review') {
    if (showFileStep.value) {
      step.value = 'files'
      markVisited('files')
    } else {
      step.value = 'destination'
      markVisited('destination')
      void prepareDestination()
    }
  } else if (step.value === 'files') {
    // Persist per-version chosen IDs before leaving File step.
    for (const it of fileStepItems.value) {
      const v = selectedVersionFor(it)
      if (v && it.parsed.family === 'civitai') {
        it.filesByVersion = { ...it.filesByVersion, [String(v.id)]: [...currentItemFileIds(it)] }
      }
    }
    step.value = 'destination'
    markVisited('destination')
    void prepareDestination()
  } else if (step.value === 'destination') {
    startDownloads()
  }
}

function goToVisitedStep(target: StepKey): void {
  if (target === step.value) return
  const targetIdx = visibleSteps.value.findIndex((s) => s.key === target)
  const curIdx = visibleSteps.value.findIndex((s) => s.key === step.value)
  if (targetIdx < 0 || targetIdx > curIdx) return
  wizardNavEpoch++
  step.value = target
  if (target === 'destination') void prepareDestination()
}

function handleBack(): void {
  wizardNavEpoch++
  const idx = visibleSteps.value.findIndex((s) => s.key === step.value)
  if (idx > 0) {
    const prev = visibleSteps.value[idx - 1]!.key
    step.value = prev
    if (prev === 'destination') void prepareDestination()
    return
  }
}

function changeDestinationSelection(): void {
  wizardNavEpoch++
  const target: StepKey = showFileStep.value ? 'files' : 'review'
  step.value = target
  markVisited(target)
}

function fileMetaStr(f: VersionFile, key: string): string {
  const m = f.metadata as Record<string, unknown> | undefined
  const v = m?.[key]
  return v !== undefined && v !== null && v !== '' ? String(v) : ''
}

function fileFormatLabel(f: VersionFile): string {
  return fileMetaStr(f, 'format') || (f.format ? String(f.format) : '')
}

function weightFilesFor(item: ReviewItem): VersionFile[] {
  const version = selectedVersionFor(item)
  return version ? filterWeightFiles(version) : []
}

function nonWeightOmittedCount(item: ReviewItem): number {
  const v = selectedVersionFor(item)
  if (!v?.files) return 0
  return Math.max(0, v.files.length - filterWeightFiles(v).length)
}

function currentItemFileIds(item: ReviewItem): Array<string | number> {
  const v = selectedVersionFor(item)
  if (!v) return []
  const mapVal = item.filesByVersion[String(v.id)]
  if (Array.isArray(mapVal)) return mapVal
  return item.selectedFileIds
}

function isItemFileSelected(item: ReviewItem, f: VersionFile): boolean {
  return currentItemFileIds(item).some((id) => String(id) === String(f.id))
}

function isItemFileDisabled(item: ReviewItem, f: VersionFile): boolean {
  const v = selectedVersionFor(item)
  if (!v) return true
  return isFileCheckboxDisabled(v, f, currentItemFileIds(item))
}

function toggleItemFile(item: ReviewItem, f: VersionFile): void {
  const v = selectedVersionFor(item)
  if (!v) return
  const next = toggleFileSelectionIds(v, currentItemFileIds(item), f)
  item.selectedFileIds = next
  item.filesByVersion = { ...item.filesByVersion, [String(v.id)]: [...next] }
  item.selectedFile = filterWeightFiles(v).find((w) => next.some((id) => String(id) === String(w.id))) || null
}

function toggleExternalFile(item: ReviewItem, filename: string): void {
  const current = selectedExternalFilenamesFor(item)
  const nextSet = new Set(current)
  if (nextSet.has(filename)) nextSet.delete(filename)
  else nextSet.add(filename)
  // Keep repository listing order so job fan-out order is deterministic.
  const ordered = item.externalFiles.map((f) => f.filename).filter((name) => nextSet.has(name))
  item.selectedExternalFilenames = ordered
  item.selectedExternalFilename = ordered[0] || ''
}

function activeGroupLabel(item: ReviewItem): string {
  const v = selectedVersionFor(item)
  if (!v) return ''
  const group = activeRoutingGroupForSelection(v, currentItemFileIds(item))
  if (!group) return ''
  return group === 'diffusion'
    ? t('webui.download.wizard.groupDiffusionHint', {}, 'Diffusion / UNet group selected — Model group variants are locked for this batch')
    : t('webui.download.wizard.groupModelHint', {}, 'Model group selected — Diffusion / UNet variants are locked for this batch')
}

function selectAllFilesInActiveGroup(item: ReviewItem): void {
  const v = selectedVersionFor(item)
  if (!v) return
  const ids = currentItemFileIds(item)
  const group = activeRoutingGroupForSelection(v, ids)
  if (!group) return
  const groupFileIds = filterWeightFiles(v)
    .filter((f) => fileRoutingGroup(f) === group && !isFileAlreadyInLibrary(v, f))
    .map((f) => f.id as string | number)
  item.selectedFileIds = groupFileIds
  item.filesByVersion = { ...item.filesByVersion, [String(v.id)]: [...groupFileIds] }
}

function startDownloads(): void {
  const jobs = [...finalJobs.value]
  if (!jobs.length) return
  downloadWizardState.close()
  void runBatchDownloadJobs(jobs)
}

function resetWizard(): void {
  loadGeneration++
  destEpoch++
  folderResolveSeq++
  destinationLoading.value = false
  urlText.value = downloadWizardState.initialUrls || ''
  urlErrors.value = []
  reviewItems.value = []
  routing.value = null
  roots.value = []
  folderTree.value = []
  newFolderName.value = ''
  newFolderOpen.value = false
  folderTreeExpanded.value = new Set()
  manualPathOpen.value = false
  createFolderError.value = ''
  expandedVersions.value = {}
  visitedSteps.value = new Set(['urls'])
  destination.useDefaultPath = downloadWizardState.initialFolder
    ? false
    : readStorage(LS_USE_DEFAULT_PATH) === '1'
  destination.rootPath = ''
  destination.subfolder = downloadWizardState.initialFolder
    ? sanitizeRelativeSubfolder(downloadWizardState.initialFolder)
    : ''
  step.value = 'urls'
  rootTouched.value = false
  fetchLoraRoots()
    .then((r) => {
      roots.value = r.roots || []
      if (!destination.rootPath) destination.rootPath = roots.value[0] || ''
    })
    .catch(() => {})
}

watch(
  () => destination.useDefaultPath,
  (val) => {
    if (downloadWizardState.open) writeStorage(LS_USE_DEFAULT_PATH, val ? '1' : '0')
  },
)

watch(
  () => destination.rootPath,
  () => {
    if (downloadWizardState.open && !destination.useDefaultPath) {
      // Root change refreshes folder browsing context lazily when user re-enters tree.
    }
  },
)

const folderTreeExpanded = ref<Set<string>>(new Set())
const dlFolderTreeRef = ref<InstanceType<typeof FolderTree> | null>(null)

function collectFolderPaths(nodes: FolderNode[]): string[] {
  const out: string[] = []
  for (const n of nodes || []) {
    out.push(n.path)
    if (n.children?.length) out.push(...collectFolderPaths(n.children))
  }
  return out
}

const manualPathOpen = ref(false)
const manualPathInputEl = ref<HTMLInputElement | null>(null)
const manualPathToggleBtnEl = ref<HTMLButtonElement | null>(null)

function toggleWizardNewFolder(): void {
  manualPathOpen.value = false
  newFolderOpen.value = !newFolderOpen.value
  createFolderError.value = ''
  if (!newFolderOpen.value) newFolderName.value = ''
}

function closeWizardNewFolder(): void {
  newFolderOpen.value = false
  newFolderName.value = ''
  createFolderError.value = ''
}

function onSubfolderInputCommit(): void {
  dlFolderTreeRef.value?.reveal(subfolderClean.value)
}

function toggleManualPathInput(): void {
  if (manualPathOpen.value) {
    onSubfolderInputCommit()
    manualPathOpen.value = false
    return
  }
  closeWizardNewFolder()
  manualPathOpen.value = true
  void nextTick(() => manualPathInputEl.value?.focus())
}

function commitManualPathInput(): void {
  onSubfolderInputCommit()
  manualPathOpen.value = false
  void nextTick(() => manualPathToggleBtnEl.value?.focus())
}

function closeManualPathWithoutRefocusBlur(): void {
  manualPathOpen.value = false
}

async function selectTreeFolder(rel: string): Promise<void> {
  const seq = ++folderResolveSeq
  destination.subfolder = rel
  if (destination.useDefaultPath) {
    destination.useDefaultPath = false
  }
  if (!rel) return
  try {
    const res = await resolveFolderOnDisk(rel)
    if (seq !== folderResolveSeq || !downloadWizardState.open) return
    const candidates = Array.isArray(res?.candidates) ? res.candidates : []
    const nonSymlink = candidates.filter((c) => c && c.folder_path && !c.is_symlink)
    if (!nonSymlink.length) return
    const cleanRoot = (r?: string): string => (r || '').replace(/\\/g, '/').replace(/\/+$/, '')
    const currentRoot = cleanRoot(destination.rootPath)
    const underCurrent = (c: (typeof nonSymlink)[number]): boolean => {
      if (currentRoot && cleanRoot(c.root) === currentRoot) return true
      const fp = cleanRoot(c.folder_path)
      return Boolean(currentRoot && (fp === currentRoot || fp.startsWith(`${currentRoot}/`)))
    }
    const chosen = nonSymlink.find(underCurrent) || nonSymlink[0]
    if (!chosen || seq !== folderResolveSeq) return
    const folderPath = cleanRoot(chosen.folder_path)
    let root = cleanRoot(chosen.root)
    const cleanRel = sanitizeRelativeSubfolder(rel) || rel
    if (!root && folderPath.endsWith(`/${cleanRel}`)) {
      root = folderPath.slice(0, folderPath.length - cleanRel.length - 1)
    }
    let sub = cleanRel
    if (root && folderPath.startsWith(`${root}/`)) {
      sub = folderPath.slice(root.length + 1)
    } else if (!root && folderPath) {
      return
    }
    if (root) {
      destination.rootPath = root
      rootTouched.value = true
    }
    destination.subfolder = sub
    destination.useDefaultPath = false
  } catch {
    // Silent fallback to relative subfolder on current root (already applied above).
  }
}

async function onCreateWizardFolder(): Promise<void> {
  if (createFolderBusy.value || !destination.rootPath) return
  const cleanName = sanitizeRelativeSubfolder(newFolderName.value)
  if (!cleanName) return
  const targetRel = sanitizeRelativeSubfolder(`${destination.subfolder ? destination.subfolder + '/' : ''}${cleanName}`)
  const absPath = `${destination.rootPath.replace(/\/+$/, '')}/${targetRel}`
  createFolderBusy.value = true
  createFolderError.value = ''
  try {
    await createModelFolder(absPath)
    destination.subfolder = targetRel
    destination.useDefaultPath = false
    newFolderName.value = ''
    newFolderOpen.value = false
    toast.success(t('webui.folder.created', {}, 'Folder created'))
    folderTree.value = await fetchUnifiedFolderNodes()
    folderTreeExpanded.value = new Set(collectFolderPaths(folderTree.value))
    dlFolderTreeRef.value?.reveal(targetRel)
  } catch (error) {
    createFolderError.value = (error as Error)?.message || 'Could not create folder'
  } finally {
    createFolderBusy.value = false
  }
}

function friendlyRoutingReason(reason: unknown): string {
  const s = String(reason || '')
  if (s === 'other_models_disabled' || s === 'other_sub_type_disabled') {
    return t('webui.download.wizard.otherDisabledHint', {}, 'Other models routing is disabled — enable it in Settings or choose a custom folder.')
  }
  return s
}

const matchedRuleLabel = computed(() => {
  const mr = routing.value?.matched_rule as { name?: string; base_model?: string; tag?: string; baseModel?: string } | string | null | undefined
  if (!mr) return ''
  if (typeof mr === 'string') return mr
  if (mr.name) return mr.name
  if (mr.base_model || mr.baseModel) return `base model "${mr.base_model || mr.baseModel}"`
  if (mr.tag) return `tag "${mr.tag}"`
  return ''
})

const urlTextareaEl = ref<HTMLTextAreaElement | null>(null)

function focusUrlTextarea(): void {
  void nextTick(() => {
    if (!downloadWizardState.open || step.value !== 'urls') return
    const el = urlTextareaEl.value
    if (el) {
      el.focus({ preventScroll: true })
      const end = el.value.length
      try { el.setSelectionRange(end, end) } catch { /* ignore selection errors */ }
    }
  })
}

function startWizardFlow(): void {
  resetWizard()
  if (downloadWizardState.autoAdvance) {
    void nextTick(() => handleUrlsNext())
  } else {
    focusUrlTextarea()
  }
}

watch(
  () => downloadWizardState.open,
  (isOpen, wasOpen) => {
    if (isOpen && !wasOpen) startWizardFlow()
    if (!isOpen) {
      destEpoch++
      downloadWizardState.autoAdvance = ''
    }
  },
)

watch(step, (next) => {
  if (next === 'urls') focusUrlTextarea()
})

function onUrlPaste(event: ClipboardEvent): void {
  const pasted = event.clipboardData?.getData('text') || ''
  if (!pasted.trim()) return
  const el = urlTextareaEl.value
  const start = el ? el.selectionStart : urlText.value.length
  const end = el ? el.selectionEnd : urlText.value.length
  const next = insertPastedUrls(urlText.value, start, end, pasted)
  event.preventDefault()
  urlText.value = next.value
  urlErrors.value = []
  if (el) {
    el.value = next.value
    el.setSelectionRange(next.caret, next.caret)
  }
  void nextTick(() => {
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(next.caret, next.caret)
  })
}

function onKeydown(event: KeyboardEvent): void {
  if (!downloadWizardState.open) return
  if (event.key === 'Escape') {
    if (event.defaultPrevented) return
    event.preventDefault()
    event.stopImmediatePropagation()
    downloadWizardState.close()
    return
  }
  if (event.key === 'Tab') {
    const root = document.querySelector<HTMLElement>('[data-testid="download-wizard"]')
    if (!root) return
    const focusables = Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]'))
      .filter((el) => el.style.display !== 'none')
    if (!focusables.length) return
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement
    if (event.shiftKey && (active === first || !root.contains(active))) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && (active === last || !root.contains(active))) { event.preventDefault(); first.focus() }
  }
}

onMounted(() => {
  if (downloadWizardState.open) startWizardFlow()
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="downloadWizardState.open"
      class="fixed inset-0 z-[120] grid place-items-center p-4 backdrop-blur-[2px]"
      style="background: var(--lm-overlay)"
      data-testid="download-wizard-overlay"
      @pointerdown.self="downloadWizardState.close()"
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="download-wizard"
        class="flex max-h-[92vh] w-[min(880px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <!-- Header + Dynamic clickable stepper -->
        <div class="border-b border-line px-5 pb-4 pt-4">
          <div class="flex items-center justify-between">
            <h2 class="lm-t-h2 font-semibold text-ink-strong">
              {{ t('webui.download.wizard.title', {}, 'Download models') }}
            </h2>
            <button
              type="button"
              class="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink"
              :aria-label="t('common.actions.close', {}, 'Close')"
              data-testid="dl-close"
              @click="downloadWizardState.close()"
            >
              <X :size="18" />
            </button>
          </div>
          <p class="mt-1 text-xs text-muted">
            {{ t('webui.download.wizard.sourceSubtitle', {}, 'CivitAI, CivArchive, Hugging Face, ModelScope, OpenModelDB') }}
          </p>
          <ol class="mt-3 flex items-center gap-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2">
            <template v-for="(s, idx) in visibleSteps" :key="s.key">
              <li
                :data-testid="s.testId"
                class="flex min-w-0 items-center gap-1.5"
              >
                <button
                  v-if="idx < currentStepIndex"
                  type="button"
                  class="flex min-w-0 items-center gap-1.5 text-left"
                  @click="goToVisitedStep(s.key)"
                >
                  <span class="flex size-5 flex-none items-center justify-center rounded-full bg-success/15 text-xs text-success">✓</span>
                  <span class="hidden whitespace-nowrap text-xs text-ink-soft sm:inline">{{ s.label }}</span>
                </button>
                <div v-else class="flex min-w-0 items-center gap-1.5">
                  <span
                    v-if="step === s.key"
                    class="flex size-5 flex-none items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-ink"
                  >{{ idx + 1 }}</span>
                  <span
                    v-else
                    class="flex size-5 flex-none items-center justify-center rounded-full bg-surface-3 text-[11px] font-medium text-muted"
                  >{{ idx + 1 }}</span>
                  <span
                    class="hidden whitespace-nowrap text-xs sm:inline"
                    :class="step === s.key ? 'font-semibold text-ink' : 'text-muted'"
                  >{{ s.label }}</span>
                </div>
              </li>
              <li
                v-if="idx < visibleSteps.length - 1"
                aria-hidden="true"
                class="h-px min-w-4 flex-1 bg-line"
              ></li>
            </template>
          </ol>
        </div>

        <!-- Body -->
        <div class="min-h-[260px] flex-1 overflow-y-auto px-5 py-4">
          <!-- Step 1: URLs -->
          <div v-if="step === 'urls'" class="space-y-3">
            <textarea
              ref="urlTextareaEl"
              v-model="urlText"
              data-testid="dl-url-textarea"
              @paste="onUrlPaste"
              rows="5"
              :placeholder="t('webui.download.wizard.urlPlaceholder', {}, 'https://civitai.com/models/… (one or more URLs)')"
              :class="[
                'w-full rounded-xl border bg-surface px-3 py-2 text-sm text-ink outline-none',
                urlErrors.length ? 'border-danger/60 focus:border-danger' : 'border-line focus:border-accent-border',
              ]"
              @input="urlErrors = []"
            ></textarea>
            <p class="lm-t-sm text-ink-soft">
              {{
                t(
                  'webui.download.wizard.urlHint',
                  {},
                  'Supported: CivitAI, CivArchive, Hugging Face (URL or owner/repo), ModelScope and OpenModelDB URLs. Use one source family (CivitAI/CivArchive or external repositories) per batch.',
                )
              }}
            </p>
            <div v-if="urlErrors.length" class="space-y-1">
              <p v-for="(e, idx) in urlErrors" :key="idx" data-testid="dl-url-error" class="mt-1.5 text-xs text-danger">
                {{ e.line ? `${e.line}: ` : '' }}{{ e.error }}
              </p>
            </div>
          </div>

          <!-- Step 2: Review (includes version multi-select + per-item enable) -->
          <div v-else-if="step === 'review'" class="space-y-3">
            <div v-if="urlErrors.length" class="rounded-xl border border-danger/40 bg-danger/10 p-2.5 text-xs text-danger" data-testid="dl-review-url-errors">
              <p class="font-medium">{{ t('webui.download.wizard.skippedLinesTitle', {}, 'Some lines were skipped (valid URLs continue below):') }}</p>
              <p v-for="(e, idx) in urlErrors" :key="idx" class="mt-0.5 break-words" :title="`${e.line} ${e.error}`">{{ e.line }} — {{ e.error }}</p>
            </div>

            <p v-if="reviewItems.some((it) => it.versions.length > 1)" class="text-xs text-muted">
              {{ t('webui.download.wizard.versionMultiHint', {}, 'Click a version card to select just that version, or tick checkboxes to download multiple versions together. Multi-version uses each version’s primary remaining file.') }}
            </p>

            <div
              v-for="item in reviewItems"
              :key="item.key"
              class="rounded-xl border p-3 transition-all"
              :class="item.enabled ? 'border-line bg-surface' : 'border-dashed border-line-strong bg-surface-2/50 opacity-60'"
              data-testid="dl-review-item"
              :data-key="item.key"
              :data-enabled="item.enabled ? 'true' : 'false'"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <div class="font-medium text-ink-strong">{{ item.title }}</div>
                  <div class="truncate text-xs text-ink-soft" :title="item.parsed.rawUrl">{{ item.parsed.rawUrl }}</div>
                </div>
                <label class="flex flex-none cursor-pointer items-center gap-1.5 text-xs font-medium text-ink-soft">
                  <input
                    type="checkbox"
                    :checked="item.enabled"
                    data-testid="dl-item-enabled"
                    :data-key="item.key"
                    @change="toggleItemEnabled(item, $event)"
                  />
                  <span>{{ t('webui.download.wizard.includeLabel', {}, 'Include') }}</span>
                </label>
              </div>

              <div v-if="item.loading" data-testid="dl-review-loading" class="mt-2 text-xs text-ink-soft">
                {{ t('common.status.loading', {}, 'Loading…') }}
              </div>
              <p v-if="item.error" data-testid="dl-review-error" class="mt-2 text-xs text-danger">{{ item.error }}</p>
              <p
                v-if="item.enabled && !item.loading && !item.error && item.parsed.family === 'civitai' && item.versions.length && !selectedVersionsOf(item).length"
                data-testid="dl-select-version-hint"
                class="mt-2 text-xs text-amber"
              >
                {{ t('webui.download.wizard.selectVersionHint', {}, 'Select a downloadable version to continue') }}
              </p>

              <div v-if="item.parsed.family === 'civitai' && item.versions.length" class="mt-3">
                <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span class="min-w-0 flex-1 truncate text-xs font-medium text-ink" :title="selectedVersionSummaryLabel(item)">
                    {{ selectedVersionSummaryLabel(item) }}
                  </span>
                  <div class="flex items-center gap-3">
                    <button
                      v-if="item.versions.filter(isVersionSelectableForBatch).length > 1"
                      type="button"
                      class="text-xs font-medium text-accent hover:underline"
                      data-testid="dl-select-all-versions"
                      :data-key="item.key"
                      :disabled="!item.enabled"
                      @click="toggleAllVersionsForItem(item)"
                    >{{ isAllAvailableVersionsChosen(item) ? t('webui.download.wizard.onlyFirstVersion', {}, 'Keep first only') : t('webui.download.wizard.selectAllVersions', {}, 'Select all available') }}</button>
                    <button
                      type="button"
                      class="text-xs font-medium text-accent hover:underline"
                      data-testid="dl-change-versions"
                      :data-key="item.key"
                      @click="toggleVersionsExpanded(item)"
                    >{{ isVersionsExpanded(item) ? t('webui.download.wizard.collapseVersions', {}, 'Collapse list') : t('webui.download.wizard.changeVersions', {}, 'Change version(s)') }}</button>
                  </div>
                </div>

                <div
                  v-if="isVersionsExpanded(item)"
                  class="grid gap-2 sm:grid-cols-2"
                  :class="{ 'pointer-events-none opacity-60': !item.enabled }"
                >
                  <div
                    v-for="v in item.versions"
                    :key="v.id"
                    class="flex items-start gap-2 rounded-lg border p-2 transition-colors"
                    :class="isVersionChosen(item, v) ? 'border-accent-border bg-accent-soft' : 'border-line bg-surface'"
                  >
                    <input
                      type="checkbox"
                      class="mt-1 size-3.5 flex-none accent-current"
                      data-testid="dl-version-checkbox"
                      :data-checkbox-version-id="v.id"
                      :checked="isVersionChosen(item, v)"
                      :disabled="!isVersionSelectableForBatch(v)"
                      :title="isVersionSelectableForBatch(v) ? t('webui.download.wizard.toggleVersionMulti', {}, 'Toggle in batch selection') : (v.usageControl && v.usageControl !== 'Download' ? t('webui.detail.versions.onsiteOnly', {}, 'Generation on Civitai only') : t('modals.download.alreadyInLibrary', {}, 'Already in library'))"
                      @change="toggleVersionMulti(item, v)"
                    />
                    <button
                      type="button"
                      data-testid="dl-version-card"
                      :data-version-id="v.id"
                      :aria-pressed="isVersionChosen(item, v)"
                      :disabled="!isDownloadAllowedVersion(v)"
                      :title="!isDownloadAllowedVersion(v) ? t('webui.detail.versions.onsiteOnly', {}, 'Generation on Civitai only') : undefined"
                      class="min-w-0 flex-1 text-left disabled:cursor-not-allowed disabled:opacity-60"
                      @click="selectSingleVersion(item, v)"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-1">
                        <span class="font-medium text-ink-strong">{{ v.name || String(v.id) }}</span>
                        <span v-if="versionSizeLabel(v)" class="text-xs text-ink-soft">{{ versionSizeLabel(v) }}</span>
                      </div>
                      <div class="text-xs text-ink-soft">{{ v.baseModel || '' }}<span v-if="filterWeightFiles(v).length > 1" class="text-muted"> · {{ filterWeightFiles(v).length }} files</span></div>
                      <div v-if="versionBadges(v).length" class="mt-1.5 flex flex-wrap gap-1">
                        <span
                          v-for="b in versionBadges(v)"
                          :key="b.kind"
                          :data-testid="'dl-badge-' + b.kind"
                          :class="wizardBadgeClass(b.kind)"
                        >
                          {{ b.label }}
                        </span>
                      </div>
                    </button>
                  </div>
                </div>
              </div>

              <div v-else-if="item.parsed.family === 'external' && selectedExternalFilenamesFor(item).length" class="mt-2 text-xs text-ink-soft">
                {{ selectedExternalFilenamesFor(item).join(', ') }}
              </div>
            </div>
          </div>

          <!-- Step 3: File — checkbox multi-select with routing-group lock & In Library disabled -->
          <div v-else-if="step === 'files'" class="space-y-4">
            <p class="text-xs text-muted">
              {{ t('webui.download.wizard.fileMultiHint', {}, 'Select one or more file variants to download them sequentially in one batch. Files already in your library are pre-checked off and disabled.') }}
            </p>
            <div v-for="item in fileStepItems" :key="item.key" class="space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="font-medium text-ink-strong">
                  {{ item.title }}
                  <span v-if="item.parsed.family !== 'external' && selectedVersionFor(item)" class="ml-1.5 text-xs font-normal text-muted">· {{ selectedVersionFor(item)?.name }}</span>
                </div>
                <span class="text-xs font-medium text-accent" data-testid="dl-files-selected-count">
                  {{ item.parsed.family === 'external' ? selectedExternalFilenamesFor(item).length : currentItemFileIds(item).length }} {{ t('webui.download.wizard.filesSelectedCount', {}, 'files selected') }}
                </span>
              </div>
              <p v-if="isItemFileSelectionEmpty(item)" class="text-xs text-danger" data-testid="dl-files-empty-hint">
                {{ t('webui.download.selectAtLeastOneFile', {}, 'Select at least one file') }}
              </p>

              <template v-if="item.parsed.family === 'external'">
                <div class="grid gap-2 sm:grid-cols-2">
                  <button
                    v-for="f in item.externalFiles"
                    :key="f.filename"
                    type="button"
                    data-testid="dl-file-card"
                    :data-file="f.filename"
                    :aria-pressed="selectedExternalFilenamesFor(item).includes(f.filename)"
                    :class="[
                      'rounded-lg border p-2.5 text-left transition-colors',
                      selectedExternalFilenamesFor(item).includes(f.filename) ? 'border-accent bg-accent-soft ring-1 ring-accent' : 'border-line bg-surface',
                    ]"
                    @click="toggleExternalFile(item, f.filename)"
                  >
                    <div class="flex items-start gap-2">
                      <span
                        class="mt-0.5 grid size-4 flex-none place-items-center rounded border"
                        :class="selectedExternalFilenamesFor(item).includes(f.filename) ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-surface'"
                        aria-hidden="true"
                      >
                        <Check v-if="selectedExternalFilenamesFor(item).includes(f.filename)" :size="11" :stroke-width="3" />
                      </span>
                      <div class="min-w-0 flex-1">
                        <div class="break-all text-sm font-medium text-ink-strong">{{ f.filename }}</div>
                        <div class="mt-1 text-xs text-ink-soft">{{ formatFileSize(f.size) }}</div>
                      </div>
                    </div>
                  </button>
                </div>
              </template>

              <template v-else-if="selectedVersionFor(item)">
                <div v-if="activeGroupLabel(item)" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent-border/50 bg-accent-soft/30 px-3 py-2 text-xs text-ink" data-testid="dl-routing-lock-hint">
                  <span>{{ activeGroupLabel(item) }}</span>
                  <button
                    type="button"
                    class="font-medium text-accent hover:underline"
                    data-testid="dl-select-all-group"
                    :data-key="item.key"
                    @click="selectAllFilesInActiveGroup(item)"
                  >{{ t('webui.download.wizard.selectAllInGroup', {}, 'Select all remaining in group') }}</button>
                </div>
                <div class="grid gap-2 sm:grid-cols-2">
                  <button
                    v-for="f in weightFilesFor(item)"
                    :key="String(f.id)"
                    type="button"
                    data-testid="dl-file-card"
                    :data-file-id="String(f.id)"
                    :aria-pressed="isItemFileSelected(item, f)"
                    :aria-disabled="isItemFileDisabled(item, f) ? 'true' : 'false'"
                    :disabled="isItemFileDisabled(item, f)"
                    :class="[
                      'rounded-lg border p-2.5 text-left transition-colors',
                      isItemFileSelected(item, f) ? 'border-accent bg-accent-soft ring-1 ring-accent' : 'border-line bg-surface',
                      isItemFileDisabled(item, f) ? 'cursor-not-allowed opacity-50' : 'hover:border-line-strong',
                    ]"
                    @click="toggleItemFile(item, f)"
                  >
                    <div class="flex items-start gap-2">
                      <span
                        class="mt-0.5 grid size-4 flex-none place-items-center rounded border"
                        :class="isItemFileSelected(item, f) ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-surface'"
                        aria-hidden="true"
                      >
                        <Check v-if="isItemFileSelected(item, f)" :size="11" :stroke-width="3" />
                      </span>
                      <div class="min-w-0 flex-1">
                        <div class="break-all text-sm font-medium text-ink-strong">{{ f.name }}</div>
                        <div class="mt-1.5 flex flex-wrap items-center gap-1">
                          <span v-if="isFileAlreadyInLibrary(selectedVersionFor(item)!, f)" class="lm-badge lm-badge-library" data-testid="dl-file-in-library">
                            {{ t('modals.model.versions.badges.inLibrary', {}, 'In library') }}
                          </span>
                          <span v-if="fileRoutingGroup(f) === 'diffusion'" data-testid="dl-file-group" class="rounded bg-hover px-1.5 py-0.5 text-[11px] text-ink-soft">
                            {{ t('webui.download.wizard.groupDiffusion', {}, 'Diffusion') }}
                          </span>
                          <span v-else data-testid="dl-file-group" class="rounded bg-hover px-1.5 py-0.5 text-[11px] text-ink-soft">
                            {{ t('settings.aiProvider.model', {}, 'Model') }}
                          </span>
                          <span v-if="fileMetaStr(f, 'size')" class="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-soft">{{ fileMetaStr(f, 'size') }}</span>
                          <span v-if="fileFormatLabel(f)" class="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-soft">{{ fileFormatLabel(f) }}</span>
                          <span v-if="f.metadata?.fp" class="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-soft">{{ f.metadata?.fp }}</span>
                        </div>
                        <div v-if="f.sizeKB" class="mt-1 font-mono text-[11px] text-muted">{{ formatFileSize(f.sizeKB * 1024) }}</div>
                      </div>
                    </div>
                  </button>
                </div>
                <p v-if="nonWeightOmittedCount(item) > 0" class="text-[11px] text-muted" data-testid="dl-omitted-files-note">
                  {{ t('webui.download.wizard.omittedFilesNote', { count: nonWeightOmittedCount(item) }, `${nonWeightOmittedCount(item)} non-weight file(s) (e.g. VAE / training data) omitted from weight selection`) }}
                </p>
              </template>
            </div>
          </div>

          <!-- Step 4: Destination -->
          <div v-else-if="step === 'destination'" class="space-y-3">
            <!-- Chosen-item summary strip -->
            <div
              v-if="activeSelectedItems.length"
              class="flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-3"
              data-testid="dl-destination-summary"
            >
              <img
                v-if="destinationThumbUrl"
                :src="destinationThumbUrl"
                alt=""
                class="h-12 w-[38px] flex-none rounded-md object-cover"
              />
              <div
                v-else
                class="flex h-12 w-[38px] flex-none items-center justify-center rounded-md bg-surface-3 text-muted"
                aria-hidden="true"
              >
                <ImageIcon :size="18" :stroke-width="1.6" />
              </div>
              <div class="min-w-0 flex-1">
                <p class="truncate text-xs font-semibold text-ink" :title="destinationSummaryTitle">{{ destinationSummaryTitle }}</p>
                <p class="mt-0.5 font-mono text-[11px] text-muted">{{ weightFilesMetaText }}</p>
              </div>
              <button
                type="button"
                class="flex-none text-xs font-medium text-accent hover:underline"
                data-testid="dl-destination-change"
                @click="changeDestinationSelection"
              >{{ t('common.actions.change', {}, 'Change') }}</button>
            </div>

            <!-- Root folder group: default-path switch + model root select -->
            <div class="overflow-hidden rounded-xl border border-line bg-surface">
              <div class="flex items-center justify-between gap-3 px-3 py-2.5">
                <div class="min-w-0">
                  <p class="lm-t-sm font-medium text-ink">{{ t('webui.download.wizard.defaultPathLabel', {}, 'Use default download path') }}</p>
                  <p v-if="defaultPathSubLabel" class="mt-0.5 break-all font-mono text-[11px] text-muted">{{ defaultPathSubLabel }}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  data-testid="dl-use-default"
                  :aria-checked="destination.useDefaultPath"
                  :aria-label="t('webui.download.wizard.defaultPathLabel', {}, 'Use default download path')"
                  :class="[
                    'relative h-[17px] w-[30px] flex-none rounded-full transition-colors',
                    destination.useDefaultPath ? 'bg-accent' : 'border border-line-strong bg-surface-3',
                  ]"
                  @click="destination.useDefaultPath = !destination.useDefaultPath"
                >
                  <span
                    :class="[
                      'absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform',
                      destination.useDefaultPath ? 'translate-x-[13px]' : 'translate-x-0',
                    ]"
                  />
                </button>
              </div>
              <div v-show="!destination.useDefaultPath" class="border-t border-line px-3 py-2.5">
                <label class="mb-1.5 block lm-t-xs font-medium text-ink-soft" for="dl-root-select">
                  {{ t('webui.download.wizard.rootLabel', {}, 'Model root folder') }}
                </label>
                <select
                  id="dl-root-select"
                  v-model="destination.rootPath"
                  @change="rootTouched = true"
                  data-testid="dl-root-select"
                  :disabled="destination.useDefaultPath"
                  class="h-[34px] w-full rounded-lg border border-line bg-surface px-2.5 lm-t-sm text-ink disabled:opacity-60"
                >
                  <option v-if="!availableRoots.length" value="" disabled>
                    {{ t('webui.download.wizard.noRoots', {}, 'No model roots configured') }}
                  </option>
                  <option v-for="r in availableRoots" :key="r" :value="r">{{ r }}</option>
                </select>
              </div>
            </div>

            <!-- Folder browser panel (collapses when Use default download path is on) -->
            <div v-show="!destination.useDefaultPath" class="overflow-hidden rounded-xl border border-line bg-surface" data-testid="dl-folder-browser">
              <div class="flex items-center justify-between gap-2 border-b border-line px-2.5 py-2">
                <span class="lm-t-xs font-medium text-ink-soft">{{ t('webui.download.wizard.subfolderLabel', {}, 'Subfolder') }}</span>
                <div class="flex items-center gap-1.5">
                  <button
                    ref="manualPathToggleBtnEl"
                    type="button"
                    class="grid size-7 place-items-center rounded-md border transition-colors"
                    :class="manualPathOpen
                      ? 'border-accent-border bg-accent-soft text-accent'
                      : 'border-line text-ink-soft hover:bg-hover hover:text-ink'"
                    :title="t('webui.download.wizard.subfolderPlaceholder', {}, 'Optional relative subfolder e.g. Flux.1 D/style')"
                    :aria-label="t('webui.download.wizard.subfolderLabel', {}, 'Subfolder')"
                    :aria-expanded="manualPathOpen ? 'true' : 'false'"
                    data-testid="dl-manual-path-toggle"
                    @click="toggleManualPathInput"
                  >
                    <Pencil :size="13" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    class="h-7 shrink-0 rounded-md border border-line-strong px-2 lm-t-xs font-medium text-accent transition-colors hover:bg-accent-soft"
                    data-testid="dl-new-folder-toggle"
                    @click="toggleWizardNewFolder"
                  >{{ t('webui.download.wizard.newFolderAction', {}, '+ New folder') }}</button>
                </div>
              </div>
              <input
                v-show="manualPathOpen"
                ref="manualPathInputEl"
                id="dl-subfolder-input"
                v-model="destination.subfolder"
                data-testid="dl-subfolder-input"
                :disabled="destination.useDefaultPath"
                :placeholder="t('webui.download.wizard.subfolderPlaceholder', {}, 'Optional relative subfolder e.g. Flux.1 D/style')"
                class="w-full border-b border-line bg-surface px-3 py-1.5 font-mono lm-t-label text-ink placeholder:font-sans focus:outline-none disabled:opacity-60"
                @blur="onSubfolderInputCommit"
                @keydown.enter.prevent="commitManualPathInput"
                @keydown.esc.stop.prevent="closeManualPathWithoutRefocusBlur"
              />
              <FolderTree
                ref="dlFolderTreeRef"
                bare
                v-model:expanded="folderTreeExpanded"
                :nodes="folderTree"
                :selected-path="subfolderClean"
                :disabled="destination.useDefaultPath"
                :root-label="t('webui.download.wizard.rootFolderShort', {}, 'Root folder')"
                root-test-id="dl-tree-root"
                node-test-id="dl-tree-folder"
                expand-test-id="dl-tree-expand"
                :new-row-open="newFolderOpen"
                :new-row-parent="subfolderClean"
                v-model:new-row-value="newFolderName"
                :new-row-busy="createFolderBusy"
                new-row-input-test-id="dl-new-folder-input"
                new-row-create-test-id="dl-create-folder"
                :empty-label="t('webui.download.wizard.emptyFolderTree', {}, 'No subfolders yet — type a new subfolder above')"
                @select="selectTreeFolder"
                @submit-new-row="onCreateWizardFolder"
                @cancel-new-row="closeWizardNewFolder"
              />
              <p v-if="createFolderError" class="m-0 border-t border-line px-3 py-2 lm-t-xs text-danger" data-testid="dl-create-folder-error">{{ createFolderError }}</p>
            </div>

            <div class="space-y-1.5">
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-soft">
                <div class="flex items-center gap-2">
                  <span>{{ t('webui.download.wizard.targetPreviewLabel', {}, 'Target preview') }}</span>
                  <span v-if="destinationLoading" class="text-accent">{{ t('webui.download.wizard.resolvingRouting', {}, 'Checking route…') }}</span>
                </div>
                <div v-if="routing" class="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span class="text-muted">{{ t('webui.download.wizard.routingKind', {}, 'Routing root kind:') }}</span>
                  <code data-testid="dl-routing-kind" class="font-mono font-semibold text-ink-strong">{{ routing.root_kind }}</code>
                  <span v-if="matchedRuleLabel" class="lm-badge lm-badge-current" data-testid="dl-matched-rule">{{ t('webui.download.wizard.matchedRuleLabel', {}, 'Matched rule') }}: {{ matchedRuleLabel }}</span>
                </div>
              </div>
              <p v-if="routing && (routing.is_diffusion_model || routing.root_kind === 'unet')" data-testid="dl-routing-lock" class="m-0 lm-t-xs text-accent">
                {{ t('webui.download.wizard.routingLock', {}, 'Diffusion model files are routed to diffusion model roots under default rules') }}
              </p>
              <p v-if="routing && routing.disabled" class="m-0 lm-t-xs text-amber">{{ friendlyRoutingReason(routing.reason) }}</p>
              <div data-testid="dl-target-preview" class="rounded-lg border border-line bg-surface px-3 py-2">
                <ul v-if="finalJobs.length" class="space-y-1.5">
                  <li v-for="j in finalJobs" :key="j.key" data-testid="dl-target-path-item" class="min-w-0">
                    <div v-if="finalJobs.length > 1" class="truncate text-[11px] text-ink-soft">{{ j.label }}</div>
                    <code class="block break-words font-mono lm-t-xs font-medium text-ink"><template v-for="(seg, i) in pathSegments(jobTargetPreview(j))" :key="i"><template v-if="i > 0">/<wbr /></template>{{ seg }}</template></code>
                  </li>
                </ul>
                <code v-else class="block break-words font-mono lm-t-xs font-medium text-ink"><template v-for="(seg, i) in pathSegments(cleanTargetPath || t('webui.download.wizard.defaultPathLabel', {}, 'Default download path'))" :key="i"><template v-if="i > 0">/<wbr /></template>{{ seg }}</template></code>
                <span v-if="destination.useDefaultPath" class="mt-1.5 inline-block text-[11px] text-muted">{{ t('webui.download.wizard.defaultRulesNote', {}, '(default rules)') }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <div class="min-w-0 flex-1 text-xs text-muted">
            <span v-if="step !== 'urls'" data-testid="dl-footer-summary" class="font-mono text-[11px] text-muted">{{ footerSummaryText }}</span>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid="dl-cancel"
              class="rounded-lg border border-line h-9 px-3.5 lm-t-sm font-medium text-ink-soft hover:bg-hover hover:text-ink"
              @click="downloadWizardState.close()"
            >
              {{ t('common.actions.close', {}, 'Close') }}
            </button>
            <button
              v-if="step !== 'urls'"
              type="button"
              data-testid="dl-back"
              :disabled="backDisabled"
              class="h-9 rounded-lg border border-line px-3.5 lm-t-sm font-medium text-ink hover:bg-hover disabled:opacity-50"
              @click="handleBack"
            >
              {{ t('common.actions.back', {}, 'Back') }}
            </button>
            <button
              v-if="step !== 'destination'"
              type="button"
              data-testid="dl-next"
              :disabled="nextDisabled"
              class="h-9 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              @click="handleNext($event)"
            >
              {{ nextLabel }}
            </button>
            <button
              v-else
              type="button"
              data-testid="dl-start-downloads"
              :disabled="!finalJobs.length || batchSummaryState.running"
              class="rounded-lg bg-accent h-9 px-3.5 lm-t-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              @click="startDownloads"
            >
              {{ startButtonLabel }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
