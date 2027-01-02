<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Check, ExternalLink, Folder as FolderIcon, FolderPlus, Image as ImageIcon, Info, X } from '@lucide/vue'
import {
  fetchCivitaiDownloadVersions,
  fetchCivitaiVersionById,
  fetchDownloadRouting,
  fetchModelSourceFiles,
  type DownloadRoutingDecision,
} from '@/api/lora'
import { createModelApi } from '@/api/modelApi'
import { fetchOtherRootsBySubtype, fetchRootList } from '@/api/settingsExtras'
import type { FolderNode } from '@/api/types'
import FolderTree from '@/components/FolderTree.vue'
import {
  activeRoutingGroupForSelection,
  defaultFileForVersion,
  defaultPrimaryRemainingFile,
  defaultSelectedFileIdsForVersion,
  downloadWizardDefaultRootKey,
  downloadWizardRoutingModelType,
  fileRoutingGroup,
  filterWeightFiles,
  findDownloadRootOption,
  insertPastedUrls,
  isDownloadAllowedVersion,
  isFileAlreadyInLibrary,
  isFileCheckboxDisabled,
  isVersionSelectableForBatch,
  libraryPrefixForCivitaiType,
  needsFileStepForVersion,
  normalizeDownloadWizardPrefix,
  parseDownloadBatchUrls,
  remainingWeightFiles,
  resolveDownloadRootSelection,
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
import type { DownloadWizardPrefix } from '@/features/download/downloadWizard'
import { buildReviewDownloadJobs, filesForVersionPlan } from '@/features/download/downloadPlan'
import { batchSummaryState, downloadWizardState, type DownloadJobSpec } from '@/features/download/downloadUiState'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { readStorage, writeStorage } from '@/runtime/theme'
import { formatFileSize } from '@/lib/format'
import { NSFW_BLUR_PX, shouldBlurPreview } from '@/lib/nsfw'
import { restoreDialogTriggerFocus, trapDialogTab } from '@/lib/dialogFocus'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { civitaiHostFromSettings } from '@/lib/civitaiUrl'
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
  targetLibrary?: DownloadWizardPrefix | null
  foreignLibraryReason?: string
  requestedVersionMissing?: boolean
  linkedFileError?: boolean
}

const USE_DEFAULT_PATH_KEY_PREFIX = 'use_default_path_'

/** Read the classic UI preference (`lora_manager_use_default_path_<pageType>`). */
function readStoredUseDefaultPath(prefix: string): boolean | null {
  const raw = readStorage(`${USE_DEFAULT_PATH_KEY_PREFIX}${prefix}`)
  if (raw === null) return null
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1') return true
  if (normalized === 'false' || normalized === '0') return false
  return null
}

const toast = useToastStore()
const ui = useUiStore()
const civitaiHost = computed(() => civitaiHostFromSettings(ui.settings))
const wizardPrefix = computed<DownloadWizardPrefix>(() => normalizeDownloadWizardPrefix(downloadWizardState.apiPrefix))
const resolvedTargetPrefix = ref<DownloadWizardPrefix | null>(null)
const activePrefix = computed<DownloadWizardPrefix>(() => resolvedTargetPrefix.value || wizardPrefix.value)
const wizardApi = computed(() => createModelApi(activePrefix.value))
const urlText = ref('')
const urlErrors = ref<Array<{ line: string; error: string }>>([])
const destination = reactive({ useDefaultPath: false, rootPath: '', subfolder: '' })
const roots = ref<string[]>([])
const rootTouched = ref(false)
const routing = ref<DownloadRoutingDecision | null>(null)
const itemRoutings = ref<Record<string, DownloadRoutingDecision>>({})
const routingOverride = ref<boolean | null>(null)
const otherSubType = ref<string | null>(null)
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
  { key: 'urls' as StepKey, testId: 'dl-step-url', label: t('webui.download.wizard.stepUrl', {}) },
  { key: 'review' as StepKey, testId: 'dl-step-review', label: t('webui.download.wizard.stepReviewVersion', {}) },
  { key: 'files' as StepKey, testId: 'dl-step-files', label: t('webui.download.wizard.stepFiles', {}) },
  { key: 'destination' as StepKey, testId: 'dl-step-destination', label: t('webui.download.wizard.stepDestination', {}) },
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
    const afterId = idx >= 0 && segs[idx + 1] && !Number.isNaN(Number(segs[idx + 1])) ? segs[idx + 2] : segs[idx + 1]
    const slug = idx >= 0 && afterId && Number.isNaN(Number(afterId)) ? afterId : ''
    if (slug) return slug.replace(/[-_]+/g, ' ')
  } catch {
    // fall through
  }
  return fallbackId ? `Model ${fallbackId}` : t('settings.aiProvider.model', {})
}

function resolveModelTitle(item: ReviewItem, v: WizardVersion | undefined | null): string {
  const modelObj = v?.model as { name?: unknown } | undefined
  if (reviewItems.value.length === 1 && downloadWizardState.initialModelName) return downloadWizardState.initialModelName
  if (typeof modelObj?.name === 'string' && modelObj.name) return modelObj.name
  const flatModelName = (v as { modelName?: unknown } | undefined)?.modelName
  if (typeof flatModelName === 'string' && flatModelName) return flatModelName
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
    toast.warning(t('webui.detail.versions.onsiteOnly', {}))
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
  item.requestedVersionMissing = false
  if (item.linkedFileError) { item.error = ''; item.linkedFileError = false }
}

function toggleVersionMulti(item: ReviewItem, version: WizardVersion): void {
  if (!isDownloadAllowedVersion(version)) {
    toast.warning(t('webui.detail.versions.onsiteOnly', {}))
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
  if (item.linkedFileError) { item.error = ''; item.linkedFileError = false }
  if (item.selectedVersionIds.length) item.requestedVersionMissing = false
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
  if (vs.length === 1) return String(vs[0]!.name || vs[0]!.id)
  return `${vs.length} ${t('webui.download.wizard.versionsSelected', {})}: ${vs.map((v) => v.name || v.id).join(', ')}`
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
    civitaiHost.value,
  )
}

const readyReviewItems = computed(() =>
  reviewItems.value.filter((it) => it.enabled && !it.loading && !it.error && !it.foreignLibraryReason),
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

const availableRoots = computed<string[]>(() => roots.value)

const subfolderClean = computed(() => sanitizeRelativeSubfolder(destination.subfolder))

function joinDir(rootDir: string, subDir: string): string {
  const r = rootDir.replace(/\/+$/, '')
  const s = subDir.replace(/^\/+/, '').replace(/\/+$/, '')
  if (!r) return s
  return s ? `${r}/${s}` : r
}

const cleanTargetPath = computed(() => {
  if (destination.useDefaultPath) {
    const baseRoot = rootTouched.value
      ? destination.rootPath
      : (routing.value?.resolved_root || destination.rootPath || '')
    return joinDir(baseRoot, routing.value?.resolved_subfolder || '')
  }
  return joinDir(destination.rootPath, subfolderClean.value)
})

/** Directory-only preview (user-approved 2026-12-25): never append filename or extension. */
const uniqueTargetDirs = computed<string[]>(() => {
  if (destination.useDefaultPath) {
    // Preview each active Civitai item's own rule/default root and template subfolder in auto mode.
    const civitaiItems = activeSelectedItems.value.filter((it) => it.parsed.family === 'civitai')
    if (civitaiItems.length) {
      const dirs: string[] = []
      civitaiItems.forEach((item, idx) => {
        const r = itemRoutings.value[item.key] || (idx === 0 ? routing.value : null)
        const baseRoot = rootTouched.value
          ? destination.rootPath
          : (r?.resolved_root || destination.rootPath || routing.value?.resolved_root || '')
        const dir = joinDir(baseRoot, r?.resolved_subfolder || '').replace(/\/+$/, '')
        if (dir && !dirs.includes(dir)) dirs.push(dir)
      })
      if (dirs.length) return dirs
    }
  }
  const dir = cleanTargetPath.value.replace(/\/+$/, '')
  return dir ? [dir] : []
})

const selectedRootName = computed(() => {
  const root = destination.rootPath || roots.value[0] || ''
  const parts = root.replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || root
})

/** Show the base model once per model group when all versions share it; null if mixed. */
function sharedItemBaseModel(item: ReviewItem): string {
  const models = Array.from(new Set(item.versions.map((v) => String(v.baseModel || '').trim()).filter(Boolean)))
  return models.length === 1 ? models[0]! : ''
}

function itemVersionNamesLabel(item: ReviewItem): string {
  const vs = selectedVersionsOf(item)
  if (!vs.length) return ''
  if (vs.length === 1) return String(vs[0]!.name || vs[0]!.id)
  return vs.map((v) => String(v.name || v.id)).join(', ')
}

const destinationPathForBody = computed(() => ({
  useDefaultPath: destination.useDefaultPath,
  rootPath: destination.rootPath,
  subfolder: destination.subfolder,
  lockDefaultRoot: rootTouched.value,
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
    civitaiHost.value,
  ),
)

const nextDisabled = computed(() => {
  if (step.value === 'review') return reviewNextDisabled.value
  if (step.value === 'files') return reviewNextDisabled.value || fileStepIncomplete.value
  if (step.value === 'destination') {
    return !destination.rootPath || destinationLoading.value || !finalJobs.value.length
  }
  return false
})

const nextLabel = computed(() => {
  if (step.value === 'review' && nextDisabled.value) {
    const enabledItems = reviewItems.value.filter((i) => i.enabled && !i.loading)
    if (enabledItems.some((i) => i.versions.some((v) => v.existsLocally))) {
      return t('modals.download.alreadyInLibrary', {})
    }
    return t('webui.download.wizard.nothingToDownload', {})
  }
  return step.value === 'destination'
    ? startButtonLabel.value
    : t('common.actions.next', {})
})

const startButtonLabel = computed(() => {
  const n = finalJobs.value.length
  return n === 1
    ? t('webui.download.wizard.downloadOneFile', {})
    : t('webui.download.wizard.downloadNFiles', { count: n })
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
    ? t('webui.download.wizard.fileCountOne', {})
    : t('webui.download.wizard.fileCountMany', { count: n })
  const sizeText = totalSelectedBytes.value > 0 ? ` · ${formatFileSize(totalSelectedBytes.value)}` : ''
  return `${countText}${sizeText}`
})

const destinationSummaryTitle = computed(() => {
  const items = activeSelectedItems.value
  const first = items[0]
  if (!first) return ''
  const ver = itemVersionNamesLabel(first)
  const head = ver ? `${first.title} · ${ver}` : first.title
  return items.length > 1
    ? `${t('webui.download.wizard.selectedItemsCount', { count: items.length })}: ${items.slice(0, 2).map((it) => it.title).join(', ')}`
    : head
})

const destinationThumb = computed<{ url: string; nsfwLevel: number }>(() => {
  for (const item of activeSelectedItems.value) {
    const v = selectedVersionFor(item) as (WizardVersion & {
      images?: Array<{ url?: unknown; nsfwLevel?: unknown }>
      imageUrl?: unknown
    }) | null
    const imgs = Array.isArray(v?.images) ? v.images : []
    const safeImg = imgs.find((img) => typeof img?.url === 'string' && img.url && !shouldBlurPreview(Number(img.nsfwLevel ?? 0), ui.settings))
    const firstImg = safeImg || imgs.find((img) => typeof img?.url === 'string' && img.url)
    if (firstImg && typeof firstImg.url === 'string') {
      return { url: firstImg.url, nsfwLevel: Number(firstImg.nsfwLevel ?? 0) }
    }
    if (typeof v?.imageUrl === 'string' && v.imageUrl) return { url: v.imageUrl, nsfwLevel: 0 }
  }
  return { url: '', nsfwLevel: 0 }
})

const thumbLoadError = ref(false)
watch(() => destinationThumb.value.url, () => { thumbLoadError.value = false })

const destinationThumbStyle = computed(() =>
  shouldBlurPreview(destinationThumb.value.nsfwLevel, ui.settings)
    ? { filter: `blur(${NSFW_BLUR_PX.mini}px)`, transform: 'scale(1.12)' }
    : undefined,
)

const weightFilesMetaText = computed(() => {
  const n = finalJobs.value.length
  const base = n === 1
    ? t('webui.download.wizard.weightFileOne', {})
    : t('webui.download.wizard.weightFilesMany', { count: n })
  return totalSelectedBytes.value > 0 ? `${base} · ${formatFileSize(totalSelectedBytes.value)}` : base
})

const currentStepIndex = computed(() => visibleSteps.value.findIndex((s) => s.key === step.value))

const backDisabled = computed(() => step.value === 'urls')

function libraryBadgeLabel(prefix: DownloadWizardPrefix): string {
  switch (prefix) {
    case 'checkpoints':
      return t('checkpoints.modelTypes.checkpoint', {})
    case 'embeddings':
      return t('webui.stats.embeddingsLabel', {})
    case 'other':
      return t('header.navigation.other', {})
    default:
      return t('webui.library.nouns.singular.lora', {})
  }
}

function formatReviewLoadError(error: unknown): string {
  const body = (error as { body?: unknown } | undefined)?.body as { reason?: string } | undefined
  if (body?.reason === 'other_models_disabled' || body?.reason === 'other_sub_type_disabled') {
    return t('webui.download.wizard.otherDisabledHint', {})
  }
  const message = (error as Error | undefined)?.message || ''
  if (message.includes('Model type mismatch')) {
    return t('modals.download.errors.modelTypeMismatch', {})
  }
  return message || t('webui.download.wizard.loadModelError', {})
}

function fetchVersionByIdForWizard(versionId: string) {
  return activePrefix.value === 'loras'
    ? fetchCivitaiVersionById(versionId)
    : fetchCivitaiVersionById(versionId, undefined, activePrefix.value)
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
          const resolved = await fetchCivitaiDownloadVersions(item.parsed.modelId)
          item.versions = resolved.versions as unknown as WizardVersion[]
          item.targetLibrary = resolved.library
            ? normalizeDownloadWizardPrefix(resolved.library)
            : libraryPrefixForCivitaiType(resolved.modelType)
          const explicitMatch = item.parsed.modelVersionId
            ? item.versions.find((v) => String(v.id) === String(item.parsed.modelVersionId))
            : undefined
          if (item.parsed.modelVersionId && !explicitMatch) {
            // Explicit requested version is absent: never silently fall back to another version.
            item.selectedVersionId = null
            item.selectedVersionIds = []
            item.selectedFile = null
            item.selectedFileIds = []
            item.filesByVersion = {}
            item.parsed.fileId = null
            item.requestedVersionMissing = true
            item.title = resolveModelTitle(item, item.versions[0])
            return
          }
          const explicit = explicitMatch && isDownloadAllowedVersion(explicitMatch) ? explicitMatch : undefined
          if (explicitMatch && !explicit) {
            // Explicit URL points to an On-site only version: do not auto-select it (or a fallback); let user pick another.
            item.selectedVersionId = null
            item.selectedVersionIds = []
            item.selectedFile = null
            item.selectedFileIds = []
            item.parsed.fileId = null
            item.title = resolveModelTitle(item, explicitMatch)
            toast.warning(t('webui.download.wizard.onSiteUrlNotSelected', {}))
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
            if (linked.error) { item.error = linked.error; item.linkedFileError = true }
          }
          item.title = resolveModelTitle(item, chosen || explicitMatch || item.versions[0])
        } else if (item.parsed.modelVersionId) {
          const raw = await fetchVersionByIdForWizard(item.parsed.modelVersionId)
          item.parsed.modelId = raw.modelId != null ? String(raw.modelId) : undefined
          const rawVersion = raw as unknown as WizardVersion
          const rawType =
            (raw as { modelType?: unknown }).modelType ||
            (raw as { model?: { type?: unknown } }).model?.type ||
            rawVersion.type
          item.targetLibrary = libraryPrefixForCivitaiType(rawType)
          let listVersions: WizardVersion[] = []
          // Enrich direct /api/download/models/<vid> links with full model version list and authoritative target library.
          if (item.parsed.modelId) {
            try {
              const resolved = await fetchCivitaiDownloadVersions(item.parsed.modelId)
              if (resolved.library) item.targetLibrary = normalizeDownloadWizardPrefix(resolved.library)
              const list = resolved.versions as unknown as WizardVersion[]
              if (Array.isArray(list)) listVersions = list
            } catch {
              // Enrichment optional — direct version payload still works.
            }
          }
          const enrichedMatch = listVersions.find((v) => Number(v.id) === Number(rawVersion.id))
          const mergedVersion = enrichedMatch ? ({ ...rawVersion, ...enrichedMatch }) : rawVersion
          item.versions = [mergedVersion, ...listVersions.filter((v) => Number(v.id) !== Number(rawVersion.id))]
          const version = item.versions.find((v) => Number(v.id) === Number(rawVersion.id)) || item.versions[0]!
          item.title = resolveModelTitle(item, version)
          if (!isDownloadAllowedVersion(version)) {
            item.selectedVersionId = null
            item.selectedVersionIds = []
            item.selectedFile = null
            item.selectedFileIds = []
            item.parsed.fileId = null
            toast.warning(t('webui.download.wizard.onSiteUrlNotSelected', {}))
            return
          }
          item.selectedVersionId = Number(version.id)
          item.selectedVersionIds = [Number(version.id)]
          const linked = resolveLinkedFile(version, item.parsed.fileId)
          item.selectedFile = linked.file || defaultPrimaryRemainingFile(version)
          item.selectedFileIds = linked.file && !isFileAlreadyInLibrary(version, linked.file)
            ? [linked.file.id as string | number]
            : defaultSelectedFileIdsForVersion(version)
          if (linked.error) { item.error = linked.error; item.linkedFileError = true }
        }
      } catch (e) {
        item.error = formatReviewLoadError(e)
      } finally {
        if (generation === loadGeneration) item.loading = false
      }
    }),
  )
  if (generation !== loadGeneration) return
  // Single target library per batch: the first resolved Civitai item's library wins
  // (input order, independent of network completion order).
  const target = reviewItems.value.find((it) => it.targetLibrary)?.targetLibrary || null
  resolvedTargetPrefix.value = target
  if (target) {
    destination.useDefaultPath = downloadWizardState.initialFolder
      ? false
      : (readStoredUseDefaultPath(activePrefix.value) ?? false)
    for (const it of reviewItems.value) {
      it.foreignLibraryReason = ''
      if (it.targetLibrary && it.targetLibrary !== target) {
        // Exclude foreign-library items via control state (toggle off + disabled), never via a hidden error filter.
        it.enabled = false
        it.selectedVersionId = null
        it.selectedVersionIds = []
        it.selectedFile = null
        it.selectedFileIds = []
        it.filesByVersion = {}
        it.foreignLibraryReason = t('modals.download.errors.mixedLibraryBatch', { type: libraryBadgeLabel(it.targetLibrary) })
      }
    }
  }
}

function markVisited(s: StepKey): void {
  if (!visitedSteps.value.has(s)) visitedSteps.value = new Set([...visitedSteps.value, s])
}

function handleUrlsNext(): void {
  const { items, errors } = parseDownloadBatchUrls(urlText.value)
  if (!items.length) {
    urlErrors.value = errors.length
      ? errors
      : [{ line: urlText.value.trim(), error: t('webui.download.wizard.enterUrlError', {}) }]
    return
  }
  // Classic partial-batch rule: syntax-invalid lines show as warnings while valid URLs proceed.
  urlErrors.value = errors
  resolvedTargetPrefix.value = null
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
    targetLibrary: null,
    foreignLibraryReason: '',
    requestedVersionMissing: false,
    linkedFileError: false,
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

const autoIsDiffusion = computed(() => {
  if (activePrefix.value !== 'checkpoints') return false
  if (typeof routing.value?.is_diffusion_model === 'boolean') return routing.value.is_diffusion_model
  const firstCivitai = activeSelectedItems.value.find((it) => it.parsed.family === 'civitai')
  const v = firstCivitai ? selectedVersionFor(firstCivitai) : null
  return Boolean(v?.files?.some((f) => f.type === 'UNet' || f.type === 'Diffusion Model'))
})

const effectiveIsDiffusion = computed(() =>
  activePrefix.value === 'checkpoints' ? (routingOverride.value ?? autoIsDiffusion.value) : false,
)

async function prepareDestination(): Promise<void> {
  routingOverride.value = null
  otherSubType.value = null
  await populateDestinationOptions()
}

async function populateDestinationOptions(refreshTree = false): Promise<void> {
  const myEpoch = ++destEpoch
  const prefix = activePrefix.value
  destinationLoading.value = true
  const firstCivitai = activeSelectedItems.value.find((it) => it.parsed.family === 'civitai')

  const civitaiItems = activeSelectedItems.value.filter((it) => it.parsed.family === 'civitai')
  if (civitaiItems.length && firstCivitai) {
    const buildPayload = (item: ReviewItem) => {
      const v = selectedVersionFor(item)
      const plannedIds = currentItemFileIds(item).map(String)
      const plannedTypes = v
        ? filterWeightFiles(v).filter((f) => plannedIds.includes(String(f.id))).map((f) => f.type || 'Model')
        : []
      return {
        model_type: downloadWizardRoutingModelType(prefix),
        base_model: v?.baseModel || '',
        file_types: plannedTypes.length ? plannedTypes : (v ? filterWeightFiles(v).map((f) => f.type || 'Model') : ['Model']),
        tags: v && Array.isArray(v.modelTags) ? v.modelTags : [],
        selected_file_type: plannedTypes[0] || null,
        ...(v ? { version_info: v as unknown as Record<string, unknown> } : {}),
      }
    }
    const results = await Promise.all(
      civitaiItems.map((it) => fetchDownloadRouting(buildPayload(it)).catch(() => null)),
    )
    if (myEpoch !== destEpoch || !downloadWizardState.open) return
    routing.value = results[0] || null
    const map: Record<string, DownloadRoutingDecision> = {}
    civitaiItems.forEach((it, idx) => {
      if (results[idx]) map[it.key] = results[idx]!
    })
    itemRoutings.value = map
  } else {
    // Classic skips routing lookup when there is no Civitai version metadata (e.g. HF/ModelScope URLs).
    routing.value = null
    itemRoutings.value = {}
  }

  otherSubType.value = prefix === 'other' ? (routing.value?.sub_type || null) : null

  try {
    let nextRoots: string[] = []
    if (prefix === 'checkpoints') {
      nextRoots = await fetchRootList(effectiveIsDiffusion.value ? 'unet' : 'checkpoints')
    } else if (prefix === 'other' && otherSubType.value) {
      const grouped = await fetchOtherRootsBySubtype()
      nextRoots = grouped[otherSubType.value] || []
    } else {
      nextRoots = (await wizardApi.value.roots()).roots || []
    }
    if (myEpoch !== destEpoch || !downloadWizardState.open) return
    roots.value = nextRoots
  } catch {
    if (myEpoch !== destEpoch || !downloadWizardState.open) return
    roots.value = []
  } finally {
    if (myEpoch === destEpoch) destinationLoading.value = false
  }

  if (myEpoch !== destEpoch || !downloadWizardState.open) return
  if (!rootTouched.value) {
    const settings = (ui.settings || {}) as Record<string, unknown>
    let defaultRoot = ''
    if (prefix === 'other') {
      const otherDefaults = (settings.default_other_roots || {}) as Record<string, unknown>
      defaultRoot = otherSubType.value ? String(otherDefaults[otherSubType.value] || '') : ''
    } else {
      defaultRoot = String(settings[downloadWizardDefaultRootKey(prefix, effectiveIsDiffusion.value)] || '')
    }
    const preferred = findDownloadRootOption(roots.value, routing.value?.resolved_root) ?? defaultRoot
    destination.rootPath = resolveDownloadRootSelection(roots.value, preferred) || roots.value[0] || ''
  }

  if (refreshTree || !folderTree.value.length) {
    try {
      const nodes = await wizardApi.value.unifiedTree()
      if (myEpoch !== destEpoch || !downloadWizardState.open) return
      folderTree.value = nodes
      folderTreeExpanded.value = new Set()
      if (subfolderClean.value) dlFolderTreeRef.value?.reveal(subfolderClean.value)
    } catch {
      folderTree.value = []
    }
  }
}

async function handleRoutingOverrideChange(isDiffusion: boolean): Promise<void> {
  if (activePrefix.value !== 'checkpoints') return
  const overridden = isDiffusion !== autoIsDiffusion.value
  routingOverride.value = overridden ? isDiffusion : null
  if (overridden && destination.useDefaultPath) {
    // Classic turns off default paths for this session without touching the saved preference.
    destination.useDefaultPath = false
  }
  rootTouched.value = false
  await populateDestinationOptions(true)
}

function toggleUseDefaultPath(): void {
  destination.useDefaultPath = !destination.useDefaultPath
  writeStorage(`${USE_DEFAULT_PATH_KEY_PREFIX}${activePrefix.value}`, destination.useDefaultPath ? 'true' : 'false')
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

function activeGroupShortLabel(item: ReviewItem): string {
  const v = selectedVersionFor(item)
  if (!v) return ''
  const group = activeRoutingGroupForSelection(v, currentItemFileIds(item))
  if (!group) return ''
  return group === 'diffusion'
    ? t('webui.download.wizard.groupDiffusion', {})
    : t('settings.aiProvider.model', {})
}

function groupLockTooltip(item: ReviewItem): string {
  const v = selectedVersionFor(item)
  if (!v) return ''
  const group = activeRoutingGroupForSelection(v, currentItemFileIds(item))
  if (!group) return ''
  return group === 'diffusion'
    ? t('webui.download.wizard.groupDiffusionHint', {})
    : t('webui.download.wizard.groupModelHint', {})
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
  if (destinationLoading.value || !destination.rootPath || batchSummaryState.running) return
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
  itemRoutings.value = {}
  roots.value = []
  routingOverride.value = null
  otherSubType.value = null
  resolvedTargetPrefix.value = null
  folderTree.value = []
  newFolderName.value = ''
  newFolderOpen.value = false
  folderTreeExpanded.value = new Set()
  createFolderError.value = ''
  expandedVersions.value = {}
  visitedSteps.value = new Set(['urls'])
  destination.useDefaultPath = downloadWizardState.initialFolder
    ? false
    : (readStoredUseDefaultPath(activePrefix.value) ?? false)
  destination.rootPath = ''
  destination.subfolder = downloadWizardState.initialFolder
    ? sanitizeRelativeSubfolder(downloadWizardState.initialFolder)
    : ''
  step.value = 'urls'
  rootTouched.value = false
  const initialRootsPromise = activePrefix.value === 'checkpoints' ? fetchRootList('checkpoints') : wizardApi.value.roots().then((r) => r.roots || [])
  initialRootsPromise
    .then((list) => {
      roots.value = list
      if (!destination.rootPath) destination.rootPath = list[0] || ''
    })
    .catch(() => {})
}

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

function toggleWizardNewFolder(): void {
  newFolderOpen.value = !newFolderOpen.value
  createFolderError.value = ''
  if (!newFolderOpen.value) newFolderName.value = ''
}

function closeWizardNewFolder(): void {
  newFolderOpen.value = false
  newFolderName.value = ''
  createFolderError.value = ''
}

async function selectTreeFolder(rel: string): Promise<void> {
  const seq = ++folderResolveSeq
  destination.subfolder = rel
  if (destination.useDefaultPath) {
    destination.useDefaultPath = false
  }
  if (!rel) return
  try {
    const res = await wizardApi.value.resolveFolder(rel)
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
    await wizardApi.value.createFolder(absPath)
    destination.subfolder = targetRel
    destination.useDefaultPath = false
    newFolderName.value = ''
    newFolderOpen.value = false
    toast.success(t('webui.folder.created', {}))
    folderTree.value = await wizardApi.value.unifiedTree()
    dlFolderTreeRef.value?.reveal(targetRel)
  } catch (error) {
    createFolderError.value = (error as Error)?.message || t('webui.bulk.moveCreateFolderFailed', {})
  } finally {
    createFolderBusy.value = false
  }
}

function friendlyRoutingReason(reason: unknown): string {
  const s = String(reason || '')
  if (s === 'other_models_disabled' || s === 'other_sub_type_disabled') {
    return t('webui.download.wizard.otherDisabledHint', {})
  }
  return s
}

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
    void nextTick(() => {
      void handleUrlsNext()
      document.querySelector<HTMLElement>('[data-testid="download-wizard"]')?.focus({ preventScroll: true })
    })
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

// Captured in setup (component is v-if mounted on open) before any focus moves inside dialog.
const previousActiveEl = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
  ? document.activeElement
  : null

function onKeydown(event: KeyboardEvent): void {
  if (!downloadWizardState.open) return
  if (event.key === 'Escape') {
    if (event.defaultPrevented || event.isComposing) return
    // Bubble phase: inner widgets (FolderTree input etc.) already consumed Escape via .stop.
    if (newFolderOpen.value) { closeWizardNewFolder(); return }
    event.preventDefault()
    event.stopPropagation()
    downloadWizardState.close()
    return
  }
  if (event.key === 'Tab') {
    trapDialogTab(document.querySelector<HTMLElement>('[data-testid="download-wizard"]'), event)
  }
}

onMounted(() => {
  if (downloadWizardState.open) startWizardFlow()
  window.addEventListener('keydown', onKeydown)
})

watch(
  () => downloadWizardState.open,
  (isOpen, wasOpen) => {
    if (!isOpen && wasOpen) restoreDialogTriggerFocus(previousActiveEl, '[data-testid="toolbar-download"]')
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  restoreDialogTriggerFocus(previousActiveEl, '[data-testid="toolbar-download"]')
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
        aria-labelledby="download-wizard-title"
        data-state="open"
        tabindex="-1"
        data-testid="download-wizard"
        class="flex max-h-[92vh] w-[min(880px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <!-- Header + Dynamic clickable stepper -->
        <div class="border-b border-line px-5 pb-4 pt-4">
          <div class="flex items-center justify-between">
            <h2 id="download-wizard-title" class="lm-t-h2 font-semibold text-ink-strong">
              {{ t('webui.download.wizard.title', {}) }}
            </h2>
            <button
              type="button"
              class="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink"
              :aria-label="t('common.actions.close', {})"
              data-testid="dl-close"
              @click="downloadWizardState.close()"
            >
              <X :size="16" :stroke-width="1.8" />
            </button>
          </div>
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
                      <span class="flex size-5 flex-none items-center justify-center rounded-full bg-success/15 text-success" aria-hidden="true"><Check :size="12" :stroke-width="2" /></span>
                  <span class="hidden whitespace-nowrap text-xs text-ink-soft sm:inline">{{ s.label }}</span>
                </button>
                <div v-else class="flex min-w-0 items-center gap-1.5">
                  <span
                    v-if="step === s.key"
                    class="flex size-5 flex-none items-center justify-center rounded-full bg-accent lm-t-micro font-semibold text-accent-ink"
                  >{{ idx + 1 }}</span>
                  <span
                    v-else
                    class="flex size-5 flex-none items-center justify-center rounded-full bg-surface-3 lm-t-micro font-medium text-muted"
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
        <div class="min-h-[200px] flex-1 overflow-y-auto px-5 py-4">
          <!-- Step 1: URLs -->
          <div v-if="step === 'urls'" class="space-y-3">
            <div>
              <div class="mb-2 flex items-center justify-between">
                <label for="dl-url-input" class="lm-t-label font-medium text-ink">{{ t('webui.download.wizard.urlLabel') }}</label>
                <span class="group relative inline-flex">
                  <button
                    type="button"
                    class="rounded-md p-1 text-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :aria-label="t('webui.download.wizard.sourceSubtitle')"
                    data-testid="dl-sources-info"
                  >
                    <Info :size="14" :stroke-width="1.8" />
                  </button>
                  <span
                    role="tooltip"
                    class="pointer-events-none invisible absolute right-0 top-full z-20 mt-1.5 block w-72 rounded-lg border border-line bg-surface-2 p-2.5 text-xs font-normal leading-relaxed text-ink opacity-0 shadow-xl transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
                  >
                    <span class="block font-medium text-ink">{{ t('webui.download.wizard.sourceSubtitle') }}</span>
                    <span class="mt-1 block text-ink-soft">{{ t('webui.download.wizard.urlHint') }}</span>
                  </span>
                </span>
              </div>
              <textarea
                id="dl-url-input"
                ref="urlTextareaEl"
                v-model="urlText"
                data-testid="dl-url-textarea"
                @paste="onUrlPaste"
                rows="4"
                :placeholder="t('webui.download.wizard.urlPlaceholder')"
                :class="[
                  'w-full rounded-xl border bg-surface px-3 py-2.5 lm-t-base leading-relaxed text-ink outline-none',
                  urlErrors.length ? 'border-danger/60 focus:border-danger' : 'border-line focus:border-accent-border',
                ]"
                @input="urlErrors = []"
              ></textarea>
            </div>
            <div v-if="urlErrors.length" class="space-y-1">
              <p v-for="(e, idx) in urlErrors" :key="idx" data-testid="dl-url-error" class="mt-1.5 text-xs text-danger">
                {{ e.line ? `${e.line}: ` : '' }}{{ e.error }}
              </p>
            </div>
          </div>

          <!-- Step 2: Review (includes version multi-select + per-item enable) -->
          <div v-else-if="step === 'review'" class="space-y-3">
            <div v-if="urlErrors.length" class="rounded-xl border border-danger/40 bg-danger/10 p-2.5 text-xs text-danger" data-testid="dl-review-url-errors">
              <p class="font-medium">{{ t('webui.download.wizard.skippedLinesTitle', {}) }}</p>
              <p v-for="(e, idx) in urlErrors" :key="idx" class="mt-0.5 break-words" :title="`${e.line} ${e.error}`">{{ e.line }} — {{ e.error }}</p>
            </div>

            <div
              v-for="item in reviewItems"
              :key="item.key"
              class="rounded-xl border p-3 transition-colors"
              :class="item.enabled ? 'border-line bg-surface' : 'border-dashed border-line-strong bg-surface-2/50 opacity-60'"
              data-testid="dl-review-item"
              :data-key="item.key"
              :data-enabled="item.enabled ? 'true' : 'false'"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-sm font-semibold text-ink-strong">{{ item.title }}</span>
                    <span
                      v-if="item.targetLibrary && item.targetLibrary !== wizardPrefix"
                      class="lm-badge lm-badge-muted shrink-0"
                      data-testid="dl-target-library-badge"
                    >{{ libraryBadgeLabel(item.targetLibrary) }}</span>
                    <a
                      :href="item.parsed.rawUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex shrink-0 rounded p-0.5 text-muted transition-colors hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      :aria-label="t('webui.download.summary.openSource', {})"
                      :title="item.parsed.rawUrl"
                      data-testid="dl-item-source-link"
                    >
                      <ExternalLink :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </a>
                  </div>
                  <p v-if="item.parsed.family === 'civitai' && sharedItemBaseModel(item)" class="mt-0.5 text-xs text-muted">
                    {{ sharedItemBaseModel(item) }}
                  </p>
                </div>
                <label
                  class="relative mt-1 inline-flex h-[17px] w-[30px] flex-none items-center"
                  :class="item.foreignLibraryReason ? 'cursor-not-allowed' : 'cursor-pointer'"
                  :title="item.foreignLibraryReason || t('webui.download.wizard.includeLabel')"
                >
                  <input
                    type="checkbox"
                    class="peer sr-only"
                    :checked="item.enabled"
                    :disabled="Boolean(item.foreignLibraryReason)"
                    :aria-label="t('webui.download.wizard.includeLabel')"
                    data-testid="dl-item-enabled"
                    :data-key="item.key"
                    @change="toggleItemEnabled(item, $event)"
                  />
                  <span aria-hidden="true" class="pointer-events-none absolute inset-0 rounded-full bg-surface-3 transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-disabled:opacity-80 after:absolute after:left-[2px] after:top-[2px] after:size-[13px] after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-[13px]"></span>
                </label>
              </div>

              <div v-if="item.loading" data-testid="dl-review-loading" class="mt-2 text-xs text-ink-soft">
                {{ t('common.status.loading', {}) }}
              </div>
              <p v-if="item.error" data-testid="dl-review-error" class="mt-2 text-xs text-danger">{{ item.error }}</p>
              <p v-if="item.foreignLibraryReason" data-testid="dl-excluded-reason" class="mt-2 text-xs text-muted">{{ item.foreignLibraryReason }}</p>
              <p
                v-if="item.enabled && !item.loading && !item.error && item.parsed.family === 'civitai' && item.versions.length && !selectedVersionsOf(item).length"
                data-testid="dl-select-version-hint"
                class="mt-2 text-xs text-amber"
              >
                {{ item.requestedVersionMissing ? t('webui.download.wizard.requestedVersionMissing', {}) : t('webui.download.wizard.selectVersionHint', {}) }}
              </p>

              <div v-if="item.parsed.family === 'civitai' && item.versions.length" class="mt-3">
                <div class="mb-2 flex items-center justify-between gap-2">
                  <span v-if="!isVersionsExpanded(item) && selectedVersionSummaryLabel(item)" class="min-w-0 flex-1 truncate text-xs text-muted" :title="selectedVersionSummaryLabel(item)">
                    {{ selectedVersionSummaryLabel(item) }}
                  </span>
                  <div class="ml-auto flex shrink-0 items-center gap-3">
                    <button
                      v-if="item.versions.filter(isVersionSelectableForBatch).length > 1"
                      type="button"
                      class="text-xs font-medium text-accent hover:underline disabled:opacity-50"
                      data-testid="dl-select-all-versions"
                      :data-key="item.key"
                      :disabled="!item.enabled"
                      @click="toggleAllVersionsForItem(item)"
                    >{{ isAllAvailableVersionsChosen(item) ? t('webui.download.wizard.onlyFirstVersion') : t('webui.download.wizard.selectAllVersions') }}</button>
                    <button
                      type="button"
                      class="text-xs font-medium text-ink-soft hover:text-ink disabled:opacity-50"
                      data-testid="dl-change-versions"
                      :disabled="!item.enabled"
                      @click="toggleVersionsExpanded(item)"
                    >{{ isVersionsExpanded(item) ? t('webui.detail.collapse') : t('common.actions.change') }}</button>
                  </div>
                </div>
                <div v-if="isVersionsExpanded(item)" class="flex flex-col gap-1.5">
                  <div
                    v-for="v in item.versions"
                    :key="v.id"
                    class="flex items-center gap-2.5 rounded-lg border px-3 py-2 transition-colors"
                    :class="isVersionChosen(item, v) ? 'border-accent-border bg-accent-soft' : 'border-line bg-surface'"
                    data-testid="dl-version-row"
                  >
                    <input
                      type="checkbox"
                      class="size-3.5 flex-none accent-accent"
                      :checked="isVersionChosen(item, v)"
                      :disabled="!item.enabled || !isVersionSelectableForBatch(v)"
                      :aria-label="String(v.name || v.id)"
                      data-testid="dl-version-checkbox"
                      :data-checkbox-version-id="String(v.id)"
                      :title="isVersionSelectableForBatch(v) ? t('webui.download.wizard.toggleVersionMulti') : (!isDownloadAllowedVersion(v) ? t('webui.detail.versions.onsiteOnly') : t('modals.download.alreadyInLibrary'))"
                      @change="toggleVersionMulti(item, v)"
                    />
                    <button
                      type="button"
                      class="min-w-0 flex-1 text-left disabled:cursor-not-allowed disabled:opacity-60"
                      data-testid="dl-version-card"
                      :data-version-id="v.id"
                      :aria-pressed="isVersionChosen(item, v)"
                      :disabled="!isDownloadAllowedVersion(v)"
                      :title="!isDownloadAllowedVersion(v) ? t('webui.detail.versions.onsiteOnly') : undefined"
                      @click="selectSingleVersion(item, v)"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span class="lm-t-base font-medium text-ink-strong">{{ v.name || String(v.id) }}</span>
                          <span v-for="b in versionBadges(v)" :key="b.kind" :data-testid="'dl-badge-' + b.kind" :class="wizardBadgeClass(b.kind)">{{ b.label }}</span>
                        </span>
                        <span class="flex shrink-0 items-center gap-2.5 text-xs text-ink-soft">
                          <span v-if="!sharedItemBaseModel(item) && v.baseModel" class="text-muted">{{ v.baseModel }}</span>
                          <span v-if="filterWeightFiles(v).length > 1" class="text-muted">{{ t('webui.download.wizard.weightFilesCount', { count: filterWeightFiles(v).length }) }}</span>
                          <span v-if="versionSizeLabel(v)" class="font-mono">{{ versionSizeLabel(v) }}</span>
                        </span>
                      </div>
                      <span
                        v-if="!isDownloadAllowedVersion(v)"
                        class="mt-1 block text-xs text-amber"
                        data-testid="dl-version-onsite-reason"
                      >{{ t('webui.detail.versions.onsiteOnly', {}) }}</span>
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
                        <div v-for="item in fileStepItems" :key="item.key" class="space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="font-medium text-ink-strong">
                  {{ item.title }}
                  <span v-if="item.parsed.family !== 'external' && selectedVersionFor(item)" class="ml-1.5 text-xs font-normal text-muted">· {{ selectedVersionFor(item)?.name }}</span>
                </div>
                <span class="text-xs font-medium text-accent" data-testid="dl-files-selected-count">
                  {{ item.parsed.family === 'external' ? selectedExternalFilenamesFor(item).length : currentItemFileIds(item).length }} {{ t('webui.download.wizard.filesSelectedCount', {}) }}
                </span>
              </div>
              <p v-if="isItemFileSelectionEmpty(item)" class="text-xs text-danger" data-testid="dl-files-empty-hint">
                {{ t('webui.download.selectAtLeastOneFile', {}) }}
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
                        <Check v-if="selectedExternalFilenamesFor(item).includes(f.filename)" :size="12" :stroke-width="2" />
                      </span>
                      <div class="min-w-0 flex-1">
                        <div class="break-all text-sm font-medium text-ink-strong">{{ f.filename }}</div>
                        <div class="lm-num-unit mt-1 text-xs text-ink-soft">{{ formatFileSize(f.size) }}</div>
                      </div>
                    </div>
                  </button>
                </div>
              </template>

              <template v-else-if="selectedVersionFor(item)">
                <div v-if="activeGroupShortLabel(item)" class="mb-2 flex items-center justify-between gap-2 text-xs text-muted" data-testid="dl-routing-lock-hint">
                  <span class="inline-flex items-center rounded bg-surface-2 px-2 py-0.5 lm-t-micro text-ink-soft">{{ activeGroupShortLabel(item) }}</span>
                  <button
                    type="button"
                    class="font-medium text-accent hover:underline"
                    data-testid="dl-select-all-group"
                    :data-key="item.key"
                    @click="selectAllFilesInActiveGroup(item)"
                  >{{ t('webui.download.wizard.selectAllInGroup') }}</button>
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
                    :title="isItemFileDisabled(item, f) ? groupLockTooltip(item) : undefined"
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
                        <Check v-if="isItemFileSelected(item, f)" :size="12" :stroke-width="2" />
                      </span>
                      <div class="min-w-0 flex-1">
                        <div class="break-all text-sm font-medium text-ink-strong">{{ f.name }}</div>
                        <div class="mt-1.5 flex flex-wrap items-center gap-1">
                          <span v-if="isFileAlreadyInLibrary(selectedVersionFor(item)!, f)" class="lm-badge lm-badge-library" data-testid="dl-file-in-library">
                            {{ t('modals.model.versions.badges.inLibrary', {}) }}
                          </span>
                          <span v-if="fileRoutingGroup(f) === 'diffusion'" data-testid="dl-file-group" class="rounded bg-hover px-1.5 py-0.5 lm-t-micro text-ink-soft">
                            {{ t('webui.download.wizard.groupDiffusion', {}) }}
                          </span>
                          <span v-else data-testid="dl-file-group" class="rounded bg-hover px-1.5 py-0.5 lm-t-micro text-ink-soft">
                            {{ t('settings.aiProvider.model', {}) }}
                          </span>
                          <span v-if="fileMetaStr(f, 'size')" class="rounded bg-surface-2 px-1.5 py-0.5 lm-t-micro text-ink-soft">{{ fileMetaStr(f, 'size') }}</span>
                          <span v-if="fileFormatLabel(f)" class="rounded bg-surface-2 px-1.5 py-0.5 lm-t-micro text-ink-soft">{{ fileFormatLabel(f) }}</span>
                          <span v-if="f.metadata?.fp" class="rounded bg-surface-2 px-1.5 py-0.5 lm-t-micro text-ink-soft">{{ f.metadata?.fp }}</span>
                        </div>
                        <div v-if="f.sizeKB" class="lm-num-unit mt-1 font-mono lm-t-micro text-muted">{{ formatFileSize(f.sizeKB * 1024) }}</div>
                      </div>
                    </div>
                  </button>
                </div>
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
              <div
                v-if="destinationThumb.url && !thumbLoadError"
                class="relative h-12 w-[38px] flex-none overflow-hidden rounded-md"
              >
                <img
                  :src="destinationThumb.url"
                  :style="destinationThumbStyle"
                  @error="thumbLoadError = true"
                  data-testid="dl-destination-thumb"
                  alt=""
                  class="h-full w-full object-cover"
                />
              </div>
              <div
                v-else
                class="flex h-12 w-[38px] flex-none items-center justify-center rounded-md bg-surface-3 text-muted"
                aria-hidden="true"
              >
                <ImageIcon :size="20" :stroke-width="1.8" />
              </div>
              <div class="min-w-0 flex-1">
                <p class="truncate text-xs font-semibold text-ink" :title="destinationSummaryTitle">{{ destinationSummaryTitle }}</p>
                <p class="mt-0.5 lm-t-micro text-muted">{{ weightFilesMetaText }}</p>
              </div>
              <button
                type="button"
                class="flex-none text-xs font-medium text-accent hover:underline"
                data-testid="dl-destination-change"
                @click="changeDestinationSelection"
              >{{ t('common.actions.change', {}) }}</button>
            </div>

            <!-- Checkpoint vs Diffusion Model routing override (checkpoints page only, matches classic UI) -->
            <div
              v-if="activePrefix === 'checkpoints'"
              class="flex items-center justify-between gap-3"
              :title="t('modals.download.routingOverride.tooltip', {})"
            >
              <span class="lm-t-label font-medium text-ink-soft">{{ t('modals.download.routingOverride.label', {}) }}</span>
              <div
                role="group"
                class="inline-flex rounded-lg border border-line bg-surface-2 p-0.5"
                :aria-label="t('modals.download.routingOverride.label', {})"
              >
                <button
                  type="button"
                  data-testid="dl-routing-checkpoint"
                  :aria-pressed="!effectiveIsDiffusion ? 'true' : 'false'"
                  :class="[
                    'h-7 rounded-md px-2.5 lm-t-label font-medium transition-colors',
                    !effectiveIsDiffusion ? 'bg-accent text-accent-ink' : 'text-ink-soft hover:text-ink',
                  ]"
                  @click="handleRoutingOverrideChange(false)"
                >{{ t('checkpoints.modelTypes.checkpoint', {}) }}</button>
                <button
                  type="button"
                  data-testid="dl-routing-diffusion"
                  :aria-pressed="effectiveIsDiffusion ? 'true' : 'false'"
                  :class="[
                    'h-7 rounded-md px-2.5 lm-t-label font-medium transition-colors',
                    effectiveIsDiffusion ? 'bg-accent text-accent-ink' : 'text-ink-soft hover:text-ink',
                  ]"
                  @click="handleRoutingOverrideChange(true)"
                >{{ t('checkpoints.modelTypes.diffusion_model', {}) }}</button>
              </div>
            </div>

            <!-- Root selector: ALWAYS visible & enabled, independent of default-path switch -->
            <div class="flex items-center justify-between gap-3">
              <label class="lm-t-label font-medium text-ink-soft" for="dl-root-select">{{ t('modals.download.selectTypeRoot', { type: libraryBadgeLabel(activePrefix) }) }}</label>
              <select
                id="dl-root-select"
                v-model="destination.rootPath"
                class="h-9 min-w-0 max-w-[65%] flex-1 rounded-lg border border-line bg-surface px-2.5 lm-t-label text-ink"
                @change="rootTouched = true"
                data-testid="dl-root-select"
              >
                <option v-if="!availableRoots.length" value="" disabled>{{ t('webui.download.wizard.noRoots') }}</option>
                <option v-for="r in availableRoots" :key="r" :value="r">{{ r }}</option>
              </select>
            </div>

            <!-- Default-path switch row (no path subtitle) -->
            <div class="flex items-center justify-between gap-3 py-0.5">
              <span class="lm-t-label font-medium text-ink-soft">{{ t('modals.download.useDefaultPath') }}</span>
              <button
                type="button"
                role="switch"
                data-testid="dl-use-default"
                :aria-checked="destination.useDefaultPath"
                :aria-label="t('modals.download.useDefaultPath')"
                :class="[
                  'relative h-[17px] w-[30px] flex-none rounded-full transition-colors',
                  destination.useDefaultPath ? 'bg-accent' : 'border border-line-strong bg-surface-3',
                ]"
                @click="toggleUseDefaultPath"
              >
                <span
                  :class="[
                    'absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform',
                    destination.useDefaultPath ? 'translate-x-[13px]' : 'translate-x-0',
                  ]"
                />
              </button>
            </div>

            <!-- Plain folder tree picker (collapses when Use default download path is on) -->
            <div v-show="!destination.useDefaultPath" data-testid="dl-folder-browser">
              <div class="mb-1.5 flex items-center justify-between gap-2">
                <span class="lm-t-label font-medium text-ink-soft">{{ t('webui.library.folders') }}</span>
                <button
                  type="button"
                  class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
                  :aria-label="t('sidebar.createFolder', {})"
                  :title="t('sidebar.createFolder', {})"
                  :disabled="!destination.rootPath"
                  data-testid="dl-new-folder-toggle"
                  @click="toggleWizardNewFolder"
                >
                  <FolderPlus :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>
              <FolderTree
                ref="dlFolderTreeRef"
                v-model:expanded="folderTreeExpanded"
                :nodes="folderTree"
                :selected-path="subfolderClean"
                :disabled="destination.useDefaultPath"
                :root-label="selectedRootName"
                root-test-id="dl-tree-root"
                node-test-id="dl-tree-folder"
                expand-test-id="dl-tree-expand"
                :new-row-open="newFolderOpen"
                :new-row-parent="subfolderClean"
                v-model:new-row-value="newFolderName"
                :new-row-busy="createFolderBusy"
                new-row-input-test-id="dl-new-folder-input"
                new-row-create-test-id="dl-create-folder"
                @select="selectTreeFolder"
                @submit-new-row="onCreateWizardFolder"
                @cancel-new-row="closeWizardNewFolder"
              />
            </div>
            <p v-if="createFolderError && !destination.useDefaultPath" class="m-0 lm-t-label text-danger" data-testid="dl-create-folder-error">{{ createFolderError }}</p>

            <div class="space-y-1.5">
              <p v-if="routing && routing.disabled" class="m-0 text-xs text-danger" data-testid="dl-routing-disabled">{{ friendlyRoutingReason(routing.reason) }}</p>
              <div data-testid="dl-target-preview" class="rounded-lg border border-line bg-surface px-3 py-2.5" :title="cleanTargetPath">
                <span v-if="destinationLoading" class="text-xs text-muted">{{ t('webui.download.wizard.resolvingRouting') }}</span>
                <ul v-else-if="uniqueTargetDirs.length" class="m-0 list-none space-y-1 p-0">
                  <li
                    v-for="dir in uniqueTargetDirs"
                    :key="dir"
                    data-testid="dl-target-path-item"
                    class="flex min-w-0 items-center gap-2"
                    :title="dir"
                  >
                    <FolderIcon :size="14" :stroke-width="1.8" class="flex-none text-accent" aria-hidden="true" />
                    <code class="min-w-0 flex-1 break-all font-mono text-xs text-ink">{{ dir }}/</code>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <div class="min-w-0 flex-1 text-xs text-muted">
            <span v-if="step === 'review' || step === 'files'" data-testid="dl-footer-summary" class="font-mono lm-t-micro text-muted">{{ footerSummaryText }}</span>
          </div>
          <div class="flex items-center gap-2">
            <button
              v-if="step === 'urls'"
              type="button"
              data-testid="dl-cancel"
              class="rounded-lg border border-line h-9 px-3.5 lm-t-label font-medium text-ink-soft hover:bg-hover hover:text-ink"
              @click="downloadWizardState.close()"
            >
              {{ t('common.actions.cancel') }}
            </button>
            <button
              v-if="step !== 'urls'"
              type="button"
              data-testid="dl-back"
              :disabled="backDisabled"
              class="h-9 rounded-lg border border-line px-3.5 lm-t-label font-medium text-ink hover:bg-hover disabled:opacity-50"
              @click="handleBack"
            >
              {{ t('common.actions.back', {}) }}
            </button>
            <button
              v-if="step !== 'destination'"
              type="button"
              data-testid="dl-next"
              :disabled="nextDisabled"
              class="h-9 rounded-lg bg-accent px-3.5 lm-t-label font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              @click="handleNext($event)"
            >
              {{ nextLabel }}
            </button>
            <button
              v-else
              type="button"
              data-testid="dl-start-downloads"
              :disabled="nextDisabled || batchSummaryState.running"
              class="rounded-lg bg-accent h-9 px-3.5 lm-t-label font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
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
