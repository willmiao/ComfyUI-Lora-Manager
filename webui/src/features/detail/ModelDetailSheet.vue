<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  FileText,
  FolderOpen,
  GripVertical,
  Eye,
  EyeOff,
  Globe,
  Images,
  ImageOff,
  LoaderCircle,
  Maximize2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Star,
  TriangleAlert,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  Zap,
} from '@lucide/vue'
import { useChipPointerSort } from './useChipPointerSort'
import { useHorizontalStripScroll } from './useHorizontalStripScroll'
import {
  DialogContent,
  DialogDescription,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
} from 'reka-ui'
import BackToTopButton from '@/components/BackToTopButton.vue'
import ModelPreviewFallback from '@/components/ModelPreviewFallback.vue'
import { http as defaultHttp } from '@/api/http'
import {
  calculateModelHash,
  convertLegacyModel,
  deleteExampleImage,
  fetchExampleImageFiles,
  fetchPriorityTags,
  fetchTrainedWords,
  openModelFileLocation,
  openModelSidecarLocation,
  fetchMediaBlob,
  setExampleNsfwLevel,
  undoDeleteBatch,
} from '@/api/lora'
import { createModelApi } from '@/api/modelApi'
import { activateWildcard, deactivateWildcard, sendWorkflowToComfy } from '@/api/resourcePages'
import {
  modelDetailPrefixKey,
  modelDetailQueryKey,
  modelFolderTreeKey,
} from '@/api/queryKeys'
import { getModelLibraryProfile } from '@/features/library/modelLibraryProfile'
import {
  executePreparedModelSend,
  prepareModelSend,
  type PreparedModelSend,
} from '@/features/library/modelCopySend'
import SamplingPresetSection from './components/SamplingPresetSection.vue'
import WildcardDetailPanel from './components/WildcardDetailPanel.vue'
import type {
  AppSettings,
  ExampleImageFile,
  LoraDetailMetadata,
  LoraDetailsResponse,
  LoraModel,
  PreviewSource,
} from '@/api/types'
import {
  EXAMPLE_RATING_OPTIONS,
  examplePlatformLabel,
  normalizeModelDetail,
  normalizedExampleRating,
  type ModelDetailData,
  type ModelDetailExample,
} from './modelDetail'
import { exampleToPreviewSource, resolvePreviewSourceKey } from './previewSource'
import { buildCivitaiModelUrl, civitaiHostFromSettings } from '@/lib/civitaiUrl'
import { buildLicenseIcons } from './licenseIcons'
import { overviewCapabilityFlags, type DetailResourceKind } from './overviewCapabilities'
import {
  buildUsageTipsFromDraft,
  compactLocation,
  MAX_MODEL_NAME_LENGTH,
  stripModelExtension,
  USAGE_RANGE_RE,
  validateFileStem,
  type InlineEditField,
  usageDraftFromTips,
  validateTriggerWords,
  type UsageDraftValues,
} from './inlineEdit'
import BaseModelCombobox from './components/BaseModelCombobox.vue'
import CreatorPickerPopover from './components/CreatorPickerPopover.vue'
import type { CreatorSelection } from './creator'
import ExampleActionsMenu from './components/ExampleActionsMenu.vue'
import ExampleDeleteDialog from './components/ExampleDeleteDialog.vue'
import ExampleImportDialog from './components/ExampleImportDialog.vue'
import ShowcaseLightbox from './components/ShowcaseLightbox.vue'
import {
  EXAMPLE_RECIPE_STATUS_QUERY_KEY,
  buildCreateRecipeFromExamplePayload,
  canExampleCreateRecipe,
  createRecipeFromExample,
  exampleCdnImageId,
  fetchExampleRecipeImageStatuses,
  type ExampleRecipeImageStatus,
} from './exampleRecipe'
import { copyText } from '@/lib/clipboard'
import { formatCount, formatDate, formatFileSize, formatIsoDate } from '@/lib/format'
import {
  FALLBACK_PREVIEW_PATH,
  civitaiThumbnailUrl,
  isVideoPreviewUrl,
  videoFirstFrameUrl,
} from '@/lib/media'
import { getSubtypeBadge } from '@/lib/model'
import { blurAmount, nsfwBadgeLabel, shouldBlurPreview } from '@/lib/nsfw'
import { buildLoraSyntax } from '@/lib/syntax'
import { runtime } from '@/runtime/adapter'
import { readStorage, writeStorage } from '@/runtime/theme'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import ModelConfirmDialog from '@/features/library/components/ModelConfirmDialog.vue'
import DiscardChangesDialog from '@/components/DiscardChangesDialog.vue'
import NodeSelectorPopover from '@/features/library/components/NodeSelectorPopover.vue'
import RichVersionsPanel from './components/RichVersionsPanel.vue'
import type { UpdateVersionItem } from '@/api/lora'
import { batchSummaryState, downloadWizardState } from '@/features/download/downloadUiState'
import {
  addNodeClassExclusion,
  fetchWorkflowRegistry,
  filterLoraTargetNodes,
  injectPromptTextToNodes,
  resolveImageSendTargetKeys,
  resolveNodeReference,
  resolvePromptSendTargetKeys,
  sendImageToWorkflow,
  sendWidgetValueToNodes,
  stripLoraTags,
  updateLoraCode,
  WorkflowBridgeError,
  type ImageSourceInput,
  type LoraTargetNode,
  type NodeReference,
  type WorkflowNode,
} from '@/api/workflow'
import { buildNodeGenParamUpdates, extractSendableGenParams, resolveGenParamsSendTargetKeys } from './genParams'

/**
 * LoRA Model Detail focus sheet (Studio Console).
 *
 * The parent owns opening/closing, navigation, favorites and the legacy
 * bridges. This component owns its detail/version queries, copy actions and
 * NSFW reveal state. `initialModel` (the list item) lets the sheet paint
 * immediately while `/details` enriches it; deep links show a skeleton until
 * the raw cache entry arrives.
 */

type DetailTab = 'overview' | 'examples' | 'versions'

interface UsageTipChip {
  key: string
  label: string
  value: string
  title: string
}

interface DetailTabItem {
  key: DetailTab
  label: string
  count?: number
}

const MAX_VISIBLE_TAGS = 4
const STAGE_FIT_STORAGE_KEY = 'detail_stage_fit'
const KNOWN_USAGE_TIP_KEYS = [
  'strength',
  'strength_min',
  'strength_max',
  'strength_range',
  'clip_strength',
  'clipStrength',
  'clip_skip',
]

const props = withDefaults(
  defineProps<{
    open: boolean
    filePath: string | null
    initialModel?: LoraModel | null
    favorite?: boolean
    favoritePending?: boolean
    settings?: AppSettings
    hasPrev?: boolean
    hasNext?: boolean
    resourceKind?: DetailResourceKind
  }>(),
  {
    initialModel: null,
    favorite: undefined,
    favoritePending: false,
    settings: () => ({}),
    hasPrev: false,
    hasNext: false,
    resourceKind: 'loras',
  },
)

const emit = defineEmits<{
  close: []
  'toggle-favorite': [filePath: string, next: boolean]
  prev: []
  next: []
  'path-changed': [newFilePath: string]
  'view-local-versions': [payload: { modelId: number; label: string; baseModel: string; filterMode?: string }]
}>()

const toast = useToastStore()
const ui = useUiStore()
const queryClient = useQueryClient()
const apiPrefix = computed(() => props.resourceKind || 'loras')
const modelApi = computed(() => createModelApi(apiPrefix.value))
const libraryProfile = computed(() => getModelLibraryProfile(apiPrefix.value))

/* ---------------------------------------------------------------------------
 * Data layer
 * ------------------------------------------------------------------------- */

const detailsEnabled = computed(() => props.open && Boolean(props.filePath))

const detailsQuery = useQuery({
  queryKey: computed(() => modelDetailQueryKey(apiPrefix.value, props.filePath)),
  queryFn: async ({ signal }) => {
    const response = await modelApi.value.details(props.filePath as string, signal)
    if (!response || response.success === false || !response.metadata) {
      const message = (response as { error?: string } | null)?.error || 'Could not load model details'
      throw new Error(message)
    }
    return response
  },
  enabled: detailsEnabled,
  retry: false,
  staleTime: 30_000,
})

const rawDetails = computed<LoraDetailMetadata | null>(() => detailsQuery.data.value?.metadata ?? null)
const modelHash = computed(() =>
  String(rawDetails.value?.sha256 || props.initialModel?.sha256 || '').trim(),
)

// Local example files live under `example_images_path` and are keyed by the
// model hash; they pair `image_<index>.<ext>` / `custom_<id>.<ext>` entries
// with Civitai images and custom imports.
const exampleFilesQuery = useQuery({
  queryKey: computed(() => ['lora', 'example-files', modelHash.value] as const),
  queryFn: ({ signal }) => fetchExampleImageFiles(modelHash.value, undefined, signal),
  // Without a configured examples folder the backend has nothing to list (and
  // answers 400), so skip the request entirely until Settings provides a path.
  enabled: computed(
    () =>
      detailsEnabled.value &&
      Boolean(modelHash.value) &&
      Boolean(String(props.settings?.example_images_path || '').trim()),
  ),
  retry: false,
  staleTime: 15_000,
})

const exampleFiles = computed<ExampleImageFile[]>(() => exampleFilesQuery.data.value ?? [])
const detail = computed<ModelDetailData | null>(() =>
  normalizeModelDetail(
    props.initialModel ?? null,
    rawDetails.value,
    props.settings?.model_name_display,
    exampleFiles.value,
    props.settings?.show_only_sfw === true,
    civitaiHostFromSettings(props.settings),
  ),
)

const exampleImagesPath = computed(() => String(props.settings?.example_images_path || '').trim())
const canManageExamples = computed(() => Boolean(modelHash.value))

const detailsError = computed(() => detailsQuery.isError.value)
const detailsRetrying = computed(() => detailsQuery.isFetching.value)

const detailsLoading = computed(() => {
  if (!props.open || detail.value || !props.filePath) return false
  if (detailsError.value) return false
  return detailsQuery.isPending.value || detailsQuery.isFetching.value
})

const showErrorPanel = computed(
  () => !detail.value && !detailsLoading.value && (detailsError.value || (props.open && !props.filePath)),
)

const showWarning = computed(() => Boolean(detail.value) && detailsError.value)

const loadErrorDetail = computed(() => {
  if (detailsQuery.error.value) return (detailsQuery.error.value as Error).message || String(detailsQuery.error.value)
  if (!props.filePath && !props.initialModel) return t('webui.detail.noSelection', {})
  return ''
})

const loadErrorIsMissingModel = computed(() => {
  const error = detailsQuery.error.value as { status?: number; message?: string } | null | undefined
  if (!error) return false
  if (error.status === 404) return true
  return /not found in the local library/i.test(String(error.message || ''))
})

const loadErrorTitle = computed(() =>
  loadErrorIsMissingModel.value
    ? t('webui.detail.modelNotFoundTitle', {})
    : t('webui.detail.loadErrorTitle', {}),
)

const loadErrorBody = computed(() =>
  loadErrorIsMissingModel.value
    ? t('webui.detail.modelNotFoundBody', {})
    : t('webui.detail.loadErrorBody', {}),
)

const targetFilePath = computed(() => props.filePath || detail.value?.filePath || '')

function backToLibrary(): void {
  emit('close')
}

function retryDetails(): void {
  void detailsQuery.refetch()
}

/* ---------------------------------------------------------------------------
 * Tabs and lazy Civitai versions
 * ------------------------------------------------------------------------- */

const activeTab = ref<DetailTab>('overview')
const versionsTabMounted = ref(false)
const tablistEl = ref<HTMLElement | null>(null)
const inspectorEl = ref<HTMLElement | null>(null)
const showcaseEl = ref<HTMLElement | null>(null)

const hasExamples = computed(() => (detail.value?.examples.length ?? 0) > 0)
const hasVersions = computed(() => detail.value?.modelId != null)

const availableTabs = computed<DetailTabItem[]>(() => {
  const tabs: DetailTabItem[] = [
    { key: 'overview', label: t('statistics.tabs.overview', {}) },
    {
      key: 'examples',
      label: t('modals.model.tabs.examples', {}),
      count: detail.value?.examples.length ?? 0,
    },
  ]
  if (hasVersions.value) {
    tabs.push({
      key: 'versions',
      label: t('modals.model.tabs.versions', {}),
    })
  }
  return tabs
})

watch(availableTabs, (tabs) => {
  if (!tabs.some((tab) => tab.key === activeTab.value)) activeTab.value = 'overview'
})

function activateTab(key: DetailTab): void {
  if (!availableTabs.value.some((tab) => tab.key === key)) return
  activeTab.value = key
  if (key === 'versions') versionsTabMounted.value = true
  if (inspectorEl.value) inspectorEl.value.scrollTop = 0
}

function openExamples(): void {
  // The footer button toggles between the management grid and the overview;
  // the Examples tab stays available even when empty so imports have a home.
  activateTab(activeTab.value === 'examples' ? 'overview' : 'examples')
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 1023px)').matches) {
    void nextTick(() => tablistEl.value?.scrollIntoView?.({ block: 'start' }))
  }
}

watch(activeTab, (tab) => {
  if (tab === 'versions') versionsTabMounted.value = true
})

function onTabKeydown(event: KeyboardEvent, index: number): void {
  const tabs = availableTabs.value
  if (!tabs.length) return
  let nextIndex: number | null = null
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length
  else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = tabs.length - 1
  if (nextIndex === null) return
  event.preventDefault()
  const targetIndex = nextIndex
  const next = tabs[targetIndex]
  activateTab(next.key)
  void nextTick(() => {
    const buttons = tablistEl.value?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons?.[targetIndex]?.focus()
  })
}

/* ---------------------------------------------------------------------------
 * Reset transient state when the target model or dialog visibility changes
 * ------------------------------------------------------------------------- */

const heroRevealed = ref(false)
const previewFailed = ref(false)
const creatorImageFailed = ref(false)
const revealedExamples = ref<Set<string>>(new Set())
let overlayDismissed = false

function resetTransientState(): void {
  activeTab.value = 'overview'
  creatorPickerOpen.value = false
  heroRevealed.value = false
  previewFailed.value = false
  creatorImageFailed.value = false
  revealedExamples.value = new Set<string>()
  overlayDismissed = false
  resetInlineState(true)
  resetShowcaseState()
  if (inspectorEl.value) inspectorEl.value.scrollTop = 0
}

watch(() => [props.open, props.filePath] as const, resetTransientState)

/* ---------------------------------------------------------------------------
 * Derived labels
 * ------------------------------------------------------------------------- */

const subtypeBadge = computed(() => getSubtypeBadge(detail.value?.subtype))
const subtypeHeaderLabel = computed(() => subtypeBadge.value.full)
const baseLabel = computed(() => detail.value?.baseModel || t('modals.model.metadata.unknown', {}))
const baseLabelUpper = computed(() => baseLabel.value.toUpperCase())

const visibleTags = computed(() => detail.value?.tags.slice(0, MAX_VISIBLE_TAGS) ?? [])
const hiddenTagCount = computed(() => Math.max(0, (detail.value?.tags.length ?? 0) - MAX_VISIBLE_TAGS))
const hiddenTagTitles = computed(() => (detail.value?.tags.slice(MAX_VISIBLE_TAGS) ?? []).join(', '))

const creatorInitial = computed(() => (detail.value?.creatorName || '').trim().charAt(0).toUpperCase())

const updatedLabel = computed(() => {
  const current = detail.value
  if (!current) return ''
  const date = formatDate(current.modifiedAt) || formatIsoDate(current.updatedAt)
  if (!date) return ''
  return t('webui.detail.updated', { date })
})

const hasCreatorRow = computed(() => Boolean(detail.value))

const effectiveFavorite = computed(() => props.favorite ?? detail.value?.favorite ?? false)
const favoriteLabel = computed(() =>
  effectiveFavorite.value
    ? t('modelCard.actions.removeFromFavorites', {})
    : t('modelCard.actions.addToFavorites', {}),
)

const civitaiHeaderLink = computed(() =>
  detail.value?.civitaiPageUrl
    ? { href: detail.value.civitaiPageUrl, label: t('modelCard.actions.viewOnCivitai', {}) }
    : null,
)

const sourceHeaderLink = computed(() => {
  const current = detail.value
  if (!current?.sourcePageUrl) return null
  const label = current.sourcePageLabel || 'Source'
  const text =
    label === 'Hugging Face'
      ? t('modelCard.actions.viewOnHuggingFace', {})
      : t('modelCard.actions.viewOnSource', { source: label })
  return { href: current.sourcePageUrl, label: text }
})

const creatorProfileUrl = computed(() => {
  const name = detail.value?.creatorName?.trim() || ''
  if (!name) return ''
  return `https://${civitaiHostFromSettings(props.settings)}/user/${encodeURIComponent(name)}`
})

const creatorPickerOpen = ref(false)
const creatorChipWrapEl = ref<HTMLElement | null>(null)
const creatorMetadataPrefix = computed(() => props.resourceKind || 'loras')
const currentCreator = computed<CreatorSelection | null>(() => {
  const username = detail.value?.creatorName?.trim() || ''
  if (!username) return null
  return { username, image: detail.value?.creatorImage || null }
})
const creatorManualHint = computed(() =>
  t('modals.model.metadata.creatorManualHint', {}),
)

function toggleCreatorPicker(): void {
  creatorPickerOpen.value = !creatorPickerOpen.value
}

function onCreatorSaved(next: CreatorSelection | null): void {
  const fp = targetFilePath.value
  if (fp) {
    queryClient.setQueryData<LoraDetailsResponse>(modelDetailQueryKey(apiPrefix.value, fp), (old) => {
      if (!old?.metadata) return old
      const civitai = { ...(old.metadata.civitai || {}) }
      if (next) {
        civitai.creator = {
          username: next.username,
          ...(next.image ? { image: next.image } : {}),
          source: 'manual',
        }
      } else {
        delete civitai.creator
      }
      return { ...old, metadata: { ...old.metadata, civitai } }
    })
  }
  void Promise.allSettled([
    queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix.value) }),
    queryClient.invalidateQueries({ queryKey: [apiPrefix.value] }),
  ])
}

const versionHasUpdateOverride = ref<boolean | null>(null)
const hasEffectiveUpdate = computed(
  () => versionHasUpdateOverride.value ?? Boolean(detail.value?.updateAvailable),
)

function onVersionsUpdateAvailability(hasUpdate: boolean): void {
  if (versionHasUpdateOverride.value === hasUpdate) return
  versionHasUpdateOverride.value = hasUpdate
  void queryClient.invalidateQueries({ queryKey: [apiPrefix.value, 'list'] })
}

function formatTipValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).join(', ')
  if (value && typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

const usageTipChips = computed<UsageTipChip[]>(() => {
  const tips = detail.value?.usageTips || {}
  if (!tips || typeof tips !== 'object') return []
  const chips: UsageTipChip[] = []
  const seen = new Set<string>()
  const add = (key: string, raw: unknown, labelKey: string, fallbackLabel: string): void => {
    if (raw === undefined || raw === null || raw === '') return
    if (seen.has(key)) return
    seen.add(key)
    const value = formatTipValue(raw)
    const base = t(labelKey, {}, fallbackLabel)
    chips.push({ key, label: base, value, title: `${base}: ${value}` })
  }
  const clip = tips.clip_strength ?? tips.clipStrength
  add('strength', tips.strength, 'modals.model.usageTips.strength', 'Strength')
  add('clip_skip', tips.clip_skip, 'modals.model.usageTips.clipSkip', 'Clip Skip')
  const minRaw = tips.strength_min
  const maxRaw = tips.strength_max
  const hasMin = minRaw !== undefined && minRaw !== null && minRaw !== ''
  const hasMax = maxRaw !== undefined && maxRaw !== null && maxRaw !== ''
  if (hasMin || hasMax) {
    const minLabel = t('modals.model.usageTips.strengthMin', {})
    const maxLabel = t('modals.model.usageTips.strengthMax', {})
    const minText = hasMin ? formatTipValue(minRaw) : ''
    const maxText = hasMax ? formatTipValue(maxRaw) : ''
    const label =
      hasMin && hasMax
        ? `Min ${minText} · Max ${maxText}`
        : hasMin
          ? `Min ${minText}`
          : `Max ${maxText}`
    const title = [
      ...(hasMin ? [`${minLabel}: ${minText}`] : []),
      ...(hasMax ? [`${maxLabel}: ${maxText}`] : []),
    ].join(' · ')
    const compactRange = hasMin && hasMax ? `${minText}–${maxText}` : ''
    if (compactRange) {
      chips.push({ key: 'strength_min_max', label: t('webui.detail.rangeShort', {}), value: compactRange, title })
    } else if (hasMin) {
      chips.push({ key: 'strength_min_max', label: minLabel, value: minText, title })
    } else {
      chips.push({ key: 'strength_min_max', label: maxLabel, value: maxText, title })
    }
  }
  if (!hasMin && !hasMax) add('strength_range', tips.strength_range, 'modals.model.usageTips.strengthRange', 'Strength Range')
  add('clip_strength', clip, 'modals.model.usageTips.clipStrength', 'Clip Strength')
  for (const [key, raw] of Object.entries(tips)) {
    if (KNOWN_USAGE_TIP_KEYS.includes(key)) continue
    const base = key
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (character) => character.toUpperCase())
      .trim()
    if (!base) continue
    add(key, raw, key, base)
  }
  return chips
})

const shaShort = computed(() => {
  const sha = detail.value?.sha256 || ''
  if (sha) return sha.length > 20 ? `${sha.slice(0, 10)}…${sha.slice(-6)}` : sha
  const status = (detail.value?.hashStatus || '').toLowerCase()
  if (status === 'failed') return t('modals.model.metadata.hashFailed', {})
  if (status === 'pending' || status === 'calculating') {
    return t('modals.model.metadata.hashPending', {})
  }
  return '—'
})

const showModelDescription = computed(() => {
  const current = detail.value
  if (!current) return false
  if (!current.modelDescriptionHtml) return true
  return current.modelDescriptionHtml !== current.descriptionHtml
})

const currentVersionId = computed(() => detail.value?.versionId ?? null)

const deleteModelLabel = computed(() => props.resourceKind === 'workflows' ? t('workflows.contextMenu.deleteWorkflow', {}) : t('modals.deleteModel.title', {}))
const sendToWorkflowLabel = computed(() =>
  props.resourceKind === 'workflows'
    ? t('workflows.contextMenu.sendToComfy', {})
    : t('modals.model.actions.sendToWorkflow', {}),
)
const isWildcardDetail = computed(() => props.resourceKind === 'wildcards')
const wildcardSettingsOpen = ref(false)
const wildcardActionBusy = ref(false)
const resourcePanelModel = computed<Record<string, unknown>>(() => ({
  ...((props.initialModel as unknown as Record<string, unknown> | undefined) || {}),
  ...(((detailsQuery.data.value as unknown as { metadata?: Record<string, unknown> } | undefined)?.metadata) || {}),
}))
const wildcardActiveState = computed(() => Boolean(resourcePanelModel.value.active))

function applyWildcardResourceUpdate(resource: Record<string, unknown>): void {
  const fp = targetFilePath.value
  if (fp) {
    queryClient.setQueryData<unknown>(modelDetailQueryKey(apiPrefix.value, fp), (old: unknown) =>
      old && typeof old === 'object'
        ? {
            ...(old as Record<string, unknown>),
            metadata: {
              ...(((old as Record<string, unknown>).metadata as Record<string, unknown> | undefined) || {}),
              ...resource,
            },
          }
        : old,
    )
  }
  void queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix.value) })
  void queryClient.invalidateQueries({ queryKey: [apiPrefix.value] })
}

async function onToggleWildcardFromDetail(): Promise<void> {
  const fp = targetFilePath.value
  if (!fp || wildcardActionBusy.value) return
  wildcardActionBusy.value = true
  try {
    if (wildcardActiveState.value) {
      const res = await deactivateWildcard(fp)
      applyWildcardResourceUpdate(res.resource || { active: false })
      toast.success(t('wildcards.messages.deactivated', {}))
    } else {
      const res = await activateWildcard(
        fp,
        String(resourcePanelModel.value.activation_namespace || ''),
        (resourcePanelModel.value.activation_aliases as Record<string, string> | undefined) || {},
      )
      applyWildcardResourceUpdate(res.resource || { active: true })
      toast.success(t('wildcards.messages.activated', {}))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('wildcards.activation.failed', {}))
    wildcardSettingsOpen.value = true
  } finally {
    wildcardActionBusy.value = false
  }
}

function onWildcardResourceUpdated(resource: Record<string, unknown>): void {
  applyWildcardResourceUpdate(resource)
}

const inLibraryLabel = computed(() => {
  const inLibrary = t('modals.model.versions.badges.inLibrary', {})
  return `${inLibrary} · ${baseLabel.value}`
})

/* ---------------------------------------------------------------------------
 * Media: hero preview, video fallback, NSFW blur and reveal
 * ------------------------------------------------------------------------- */

const fallbackSrc = runtime.assetUrl(FALLBACK_PREVIEW_PATH)
const previewSrc = computed(() => runtime.mediaUrl(detail.value?.previewUrl || '') || '')
const heroIsVideo = computed(() => Boolean(detail.value?.previewIsVideo) || isVideoPreviewUrl(previewSrc.value))
const showHeroVideo = computed(() => Boolean(previewSrc.value) && heroIsVideo.value && !previewFailed.value)
const usingFallback = computed(() => previewFailed.value || !previewSrc.value)
const heroSrc = computed(() => (usingFallback.value ? fallbackSrc : previewSrc.value))
const autoplayVideo = computed(() => Boolean(props.settings?.autoplay_video_previews))
const heroAlt = computed(() => {
  const name = detail.value?.title || ''
  return t('webui.card.previewAlt', { name })
})

const blurPx = computed(() => Math.max(1, blurAmount(props.settings)))
const heroBlurred = computed(() => shouldBlurPreview(detail.value?.previewNsfwLevel, props.settings))
const heroBlurActive = computed(() => heroBlurred.value && !heroRevealed.value)
const heroBlurStyle = computed(() =>
  heroBlurActive.value ? { '--lm-blur-px': `${blurPx.value}px` } : undefined,
)

watch(heroBlurred, () => {
  heroRevealed.value = false
})

watch(
  () => detail.value?.previewUrl,
  () => {
    heroRevealed.value = false
    previewFailed.value = false
  },
)

watch(
  () => detail.value?.creatorImage,
  () => {
    creatorImageFailed.value = false
  },
)

watch(
  () => [props.settings?.blur_mature_content, props.settings?.mature_blur_level] as const,
  () => {
    heroRevealed.value = false
    revealedExamples.value = new Set<string>()
  },
)

const nsfwLabelFor = nsfwBadgeLabel

const heroNsfwLabel = computed(() => nsfwLabelFor(detail.value?.previewNsfwLevel ?? 0))

function revealHero(): void {
  heroRevealed.value = true
}

function onPreviewError(): void {
  if (usingFallback.value) return
  previewFailed.value = true
}

/* ---------------------------------------------------------------------------
 * Showcase model: Preview is a role, examples are content
 * ------------------------------------------------------------------------- */

const sheetEl = ref<HTMLElement | null>(null)
const stageEl = ref<HTMLElement | null>(null)
const filmstripEl = ref<HTMLElement | null>(null)
const paramsStripEl = ref<HTMLElement | null>(null)
const { canScrollLeft: filmstripCanScrollLeft, canScrollRight: filmstripCanScrollRight } =
  useHorizontalStripScroll(filmstripEl)
const { canScrollLeft: paramsCanScrollLeft, canScrollRight: paramsCanScrollRight } =
  useHorizontalStripScroll(paramsStripEl)

type ExampleFilter = 'all' | 'civitai' | 'custom'
type ExampleMenuView = 'actions' | 'rating'

const selectedKey = ref<string>('preview')
/** Optimistic source key right after `Set as preview` (`undefined` = no override). */
const previewSourceOverrideKey = ref<string | null | undefined>(undefined)
const exampleFilter = ref<ExampleFilter>('all')
const stageMediaFailed = ref(false)
const stagePlaceholderFailed = ref(false)
const previewBusyKey = ref('')
const ratingBusyKey = ref('')
const previewRatingBusy = ref(false)
const stageFit = ref<'contain' | 'cover'>(
  readStorage(STAGE_FIT_STORAGE_KEY) === 'contain' ? 'contain' : 'cover',
)
const lightboxOpen = ref(false)
const lightboxKey = ref('preview')

const exampleMenu = reactive<{
  open: boolean
  key: string
  x: number
  y: number
  initialView: ExampleMenuView
  ratingOnly: boolean
}>({ open: false, key: '', x: 0, y: 0, initialView: 'actions', ratingOnly: false })
const PREVIEW_RATING_MENU_KEY = '__preview-rating__'

const importOpen = ref(false)
const discardConfirmOpen = ref(false)
const deleteTargetKey = ref<string | null>(null)
const deleteBusy = ref(false)
const deleteError = ref<string | null>(null)

const examples = computed(() => detail.value?.examples ?? [])
const failedExampleImages = reactive(new Set<string>())
watch(
  () => props.filePath,
  () => {
    failedExampleImages.clear()
    createdExampleRecipeKeys.clear()
    creatingExampleRecipeKey.value = ''
  },
)
function onExampleImageError(key: string): void {
  failedExampleImages.add(key)
}
const customExampleCount = computed(() => examples.value.filter((example) => example.source === 'custom').length)
const createdExampleRecipeKeys = reactive(new Set<string>())
const creatingExampleRecipeKey = ref('')
const exampleRecipeCdnIds = computed(() => {
  if (!modelHash.value) return []
  const ids = new Set<string>()
  for (const example of examples.value) {
    if (!canExampleCreateRecipe(example, modelHash.value)) continue
    const id = exampleCdnImageId(example)
    if (id) ids.add(id)
  }
  return [...ids].sort()
})
const exampleRecipeStatusQuery = useQuery({
  queryKey: computed(() => [
    ...EXAMPLE_RECIPE_STATUS_QUERY_KEY,
    exampleRecipeCdnIds.value.join(','),
  ] as const),
  queryFn: ({ signal }) => fetchExampleRecipeImageStatuses(exampleRecipeCdnIds.value, signal),
  enabled: computed(() => detailsEnabled.value && exampleRecipeCdnIds.value.length > 0),
  retry: false,
  staleTime: 30_000,
})
const filteredExamples = computed(() => {
  if (exampleFilter.value === 'all') return examples.value
  return examples.value.filter((example) => example.source === exampleFilter.value)
})
const filterCounts = computed(() => ({
  all: examples.value.length,
  civitai: examples.value.length - customExampleCount.value,
  custom: customExampleCount.value,
}))

const remoteExampleFilterLabel = computed(() => {
  const remote = examples.value.filter((example) => example.source !== 'custom')
  if (!remote.length) return t('webui.detail.sourceCivitai', {})
  const platforms = new Set(remote.map((example) => example.platform || 'civitai'))
  if (platforms.size > 1) return t('webui.detail.remoteSourceFilter', {})
  return examplePlatformLabel(remote[0]!)
})

/**
 * Preview is a role, not an extra copy of a source image: when the preview was
 * generated from one of the examples (`previewSourceExample`), that source is
 * represented by the Preview tile in the filmstrip instead of appearing twice.
 * The Examples grid keeps every example (with a PREVIEW badge on the source),
 * and `exampleOrdinal` / `examplesCountLabel` still use the real example list.
 */
const resolvedPreviewSourceKey = ref<string | null>(null)
// Resolve legacy heuristic only when source identity inputs change, NOT when the
// user edits preview_nsfw_level afterwards (otherwise dedupe flickers and inserts
// a duplicate of the source example next to Preview).
watch(
  [
    () => props.filePath,
    () => rawDetails.value?.preview_source,
    () => detail.value?.previewUrl || '',
    () => Boolean(detail.value?.previewIsVideo),
    () => examples.value.map((example) => example.key).join('\n'),
    () => props.settings?.blur_mature_content,
    () => props.settings?.mature_blur_level,
  ],
  () => {
    const current = detail.value
    if (!current) {
      resolvedPreviewSourceKey.value = null
      return
    }
    resolvedPreviewSourceKey.value = resolvePreviewSourceKey({
      previewSource: rawDetails.value?.preview_source,
      previewUrl: current.previewUrl || '',
      previewIsVideo: Boolean(current.previewIsVideo),
      previewNsfwLevel: current.previewNsfwLevel,
      examples: examples.value,
      civitai: rawDetails.value?.civitai || null,
      settings: props.settings,
    }).key
  },
  { immediate: true },
)
const effectivePreviewSourceKey = computed<string | null>(() =>
  previewSourceOverrideKey.value !== undefined
    ? previewSourceOverrideKey.value
    : resolvedPreviewSourceKey.value,
)
const previewSourceExample = computed<ModelDetailExample | null>(() => {
  const key = effectivePreviewSourceKey.value
  if (!key) return null
  return examples.value.find((example) => example.key === key) ?? null
})
const activeExampleIsPreviewSource = computed(() =>
  Boolean(activeExample.value && activeExample.value.key === effectivePreviewSourceKey.value),
)

const activeExample = computed<ModelDetailExample | null>(() => {
  if (selectedKey.value === 'preview') return null
  return examples.value.find((example) => example.key === selectedKey.value) ?? null
})

/** Example whose generation metadata backs the current stage (Preview falls back to its source example). */
const contextExample = computed<ModelDetailExample | null>(
  () => activeExample.value ?? (selectedKey.value === 'preview' ? previewSourceExample.value : null),
)

interface ShowcaseItem {
  key: string
  kind: 'preview' | 'example'
  example: ModelDetailExample | null
}

const showcaseItems = computed<ShowcaseItem[]>(() => {
  const sourceKey = effectivePreviewSourceKey.value
  return [
    { key: 'preview', kind: 'preview', example: null },
    ...examples.value
      .filter((example) => example.key !== sourceKey)
      .map((example) => ({
        key: example.key,
        kind: 'example' as const,
        example,
      })),
  ]
})
const activeShowcaseKey = computed(() => activeExample.value?.key || 'preview')
/** Filmstrip tile that represents the current stage (Preview stands in for its source). */
const activeFilmstripKey = computed(() => {
  const key = activeShowcaseKey.value
  return showcaseItems.value.some((item) => item.key === key) ? key : 'preview'
})
const activeShowcaseIndex = computed(() => {
  const index = showcaseItems.value.findIndex((item) => item.key === activeFilmstripKey.value)
  return index >= 0 ? index : 0
})
const stageHasPrev = computed(() => showcaseItems.value.length > 1 && activeShowcaseIndex.value > 0)
const stageHasNext = computed(
  () => showcaseItems.value.length > 1 && activeShowcaseIndex.value < showcaseItems.value.length - 1,
)
const showcasePositionLabel = computed(
  () => `${pad2(activeShowcaseIndex.value + 1)} / ${pad2(showcaseItems.value.length)}`,
)
const activeGridKey = computed(() => activeExample.value?.key ?? effectivePreviewSourceKey.value)
const previewBusy = computed(() => Boolean(previewBusyKey.value))
const childOverlayOpen = computed(
  () =>
    creatorPickerOpen.value ||
    importOpen.value ||
    exampleMenu.open ||
    Boolean(deleteTarget.value) ||
    lightboxOpen.value ||
    imageSendSelector.open ||
    workflowTextParamSelector.open ||
    modelSendSelector.open ||
    sendMenuOpen.value ||
    modelDelete.open ||
    discardConfirmOpen.value ||
    downloadWizardState.open ||
    batchSummaryState.open,
)

function hasExternalModalOpen(): boolean {
  const sheet = sheetEl.value
  if (!sheet) return false
  const nodes = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"]')
  for (const el of nodes) {
    if (sheet.contains(el) || el.contains(sheet)) continue
    // A parent detail sheet that hosts this sheet on top of itself (e.g. recipe detail
    // opening a local model detail) is not a blocking child modal of this sheet.
    if (el.hasAttribute('data-detail-host-sheet')) continue
    return true
  }
  return false
}

function pad2(value: number): string {
  return String(Math.max(0, value)).padStart(2, '0')
}

function exampleOrdinal(example: ModelDetailExample | null | undefined): string {
  if (!example) return '01'
  const index = examples.value.findIndex((entry) => entry.key === example.key)
  return pad2(index >= 0 ? index + 1 : 1)
}

function exampleAltFor(example: ModelDetailExample): string {
  const name = detail.value?.title || ''
  const index = Number(exampleOrdinal(example))
  return t('webui.detail.exampleAlt', { name, index })
}

function ratingLabel(level: number | null | undefined): string {
  const normalized = normalizedExampleRating(level)
  const option = EXAMPLE_RATING_OPTIONS.find((entry) => entry.level === normalized)
  return option ? t(option.labelKey, {}, option.fallback) : t('webui.rating.unrated', {})
}

const examplesCountLabel = computed(() => {
  const count = examples.value.length
  if (!count) return ''
  const parts = [t('webui.detail.examplesCount', { count })]
  if (customExampleCount.value > 0) {
    parts.push(
      t('webui.detail.customCount', { count: customExampleCount.value }),
    )
  }
  return parts.join(' · ')
})



const stageShowVideo = computed(() => {
  if (activeExample.value) return activeExample.value.isVideo && !stageMediaFailed.value
  return showHeroVideo.value
})
const stageVideoSrc = computed(() => {
  if (activeExample.value) return runtime.mediaUrl(activeExample.value.url)
  return previewSrc.value
})
const stageVideoPlaybackSrc = computed(() => {
  if (!stageVideoSrc.value) return ''
  return autoplayVideo.value ? stageVideoSrc.value : videoFirstFrameUrl(stageVideoSrc.value)
})
const stageImageSrc = computed(() => {
  const example = activeExample.value
  if (!example) return heroSrc.value
  if (stageMediaFailed.value) return fallbackSrc
  return runtime.mediaUrl(example.url) || fallbackSrc
})
const stageUsingFallback = computed(() => {
  const example = activeExample.value
  if (!example) return usingFallback.value
  return stageMediaFailed.value || !example.url
})
const stagePlaceholderSrc = computed(() => {
  const example = activeExample.value
  if (!example || example.isVideo || stageMediaFailed.value) return ''
  const fullSrc = stageImageSrc.value
  const thumbSrc = runtime.mediaUrl(showcaseThumbSrc(example))
  if (!thumbSrc || thumbSrc === fullSrc) return ''
  return thumbSrc
})
const stagePlaceholderShown = computed(
  () =>
    Boolean(stagePlaceholderSrc.value) &&
    !stagePlaceholderFailed.value &&
    !stageShowVideo.value &&
    !stageUsingFallback.value,
)
const stageLoading = ref(false)
const stageMediaReady = ref(false)
let stageLoadRequestId = 0
let stageLoadTimeout: ReturnType<typeof setTimeout> | null = null
const stageFullImageHidden = computed(
  () => stagePlaceholderShown.value && !stageMediaReady.value,
)

function clearStageLoadingTimer(): void {
  if (stageLoadTimeout) clearTimeout(stageLoadTimeout)
  stageLoadTimeout = null
}

function onStageMediaLoaded(): void {
  clearStageLoadingTimer()
  stageLoading.value = false
  stageMediaReady.value = true
}

function onStageImageLoaded(event: Event): void {
  const target = event.currentTarget
  if (!(target instanceof HTMLImageElement)) return
  if (target.getAttribute('src') !== stageImageSrc.value) return
  const requestId = stageLoadRequestId
  const finish = (): void => {
    if (requestId !== stageLoadRequestId) return
    onStageMediaLoaded()
  }
  if (typeof target.decode !== 'function') {
    finish()
    return
  }
  try {
    void target.decode().then(finish, () => {
      if (requestId !== stageLoadRequestId) return
      onStageImageError()
    })
  } catch {
    finish()
  }
}

function onStagePlaceholderError(): void {
  stagePlaceholderFailed.value = true
}

function prefetchNeighborStages(): void {
  if (typeof window === 'undefined' || typeof window.Image !== 'function') return
  const items = showcaseItems.value
  const idx = activeShowcaseIndex.value
  for (const offset of [1, -1]) {
    const item = items[idx + offset]
    if (!item) continue
    const raw = item.kind === 'preview' ? previewSrc.value : item.example?.url || ''
    if (!raw) continue
    if (item.kind === 'preview' && showHeroVideo.value) continue
    if (item.example?.isVideo) continue
    try {
      const pre = new window.Image()
      pre.decoding = 'async'
      pre.src = runtime.mediaUrl(raw)
    } catch {
      // Best-effort neighbor prefetch.
    }
  }
}

watch(
  [activeShowcaseKey, stageImageSrc, stageShowVideo, stageVideoSrc, stageUsingFallback],
  () => {
    clearStageLoadingTimer()
    stageLoadRequestId += 1
    stageMediaReady.value = false
    stagePlaceholderFailed.value = false
    const hasTarget =
      !stageUsingFallback.value &&
      (stageShowVideo.value ? Boolean(stageVideoSrc.value) : Boolean(stageImageSrc.value))
    stageLoading.value = hasTarget
    if (hasTarget) {
      stageLoadTimeout = setTimeout(() => {
        stageLoading.value = false
      }, 15000)
    }
  },
)

watch([showcaseItems, activeShowcaseIndex], prefetchNeighborStages, { immediate: true })

const stageAlt = computed(() => {
  const example = activeExample.value
  if (example) return exampleAltFor(example)
  return heroAlt.value
})
const stageBlurActive = computed(() => {
  const example = activeExample.value
  if (example) return isExampleBlurred(example)
  return heroBlurActive.value
})
const stageBlurStyle = computed(() => {
  const example = activeExample.value
  if (example) return exampleBlurStyle(example)
  return heroBlurStyle.value
})
const stageNsfwLabel = computed(() => {
  const example = activeExample.value
  if (example) return nsfwLabelFor(example.nsfwLevel)
  return heroNsfwLabel.value
})
const previewTileSrc = computed(() => {
  if (previewSrc.value && !previewFailed.value) return previewSrc.value
  return fallbackSrc
})

/** Ambient blurred backdrop behind Fit-mode letterboxing; disabled while NSFW-blurred. */
const stageBackdropSrc = computed(() => {
  if (stageBlurActive.value || stageMediaFailed.value) return ''
  if (activeExample.value) return activeExample.value.isVideo ? '' : stageImageSrc.value
  if (showHeroVideo.value || usingFallback.value) return ''
  return heroSrc.value
})

function toggleStageFit(): void {
  stageFit.value = stageFit.value === 'contain' ? 'cover' : 'contain'
  writeStorage(STAGE_FIT_STORAGE_KEY, stageFit.value)
}

const lightboxItems = computed(() =>
  showcaseItems.value.map((item) => {
    if (item.kind === 'preview') {
      return {
        key: 'preview',
        src: heroSrc.value,
        videoSrc: previewSrc.value,
        alt: heroAlt.value,
        isVideo: showHeroVideo.value,
        blurred: heroBlurActive.value,
        nsfwLabel: heroNsfwLabel.value,
        badgeLabel: t('webui.detail.previewBadge', {}),
        caption: heroAlt.value,
        originalHref: previewSrc.value || undefined,
      }
    }
    const example = item.example as ModelDetailExample
    const mediaUrl = runtime.mediaUrl(example.url)
    return {
      key: example.key,
      src: mediaUrl || fallbackSrc,
      videoSrc: mediaUrl,
      alt: exampleAltFor(example),
      isVideo: example.isVideo,
      blurred: isExampleBlurred(example),
      nsfwLabel: nsfwLabelFor(example.nsfwLevel),
      badgeLabel: `${t('webui.detail.exampleLabel', {})} ${exampleOrdinal(example)} · ${
        example.source === 'custom'
          ? t('webui.detail.sourceCustom', {})
          : t('webui.detail.sourceCivitai', {})
      }`,
      caption: example.meta?.prompt || exampleAltFor(example),
      originalHref: exampleOriginalHref(example) || undefined,
    }
  }),
)

function openLightbox(): void {
  if (!stageItemsCanOpen()) return
  lightboxKey.value = activeFilmstripKey.value
  lightboxOpen.value = true
}

function stageItemsCanOpen(): boolean {
  return Boolean(detail.value)
}

function onLightboxSelect(key: string): void {
  lightboxKey.value = key
  selectShowcaseKey(key)
}

function revealByKey(key: string): void {
  if (key === 'preview') revealHero()
  else revealExample(key)
}

const contextMeta = computed(() => contextExample.value?.meta ?? null)
const contextParams = computed(() => {
  const meta = contextMeta.value
  if (!meta) return []
  const rows: { key: string; label: string; value: string }[] = [
    { key: 'steps', label: t('webui.detail.paramSteps', {}), value: meta.steps },
    { key: 'sampler', label: t('webui.detail.paramSampler', {}), value: meta.sampler },
    { key: 'cfg', label: t('modals.model.samplingPresets.cfg', {}), value: meta.cfgScale },
    { key: 'seed', label: t('webui.detail.paramSeed', {}), value: meta.seed },
    { key: 'size', label: t('webui.detail.paramSize', {}), value: meta.size },
    { key: 'clipSkip', label: t('webui.detail.paramClipSkip', {}), value: meta.clipSkip },
    { key: 'model', label: t('webui.detail.paramModel', {}), value: meta.model },
  ]
  return rows.filter((row) => row.value)
})
const contextParamsTooltip = computed(() =>
  contextParams.value.map((row) => `${row.label}: ${row.value}`).join('\n'),
)
const activeExampleRatingLabel = computed(() => ratingLabel(activeExample.value?.nsfwLevel ?? 0))
const contextRatingLabel = computed(() =>
  ratingLabel(activeExample.value?.nsfwLevel ?? detail.value?.previewNsfwLevel ?? 0),
)
const contextLink = computed<{ href: string; label: string } | null>(() => {
  const example = contextExample.value
  if (example) {
    if ((example.platform || 'civitai') !== 'custom' && (example.platform || 'civitai') !== 'civitai') {
      const externalUrl =
        String(rawDetails.value?.source_url || detail.value?.hfUrl || '').trim()
      if (externalUrl) {
        return { href: externalUrl, label: `Open on ${examplePlatformLabel(example)}` }
      }
    }
    const href = exampleOriginalHref(example)
    return href ? { href, label: t('webui.detail.openOriginal', {}) } : null
  }
  const previewUrl = previewSrc.value
  return previewUrl && !usingFallback.value
    ? { href: previewUrl, label: t('webui.detail.openOriginal', {}) }
    : null
})

function showcaseThumbSrc(example: ModelDetailExample | null | undefined): string {
  if (!example) return ''
  return example.showcaseThumbUrl || civitaiThumbnailUrl(example.url, 240) || example.thumbUrl || example.url
}

function isExampleBlurred(example: ModelDetailExample | null | undefined): boolean {
  if (!example) return false
  return shouldBlurPreview(example.nsfwLevel, props.settings) && !revealedExamples.value.has(example.key)
}

function exampleBlurStyle(example: ModelDetailExample | null | undefined): Record<string, string> | undefined {
  return isExampleBlurred(example) ? { '--lm-blur-px': `${blurPx.value}px` } : undefined
}

function showcaseItemLabel(item: ShowcaseItem): string {
  if (item.kind === 'preview') return t('webui.detail.viewPreview', {})
  return item.example ? exampleAltFor(item.example) : ''
}

function exampleSourceBadgeLabel(example: ModelDetailExample): string {
  if (example.archivedFromCivitai) return t('webui.detail.archivedBadge', {})
  if (example.source === 'custom') return t('modals.model.samplingPresets.custom', {})
  return examplePlatformLabel(example)
}

function showcaseItemBlurred(item: ShowcaseItem): boolean {
  if (item.kind === 'preview') return heroBlurActive.value
  return isExampleBlurred(item.example)
}

function showcaseItemThumb(item: ShowcaseItem): string {
  return showcaseThumbSrc(item.example)
}

function showcaseItemNsfwLabel(item: ShowcaseItem): string {
  if (item.kind === 'preview') return heroNsfwLabel.value
  return nsfwLabelFor(item.example?.nsfwLevel ?? 0)
}

function revealExample(key: string): void {
  const next = new Set(revealedExamples.value)
  next.add(key)
  revealedExamples.value = next
}

function revealStage(): void {
  if (activeExample.value) revealExample(activeExample.value.key)
  else revealHero()
}

function onStageImageError(): void {
  stageLoading.value = false
  stageMediaReady.value = false
  if (activeExample.value) {
    stageMediaFailed.value = true
    return
  }
  onPreviewError()
}

function selectShowcaseKey(key: string): void {
  if (key !== 'preview' && !examples.value.some((example) => example.key === key)) return
  selectedKey.value = key
  closeExampleMenu()
}

function stepShowcase(delta: number): void {
  const items = showcaseItems.value
  if (items.length < 2) return
  const nextIndex = activeShowcaseIndex.value + delta
  if (nextIndex < 0 || nextIndex >= items.length) return
  const next = items[nextIndex]
  if (next) selectShowcaseKey(next.key)
}

function scrollStageIntoViewOnNarrow(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
  if (!window.matchMedia('(max-width: 1023px)').matches) return
  void nextTick(() => {
    const el = stageEl.value
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  })
}

function selectExampleFromGrid(example: ModelDetailExample): void {
  selectShowcaseKey(example.key)
  scrollStageIntoViewOnNarrow()
}

function setExampleFilter(filter: ExampleFilter): void {
  exampleFilter.value = filter
  if (inspectorEl.value) inspectorEl.value.scrollTop = 0
}

const filteredEmptyLabel = computed(() => {
  if (!examples.value.length) return ''
  if (exampleFilter.value === 'custom') {
    return t('webui.detail.noCustomExamples', {})
  }
  if (exampleFilter.value === 'civitai') {
    return t('webui.detail.noCivitaiExamples', {})
  }
  return ''
})

watch(activeShowcaseKey, () => {
  stageMediaFailed.value = false
  void nextTick(() => {
    const active = filmstripEl.value?.querySelector<HTMLElement>(
      '[data-testid="detail-showcase-thumb"][aria-current="true"]',
    )
    active?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  })
})

watch(
  () => examples.value.map((example) => example.key).join('|'),
  () => {
    if (selectedKey.value !== 'preview' && !activeExample.value) selectedKey.value = 'preview'
    if (deleteTargetKey.value && !deleteTarget.value) {
      deleteTargetKey.value = null
      deleteError.value = null
    }
  },
)

/* ---------------------------------------------------------------------------
 * Example management actions (preview, rating, delete, import, menu)
 * ------------------------------------------------------------------------- */

const exampleMenuExample = computed<ModelDetailExample | null>(() => {
  if (!exampleMenu.key) return null
  return examples.value.find((example) => example.key === exampleMenu.key) ?? null
})
const exampleMenuIsPreviewSource = computed(
  () => Boolean(exampleMenuExample.value && exampleMenuExample.value.key === effectivePreviewSourceKey.value),
)

function isExampleRecipeImported(example: ModelDetailExample | null | undefined): boolean {
  if (!example) return false
  if (createdExampleRecipeKeys.has(example.key)) return true
  const cdnId = exampleCdnImageId(example)
  const statuses = exampleRecipeStatusQuery.data.value as
    | Record<string, ExampleRecipeImageStatus>
    | undefined
  return Boolean(cdnId && statuses?.[cdnId]?.in_library)
}

function isCreatingExampleRecipe(example: ModelDetailExample | null | undefined): boolean {
  return Boolean(example && creatingExampleRecipeKey.value === example.key)
}

function resolveShowcaseExample(key: string): ModelDetailExample | null {
  if (key === 'preview') return previewSourceExample.value
  return examples.value.find((example) => example.key === key) ?? null
}

const stageCanCreateRecipe = computed(() =>
  canExampleCreateRecipe(contextExample.value, modelHash.value),
)
const stageExampleRecipeImported = computed(() =>
  isExampleRecipeImported(contextExample.value),
)
const stageCreateRecipeBusy = computed(() =>
  isCreatingExampleRecipe(contextExample.value),
)
const lightboxCreateExample = computed(() =>
  resolveShowcaseExample(lightboxKey.value),
)
const lightboxCanCreateRecipe = computed(() =>
  canExampleCreateRecipe(lightboxCreateExample.value, modelHash.value),
)
const lightboxExampleRecipeImported = computed(() =>
  isExampleRecipeImported(lightboxCreateExample.value),
)
const lightboxCreateRecipeBusy = computed(() =>
  isCreatingExampleRecipe(lightboxCreateExample.value),
)
const exampleMenuCanCreateRecipe = computed(() =>
  canExampleCreateRecipe(exampleMenuExample.value, modelHash.value),
)
const exampleMenuRecipeImported = computed(() =>
  isExampleRecipeImported(exampleMenuExample.value),
)
const exampleMenuCreateRecipeBusy = computed(() =>
  isCreatingExampleRecipe(exampleMenuExample.value),
)

async function createRecipeFromExampleTarget(
  example: ModelDetailExample | null | undefined,
): Promise<void> {
  if (!example || creatingExampleRecipeKey.value) return
  if (!canExampleCreateRecipe(example, modelHash.value)) {
    toast.error(t('toast.recipes.createMissingData', {}))
    return
  }
  if (isExampleRecipeImported(example)) return

  const capturedKey = example.key
  const capturedCdnId = exampleCdnImageId(example)
  creatingExampleRecipeKey.value = capturedKey
  try {
    const result = await createRecipeFromExample(
      buildCreateRecipeFromExamplePayload(example, {
        modelHash: modelHash.value,
        modelName: detail.value?.fileName || detail.value?.modelName || modelHash.value,
        modelType: apiPrefix.value,
      }),
    )
    if (result?.success && result.recipe_id) {
      createdExampleRecipeKeys.add(capturedKey)
      if (capturedCdnId) {
        queryClient.setQueryData<Record<string, ExampleRecipeImageStatus>>(
          [
            ...EXAMPLE_RECIPE_STATUS_QUERY_KEY,
            exampleRecipeCdnIds.value.join(','),
          ],
          (old) => ({
            ...(old || {}),
            [capturedCdnId]: { in_library: true, recipe_id: result.recipe_id },
          }),
        )
      }
      void queryClient.invalidateQueries({ queryKey: ['recipes'] })
      toast.success(t('toast.recipes.created', {}))
    } else {
      toast.error(t('toast.recipes.createFailed', { error: result?.error || 'Unknown error' }))
    }
  } catch (error) {
    toast.error(
      t('toast.recipes.createError', {
        message: (error as Error)?.message || String(error),
      }),
    )
  } finally {
    if (creatingExampleRecipeKey.value === capturedKey) {
      creatingExampleRecipeKey.value = ''
    }
  }
}

function onExampleMenuCreateRecipe(key: string): void {
  const example = examples.value.find((entry) => entry.key === key) ?? null
  closeExampleMenu()
  void createRecipeFromExampleTarget(example)
}

function onLightboxCreateRecipe(key: string): void {
  void createRecipeFromExampleTarget(resolveShowcaseExample(key))
}
const deleteTarget = computed<ModelDetailExample | null>(() => {
  if (!deleteTargetKey.value) return null
  return examples.value.find((example) => example.key === deleteTargetKey.value) ?? null
})
const deleteDialogOpen = computed(() => Boolean(deleteTarget.value))
const deleteExampleName = computed(
  () => deleteTarget.value?.localFileName || deleteTarget.value?.customId || '',
)

function invalidateShowcaseCaches(): void {
  void queryClient.invalidateQueries({ queryKey: modelDetailQueryKey(apiPrefix.value, props.filePath) })
  void queryClient.invalidateQueries({ queryKey: ['lora', 'example-files'] })
  void queryClient.invalidateQueries({ queryKey: [apiPrefix.value, 'list'] })
}

function patchExampleLevel(example: ModelDetailExample, level: number): void {
  queryClient.setQueryData<LoraDetailsResponse>(modelDetailQueryKey(apiPrefix.value, props.filePath), (old) => {
    if (!old?.metadata?.civitai) return old
    const civitai = old.metadata.civitai
    const images =
      example.source === 'civitai' && Array.isArray(civitai.images)
        ? civitai.images.map((image, index) =>
            index === example.civitaiIndex ? { ...image, nsfwLevel: level } : image,
          )
        : civitai.images
    const customImages =
      example.source === 'custom' && Array.isArray(civitai.customImages)
        ? civitai.customImages.map((image) =>
            image.id === example.customId ? { ...image, nsfwLevel: level } : image,
          )
        : civitai.customImages
    return {
      ...old,
      metadata: { ...old.metadata, civitai: { ...civitai, images, customImages } },
    }
  })
}

async function updateExampleRating(example: ModelDetailExample, level: number): Promise<void> {
  if (ratingBusyKey.value) return
  if (!canManageExamples.value) {
    toast.error(
      t('webui.detail.ratingNeedsHash', {}),
    )
    return
  }
  ratingBusyKey.value = example.key
  const capturedFilePath = props.filePath
  try {
    const result = await setExampleNsfwLevel({
      modelHash: modelHash.value,
      nsfwLevel: level,
      source: example.source,
      ...(example.source === 'custom'
        ? { id: example.customId ?? undefined }
        : { index: example.civitaiIndex ?? undefined }),
    })
    // Apply the server's updated arrays when present, otherwise patch locally.
    queryClient.setQueryData<LoraDetailsResponse>(modelDetailQueryKey(apiPrefix.value, capturedFilePath), (old) => {
      if (!old?.metadata?.civitai) return old
      const civitai = old.metadata.civitai
      return {
        ...old,
        metadata: {
          ...old.metadata,
          civitai: {
            ...civitai,
            ...(result.regular_images ? { images: result.regular_images } : {}),
            ...(result.custom_images ? { customImages: result.custom_images } : {}),
          },
        },
      }
    })
    if (props.filePath === capturedFilePath && !result.regular_images && !result.custom_images) patchExampleLevel(example, level)
    if (props.filePath === capturedFilePath) {
    const nextRevealed = new Set(revealedExamples.value)
    nextRevealed.delete(example.key)
    revealedExamples.value = nextRevealed
    }
    toast.success(
      t('toast.contextMenu.contentRatingSet', { level: ratingLabel(level) }),
    )
  } catch (error) {
    const message = (error as Error)?.message || String(error)
    toast.error(
      t('toast.contextMenu.contentRatingFailed', { message }),
    )
  } finally {
    if (ratingBusyKey.value === example.key) ratingBusyKey.value = ''
  }
}

async function setPreviewFromExample(example: ModelDetailExample): Promise<void> {
  if (previewBusyKey.value) return
  if (example.key === effectivePreviewSourceKey.value) return
  const modelPath = targetFilePath.value
  if (!modelPath) {
    toast.error(t('webui.detail.setPreviewFailed', { message: 'Missing model path' }))
    return
  }
  previewBusyKey.value = example.key
  try {
    const sourcePayload: PreviewSource = exampleToPreviewSource(example)
    let result
    if (example.localUrl) {
      const blob = await fetchMediaBlob(example.localUrl)
      const filename =
        example.localFileName || (example.isVideo ? `preview-${example.customId || 'video'}.mp4` : `preview-${example.customId || 'image'}.jpg`)
      result = await modelApi.value.replacePreview(modelPath, blob, example.nsfwLevel, filename, sourcePayload)
    } else if (example.remoteUrl) {
      result = await modelApi.value.setPreviewFromUrl(modelPath, example.remoteUrl, example.nsfwLevel, sourcePayload)
    } else if (example.url) {
      result = await modelApi.value.setPreviewFromUrl(modelPath, example.url, example.nsfwLevel, sourcePayload)
    } else {
      throw new Error('No preview source available')
    }

    const savedSource = result.preview_source || sourcePayload
    if (result.preview_url) {
      const previewUrl = result.preview_url
      const previewNsfwLevel = result.preview_nsfw_level ?? example.nsfwLevel
      queryClient.setQueryData<LoraDetailsResponse>(modelDetailQueryKey(apiPrefix.value, modelPath), (old) => {
        if (!old?.metadata) return old
        return {
          ...old,
          metadata: {
            ...old.metadata,
            preview_url: previewUrl,
            preview_nsfw_level: previewNsfwLevel,
            preview_source: savedSource,
          },
        }
      })
    }
    // Keep the user on the example they just promoted; its button becomes
    // `Current preview` and its PREVIEW badge updates in place.
    if (props.filePath === modelPath) {
    previewSourceOverrideKey.value = example.key
    previewFailed.value = false
    stageMediaFailed.value = false
    heroRevealed.value = false
    }
    toast.success(t('toast.api.previewUpdated', {}))
    // The detail cache already holds the new preview URL/level; refresh only
    // the list thumbnails so the sheet never flashes the old preview.
    void queryClient.invalidateQueries({ queryKey: [apiPrefix.value, 'list'] })
  } catch (error) {
    const message = (error as Error)?.message || String(error)
    toast.error(
      t('webui.detail.setPreviewFailed', { message }),
    )
  } finally {
    if (previewBusyKey.value === example.key) previewBusyKey.value = ''
  }
}

function openExampleActions(
  example: ModelDetailExample,
  event: MouseEvent,
  initialView: ExampleMenuView = 'actions',
  align: 'left' | 'right' = 'right',
): void {
  if (!example) return
  closeExampleMenu()
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const rect = target?.getBoundingClientRect()
  const menuWidth = 224
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280
  const x = rect ? Math.max(8, align === 'left' ? rect.left : Math.min(rect.right - menuWidth, viewportWidth - menuWidth - 8)) : event.clientX
  const y = rect ? rect.bottom + 6 : event.clientY
  exampleMenu.open = true
  exampleMenu.key = example.key
  exampleMenu.x = x
  exampleMenu.y = y
  exampleMenu.initialView = initialView
}

function closeExampleMenu(): void {
  exampleMenu.open = false
  exampleMenu.key = ''
  exampleMenu.ratingOnly = false
}

function exampleOriginalHref(example: ModelDetailExample): string {
  return (
    example.source === 'civitai' && example.remoteUrl
      ? example.remoteUrl
      : runtime.mediaUrl(example.url)
  )
}

function openOriginalForExample(example: ModelDetailExample): void {
  const href = exampleOriginalHref(example)
  if (!href || typeof window === 'undefined') return
  window.open(href, '_blank', 'noopener,noreferrer')
}

function openPreviewRatingMenu(event: MouseEvent): void {
  if (previewRatingBusy.value || !targetFilePath.value) return
  closeExampleMenu()
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const rect = target?.getBoundingClientRect()
  const menuWidth = 224
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280
  exampleMenu.open = true
  exampleMenu.key = PREVIEW_RATING_MENU_KEY
  exampleMenu.ratingOnly = true
  exampleMenu.x = rect
    ? Math.max(8, Math.min(rect.left, viewportWidth - menuWidth - 8))
    : event.clientX
  exampleMenu.y = rect ? rect.bottom + 6 : event.clientY
  exampleMenu.initialView = 'rating'
}

async function copyExamplePrompt(example: ModelDetailExample): Promise<void> {
  const prompt = example.meta?.prompt || ''
  if (!prompt) return
  await copyValue(prompt, t('webui.detail.promptCopied', {}))
}

async function copyExampleNegative(example: ModelDetailExample): Promise<void> {
  const negative = example.meta?.negativePrompt || ''
  if (!negative) return
  await copyValue(negative, t('webui.detail.negativePromptCopied', {}))
}

function onExampleMenuClose(): void {
  closeExampleMenu()
}

function onExampleMenuSetPreview(key: string): void {
  const example = examples.value.find((entry) => entry.key === key)
  closeExampleMenu()
  if (example) void setPreviewFromExample(example)
}

function onExampleMenuCopyPrompt(key: string): void {
  const example = examples.value.find((entry) => entry.key === key)
  closeExampleMenu()
  if (example) void copyExamplePrompt(example)
}

function onExampleMenuSetRating(key: string, level: number): void {
  if (key === PREVIEW_RATING_MENU_KEY) {
    closeExampleMenu()
    void updatePreviewRating(level)
    return
  }
  const example = examples.value.find((entry) => entry.key === key)
  closeExampleMenu()
  if (example) void updateExampleRating(example, level)
}

function onExampleMenuOpenOriginal(key: string): void {
  const example = examples.value.find((entry) => entry.key === key)
  closeExampleMenu()
  if (example) openOriginalForExample(example)
}

function onExampleMenuDelete(key: string): void {
  closeExampleMenu()
  if (!examples.value.some((example) => example.key === key)) return
  deleteTargetKey.value = key
  deleteError.value = null
  deleteBusy.value = false
}

function requestDeleteExample(example: ModelDetailExample): void {
  closeExampleMenu()
  deleteTargetKey.value = example.key
  deleteError.value = null
  deleteBusy.value = false
}

/** Return focus to the tile's overflow trigger, or the next useful control. */
function restoreExampleFocus(key: string | null): void {
  void nextTick(() => {
    const moreButtons = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="detail-example-more"]'),
    )
    const trigger = key
      ? moreButtons.find((button) => button.getAttribute('data-example-key') === key)
      : null
    // Suppress :focus-visible on programmatic restore (Esc/cancel sets keyboard
     // modality); keyboard Tab/Arrow immediately re-enables visible focus.
    if (trigger) {
      trigger.focus({ preventScroll: true, focusVisible: false })
      return
    }
    const fallback =
      document.querySelector<HTMLElement>('[data-testid="detail-example-tile"]') ||
      document.querySelector<HTMLElement>('[data-testid="detail-import-open"]') ||
      document.querySelector<HTMLElement>('[data-testid="detail-gallery-open"]')
    fallback?.focus({ preventScroll: true, focusVisible: false })
  })
}

function cancelDeleteExample(): void {
  if (deleteBusy.value) return
  const key = deleteTargetKey.value
  deleteTargetKey.value = null
  deleteError.value = null
  restoreExampleFocus(key)
}

async function confirmDeleteExample(): Promise<void> {
  const target = deleteTarget.value
  if (!target || deleteBusy.value) return
  if (!modelHash.value || (!target.customId && !target.archivedFromCivitai)) {
    deleteError.value = t('webui.detail.deleteNeedsHash', {})
    return
  }
  deleteBusy.value = true
  deleteError.value = null
  const capturedFilePath = props.filePath
  const capturedHash = modelHash.value
  try {
    const result = target.customId
      ? await deleteExampleImage(capturedHash, target.customId)
      : await deleteExampleImage(capturedHash, null, defaultHttp, {
          localFile: target.localFileName,
          url: target.remoteUrl || undefined,
        })
    queryClient.setQueryData<LoraDetailsResponse>(modelDetailQueryKey(apiPrefix.value, capturedFilePath), (old) => {
      if (!old?.metadata?.civitai) return old
      const civitai = old.metadata.civitai
      const customImages = target.customId
        ? (result.custom_images ?? (Array.isArray(civitai.customImages) ? civitai.customImages : [])).filter(
            (image) => image.id !== target.customId,
          )
        : civitai.customImages
      const images =
        !target.customId && target.archivedFromCivitai
          ? (result.regular_images ??
            (Array.isArray(civitai.images)
              ? civitai.images.filter(
                  (image) =>
                    !(
                      image?.archivedFromCivitai &&
                      target.localFileName &&
                      image.localFile === target.localFileName
                    ),
                )
              : civitai.images))
          : civitai.images
      return { ...old, metadata: { ...old.metadata, civitai: { ...civitai, images, customImages } } }
    })
    queryClient.setQueryData<ExampleImageFile[]>(['lora', 'example-files', capturedHash], (old) => {
      if (!Array.isArray(old)) return old
      return old.filter(
        (file) => file.name !== target.localFileName && !file.name.startsWith(`custom_${target.customId}`),
      )
    })
    if (props.filePath === capturedFilePath) {
    if (selectedKey.value === target.key) selectedKey.value = 'preview'
    if (effectivePreviewSourceKey.value === target.key) {
      // The preview file itself stays; it just no longer maps to an example.
      previewSourceOverrideKey.value = null
    }
    deleteTargetKey.value = null
    }
    restoreExampleFocus(target.key)
    toast.success(t('webui.detail.exampleDeleted', {}))
    invalidateShowcaseCaches()
  } catch (error) {
    deleteError.value = (error as Error)?.message || String(error)
  } finally {
    deleteBusy.value = false
  }
}

function openImportDialog(): void {
  closeExampleMenu()
  importOpen.value = true
}

function closeImportDialog(): void {
  importOpen.value = false
  activeTab.value = 'examples'
}

function onExamplesImported(summary: { count: number; errors: string[] }): void {
  if (summary.count > 0) {
    activeTab.value = 'examples'
    exampleFilter.value = 'all'
    selectedKey.value = 'preview'
    invalidateShowcaseCaches()
    toast.success(
      summary.count === 1
        ? t('webui.detail.importedCountOne', { count: summary.count })
        : t('webui.detail.importedCount', { count: summary.count }),
    )
  }
}

function onImportOpenSettings(): void {
  closeImportDialog()
  activeTab.value = 'examples'
  // Open the native Settings Library section on the example root field (F09 S1).
  ui.openSettings('library', 'example_images_path')
}

function resetShowcaseState(): void {
  versionsTabMounted.value = false
  versionHasUpdateOverride.value = null
  previewRatingBusy.value = false
  clearTriggerCopyTimers()
  selectedKey.value = 'preview'
  previewSourceOverrideKey.value = undefined
  lightboxOpen.value = false
  lightboxKey.value = 'preview'
  exampleFilter.value = 'all'
  stageMediaFailed.value = false
  stagePlaceholderFailed.value = false
  stageLoading.value = false
  stageMediaReady.value = false
  stageLoadRequestId += 1
  clearStageLoadingTimer()
  previewBusyKey.value = ''
  ratingBusyKey.value = ''
  deleteTargetKey.value = null
  deleteBusy.value = false
  deleteError.value = null
  importOpen.value = false
  exampleMenu.open = false
  exampleMenu.key = ''
}

/* ---------------------------------------------------------------------------
 * Clipboard actions
 * ------------------------------------------------------------------------- */

async function copyValue(value: string, message: string): Promise<boolean> {
  if (!value) return false
  try {
    await copyText(value)
    toast.success(message)
    return true
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}))
    return false
  }
}

const triggerCopyTimers = new Map<string, ReturnType<typeof setTimeout>>()

function clearTriggerCopyTimers(): void {
  for (const timer of triggerCopyTimers.values()) clearTimeout(timer)
  triggerCopyTimers.clear()
}

async function onCopyTriggerWord(word: string): Promise<void> {
  await copyValue(word, t('webui.detail.triggerWordCopied', { word }))
}

function scheduleTriggerWordCopy(word: string): void {
  const existing = triggerCopyTimers.get(word)
  if (existing) clearTimeout(existing)
  triggerCopyTimers.set(
    word,
    setTimeout(() => {
      triggerCopyTimers.delete(word)
      void onCopyTriggerWord(word)
    }, 220),
  )
}

function onTriggerChipDoubleClick(word: string, index: number, event: MouseEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const pendingCopy = triggerCopyTimers.get(word)
  if (pendingCopy) {
    clearTimeout(pendingCopy)
    triggerCopyTimers.delete(word)
  }
  clearTriggerCopyTimers()
  const target = event.currentTarget
  startInlineEdit('triggers', target, index)
}

async function updatePreviewRating(level: number): Promise<void> {
  if (previewRatingBusy.value) return
  const fp = targetFilePath.value
  if (!fp) return
  previewRatingBusy.value = true
  try {
    await modelApi.value.saveMetadata(fp, { preview_nsfw_level: level })
    if (props.filePath === fp) {
      queryClient.setQueryData<LoraDetailsResponse>(modelDetailQueryKey(apiPrefix.value, fp), (old) =>
        old
          ? { ...old, metadata: { ...old.metadata, preview_nsfw_level: level } }
          : old,
      )
      void queryClient.invalidateQueries({ queryKey: [apiPrefix.value, 'list'] })
    }
    toast.success(t('toast.contextMenu.contentRatingSet', { level: ratingLabel(level) }))
  } catch (error) {
    const message = (error as Error)?.message || String(error)
    toast.error(t('toast.contextMenu.contentRatingFailed', { message }))
  } finally {
    previewRatingBusy.value = false
  }
}


/* ---------------------------------------------------------------------------
 * Actions and emits
 * ------------------------------------------------------------------------- */

function onToggleFavorite(): void {
  if (props.favoritePending) return
  if (!targetFilePath.value) return
  emit('toggle-favorite', targetFilePath.value, !effectiveFavorite.value)
}

/* ---------------------------------------------------------------------------
 * S4: Native Edit Metadata drawer, rename, link dialogs and Lightbox image send
 * ------------------------------------------------------------------------- */
function onRichVersionOpenWizard(version: UpdateVersionItem, target: 'review' | 'files' | 'destination' = 'review'): void {
  const modelId = detail.value?.modelId
  if (!modelId) return
  const url = buildCivitaiModelUrl(modelId, version.versionId, civitaiHostFromSettings(props.settings)) || ''
  const folder = detail.value?.folder || ''
  const modelName = detail.value?.modelName || detail.value?.title || ''
  downloadWizardState.openForVersion(url, folder, target, modelName)
}

function onRichVersionsBatchDownload(versionIds: number[]): void {
  const modelId = detail.value?.modelId
  if (!modelId || !versionIds.length) return
  const urls = versionIds
    .map((id) => buildCivitaiModelUrl(modelId, id, civitaiHostFromSettings(props.settings)))
    .filter((url): url is string => Boolean(url))
  const folder = detail.value?.folder || ''
  const modelName = detail.value?.modelName || detail.value?.title || ''
  downloadWizardState.openMultiVersions(urls, folder, modelName)
}

async function onRichVersionDeleted(filePath: string, replacementFilePath?: string): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: [apiPrefix.value] }),
    queryClient.invalidateQueries({ queryKey: modelFolderTreeKey(apiPrefix.value) }),
  ])
  if (filePath && (filePath === targetFilePath.value || filePath === props.filePath)) {
    if (replacementFilePath && replacementFilePath !== filePath) {
      emit('path-changed', replacementFilePath)
    } else {
      emit('close')
    }
  } else {
    void detailsQuery.refetch()
  }
}

/* Field-scoped inline editing on Overview (one field open at a time). */
type InlineField = InlineEditField

const activeInlineField = ref<InlineField | null>(null)
const inlineDraft = ref('')
const inlineBusy = ref(false)
const inlineError = ref('')
let inlineReturnFocus: HTMLElement | null = null

const tagDrafts = ref<string[]>([])
const tagInputDraft = ref('')
const tagPrioritySuggestions = ref<string[]>([])
const tagSuggestionsLoading = ref(false)
const baseComboRef = ref<InstanceType<typeof BaseModelCombobox> | null>(null)
const triggerDraft = ref<string[]>([])
const triggerInputDraft = ref('')
const triggerSuggestionsRaw = ref<Array<{ word: string; frequency: number; isClassToken: boolean }>>([])
const triggerSuggestionsLoading = ref(false)
const triggerSuggestionsError = ref(false)
const showAllTriggerSuggestions = ref(false)
const triggerFocusOriginals = new Map<number, string>()
const tagSort = useChipPointerSort({
  items: tagDrafts,
  chipAttr: 'data-tag-sort-chip',
  itemSelector: '.lm-tag-edit-chip',
  isDisabled: () => inlineBusy.value,
})
const tagSortListEl = tagSort.listEl
const tagSortDrag = tagSort.sortDrag
const tagRenderSlots = tagSort.renderSlots
const onTagHandlePointerDown = tagSort.onHandlePointerDown

const triggerSort = useChipPointerSort({
  items: triggerDraft,
  chipAttr: 'data-trigger-sort-chip',
  itemSelector: '.lm-trig-edit-chip',
  isDisabled: () => inlineBusy.value,
  onCommit: () => { triggerFocusOriginals.clear() },
})
const triggerEditListEl = triggerSort.listEl
const triggerSortDrag = triggerSort.sortDrag
const triggerRenderSlots = triggerSort.renderSlots
const onTriggerHandlePointerDown = triggerSort.onHandlePointerDown
const finishTriggerSort = triggerSort.finishSort
const cleanupTriggerSort = triggerSort.cleanup
const usageDraft = reactive<UsageDraftValues>({ strength: '', clipStrength: '', strengthMin: '', strengthMax: '', clipSkip: '' })
const baseInferenceText = computed(() => {
  const current = detail.value
  return `${current?.fileName || ''} ${current?.modelName || ''}`.trim()
})

function handleBaseComboEscape(event: KeyboardEvent): boolean {
  return baseComboRef.value?.handleEscape(event) ?? false
}

function onUsageRangeFieldInput(event: Event): void {
  const raw = (event.target as HTMLInputElement | null)?.value || ''
  const match = USAGE_RANGE_RE.exec(raw)
  if (!match) return
  usageDraft.strengthMin = match[1]!
  usageDraft.strengthMax = match[2]!
}
const inlineBaseline = ref('')
let pendingDiscardAction: (() => void) | null = null
let discardReturnFocus: HTMLElement | null = null

const FIELD_RETURN_SELECTOR: Record<InlineField, string> = {
  model: '[data-testid="detail-edit-model-name"]',
  version: '[data-testid="detail-edit-version-name"]',
  file: '[data-testid="detail-edit-file-name"]',
  base: '[data-testid="detail-edit-base-model"]',
  tags: '[data-testid="detail-add-tag"]',
  triggers: '[data-testid="detail-edit-triggers"]',
  usage: '[data-testid="detail-usage-tips-add"]',
  notes: '[data-testid="detail-notes-edit"], [data-testid="detail-notes-empty"]',
  modelDescription: '[data-testid="detail-model-description-edit"]',
}

const triggersExpanded = ref(false)
const notesExpanded = ref(false)
const aboutExpanded = ref(false)
const promptExpanded = ref(false)
const negativePromptExpanded = ref(false)
const triggerListEl = ref<HTMLElement | null>(null)
const triggerOverflow = ref(false)
const notesBodyEl = ref<HTMLElement | null>(null)
const notesOverflow = ref(false)
const aboutBodyEl = ref<HTMLElement | null>(null)
const aboutOverflow = ref(false)
const promptBodyEl = ref<HTMLElement | null>(null)
const promptOverflow = ref(false)
const negativePromptBodyEl = ref<HTMLElement | null>(null)
const negativePromptOverflow = ref(false)

const copiedKey = ref('')
let copiedTimer: ReturnType<typeof setTimeout> | null = null
const locationBusy = ref(false)
const sidecarLocationBusy = ref(false)
const hashBusy = ref(false)
const hashOverrideSha = ref('')
const hashError = ref('')

const notesEditing = computed(() => activeInlineField.value === 'notes')
const notesBusy = computed(() => inlineBusy.value)
const notesError = computed(() => inlineError.value)

const headingModelName = computed(() => {
  const current = detail.value
  if (!current) return ''
  return current.modelName || stripModelExtension(current.fileName) || current.title
})
const displayFileStem = computed(() => {
  const current = detail.value?.fileName || targetFilePath.value.split(/[\\/]/).pop() || ''
  return stripModelExtension(current)
})
const actualDiskFileName = computed(() => {
  const base = targetFilePath.value.split(/[\\/]/).pop()
  return base || detail.value?.fileName || ''
})
const fileExtensionSuffix = computed(() => {
  const name = targetFilePath.value.split(/[\\/]/).pop() || ''
  const idx = name.lastIndexOf('.')
  return idx > 0 ? name.slice(idx) : ''
})
const compactLocationLabel = computed(() => compactLocation(detail.value?.location || ''))
const isCentralizedSidecar = computed(
  () => (props.settings?.sidecar_storage_mode ?? ui.settings?.sidecar_storage_mode) === 'centralized',
)
const capabilities = computed(() => overviewCapabilityFlags(props.resourceKind, detail.value?.triggerWords.length ?? 0))
const licenseIcons = computed(() =>
  buildLicenseIcons(
    detail.value?.licenseModel,
    props.settings?.use_new_license_icons !== false,
    (key, params, fallback) => t(key, params, fallback),
  ),
)
const TRIGGER_SUGGESTION_PREVIEW_COUNT = 16
const usedTriggerWordSet = computed(() => new Set(triggerDraft.value))
const visibleTriggerSuggestions = computed(() =>
  showAllTriggerSuggestions.value
    ? triggerSuggestionsRaw.value
    : triggerSuggestionsRaw.value.slice(0, TRIGGER_SUGGESTION_PREVIEW_COUNT),
)
const isLazyHashPending = computed(() => {
  if (effectiveSha.value) return false
  const status = (detail.value?.hashStatus || '').toLowerCase()
  return status === 'pending' || status === 'calculating' || status === 'failed'
})
const effectiveSha = computed(() => hashOverrideSha.value || detail.value?.sha256 || '')
const effectiveShaShort = computed(() => {
  const sha = effectiveSha.value
  if (sha) return sha.length > 16 ? `${sha.slice(0, 8)}…${sha.slice(-6)}` : sha
  return '—'
})
const validModelId = computed(() => validIdValue(detail.value?.modelId))
const validVersionId = computed(() => validIdValue(detail.value?.versionId))

function validIdValue(value: number | null | undefined): boolean {
  return value !== null && value !== undefined && String(value).trim() !== '' && String(value) !== '0'
}

function licenseIconStyle(icon: string): Record<string, string> {
  return { '--license-icon-image': `url('${runtime.assetUrl(`/loras_static/images/tabler/${icon}`)}')` }
}

function clearInlineEditorState(): void {
  activeInlineField.value = null
  inlineDraft.value = ''
  inlineBaseline.value = ''
  inlineError.value = ''
  triggerFocusOriginals.clear()
  triggerSuggestionsLoading.value = false
  triggerSuggestionsError.value = false
  tagDrafts.value = []
  tagInputDraft.value = ''
  tagSuggestionsLoading.value = false
  triggerDraft.value = []
  triggerInputDraft.value = ''
  cleanupTriggerSort()
  tagSort.cleanup()
  inlineReturnFocus = null
}

function resetInlineState(force = false): void {
  if (!force && inlineBusy.value) return
  inlineBusy.value = false
  discardConfirmOpen.value = false
  pendingDiscardAction = null
  discardReturnFocus = null
  clearInlineEditorState()
}

function checkInlineOverflows(): void {
  const tl = triggerListEl.value
  triggerOverflow.value = tl ? tl.scrollHeight > tl.clientHeight + 2 : false
  const nb = notesBodyEl.value
  notesOverflow.value = nb ? nb.scrollHeight > nb.clientHeight + 2 : false
  const ab = aboutBodyEl.value
  aboutOverflow.value = ab ? ab.scrollHeight > ab.clientHeight + 2 : false
  const pb = promptBodyEl.value
  promptOverflow.value = pb ? pb.scrollHeight > pb.clientHeight + 2 : false
  const npb = negativePromptBodyEl.value
  negativePromptOverflow.value = npb ? npb.scrollHeight > npb.clientHeight + 2 : false
}

function serializeInlineDraft(field: InlineField): string {
  if (field === 'tags') return JSON.stringify({ tags: tagDrafts.value, input: tagInputDraft.value.trim() })
  if (field === 'triggers') return JSON.stringify({ words: triggerDraft.value, input: triggerInputDraft.value.trim() })
  if (field === 'usage') return JSON.stringify({ ...usageDraft })
  return inlineDraft.value
}

const inlineDirty = computed(() =>
  Boolean(activeInlineField.value) &&
  serializeInlineDraft(activeInlineField.value as InlineField) !== inlineBaseline.value,
)

function restoreInlineTriggerFocus(field: InlineField | null, returnEl: HTMLElement | null): void {
  const fallback = field
    ? inspectorEl.value?.querySelector<HTMLElement>(FIELD_RETURN_SELECTOR[field]) ?? null
    : null
  const target = returnEl?.isConnected ? returnEl : fallback
  target?.focus({ preventScroll: true })
}

function requestDiscardConfirmation(action: () => void): void {
  if (discardConfirmOpen.value) return
  pendingDiscardAction = action
  discardReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : inlineReturnFocus
  discardConfirmOpen.value = true
}

function cancelDiscardConfirm(): void {
  if (!discardConfirmOpen.value) return
  discardConfirmOpen.value = false
  overlayDismissed = false
  pendingDiscardAction = null
  const returnEl = discardReturnFocus
  discardReturnFocus = null
  void nextTick(() => {
    if (returnEl?.isConnected) returnEl.focus({ preventScroll: true })
  })
}

function confirmDiscardAndRun(): void {
  if (!discardConfirmOpen.value) return
  const action = pendingDiscardAction
  pendingDiscardAction = null
  discardReturnFocus = null
  discardConfirmOpen.value = false
  resetInlineState(true)
  action?.()
}

function startInlineEdit(field: InlineField, trigger?: EventTarget | null, focusIndex?: number): void {
  if (activeInlineField.value === field) return
  if (activeInlineField.value && inlineDirty.value) {
    requestDiscardConfirmation(() => beginInlineEdit(field, trigger, focusIndex))
    return
  }
  beginInlineEdit(field, trigger, focusIndex)
}

function beginInlineEdit(field: InlineField, trigger?: EventTarget | null, focusIndex?: number): void {
  const current = detail.value
  if (!current || inlineBusy.value) return
  clearInlineEditorState()
  inlineReturnFocus =
    trigger instanceof HTMLElement
      ? trigger
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
  activeInlineField.value = field

  switch (field) {
    case 'model':
      inlineDraft.value = current.modelName || headingModelName.value
      break
    case 'version':
      inlineDraft.value = current.versionName || ''
      break
    case 'file':
      inlineDraft.value = displayFileStem.value
      break
    case 'base':
      inlineDraft.value = current.baseModel || ''
      break
    case 'tags': {
      tagDrafts.value = [...current.tags]
      tagPrioritySuggestions.value = []
      tagSuggestionsLoading.value = true
      void fetchPriorityTags(undefined, priorityTagModelType.value)
        .then((tags) => {
          if (activeInlineField.value === 'tags') tagPrioritySuggestions.value = tags || []
        })
        .catch(() => {})
        .finally(() => {
          tagSuggestionsLoading.value = false
        })
      break
    }
    case 'triggers': {
      triggerDraft.value = [...current.triggerWords]
      triggerSuggestionsRaw.value = []
      triggerSuggestionsLoading.value = false
      triggerSuggestionsError.value = false
      showAllTriggerSuggestions.value = false
      const fp = targetFilePath.value
      if (fp) {
        triggerSuggestionsLoading.value = true
        void fetchTrainedWords(fp)
          .then(({ trainedWords, classTokens }) => {
            if (activeInlineField.value !== 'triggers' || targetFilePath.value !== fp) return
            const seen = new Set<string>()
            const combined: Array<{ word: string; frequency: number; isClassToken: boolean }> = []
            for (const token of classTokens) {
              if (!token || seen.has(token)) continue
              seen.add(token)
              combined.push({ word: token, frequency: 0, isClassToken: true })
            }
            const sorted = [...trainedWords].sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))
            for (const [word, freq] of sorted) {
              if (!word || seen.has(word)) continue
              seen.add(word)
              combined.push({ word, frequency: Number(freq) || 0, isClassToken: false })
            }
            triggerSuggestionsRaw.value = combined
          })
          .catch(() => {
            if (activeInlineField.value === 'triggers' && targetFilePath.value === fp) triggerSuggestionsError.value = true
          })
          .finally(() => {
            if (targetFilePath.value === fp) triggerSuggestionsLoading.value = false
          })
      }
      break
    }
    case 'usage':
      Object.assign(usageDraft, usageDraftFromTips(current.usageTips))
      break
    case 'notes':
      inlineDraft.value = current.notes || ''
      break
    case 'modelDescription':
      inlineDraft.value = current.modelDescription || ''
      break
  }
  inlineBaseline.value = serializeInlineDraft(field)

  void nextTick(() => {
    let focusTarget: HTMLElement | null = null
    if (field === 'triggers' && typeof focusIndex === 'number') {
      focusTarget = inspectorEl.value?.querySelector<HTMLElement>(`[data-testid="detail-trigger-chip-input"][data-index="${focusIndex}"]`) ?? null
    } else if (field === 'triggers') {
      focusTarget = inspectorEl.value?.querySelector<HTMLElement>('[data-testid="detail-trigger-add-input"]') ?? null
    } else if (field === 'tags') {
      focusTarget = inspectorEl.value?.querySelector<HTMLElement>('[data-testid="detail-tag-input"]') ?? null
    } else {
      focusTarget = inspectorEl.value?.querySelector<HTMLElement>('[data-inline-input="true"]') ?? null
    }
    focusTarget?.focus()
    if (focusTarget instanceof HTMLInputElement) focusTarget.select()
    if (field === 'base') baseComboRef.value?.openListbox()
    void nextTick(checkInlineOverflows)
  })
}

function cancelInlineEdit(): void {
  if (inlineBusy.value) return
  const field = activeInlineField.value
  const returnEl = inlineReturnFocus
  clearInlineEditorState()
  void nextTick(() => restoreInlineTriggerFocus(field, returnEl))
}

function startNotesEdit(event?: Event): void {
  startInlineEdit('notes', event?.currentTarget ?? null)
}

function cancelNotesEdit(): void {
  cancelInlineEdit()
}

const priorityTagModelType = computed(() => {
  if (props.resourceKind === 'checkpoints') return 'checkpoint'
  if (props.resourceKind === 'embeddings') return 'embedding'
  return 'lora'
})

const tagCustomSuggestions = computed(() => {
  const settingsRecord = (props.settings || ui.settings || {}) as Record<string, unknown>
  const raw = typeof settingsRecord.tag_sort_order === 'string' ? settingsRecord.tag_sort_order : ''
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of raw.replace(/\n/g, ',').split(',')) {
    const tag = part.trim()
    const key = tag.toLowerCase()
    if (!tag || seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  return out
})

const allTagSuggestions = computed(() => {
  const out: string[] = []
  const seen = new Set<string>()
  for (const tag of [...tagCustomSuggestions.value, ...tagPrioritySuggestions.value]) {
    const key = tag.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(tag.trim())
  }
  return out
})

const tagDraftLowerSet = computed(() => new Set(tagDrafts.value.map((tag) => tag.toLowerCase())))

function appendTagValues(rawValues: string[]): boolean {
  const incoming = rawValues.map((value) => value.trim().toLowerCase()).filter(Boolean)
  if (!incoming.length) return true
  if (incoming.some((tag) => tag.length > 30)) {
    inlineError.value = t('modelTags.validation.maxLength', {})
    return false
  }
  const seenBatch = new Set<string>()
  for (const tag of incoming) {
    if (seenBatch.has(tag) || tagDraftLowerSet.value.has(tag)) {
      inlineError.value = t('modelTags.validation.duplicate', {})
      return false
    }
    seenBatch.add(tag)
  }
  if (tagDrafts.value.length + incoming.length > 30) {
    inlineError.value = t('modelTags.validation.maxCount', {})
    return false
  }
  tagDrafts.value = [...tagDrafts.value, ...incoming]
  inlineError.value = ''
  return true
}

function addTagInputTokens(): boolean {
  const parts = tagInputDraft.value.split(',').map((part) => part.trim()).filter(Boolean)
  if (!parts.length) return true
  if (!appendTagValues(parts)) return false
  tagInputDraft.value = ''
  return true
}

function applyTagSuggestion(tag: string): void {
  if (!appendTagValues([tag])) return
  void nextTick(() => inspectorEl.value?.querySelector<HTMLInputElement>('[data-testid="detail-tag-input"]')?.focus())
}

function removeTagDraft(tag: string): void {
  tagDrafts.value = tagDrafts.value.filter((item) => item !== tag)
  inlineError.value = ''
}

function onTagDraftKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault()
    addTagInputTokens()
  } else if (event.key === 'Backspace' && !tagInputDraft.value && tagDrafts.value.length) {
    tagDrafts.value = tagDrafts.value.slice(0, -1)
  }
}

function triggerValidationMessages() {
  return {
    tooMany: () => t('toast.triggerWords.tooMany', {}),
    tooLong: () => t('toast.triggerWords.tooLong', {}),
    empty: (index: number) =>
      t('webui.detail.triggerEmptyPhrase', { index }),
    duplicate: (word: string) =>
      t('webui.detail.triggerDuplicatePhrase', { word }),
  }
}

function addTriggerPhrase(): boolean {
  const value = triggerInputDraft.value.trim().replace(/\s*\n+\s*/g, ' ')
  if (!value) return true
  const result = validateTriggerWords([...triggerDraft.value, value], triggerValidationMessages())
  if (result.error) {
    inlineError.value = result.error
    return false
  }
  triggerDraft.value = result.words
  triggerInputDraft.value = ''
  inlineError.value = ''
  return true
}

function removeTriggerAt(index: number): void {
  triggerFocusOriginals.clear()
  triggerDraft.value = triggerDraft.value.filter((_, idx) => idx !== index)
}

function applyTriggerSuggestion(word: string): void {
  if (usedTriggerWordSet.value.has(word)) return
  const result = validateTriggerWords([...triggerDraft.value, word], triggerValidationMessages())
  if (result.error) {
    inlineError.value = result.error
    return
  }
  inlineError.value = ''
  triggerDraft.value = result.words
  void nextTick(() => {
    inspectorEl.value?.querySelector<HTMLInputElement>('[data-testid="detail-trigger-add-input"]')?.focus()
  })
}

function onTriggerChipFocus(index: number): void {
  triggerFocusOriginals.set(index, triggerDraft.value[index] ?? '')
}

function commitChipInputAndAdvance(index: number): void {
  const cleaned = (triggerDraft.value[index] || '').trim().replace(/\s*\n+\s*/g, ' ')
  if (cleaned !== triggerDraft.value[index]) {
    triggerDraft.value = triggerDraft.value.map((word, idx) => (idx === index ? cleaned : word))
  }
  void nextTick(() => {
    const target = index + 1 < triggerDraft.value.length
      ? inspectorEl.value?.querySelector<HTMLInputElement>(`[data-testid="detail-trigger-chip-input"][data-index="${index + 1}"]`)
      : inspectorEl.value?.querySelector<HTMLInputElement>('[data-testid="detail-trigger-add-input"]')
    target?.focus()
    target?.select()
  })
}

function handleChipInputEscape(event: KeyboardEvent): boolean {
  if (event.key !== 'Escape' || activeInlineField.value !== 'triggers') return false
  const target = event.target as HTMLElement | null
  if (!target || target.getAttribute?.('data-testid') !== 'detail-trigger-chip-input') return false
  const index = Number(target.getAttribute('data-index'))
  if (!Number.isInteger(index) || index < 0 || index >= triggerDraft.value.length) return false
  const original = triggerFocusOriginals.get(index)
  if (original === undefined || triggerDraft.value[index] === original) return false
  triggerDraft.value = triggerDraft.value.map((word, idx) => (idx === index ? original : word))
  inlineError.value = ''
  event.preventDefault()
  event.stopPropagation()
  return true
}

async function saveInlineEdit(): Promise<void> {
  const field = activeInlineField.value
  const current = detail.value
  const fp = targetFilePath.value
  if (!field || !current || !fp || inlineBusy.value) return

  inlineError.value = ''
  let patch: Record<string, unknown> = {}
  const stemForRename = field === 'file' ? stripModelExtension(inlineDraft.value.trim()) : ''

  if (field === 'model') {
    const value = inlineDraft.value.trim()
    if (!value) {
      inlineError.value = t('webui.detail.modelNameRequired', {})
      return
    }
    if (value.length > MAX_MODEL_NAME_LENGTH) {
      inlineError.value = t('webui.detail.modelNameTooLong', { max: MAX_MODEL_NAME_LENGTH })
      return
    }
    patch = { model_name: value }
  } else if (field === 'version') {
    const value = inlineDraft.value.trim()
    if (!value || value.length > 100) {
      inlineError.value = t('webui.detail.versionNameInvalid', {})
      return
    }
    patch = { civitai: { name: value } }
  } else if (field === 'file') {
    if (!stripModelExtension(stemForRename).trim()) {
      inlineError.value = t('toast.models.filenameCannotBeEmpty', {})
      return
    }
    if (validateFileStem(stemForRename)) {
      inlineError.value = t('settings.filenameTemplates.validation.invalidChars', {})
      return
    }
  } else if (field === 'base') {
    patch = { base_model: inlineDraft.value.trim() }
  } else if (field === 'tags') {
    if (tagInputDraft.value.trim() && !addTagInputTokens()) return
    if (!inlineDirty.value) {
      cancelInlineEdit()
      return
    }
    patch = { tags: [...tagDrafts.value] }
  } else if (field === 'modelDescription') {
    patch = { modelDescription: inlineDraft.value }
  } else if (field === 'triggers') {
    if (triggerInputDraft.value.trim() && !addTriggerPhrase()) return
    const result = validateTriggerWords(triggerDraft.value, triggerValidationMessages())
    if (result.error) {
      inlineError.value = result.error
      return
    }
    patch = { civitai: { trainedWords: result.words } }
  } else if (field === 'usage') {
    const result = buildUsageTipsFromDraft(current.usageTips, usageDraft, {
      labels: {
        strength: t('modals.model.usageTips.strength', {}),
        clipStrength: t('modals.model.usageTips.clipStrength', {}),
        clipSkip: t('modals.model.usageTips.clipSkip', {}),
        min: t('modals.model.usageTips.strengthMin', {}),
        max: t('modals.model.usageTips.strengthMax', {}),
      },
      number: (label) => t('webui.detail.usageNumberInvalid', { label }),
      integer: (label) => t('webui.detail.usageIntegerInvalid', { label }),
      rangeOrder: () => t('webui.detail.usageRangeOrderInvalid', {}),
    })
    if (result.error || !result.tips) {
      inlineError.value = result.error || t('webui.metadata.saveFailed', {})
      return
    }
    patch = { usage_tips: JSON.stringify(result.tips) }
  } else if (field === 'notes') {
    patch = { notes: inlineDraft.value }
  }

  inlineBusy.value = true
  try {
    let renamedPath = ''
    if (field === 'file') {
      const res = await modelApi.value.renameFile(fp, stemForRename)
      renamedPath = res.new_file_path || ''
      if (!renamedPath) throw new Error(t('webui.metadata.renameFailed', {}))
    } else {
      const res = await modelApi.value.saveMetadata(fp, patch)
      if (res && (res as { success?: boolean }).success === false) {
        throw new Error(String((res as { error?: string }).error || t('webui.metadata.saveFailed', {})))
      }
    }
    const refreshes = [
      queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix.value) }),
      queryClient.invalidateQueries({ queryKey: [apiPrefix.value] }),
    ]
    if (field === 'model' || field === 'file') {
      refreshes.push(queryClient.invalidateQueries({ queryKey: ['recipes'] }))
    }
    await Promise.allSettled(refreshes)
    const returnEl = inlineReturnFocus
    clearInlineEditorState()
    void nextTick(() => restoreInlineTriggerFocus(field, returnEl))
    if (renamedPath && renamedPath !== fp) emit('path-changed', renamedPath)
    toast.success(t('webui.metadata.saved', {}))
  } catch (error) {
    inlineError.value =
      (error as Error)?.message || t('webui.metadata.saveFailed', {})
  } finally {
    inlineBusy.value = false
  }
}

async function copyInlineValue(key: string, value: string, message?: string): Promise<void> {
  if (!value) return
  const ok = await copyValue(
    value,
    message || t('toast.api.copiedToClipboard', {}),
  )
  if (!ok) return
  copiedKey.value = key
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    if (copiedKey.value === key) copiedKey.value = ''
  }, 1500)
}

async function onOpenLocation(): Promise<void> {
  if (locationBusy.value || !targetFilePath.value) return
  locationBusy.value = true
  try {
    const res = await openModelFileLocation(targetFilePath.value)
    if (res.mode === 'clipboard' && res.path) {
      await copyValue(res.path, t('webui.detail.pathCopied', {}))
    } else {
      toast.success(res.message || t('webui.detail.locationOpened', {}))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.detail.locationOpenFailed', {}))
  } finally {
    locationBusy.value = false
  }
}

async function onOpenSidecarLocation(): Promise<void> {
  if (sidecarLocationBusy.value || !targetFilePath.value) return
  sidecarLocationBusy.value = true
  try {
    const res = await openModelSidecarLocation(targetFilePath.value)
    if (res.mode === 'clipboard' && res.path) {
      await copyValue(
        res.path,
        t('modals.model.openSidecarLocation.copied', { path: res.path }),
      )
    } else {
      toast.success(t('modals.model.openSidecarLocation.success', {}))
    }
  } catch {
    toast.error(t('modals.model.openSidecarLocation.failed', {}))
  } finally {
    sidecarLocationBusy.value = false
  }
}

async function onCalculateHash(): Promise<void> {
  if (hashBusy.value || !targetFilePath.value) return
  hashBusy.value = true
  hashError.value = ''
  try {
    const res = await calculateModelHash(targetFilePath.value, props.resourceKind)
    hashOverrideSha.value = String(res.sha256 || '')
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(apiPrefix.value) }),
      queryClient.invalidateQueries({ queryKey: [apiPrefix.value] }),
    ])
    toast.success(t('webui.detail.hashCalculated', {}))
  } catch (error) {
    hashError.value = (error as Error)?.message || t('modals.model.metadata.hashFailed', {})
    toast.error(hashError.value)
  } finally {
    hashBusy.value = false
  }
}

const convertBusy = ref(false)

async function onConvertLegacy(): Promise<void> {
  if (convertBusy.value || !targetFilePath.value) return
  convertBusy.value = true
  try {
    const res = await convertLegacyModel(targetFilePath.value, props.resourceKind)
    toast.success(t('webui.detail.legacyConverted', {}))
    emit('path-changed', res.new_file_path)
    await queryClient.invalidateQueries({ queryKey: [apiPrefix.value] })
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.detail.legacyConvertFailed', {}))
  } finally {
    convertBusy.value = false
  }
}

onMounted(() => {
  void nextTick(checkInlineOverflows)
})

watch(
  [
    () => detail.value?.triggerWords,
    triggersExpanded,
    notesExpanded,
    aboutExpanded,
    promptExpanded,
    negativePromptExpanded,
    activeInlineField,
  ],
  () => {
    void nextTick(checkInlineOverflows)
  },
  { deep: true },
)

watch(
  [activeShowcaseKey, () => contextMeta.value?.prompt, () => contextMeta.value?.negativePrompt],
  () => {
    promptExpanded.value = false
    negativePromptExpanded.value = false
    void nextTick(checkInlineOverflows)
  },
)

/* Delete model with 20s Undo toast (reuses ModelConfirmDialog). */
const modelDelete = reactive({ open: false, busy: false, error: '' })

function openModelDeleteDialog(): void {
  if (!targetFilePath.value) return
  closeExampleMenu()
  modelDelete.error = ''
  modelDelete.busy = false
  modelDelete.open = true
}

function cancelModelDelete(): void {
  if (modelDelete.busy) return
  modelDelete.open = false
  modelDelete.error = ''
}

function modelDeleteBatchIds(
  response: { batch_id?: unknown; batch_ids?: unknown } | null | undefined,
): string[] {
  if (!response) return []
  const ids: string[] = []
  if (typeof response.batch_id === 'string' && response.batch_id) ids.push(response.batch_id)
  if (Array.isArray(response.batch_ids)) {
    for (const id of response.batch_ids) {
      if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id)
    }
  }
  return ids
}

async function confirmModelDelete(): Promise<void> {
  const path = targetFilePath.value
  if (!path || modelDelete.busy) return
  modelDelete.busy = true
  modelDelete.error = ''
  try {
    const res = await modelApi.value.deleteModel(path)
    const batchIds = modelDeleteBatchIds(res)
    const deletedName =
      detail.value?.title || detail.value?.fileName || path.split(/[\\/]/).pop() || ''
    modelDelete.open = false
    void queryClient.invalidateQueries({ queryKey: [apiPrefix.value] })
    void queryClient.invalidateQueries({ queryKey: modelFolderTreeKey(apiPrefix.value) })
    emit('close')
    if (batchIds.length) {
      toast.info(t('toast.undo.deleted', { name: deletedName }), {
        duration: 20000,
        actionLabel: t('toast.undo.action', {}),
        onAction: async () => {
          try {
            for (const batchId of batchIds) await undoDeleteBatch(batchId)
            await queryClient.invalidateQueries({ queryKey: [apiPrefix.value] })
            await queryClient.invalidateQueries({ queryKey: modelFolderTreeKey(apiPrefix.value) })
            toast.success(t('toast.undo.restored', {}))
          } catch (error) {
            const message = (error as Error)?.message || ''
            toast.error(t('toast.undo.failed', { error: message }))
          }
        },
      })
    } else {
      toast.success(t('toast.undo.deleted', { name: deletedName }))
    }
  } catch (error) {
    modelDelete.error = (error as Error)?.message || String(error)
  } finally {
    modelDelete.busy = false
  }
}

/* Send model LoRA syntax to ComfyUI LoRA-capable nodes (separate from image send). */
const modelSendBusy = ref(false)
const sendMenuOpen = ref(false)
const sendMenuItemClass =
  'flex h-8 cursor-pointer select-none items-center gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none transition-colors data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink disabled:opacity-50'
const sendMenuContentClass =
  'z-[145] w-[224px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]'
const modelSendSelector = reactive({
  open: false,
  x: 0,
  y: 0,
  mode: 'append' as 'append' | 'replace',
  nodes: [] as LoraTargetNode[],
})
const nonLoraDetailSend = ref<PreparedModelSend | null>(null)

async function performNonLoraDetailSend(prepared: PreparedModelSend, keys?: string[]): Promise<boolean> {
  modelSendBusy.value = true
  try {
    const result = await executePreparedModelSend(prepared, keys)
    const isEmbedding = libraryProfile.value.sendKind === 'prompt-append'
    if (result.ok) {
      toast.success(
        isEmbedding
          ? t('uiHelpers.workflow.embeddingAdded', {})
          : t('uiHelpers.workflow.modelUpdated', {}),
      )
      return true
    }
    toast.error(
      isEmbedding
        ? t('uiHelpers.workflow.embeddingFailed', {})
        : t('uiHelpers.workflow.modelFailed', {}),
    )
    return false
  } finally {
    modelSendBusy.value = false
  }
}

async function onSendNonLoraDetail(): Promise<void> {
  const current = detail.value
  if (!current) return
  modelSendBusy.value = true
  try {
    const modelLike = {
      file_path: current.filePath,
      file_name: current.fileName,
      folder: current.folder,
      sub_type: current.subtype,
      model_name: current.title || current.modelName,
    } as unknown as LoraModel
    const prepared = await prepareModelSend(
      [modelLike],
      libraryProfile.value,
      modelSendSettings.value,
      modelApi.value,
    )
    modelSendBusy.value = false
    if (!prepared) {
      toast.warning(
        libraryProfile.value.sendKind === 'prompt-append'
          ? t('uiHelpers.workflow.noPromptTargets', {})
          : t('uiHelpers.workflow.noMatchingNodes', {}),
      )
      return
    }
    if (prepared.targets.length === 1) {
      await performNonLoraDetailSend(prepared)
      return
    }
    nonLoraDetailSend.value = prepared
    modelSendSelector.mode = prepared.mode
    modelSendSelector.nodes = prepared.targets
    modelSendSelector.x = typeof window !== 'undefined' ? Math.max(12, Math.floor(window.innerWidth / 2 - 160)) : 120
    modelSendSelector.y = 88
    modelSendSelector.open = true
  } catch (error) {
    modelSendBusy.value = false
    if (isStandaloneWorkflowError(error)) {
      toast.warning(t('webui.workflow.unavailableStandalone', {}))
    } else {
      toast.error((error as Error)?.message || t('uiHelpers.workflow.communicationFailed', {}))
    }
  }
}

async function onSendSamplingPreset(values: Record<string, unknown>): Promise<void> {
  if (isWorkflowStandalone.value) {
    toast.warning(t('webui.workflow.unavailableStandalone', {}))
    return
  }
  const params: Record<string, unknown> = {}
  for (const key of ['steps', 'cfg', 'sampler', 'scheduler']) {
    const value = values[key]
    if (value !== undefined && value !== null && value !== '') params[key] = value
  }
  if (!Object.keys(params).length) {
    toast.warning(t('modals.model.samplingPresets.sendEmpty', {}))
    return
  }
  try {
    const nodesMap = await fetchWorkflowRegistry()
    workflowTextNodesMap.value = nodesMap || {}
    const resolved = resolveGenParamsSendTargetKeys(nodesMap)
    if (resolved.error || !resolved.keys.length) {
      toast.warning(resolved.error || t('uiHelpers.workflow.noGenParamsTargets', {}))
      return
    }
    if (resolved.keys.length === 1) {
      await performGenParamsSend(params, resolved.keys)
      return
    }
    workflowTextParamSelector.x = Math.max(8, Math.floor(window.innerWidth / 2 - 160))
    workflowTextParamSelector.y = 88
    workflowTextParamSelector.mode = 'replace'
    workflowTextParamSelector.kind = 'params'
    workflowTextParamSelector.params = params
    workflowTextParamSelector.actionLabel = t('modals.model.samplingPresets.send', {})
    workflowTextParamSelector.keys = [...resolved.keys]
    workflowTextParamSelector.open = true
  } catch (error) {
    handleWorkflowFetchError(error)
  }
}
const modelSendSettings = computed<AppSettings>(() => ({ ...ui.settings, ...props.settings }))
const isWorkflowStandalone = computed(() =>
  Boolean(props.settings.standalone_mode || ui.settings.standalone_mode),
)

function isStandaloneWorkflowError(error: unknown): boolean {
  if (error instanceof WorkflowBridgeError && error.kind === 'standalone') return true
  return ((error as { message?: string })?.message || '').includes('Standalone Mode Active')
}

function modelSendSyntax(): string {
  const current = detail.value
  if (!current) return ''
  return buildLoraSyntax(
    {
      folder: current.folder,
      file_name: current.fileName,
      usage_tips: JSON.stringify(current.usageTips || {}),
    },
    modelSendSettings.value,
  )
}

async function performModelSend(
  mode: 'append' | 'replace',
  candidates: LoraTargetNode[],
  keys?: string[],
): Promise<boolean> {
  const syntax = modelSendSyntax()
  if (!syntax) return false
  const nodeIds: NodeReference[] = (
    keys ? candidates.filter((candidate) => keys.includes(candidate.key)) : candidates
  ).map((candidate) => candidate.ref)
  if (!nodeIds.length) return false
  modelSendBusy.value = true
  try {
    await updateLoraCode({ lora_code: syntax, mode, node_ids: nodeIds })
    toast.success(
      mode === 'replace'
        ? t('uiHelpers.workflow.loraReplaced', {})
        : t('uiHelpers.workflow.loraAdded', {}),
    )
    return true
  } catch (error) {
    if (isStandaloneWorkflowError(error)) {
      toast.warning(
        t('webui.workflow.unavailableStandalone', {}),
      )
    } else {
      toast.error(
        (error as Error)?.message ||
          t('uiHelpers.workflow.loraFailedToSend', {}),
      )
    }
    return false
  } finally {
    modelSendBusy.value = false
  }
}

async function onSendModelToWorkflow(
  event?: MouseEvent,
  modeOverride?: 'append' | 'replace',
): Promise<void> {
  if (props.resourceKind === 'other' || props.resourceKind === 'wildcards') return
  if (props.resourceKind === 'workflows') {
    if (isWorkflowStandalone.value) {
      toast.warning(t('webui.workflow.unavailableStandalone', {}))
      return
    }
    if (modelSendBusy.value) return
    modelSendBusy.value = true
    try {
      await sendWorkflowToComfy(targetFilePath.value)
      toast.success(t('workflows.sendToComfy.success', {}))
    } catch (error) {
      toast.error(t('workflows.sendToComfy.failed', { message: (error as Error)?.message || '' }))
    } finally {
      modelSendBusy.value = false
    }
    return
  }
  if (isWorkflowStandalone.value) {
    toast.warning(
      t('webui.workflow.unavailableStandalone', {}),
    )
    return
  }
  if (modelSendBusy.value || !detail.value) return
  if (libraryProfile.value.sendKind !== 'lora') {
    await onSendNonLoraDetail()
    return
  }
  nonLoraDetailSend.value = null
  const mode: 'append' | 'replace' = modeOverride ?? (event?.shiftKey ? 'replace' : 'append')
  modelSendBusy.value = true
  try {
    const nodesMap = await fetchWorkflowRegistry()
    const targets = filterLoraTargetNodes(nodesMap, modelSendSettings.value)
    if (!targets.length) {
      toast.warning(
        t('uiHelpers.workflow.noSupportedNodes', {}),
      )
      return
    }
    if (targets.length === 1) {
      await performModelSend(mode, targets)
      return
    }
    modelSendSelector.mode = mode
    modelSendSelector.nodes = [...targets]
    modelSendSelector.x =
      typeof window !== 'undefined' ? Math.max(12, Math.floor(window.innerWidth / 2 - 160)) : 120
    modelSendSelector.y = 88
    modelSendSelector.open = true
  } catch (error) {
    if (isStandaloneWorkflowError(error)) {
      toast.warning(
        t('toast.general.cannotInteractStandalone', {}),
      )
    } else if (error instanceof WorkflowBridgeError && error.kind === 'empty') {
      toast.warning(
        t('uiHelpers.workflow.noSupportedNodes', {}),
      )
    } else {
      toast.error(
        (error as Error)?.message ||
          t('uiHelpers.workflow.communicationFailed', {}),
      )
    }
  } finally {
    modelSendBusy.value = false
  }
}

async function onModelNodeSelect(keys: string[]): Promise<void> {
  if (nonLoraDetailSend.value) {
    const prepared = nonLoraDetailSend.value
    nonLoraDetailSend.value = null
    modelSendSelector.open = false
    await performNonLoraDetailSend(prepared, keys)
    return
  }
  const mode = modelSendSelector.mode
  const nodes = [...modelSendSelector.nodes]
  modelSendSelector.open = false
  await performModelSend(mode, nodes, keys)
}

async function onModelNodeExclude(comfyClass: string): Promise<void> {
  try {
    const updated = await addNodeClassExclusion(comfyClass, ui.settings)
    ui.settings.send_to_workflow_exclusions = updated
    modelSendSelector.nodes = modelSendSelector.nodes.filter((node) => node.comfyClass !== comfyClass)
    toast.success(t('uiHelpers.workflow.nodeTypeExcluded', { type: comfyClass }))
    if (!modelSendSelector.nodes.length) modelSendSelector.open = false
  } catch (error) {
    toast.error((error as Error)?.message || 'Could not save node exclusion')
  }
}

/* Lightbox Send image (image-capable workflow nodes; marked precedence). */
const imageSendBusy = ref(false)

const imageSendSelector = reactive({
  open: false,
  x: 0,
  y: 0,
  keys: [] as string[],
  source: null as ImageSourceInput | null,
})
const imageRegistryNodes = ref<Record<string, import('@/api/workflow').WorkflowNode>>({})

const imageSelectorNodes = computed<LoraTargetNode[]>(() =>
  imageSendSelector.keys
    .map((key) => {
      const node = imageRegistryNodes.value[key]
      if (!node) return null
      const id = node.id !== undefined && node.id !== null ? node.id : key
      const graphId = typeof node.graph_id === 'string' && node.graph_id ? node.graph_id : null
      return {
        key,
        ref: { node_id: id, graph_id: graphId } as NodeReference,
        id,
        title: node.title || node.comfy_class || String(id),
        graphName: node.graph_name || '',
        comfyClass: String(node.comfy_class || node.type || ''),
        bgcolor: node.bgcolor || '',
        graph_id: graphId,
      } as LoraTargetNode
    })
    .filter((node): node is LoraTargetNode => Boolean(node)),
)

function absoluteMediaUrl(url: string): string {
  const resolved = runtime.mediaUrl(url || '')
  try {
    return new URL(resolved, window.location.origin).href
  } catch {
    return resolved
  }
}

function imageSourceForKey(key: string): ImageSourceInput | null {
  const item = showcaseItems.value.find((entry) => entry.key === key)
  if (!item) return null
  if (item.kind === 'preview') {
    const rawPreview = String(rawDetails.value?.preview_url || '')
    if (rawPreview && rawPreview.startsWith('/') && !rawPreview.startsWith('/example_images_static') && !rawPreview.startsWith('/api/')) {
      return { path: rawPreview }
    }
    const url = detail.value?.previewUrl || previewSrc.value || ''
    return url ? { url: absoluteMediaUrl(url) } : null
  }
  const ex = item.example
  if (!ex || ex.isVideo) return null
  if (ex.localUrl) return { url: absoluteMediaUrl(ex.localUrl) }
  const url = ex.remoteUrl || ex.url
  return url ? { url: absoluteMediaUrl(url) } : null
}

async function performImageSend(source: ImageSourceInput, nodeIds: NodeReference[]): Promise<boolean> {
  imageSendBusy.value = true
  try {
    const result = await sendImageToWorkflow(source, nodeIds)
    if (result.partialFailure) {
      toast.warning(
        t('webui.detail.workflowPartialSend', { sent: result.succeededCount ?? 0, failed: result.failedCount ?? 0 }),
      )
    } else {
      toast.success(t('uiHelpers.workflow.imageSent', {}))
    }
    return true
  } catch (error) {
    toast.error((error as Error)?.message || t('uiHelpers.workflow.imageSendFailed', { message: '' }))
    return false
  } finally {
    imageSendBusy.value = false
  }
}

async function onLightboxSendImage(key: string): Promise<void> {
  if (props.settings.standalone_mode || ui.settings.standalone_mode) {
    toast.warning(t('webui.workflow.unavailableStandalone', {}))
    return
  }
  if (imageSendBusy.value) return
  imageSendBusy.value = true
  const source = imageSourceForKey(key)
  if (!source) {
    toast.warning(t('uiHelpers.workflow.imageSourceMissing', {}))
    return
  }
  try {
    const nodesMap = await fetchWorkflowRegistry()
    const resolved = resolveImageSendTargetKeys(nodesMap)
    if (resolved.error || !resolved.keys.length) {
      toast.warning(resolved.error || t('uiHelpers.workflow.noImageTargets', {}))
      return
    }
    if (resolved.markerIgnored) {
      toast.warning(
        t('uiHelpers.workflow.imageMarkerIgnored', { title: resolved.warningTitle || '' }),
      )
    }
    imageRegistryNodes.value = nodesMap || {}
    if (resolved.keys.length === 1) {
      const nodes = imageSelectorNodesFromKeys(resolved.keys)
      const refs = nodes.map((n) => n.ref)
      await performImageSend(source, refs)
      return
    }
    imageSendSelector.source = source
    imageSendSelector.keys = [...resolved.keys]
    imageSendSelector.x = Math.max(8, Math.floor(window.innerWidth / 2 - 160))
    imageSendSelector.y = 88
    imageSendSelector.open = true
  } catch (error) {
    const msg = (error as Error)?.message || ''
    if (msg.includes('Standalone Mode Active')) {
      toast.warning(t('toast.general.cannotInteractStandalone', {}))
    } else {
      toast.error(msg || t('uiHelpers.workflow.communicationFailed', {}))
    }
  } finally {
    imageSendBusy.value = false
  }
}

function imageSelectorNodesFromKeys(keys: string[]): LoraTargetNode[] {
  return keys
    .map((key) => {
      const node = imageRegistryNodes.value[key]
      if (!node) return null
      const id = node.id !== undefined && node.id !== null ? node.id : key
      const graphId = typeof node.graph_id === 'string' && node.graph_id ? node.graph_id : null
      return {
        key,
        ref: { node_id: id, graph_id: graphId },
        id,
        title: node.title || node.comfy_class || String(id),
        graphName: node.graph_name || '',
        comfyClass: String(node.comfy_class || node.type || ''),
        bgcolor: node.bgcolor || '',
        graph_id: graphId,
      }
    })
    .filter((node): node is LoraTargetNode => Boolean(node))
}

async function onImageNodeSelect(keys: string[]): Promise<void> {
  const source = imageSendSelector.source
  const refs = imageSelectorNodesFromKeys(keys).map((n) => n.ref)
  imageSendSelector.open = false
  imageSendSelector.source = null
  if (!source || !refs.length) return
  await performImageSend(source, refs)
}

async function onImageNodeExclude(comfyClass: string): Promise<void> {
  try {
    const updated = await addNodeClassExclusion(comfyClass, ui.settings)
    ui.settings.send_to_workflow_exclusions = updated
    imageSendSelector.keys = imageSendSelector.keys.filter((key) => {
      const node = imageRegistryNodes.value[key]
      return (node?.comfy_class || node?.type || '') !== comfyClass
    })
    toast.success(t('uiHelpers.workflow.nodeTypeExcluded', { type: comfyClass }))
    if (!imageSendSelector.keys.length) imageSendSelector.open = false
  } catch (error) {
    toast.error((error as Error)?.message || 'Could not save node exclusion')
  }
}

/* -------------------------------------------------------------------------
 * Send Prompt / Negative / Gen Params to ComfyUI workflow (classic parity).
 * ------------------------------------------------------------------------- */
const workflowTextParamSelector = reactive({
  open: false,
  x: 0,
  y: 0,
  mode: 'replace' as 'append' | 'replace',
  actionLabel: '',
  kind: 'prompt' as 'prompt' | 'params',
  text: '',
  params: {} as Record<string, unknown>,
  keys: [] as string[],
})
const workflowTextNodesMap = ref<Record<string, WorkflowNode>>({})
const promptSendBusy = ref(false)
const genParamsSendBusy = ref(false)

const workflowTextParamNodes = computed(() =>
  workflowTextParamSelector.keys
    .map((key) => {
      const node = workflowTextNodesMap.value[key]
      if (!node) return null
      const id = node.id !== undefined && node.id !== null ? node.id : key
      const graphId = typeof node.graph_id === 'string' && node.graph_id ? node.graph_id : null
      return {
        key,
        id,
        title: node.title || node.comfy_class || node.type_name || String(id),
        graphName: node.graph_name || '',
        comfyClass: String(node.comfy_class || node.type || ''),
        bgcolor: node.bgcolor || '',
        graph_id: graphId,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item)),
)

const contextSendableParams = computed(() =>
  extractSendableGenParams(contextMeta.value),
)
const stageImageSendable = computed(() => Boolean(imageSourceForKey(selectedKey.value)))

function selectorAnchorPosition(event?: MouseEvent): { x: number; y: number } {
  const target = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const rect = target?.getBoundingClientRect()
  return rect
    ? { x: Math.max(8, rect.left), y: rect.bottom + 6 }
    : { x: Math.max(8, Math.floor(window.innerWidth / 2 - 160)), y: 88 }
}

function selectorRefs(keys: string[]): NodeReference[] {
  return keys
    .map((key) => resolveNodeReference(key, workflowTextNodesMap.value))
    .filter((ref): ref is NodeReference => Boolean(ref))
}

function handleWorkflowFetchError(error: unknown): void {
  const msg = (error as Error)?.message || ''
  if (msg.includes('Standalone Mode Active')) {
    toast.warning(t('toast.general.cannotInteractStandalone', {}))
  } else {
    toast.error(msg || t('uiHelpers.workflow.communicationFailed', {}))
  }
}

async function performPromptInject(text: string, keys: string[]): Promise<void> {
  const refs = selectorRefs(keys)
  if (!refs.length || !text) return
  promptSendBusy.value = true
  try {
    const result = await injectPromptTextToNodes(text, refs, 'replace')
    if (result.partialFailure) {
      toast.warning(
        t('webui.detail.workflowPartialSend', { sent: result.succeededCount ?? 0, failed: result.failedCount ?? 0 }),
      )
    } else {
      toast.success(t('uiHelpers.workflow.promptSent', {}))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('uiHelpers.workflow.promptFailed', {}))
  } finally {
    promptSendBusy.value = false
  }
}

async function onSendPromptToWorkflow(negative: boolean, event: MouseEvent): Promise<void> {
  if (props.settings.standalone_mode || ui.settings.standalone_mode) {
    toast.warning(t('webui.workflow.unavailableStandalone', {}))
    return
  }
  let promptText = (negative ? contextMeta.value?.negativePrompt : contextMeta.value?.prompt) || ''
  if (!promptText.trim()) {
    toast.warning(t('toast.recipes.noPromptToSend', {}))
    return
  }
  if (props.settings.strip_lora_on_copy || ui.settings.strip_lora_on_copy) promptText = stripLoraTags(promptText)
  if (!promptText.trim()) return

  promptSendBusy.value = true
  try {
    const nodesMap = await fetchWorkflowRegistry()
    workflowTextNodesMap.value = nodesMap || {}
    const resolved = resolvePromptSendTargetKeys(nodesMap, { negative })
    if (resolved.error || !resolved.keys.length) {
      toast.warning(resolved.error || t('uiHelpers.workflow.noPromptTargets', {}))
      return
    }
    if (resolved.keys.length === 1) {
      promptSendBusy.value = false
      await performPromptInject(promptText, resolved.keys)
      return
    }
    const pos = selectorAnchorPosition(event)
    workflowTextParamSelector.x = pos.x
    workflowTextParamSelector.y = pos.y
    workflowTextParamSelector.mode = 'replace'
    workflowTextParamSelector.kind = 'prompt'
    workflowTextParamSelector.text = promptText
    workflowTextParamSelector.actionLabel = negative
      ? t('webui.detail.sendNegativePromptToWorkflow', {})
      : t('webui.detail.sendPromptToWorkflow', {})
    workflowTextParamSelector.keys = [...resolved.keys]
    workflowTextParamSelector.open = true
  } catch (error) {
    handleWorkflowFetchError(error)
  } finally {
    promptSendBusy.value = false
  }
}

async function performGenParamsSend(params: Record<string, unknown>, keys: string[]): Promise<void> {
  const map = workflowTextNodesMap.value
  genParamsSendBusy.value = true
  let sentCount = 0
  let failedCount = 0
  try {
    for (const key of keys) {
      const node = map[key]
      if (!node) continue
      const updates = buildNodeGenParamUpdates(node, params)
      if (!updates.length) {
        failedCount++
        continue
      }
      const refs = selectorRefs([key])
      if (!refs.length) {
        failedCount++
        continue
      }
      for (const update of updates) {
        try {
          await sendWidgetValueToNodes(update.widgetName, update.value, refs)
          sentCount++
        } catch {
          failedCount++
        }
      }
    }
    if (sentCount > 0 && failedCount === 0) {
      toast.success(t('webui.detail.genParamsSent', {}))
    } else if (sentCount > 0) {
      toast.warning(
        t('webui.detail.genParamsPartial', { sent: sentCount, failed: failedCount }),
      )
    } else {
      toast.error(t('webui.detail.genParamsSendFailed', {}))
    }
  } finally {
    genParamsSendBusy.value = false
  }
}

async function onSendGenParamsToWorkflow(event: MouseEvent): Promise<void> {
  if (props.settings.standalone_mode || ui.settings.standalone_mode) {
    toast.warning(t('webui.workflow.unavailableStandalone', {}))
    return
  }
  const params = contextSendableParams.value
  if (!Object.keys(params).length) {
    toast.warning(t('webui.detail.noSendableGenParams', {}))
    return
  }
  try {
    const nodesMap = await fetchWorkflowRegistry()
    workflowTextNodesMap.value = nodesMap || {}
    const resolved = resolveGenParamsSendTargetKeys(nodesMap)
    if (resolved.error || !resolved.keys.length) {
      toast.warning(resolved.error || t('uiHelpers.workflow.noGenParamsTargets', {}))
      return
    }
    if (resolved.keys.length === 1) {
      await performGenParamsSend(params, resolved.keys)
      return
    }
    const pos = selectorAnchorPosition(event)
    workflowTextParamSelector.x = pos.x
    workflowTextParamSelector.y = pos.y
    workflowTextParamSelector.mode = 'replace'
    workflowTextParamSelector.kind = 'params'
    workflowTextParamSelector.params = { ...params }
    workflowTextParamSelector.actionLabel = t('webui.detail.sendParamsToWorkflow', {})
    workflowTextParamSelector.keys = [...resolved.keys]
    workflowTextParamSelector.open = true
  } catch (error) {
    handleWorkflowFetchError(error)
  }
}

async function onWorkflowTextParamSelect(keys: string[]): Promise<void> {
  const kind = workflowTextParamSelector.kind
  const text = workflowTextParamSelector.text
  const params = { ...workflowTextParamSelector.params }
  workflowTextParamSelector.open = false
  if (!keys.length) return
  if (kind === 'prompt') await performPromptInject(text, keys)
  else await performGenParamsSend(params, keys)
}

async function onWorkflowTextParamExclude(comfyClass: string): Promise<void> {
  try {
    const updated = await addNodeClassExclusion(comfyClass, ui.settings)
    ui.settings.send_to_workflow_exclusions = updated
    workflowTextParamSelector.keys = workflowTextParamSelector.keys.filter((key) => {
      const node = workflowTextNodesMap.value[key]
      return (node?.comfy_class || node?.type || '') !== comfyClass
    })
    toast.success(t('uiHelpers.workflow.nodeTypeExcluded', { type: comfyClass }))
    if (!workflowTextParamSelector.keys.length) workflowTextParamSelector.open = false
  } catch (error) {
    toast.error((error as Error)?.message || 'Could not save node exclusion')
  }
}

watch(
  () => props.filePath,
  () => {
    sendMenuOpen.value = false
    imageSendSelector.open = false
    workflowTextParamSelector.open = false
    modelSendSelector.open = false
    modelDelete.open = false
    modelDelete.error = ''
    resetInlineState(true)
    hashOverrideSha.value = ''
    hashError.value = ''
  },
)


function onPrevious(): void {
  if (!props.hasPrev) return
  if (inlineDirty.value) {
    requestDiscardConfirmation(() => emit('prev'))
    return
  }
  emit('prev')
}

function onNext(): void {
  if (!props.hasNext) return
  if (inlineDirty.value) {
    requestDiscardConfirmation(() => emit('next'))
    return
  }
  emit('next')
}

function onDialogOpenChange(value: boolean): void {
  if (value) return
  requestClose()
}

function requestClose(): void {
  if (discardConfirmOpen.value) return
  closeExampleMenu()
  if (inlineDirty.value) {
    requestDiscardConfirmation(() => emit('close'))
    return
  }
  emit('close')
}

/**
 * The backdrop dismisses on pointerdown (the OS-like behaviour Reka uses) and
 * also on a plain click so keyboard/scripted clicks close the sheet. We stop
 * the pointerdown from reaching Reka's document listener so one gesture never
 * emits `close` twice, and swallow the trailing click.
 */
function onOverlayPointerDown(event: Event): void {
  if (event.target !== event.currentTarget) return
  if (childOverlayOpen.value) return
  event.stopPropagation()
  overlayDismissed = true
  requestClose()
}

function onOverlayClick(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  if (childOverlayOpen.value) return
  if (overlayDismissed) {
    overlayDismissed = false
    return
  }
  requestClose()
}

/**
 * The sheet is a non-modal Reka dialog so teleported menus and dialogs (which
 * live outside the Reka content layer) can receive pointer events and focus.
 * We therefore own backdrop dismissal and Escape; never let Reka's outside
 * interaction handlers dismiss the sheet for child overlays or the backdrop.
 */
function onDialogInteractOutside(event: Event): void {
  event.preventDefault()
}

function onDialogEscapeKeyDown(event: Event): void {
  event.preventDefault()
}

let previousBodyOverflow = ''
let previousHtmlScrollbarGutter = ''

function lockBodyScroll(): void {
  if (typeof document === 'undefined') return
  previousBodyOverflow = document.body.style.overflow
  previousHtmlScrollbarGutter = document.documentElement.style.scrollbarGutter
  document.body.style.overflow = 'hidden'
  document.documentElement.style.scrollbarGutter = 'stable'
}

function unlockBodyScroll(): void {
  if (typeof document === 'undefined') return
  if (document.body.style.overflow === 'hidden') {
    document.body.style.overflow = previousBodyOverflow
    document.documentElement.style.scrollbarGutter = previousHtmlScrollbarGutter
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) lockBodyScroll()
    else unlockBodyScroll()
  },
  { immediate: true },
)

// Register this in setup (before Reka's content listeners) so a scripted
// Escape dispatched straight at `window` is handled exactly once, yet child
// menus/dialogs opened later still get the first say while they are open.
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', onWindowKeydown, true)
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function trapSheetTab(event: KeyboardEvent): void {
  const root = sheetEl.value
  if (!root) return
  const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.getAttribute('aria-hidden') !== 'true' &&
      element.getClientRects().length > 0,
  )
  if (!focusable.length) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  const active = document.activeElement
  if (event.shiftKey) {
    if (active === first || !root.contains(active)) {
      event.preventDefault()
      last.focus()
    }
  } else if (active === last || !root.contains(active)) {
    event.preventDefault()
    first.focus()
  }
}

const closeButton = ref<HTMLButtonElement | null>(null)

function onOpenAutoFocus(event: Event): void {
  event.preventDefault()
  void nextTick(() => closeButton.value?.focus())
}

// Capture the pre-open focus target during setup (before openAutoFocus moves
// focus to the close button). Only restore :focus-visible when that target had
// keyboard-visible focus: pressing Esc switches browser focus modality to
// keyboard, so Reka's default plain .focus() would draw a focus ring even for
// a card originally clicked with the mouse.
const returnFocusEl =
  typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null
const returnFocusVisible = Boolean(returnFocusEl?.matches(':focus-visible'))

function onCloseAutoFocus(event: Event): void {
  event.preventDefault()
  if (!returnFocusEl || !returnFocusEl.isConnected || returnFocusEl === document.body) return
  const target = event.target
  const active = document.activeElement
  // Do not steal focus if the user already moved it outside the closing sheet.
  if (active && active !== document.body && target instanceof HTMLElement && !target.contains(active)) return
  returnFocusEl.focus({ preventScroll: true, focusVisible: returnFocusVisible })
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (!props.open || event.defaultPrevented) return
  if (discardConfirmOpen.value) return
  if (event.key === 'Escape' && (triggerSort.isActive() || tagSort.isActive())) {
    event.preventDefault()
    event.stopPropagation()
    finishTriggerSort(false)
    tagSort.finishSort(false)
    return
  }
  if (handleBaseComboEscape(event) || handleChipInputEscape(event)) return
  if (event.key === 'Tab') {
    if (childOverlayOpen.value || hasExternalModalOpen()) return
    trapSheetTab(event)
    return
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (childOverlayOpen.value || hasExternalModalOpen()) return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const target = event.target as HTMLElement | null
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'VIDEO' ||
        target.isContentEditable ||
        Boolean(target.closest?.('[role="tablist"], [role="menu"], [contenteditable="true"]')))
    ) {
      return
    }
    const targetEl = target as HTMLElement | null
    const inStage = Boolean(
      targetEl &&
        (targetEl.closest?.('[data-testid="detail-hero"], [data-testid="detail-showcase-thumbs"]') ||
          (stageEl.value && document.activeElement && stageEl.value.contains(document.activeElement))),
    )
    if (inStage) {
      // D3: focus on stage/filmstrip -> media prev/next.
      if (!stageHasPrev.value && !stageHasNext.value) return
      event.preventDefault()
      event.stopPropagation()
      stepShowcase(event.key === 'ArrowLeft' ? -1 : 1)
      return
    }
    // D3: focus outside stage -> previous/next model in library list.
    if (event.key === 'ArrowLeft') {
      if (!props.hasPrev) return
      event.preventDefault()
      event.stopPropagation()
      onPrevious()
      return
    }
    if (!props.hasNext) return
    event.preventDefault()
    event.stopPropagation()
    onNext()
    return
  }
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !childOverlayOpen.value && !hasExternalModalOpen()) {
    const target = event.target as HTMLElement | null
    const tagName = target?.tagName || ''
    const inEditable =
      ['INPUT', 'TEXTAREA', 'SELECT', 'VIDEO'].includes(tagName) ||
      Boolean(target?.isContentEditable || target?.closest?.('[contenteditable="true"]'))
    if (event.key === 'Delete' && !inEditable && tagName !== 'BUTTON' && !target?.closest?.('[role="menu"]')) {
      event.preventDefault()
      event.stopPropagation()
      openModelDeleteDialog()
      return
    }
    if ((event.key === '[' || event.key === ']') && !inEditable) {
      event.preventDefault()
      event.stopPropagation()
      stepShowcase(event.key === ']' ? 1 : -1)
      return
    }
  }
  if (event.key !== 'Escape') return
  if (childOverlayOpen.value || hasExternalModalOpen()) return
  const escapeTarget = event.target as HTMLElement | null
  if (escapeTarget?.tagName === 'SELECT') return
  if (activeInlineField.value && activeTab.value === 'overview') {
    event.preventDefault()
    event.stopPropagation()
    cancelInlineEdit()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  requestClose()
}

/**
 * Real key presses reach the document capture listener above. A scripted
 * Escape dispatched straight at `window` (how some embedded hosts deliver it)
 * never touches the document, so mirror the close contract there too.
 */
function onWindowKeydown(event: KeyboardEvent): void {
  if (!props.open || event.defaultPrevented || event.key !== 'Escape') return
  if (discardConfirmOpen.value) return
  if (event.key === 'Escape' && (triggerSort.isActive() || tagSort.isActive())) {
    event.preventDefault()
    event.stopPropagation()
    finishTriggerSort(false)
    tagSort.finishSort(false)
    return
  }
  if (handleBaseComboEscape(event) || handleChipInputEscape(event)) return
  if (childOverlayOpen.value || hasExternalModalOpen()) return
  if ((event.target as HTMLElement | null)?.tagName === 'SELECT') return
  if (activeInlineField.value && activeTab.value === 'overview') {
    event.preventDefault()
    event.stopPropagation()
    cancelInlineEdit()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  requestClose()
}

onMounted(() => {
  document.addEventListener('keydown', onDocumentKeydown, true)
})

watch(
  () => props.open,
  (open) => { ui.detailOverlayOpen = Boolean(open) },
  { immediate: true },
)

onBeforeUnmount(() => {
  stageLoadRequestId += 1
  clearStageLoadingTimer()
  clearTriggerCopyTimers()
  cleanupTriggerSort()
  tagSort.cleanup()
  ui.detailOverlayOpen = false
  document.removeEventListener('keydown', onDocumentKeydown, true)
  window.removeEventListener('keydown', onWindowKeydown, true)
  unlockBodyScroll()
})

</script>

<template>
  <DialogRoot :open="open" :modal="false" @update:open="onDialogOpenChange">
    <DialogPortal>
      <div
        v-if="open"
        data-testid="detail-overlay"
        class="fixed inset-0 z-[80] bg-[rgba(4,6,9,0.76)] backdrop-blur-[5px]"
        aria-hidden="true"
        @pointerdown="onOverlayPointerDown"
        @click="onOverlayClick"
      />
      <DialogContent
        class="lm-detail-dialog fixed left-0 top-0 z-[89] h-[100dvh] w-screen focus:outline-none md:bottom-4 md:left-4 md:right-4 md:top-4 md:h-auto md:w-auto lg:bottom-auto lg:left-1/2 lg:right-auto lg:top-1/2 lg:h-[min(884px,calc(100dvh-48px))] lg:w-[min(1264px,calc(100vw-64px))] lg:-translate-x-1/2 lg:-translate-y-1/2"
        aria-modal="true"
        @open-auto-focus="onOpenAutoFocus"
        @close-auto-focus="onCloseAutoFocus"
        @interact-outside="onDialogInteractOutside"
        @escape-key-down="onDialogEscapeKeyDown"
      >
        <section
          ref="sheetEl"
          data-testid="detail-sheet"
          class="lm-detail-sheet relative flex h-full w-full flex-col overflow-y-auto overscroll-contain rounded-none border-0 bg-sheet text-ink shadow-[0_40px_120px_rgba(0,0,0,0.55)] md:rounded-[20px] md:border md:border-line-strong lg:flex-row lg:overflow-hidden"
        >
          <!-- Showcase -->
          <div
            ref="showcaseEl"
            data-testid="detail-showcase"
            class="lm-detail-showcase relative flex shrink-0 flex-col border-b border-line px-5 pb-5 pt-5 max-lg:overflow-visible lg:min-h-0 lg:w-[clamp(440px,44vw,580px)] lg:shrink-0 lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-7 lg:pb-5 lg:pt-6"
          >
            <div class="flex items-center justify-end gap-2 max-lg:pr-12">
              <div v-if="detail" class="flex min-w-0 items-center gap-2.5">
                <span
                  class="shrink-0 font-mono lm-t-micro tabular-nums tracking-[0.06em] text-subtle"
                  data-testid="detail-stage-count"
                >{{ showcasePositionLabel }}</span>
              </div>
            </div>

            <!-- Loading skeleton -->
            <template v-if="detailsLoading">
              <div
                class="mt-4 flex h-[260px] min-h-0 gap-3 sm:h-[42vh] sm:max-h-[380px] lg:h-auto lg:max-h-[58%] lg:flex-1"
                data-testid="detail-showcase-skeleton"
              >
                <div class="lm-skeleton min-h-0 flex-1 rounded-[14px] border border-line" />
                <div class="hidden w-[96px] shrink-0 flex-col gap-3 lg:flex lg:w-[128px]">
                  <div class="lm-skeleton min-h-0 flex-1 rounded-xl border border-line" />
                  <div class="lm-skeleton min-h-0 flex-1 rounded-xl border border-line" />
                </div>
              </div>
              <div class="mt-5 space-y-2 border-t border-line pt-4">
                <div class="lm-skeleton h-2.5 w-20 rounded" />
                <div class="lm-skeleton h-2.5 w-full rounded" />
                <div class="lm-skeleton h-2.5 w-4/5 rounded" />
              </div>
            </template>

            <!-- Error / missing: keep the stage calm -->
            <template v-else-if="!detail">
              <div
                class="mt-4 flex h-[260px] items-center justify-center rounded-[14px] border border-line bg-surface-2 sm:h-[38vh] sm:max-h-[320px] lg:h-auto lg:max-h-[58%] lg:min-h-0 lg:flex-1"
                data-testid="detail-showcase-empty"
              >
                <ImageOff :size="24" :stroke-width="1.8" class="text-faint" aria-hidden="true" />
              </div>
            </template>

            <!-- Showcase content -->
            <template v-else>
              <!-- Stage: Preview or the selected example -->
              <div
                ref="stageEl"
                class="lm-detail-hero relative mt-4 h-[260px] min-h-0 shrink-0 overflow-hidden rounded-[14px] border border-[var(--lm-media-border)] bg-[var(--lm-media-bg)] shadow-[var(--lm-shadow)] sm:h-[42vh] sm:max-h-[380px] lg:h-auto lg:max-h-none lg:min-h-[200px] lg:flex-1"
                data-testid="detail-hero"
                :data-active-key="activeShowcaseKey"
              >
                <div v-if="stageBackdropSrc" class="lm-stage-backdrop" aria-hidden="true">
                  <img :src="stageBackdropSrc" alt="" class="lm-stage-backdrop-img" loading="eager" draggable="false" />
                </div>
                <img
                  v-if="stagePlaceholderShown"
                  class="lm-detail-media"
                  :class="[stageFit === 'contain' ? 'is-contain' : 'is-fill', { 'is-blurred': stageBlurActive }]"
                  :src="stagePlaceholderSrc"
                  alt=""
                  aria-hidden="true"
                  :style="stageBlurStyle"
                  :data-blurred="stageBlurActive ? 'true' : undefined"
                  loading="eager"
                  decoding="async"
                  draggable="false"
                  data-testid="detail-hero-placeholder"
                  @error="onStagePlaceholderError"
                />
                <video
                  v-if="stageShowVideo"
                  class="lm-detail-media"
                  :class="[stageFit === 'contain' ? 'is-contain' : 'is-fill', { 'is-blurred': stageBlurActive }]"
                  :src="stageVideoPlaybackSrc"
                  :style="stageBlurStyle"
                  :data-blurred="stageBlurActive ? 'true' : undefined"
                  controls
                  loop
                  muted
                  playsinline
                  :autoplay="autoplayVideo"
                  :preload="autoplayVideo ? 'auto' : 'metadata'"
                  :aria-label="stageAlt"
                  data-testid="detail-hero-video"
                  @loadeddata="onStageMediaLoaded"
                  @canplay="onStageMediaLoaded"
                  @error="onStageImageError"
                />
                <img
                  v-else-if="!stageUsingFallback"
                  class="lm-detail-media cursor-zoom-in transition-opacity duration-200"
                  :class="[stageFit === 'contain' ? 'is-contain' : 'is-fill', { 'is-blurred': stageBlurActive, 'opacity-0': stageFullImageHidden, 'is-interactive': !stageFullImageHidden }]"
                  :src="stageImageSrc"
                  :alt="stageAlt"
                  :style="stageBlurStyle"
                  :data-blurred="stageBlurActive ? 'true' : undefined"
                  loading="eager"
                  decoding="async"
                  draggable="false"
                  data-testid="detail-hero-image"
                  @load="onStageImageLoaded"
                  @error="onStageImageError"
                  @click="openLightbox"
                />
                <ModelPreviewFallback
                  v-else
                  class="lm-detail-media"
                  :class="{ 'is-blurred': stageBlurActive }"
                  :style="stageBlurStyle"
                  :data-blurred="stageBlurActive ? 'true' : undefined"
                  data-fallback="true"
                  data-testid="detail-hero-image"
                />

                <div
                  v-if="stageLoading"
                  class="lm-stage-loading-fade pointer-events-none absolute inset-0 z-10"
                  data-testid="detail-stage-loading"
                  role="status"
                  aria-live="polite"
                >
                  <div class="absolute inset-x-0 top-0 h-[3px] overflow-hidden bg-accent/15">
                    <div class="lm-stage-load-bar h-full w-1/3 bg-accent" />
                  </div>
                  <div
                    v-if="stagePlaceholderShown"
                    class="absolute bottom-2.5 left-2.5 flex max-w-[calc(100%-1.25rem)] items-center gap-1.5 rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-2.5 py-1.5 lm-t-micro font-medium text-[var(--lm-on-art)] shadow-lg backdrop-blur-md"
                    data-testid="detail-stage-loading-compact"
                  >
                    <LoaderCircle :size="12" :stroke-width="2" class="shrink-0 animate-spin text-accent" aria-hidden="true" />
                    <span class="truncate">{{ t('webui.detail.stageLoading', {}) }}</span>
                  </div>
                  <div v-else class="flex h-full w-full items-center justify-center">
                    <div class="flex items-center gap-2 rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-3.5 py-2 lm-t-micro font-medium text-[var(--lm-on-art)] shadow-lg backdrop-blur-md">
                      <LoaderCircle :size="14" :stroke-width="1.8" class="animate-spin text-accent" aria-hidden="true" />
                      <span>{{ t('webui.detail.stageLoading', {}) }}</span>
                    </div>
                  </div>
                </div>

                <div class="absolute right-2.5 top-2.5 z-20 flex items-center gap-1.5">
                  <button
                    type="button"
                    class="lm-t-label inline-flex h-11 min-w-[50px] items-center justify-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-3 font-semibold text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 lg:h-9"
                    :title="
                      stageFit === 'contain'
                        ? t('webui.detail.fillFrame', {})
                        : t('webui.detail.fitToFrame', {})
                    "
                    :aria-label="
                      stageFit === 'contain'
                        ? t('webui.detail.fillFrame', {})
                        : t('webui.detail.fitToFrame', {})
                    "
                    data-testid="detail-stage-fit"
                    :data-fit="stageFit"
                    @click="toggleStageFit"
                  >
                    {{ stageFit === 'contain' ? t('webui.detail.fillShort', {}) : t('webui.detail.fitShort', {}) }}
                  </button>
                  <button
                    v-if="stageImageSendable"
                    type="button"
                    class="grid h-11 w-11 place-items-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9 lg:w-9"
                    :aria-label="t('modals.model.showcase.sendImage', {})"
                    :title="isWorkflowStandalone ? t('webui.workflow.unavailableStandalone', {}) : t('modals.model.showcase.sendImage', {})"
                    :disabled="imageSendBusy || isWorkflowStandalone"
                    data-testid="detail-stage-send-image"
                    @click.stop="onLightboxSendImage(selectedKey)"
                  >
                    <LoaderCircle v-if="imageSendBusy" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                    <Send v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                  <button
                    v-if="stageCanCreateRecipe"
                    type="button"
                    class="grid h-11 w-11 place-items-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 disabled:opacity-50 lg:h-9 lg:w-9"
                    :aria-label="
                      stageExampleRecipeImported
                        ? t('webui.detail.recipeAlreadyImported', {})
                        : t('webui.detail.createRecipeFromExample', {})
                    "
                    :title="
                      stageExampleRecipeImported
                        ? t('webui.detail.recipeAlreadyImported', {})
                        : t('webui.detail.createRecipeFromExample', {})
                    "
                    :disabled="stageExampleRecipeImported || stageCreateRecipeBusy"
                    data-testid="detail-stage-create-recipe"
                    @click.stop="createRecipeFromExampleTarget(contextExample)"
                  >
                    <LoaderCircle v-if="stageCreateRecipeBusy" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                    <BookOpen v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    class="grid h-11 w-11 place-items-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 lg:h-9 lg:w-9"
                    :aria-label="t('webui.detail.openViewer', {})"
                    :title="t('webui.detail.openViewer', {})"
                    data-testid="detail-stage-expand"
                    @click="openLightbox"
                  >
                    <Maximize2 :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                </div>

                <div
                  v-if="stageBlurActive"
                  class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[rgba(7,10,14,0.32)] px-4 text-center"
                  role="group"
                  :aria-label="stageNsfwLabel"
                  data-testid="detail-nsfw-overlay"
                >
                  <span
                    class="lm-t-label inline-flex max-w-[92%] items-center gap-1.5 rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-2.5 py-1 font-sans font-medium leading-none text-[var(--lm-on-art)] backdrop-blur-md"
                  >
                    <EyeOff :size="12" :stroke-width="2" aria-hidden="true" />
                    <span class="truncate">{{ stageNsfwLabel }}</span>
                  </span>
                  <button
                    type="button"
                    class="lm-t-label inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--lm-accent)] px-3.5 font-semibold text-[var(--lm-accent-ink)] shadow-[0_3px_12px_rgba(0,0,0,0.35)] transition-colors hover:bg-[var(--lm-accent-strong)]"
                    :aria-label="t('modelCard.actions.show', {})"
                    data-testid="detail-nsfw-show"
                    @click="revealStage"
                  >
                    <Eye :size="14" :stroke-width="1.8" aria-hidden="true" />
                    <span>{{ t('modelCard.actions.show', {}) }}</span>
                  </button>
                </div>

                <button
                  v-if="showcaseItems.length > 1"
                  type="button"
                  class="absolute left-2.5 top-1/2 z-20 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-[var(--lm-glass)] lg:h-8 lg:w-8"
                  :disabled="!stageHasPrev"
                  :aria-label="t('webui.detail.previousExample', {})"
                  :title="t('webui.detail.previousExample', {})"
                  data-testid="detail-stage-prev"
                  @click="stepShowcase(-1)"
                >
                  <ChevronLeft :size="16" :stroke-width="1.8" aria-hidden="true" />
                </button>
                <button
                  v-if="showcaseItems.length > 1"
                  type="button"
                  class="absolute right-2.5 top-1/2 z-20 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-[var(--lm-glass)] lg:h-8 lg:w-8"
                  :disabled="!stageHasNext"
                  :aria-label="t('webui.detail.nextExample', {})"
                  :title="t('webui.detail.nextExample', {})"
                  data-testid="detail-stage-next"
                  @click="stepShowcase(1)"
                >
                  <ChevronRight :size="16" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>

              <!-- Filmstrip: Preview is the first role, examples follow; add tile last -->
              <div
                v-if="hasExamples"
                ref="filmstripEl"
                class="lm-detail-filmstrip mt-3 flex shrink-0 items-center gap-2 overflow-x-auto pb-1"
                data-testid="detail-showcase-thumbs"
                :data-overflow-left="filmstripCanScrollLeft ? 'true' : undefined"
                :data-overflow-right="filmstripCanScrollRight ? 'true' : undefined"
              >
                <div
                  v-for="item in showcaseItems"
                  :key="item.key"
                  class="relative size-16 shrink-0 overflow-hidden rounded-[10px] border bg-[var(--lm-media-bg)] transition-shadow"
                  :class="
                    item.key === activeFilmstripKey
                      ? 'border-accent shadow-[0_0_0_2px_var(--lm-accent),0_0_0_5px_rgba(123,163,255,0.16)]'
                      : 'border-line hover:border-line-strong'
                  "
                >
                  <button
                    type="button"
                    class="block h-full w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :aria-label="showcaseItemLabel(item)"
                    :aria-current="item.key === activeFilmstripKey ? 'true' : undefined"
                    data-testid="detail-showcase-thumb"
                    :data-preview="item.kind === 'preview' ? 'true' : undefined"
                    :data-example-key="item.key"
                    @click="selectShowcaseKey(item.key)"
                  >
                    <template v-if="item.kind === 'preview'">
                      <video
                        v-if="showHeroVideo"
                        class="lm-detail-media"
                        :class="{ 'is-blurred': heroBlurActive }"
                        :src="videoFirstFrameUrl(previewSrc)"
                        :style="heroBlurStyle"
                        muted
                        playsinline
                        preload="metadata"
                      />
                      <img
                        v-else
                        class="lm-detail-media"
                        :class="{ 'is-blurred': heroBlurActive }"
                        :src="previewTileSrc"
                        alt=""
                        :style="heroBlurStyle"
                        :data-blurred="heroBlurActive ? 'true' : undefined"
                        loading="eager"
                        decoding="async"
                        draggable="false"
                      />
                      <span class="pointer-events-none absolute left-1 top-1 z-20 grid h-4 w-4 place-items-center rounded-full bg-accent text-accent-ink shadow-sm">
                        <Star :size="12" :stroke-width="2" fill="currentColor" aria-hidden="true" />
                      </span>
                    </template>
                    <template v-else>
                      <video
                        v-if="item.example?.isVideo"
                        class="lm-detail-media"
                        :class="{ 'is-blurred': showcaseItemBlurred(item) }"
                        :src="videoFirstFrameUrl(runtime.mediaUrl(item.example?.url || ''))"
                        :style="item.example ? exampleBlurStyle(item.example) : undefined"
                        muted
                        playsinline
                        preload="metadata"
                      />
                      <img
                        v-else
                        class="lm-detail-media"
                        :class="{ 'is-blurred': showcaseItemBlurred(item) }"
                        :src="showcaseItemThumb(item)"
                        alt=""
                        :style="item.example ? exampleBlurStyle(item.example) : undefined"
                        :data-blurred="showcaseItemBlurred(item) ? 'true' : undefined"
                        loading="eager"
                        decoding="async"
                        draggable="false"
                      />
                    </template>
                  </button>
                  <div
                    v-if="showcaseItemBlurred(item)"
                    class="absolute inset-0 z-10 flex items-center justify-center bg-[rgba(7,10,14,0.36)]"
                    role="group"
                    :aria-label="showcaseItemNsfwLabel(item)"
                  >
                    <button
                      type="button"
                      class="inline-flex h-5 items-center rounded-full bg-[var(--lm-accent)] px-2 lm-t-micro font-semibold text-[var(--lm-accent-ink)] transition-colors hover:bg-[var(--lm-accent-strong)]"
                      :aria-label="t('modelCard.actions.show', {})"
                      data-testid="detail-showcase-thumb-show"
                      @click.stop="item.kind === 'preview' ? revealHero() : item.example && revealExample(item.example.key)"
                    >
                      {{ t('modelCard.actions.show', {}) }}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  class="grid size-16 shrink-0 place-items-center rounded-[10px] border border-dashed border-line-strong text-subtle transition-colors hover:border-accent-border hover:bg-accent-soft hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  :aria-label="t('webui.detail.importExamples', {})"
                  :title="t('webui.detail.importExamples', {})"
                  data-testid="detail-showcase-add"
                  @click="openImportDialog"
                >
                  <Plus :size="20" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>

              <div
                v-if="hasExamples"
                class="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 lg:h-4 lg:flex-nowrap lg:overflow-hidden"
                data-testid="detail-showcase-caption"
              >
                <span
                  class="lm-t-label truncate text-subtle"
                  data-testid="detail-examples-count"
                >{{ examplesCountLabel }}</span>
              </div>

              <!-- Context: bounded-height slot on desktop so the stage above never reflows -->
              <div
                class="lm-detail-context mt-3 lg:h-[256px] lg:min-h-[140px] lg:shrink lg:overflow-y-auto lg:pr-1"
                data-testid="detail-context-slot"
              >
              <div
                v-if="activeExample || selectedKey === 'preview'"
                class="border-t border-line pt-2.5"
                :data-testid="activeExample ? 'detail-example-meta' : 'detail-preview-meta'"
              >
                <div v-if="activeExample" class="flex flex-wrap items-center justify-between gap-2">
                  <div v-if="activeExample" class="flex min-w-0 items-center gap-2">
                    <span class="lm-t-label font-semibold text-accent">
                      {{ t('webui.detail.exampleLabel', {}) }} {{ exampleOrdinal(activeExample) }}
                    </span>
                    <span
                      class="lm-t-micro inline-flex h-5 items-center rounded-md px-1.5 font-medium"
                      :class="
                        activeExample.source === 'custom' && !activeExample.archivedFromCivitai
                          ? 'bg-accent-soft text-accent'
                          : 'bg-surface-2 text-subtle'
                      "
                    >{{ exampleSourceBadgeLabel(activeExample) }}</span>
                  </div>

                  <div v-if="activeExample" class="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      class="lm-t-label inline-flex h-10 items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-2.5 font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-45 lg:h-8"
                      :class="activeExampleIsPreviewSource ? 'border-line-strong bg-surface-2 text-subtle disabled:cursor-default disabled:opacity-100' : ''"
                      :disabled="previewBusy || !targetFilePath || activeExampleIsPreviewSource"
                      data-testid="detail-set-preview"
                      :data-current-preview="activeExampleIsPreviewSource ? 'true' : 'false'"
                      @click="activeExample && setPreviewFromExample(activeExample)"
                    >
                      <LoaderCircle
                        v-if="previewBusy"
                        :size="12"
                        :stroke-width="2"
                        class="animate-spin"
                        aria-hidden="true"
                      />
                      <Check
                        v-else-if="activeExampleIsPreviewSource"
                        :size="12"
                        :stroke-width="2"
                        aria-hidden="true"
                      />
                      <Star v-else :size="12" :stroke-width="2" aria-hidden="true" />
                      <span>{{
                        previewBusy
                          ? t('webui.quantization.setting', {})
                          : activeExampleIsPreviewSource
                            ? t('webui.detail.currentPreview', {})
                            : t('webui.detail.setAsPreview', {})
                      }}</span>
                    </button>
                    <button
                      type="button"
                      class="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line-strong bg-ground text-ink-soft transition-colors hover:bg-hover hover:text-ink lg:h-8 lg:w-8"
                      :aria-label="t('webui.detail.moreExampleActions', {})"
                      :title="t('webui.detail.moreExampleActions', {})"
                      data-testid="detail-example-more"
                      @click="activeExample && openExampleActions(activeExample, $event, 'actions')"
                    >
                      <Ellipsis :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div v-if="contextParams.length" class="mt-1.5 flex items-center gap-2">
                  <div
                    ref="paramsStripEl"
                    class="lm-chip-row flex min-w-0 flex-1 flex-nowrap items-baseline gap-x-3.5 gap-y-1 overflow-x-auto pb-0.5"
                    data-testid="detail-example-params"
                    :title="contextParamsTooltip"
                    :data-overflow-left="paramsCanScrollLeft ? 'true' : undefined"
                    :data-overflow-right="paramsCanScrollRight ? 'true' : undefined"
                  >
                  <div
                    v-for="param in contextParams"
                    :key="param.key"
                    class="inline-flex max-w-[240px] shrink-0 items-baseline gap-1"
                    data-testid="detail-example-param"
                    :data-param="param.key"
                  >
                    <span class="lm-t-label shrink-0 text-subtle">{{ param.label }}:</span>
                    {{ ' ' }}
                    <span
                      class="lm-t-label shrink-0 font-mono font-medium text-ink"
                    >{{ param.value }}</span>
                  </div>
                  </div>
                  <button
                    v-if="Object.keys(contextSendableParams).length"
                    type="button"
                    class="grid h-7 w-7 shrink-0 place-items-center self-start rounded-md border border-line bg-surface text-subtle transition-colors hover:border-accent-border hover:bg-accent-soft hover:text-accent"
                    :aria-label="t('webui.detail.sendParamsToWorkflow', {})"
                    :title="isWorkflowStandalone ? t('webui.workflow.unavailableStandalone', {}) : t('webui.detail.sendParamsToWorkflow', {})"
                    :disabled="genParamsSendBusy || isWorkflowStandalone"
                    data-testid="detail-send-gen-params"
                    @click="onSendGenParamsToWorkflow"
                  >
                    <Send :size="12" :stroke-width="2" aria-hidden="true" />
                  </button>
                </div>

                <div v-if="contextMeta?.prompt" class="mt-1.5" data-testid="detail-example-prompt">
                  <div class="flex items-center justify-between gap-2">
                    <span class="lm-t-label font-sans font-semibold tracking-[0.04em] text-muted">
                      {{ t('webui.detail.promptLabel', {}) }}
                    </span>
                    <div class="flex items-center gap-0.5">
                      <button
                        type="button"
                        class="grid h-8 w-8 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink lg:h-7 lg:w-7"
                        :aria-label="t('webui.detail.sendPromptToWorkflow', {})"
                        :title="isWorkflowStandalone ? t('webui.workflow.unavailableStandalone', {}) : t('webui.detail.sendPromptToWorkflow', {})"
                        :disabled="promptSendBusy || isWorkflowStandalone"
                        data-testid="detail-send-prompt-workflow"
                        @click="onSendPromptToWorkflow(false, $event)"
                      >
                        <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        class="grid h-8 w-8 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink lg:h-7 lg:w-7"
                        :aria-label="t('webui.detail.copyPrompt', {})"
                        :title="t('webui.detail.copyPrompt', {})"
                        data-testid="detail-copy-prompt"
                        @click="contextExample && copyExamplePrompt(contextExample)"
                      >
                        <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <p
                    ref="promptBodyEl"
                    class="lm-t-base mt-0.5 leading-[1.5] text-ink-soft"
                    :class="{ 'clamp-2': !promptExpanded }"
                    :title="contextMeta.prompt"
                    data-testid="detail-example-prompt-text"
                  >{{ contextMeta.prompt }}</p>
                  <button
                    v-if="promptOverflow || promptExpanded"
                    type="button"
                    class="lm-text-link-btn"
                    :aria-expanded="promptExpanded ? 'true' : 'false'"
                    data-testid="detail-prompt-toggle"
                    @click="promptExpanded = !promptExpanded"
                  >{{ promptExpanded ? t('modals.model.notes.showLess', {}) : t('modals.model.notes.showMore', {}) }}</button>
                </div>
                <div v-if="contextMeta?.negativePrompt" class="mt-1" data-testid="detail-example-negative">
                  <div class="flex items-center justify-between gap-2">
                    <span class="lm-t-label font-sans font-semibold tracking-[0.04em] text-muted">
                      {{ t('webui.detail.negativePrompt', {}) }}
                    </span>
                    <div class="flex items-center gap-0.5">
                      <button
                        type="button"
                        class="grid h-8 w-8 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink lg:h-7 lg:w-7"
                        :aria-label="t('webui.detail.sendNegativePromptToWorkflow', {})"
                        :title="isWorkflowStandalone ? t('webui.workflow.unavailableStandalone', {}) : t('webui.detail.sendNegativePromptToWorkflow', {})"
                        :disabled="promptSendBusy || isWorkflowStandalone"
                        data-testid="detail-send-negative-workflow"
                        @click="onSendPromptToWorkflow(true, $event)"
                      >
                        <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        class="grid h-8 w-8 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink lg:h-7 lg:w-7"
                        :aria-label="t('webui.detail.copyNegativePrompt', {})"
                        :title="t('webui.detail.copyNegativePrompt', {})"
                        data-testid="detail-copy-negative"
                        @click="contextExample && copyExampleNegative(contextExample)"
                      >
                        <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <p
                    ref="negativePromptBodyEl"
                    class="lm-t-base mt-0.5 leading-[1.45] text-ink-soft"
                    :class="{ 'clamp-2': !negativePromptExpanded }"
                    :title="contextMeta.negativePrompt"
                    data-testid="detail-example-negative-text"
                  >{{ contextMeta.negativePrompt }}</p>
                  <button
                    v-if="negativePromptOverflow || negativePromptExpanded"
                    type="button"
                    class="lm-text-link-btn"
                    :aria-expanded="negativePromptExpanded ? 'true' : 'false'"
                    data-testid="detail-negative-prompt-toggle"
                    @click="negativePromptExpanded = !negativePromptExpanded"
                  >{{ negativePromptExpanded ? t('modals.model.notes.showLess', {}) : t('modals.model.notes.showMore', {}) }}</button>
                </div>
                <p
                  v-if="!contextMeta"
                  class="lm-t-label mt-2 text-subtle"
                  :data-testid="activeExample ? 'detail-example-no-meta' : 'detail-preview-no-meta'"
                >{{
                  activeExample
                    ? t('webui.detail.noGenerationMeta', {})
                    : t('webui.detail.noPreviewGenerationMeta', {})
                }}</p>

                <div class="mt-1.5 flex flex-nowrap items-center justify-between gap-2">
                  <button
                    v-if="activeExample"
                    type="button"
                    class="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-2.5 text-ink-soft transition-colors hover:border-line-bright hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 lg:h-8"
                    :disabled="!canManageExamples"
                    :title="t('webui.detail.contentRating', {})"
                    data-testid="detail-rating"
                    @click="activeExample && openExampleActions(activeExample, $event, 'rating', 'left')"
                  >
                    <Shield :size="12" :stroke-width="2" class="shrink-0 text-subtle" aria-hidden="true" />
                    <span class="lm-t-label font-sans font-medium text-subtle">
                      {{ t('webui.detail.contentRating', {}) }}
                    </span>
                    {{ ' ' }}
                    <span class="lm-t-label font-mono font-semibold text-ink">{{ activeExampleRatingLabel }}</span>
                    <ChevronDown :size="12" :stroke-width="2" class="text-faint" aria-hidden="true" />
                  </button>
                  <button
                    v-else
                    type="button"
                    class="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-2.5 text-ink-soft transition-colors hover:border-line-bright hover:bg-hover hover:text-ink lg:h-8"
                    :disabled="previewRatingBusy"
                    data-testid="detail-preview-rating"
                    aria-haspopup="menu"
                    @click="openPreviewRatingMenu"
                  >
                    <Shield :size="12" :stroke-width="2" class="shrink-0 text-subtle" aria-hidden="true" />
                    <span class="lm-t-label font-sans font-medium text-subtle">{{ t('webui.detail.contentRating', {}) }}</span>
                    <span class="lm-t-label font-mono font-semibold text-ink">{{ contextRatingLabel }}</span>
                    <ChevronDown :size="12" :stroke-width="2" class="text-faint" aria-hidden="true" />
                  </button>
                  <a
                    v-if="contextLink"
                    :href="contextLink.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="lm-t-label inline-flex h-10 items-center gap-1.5 rounded-lg px-2 font-medium text-subtle transition-colors hover:bg-hover hover:text-ink lg:h-8"
                    data-testid="detail-example-source"
                  >
                    {{ contextLink.label }}
                    <ExternalLink :size="12" :stroke-width="2" aria-hidden="true" />
                  </a>
                </div>
              </div>

              </div>

              <div class="mt-4 flex shrink-0 items-center justify-between gap-3 pt-2 lg:mt-auto">
                <button
                  type="button"
                  class="lm-t-label inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-3 font-medium text-ink-soft transition-colors hover:border-line-bright hover:bg-hover hover:text-ink lg:h-8"
                  data-testid="detail-gallery-open"
                  @click="openExamples"
                >
                  <Images :size="14" :stroke-width="1.8" aria-hidden="true" />
                  {{
                    activeTab === 'examples'
                      ? t('webui.detail.backToOverview', {})
                      : t('webui.detail.allExamples', {})
                  }}
                </button>
              </div>
            </template>
          </div>

          <!-- Inspector -->
          <div
            ref="inspectorEl"
            class="lm-detail-inspector flex min-h-0 min-w-0 flex-1 flex-col px-5 pb-6 pt-5 lg:overflow-y-auto lg:overscroll-contain lg:px-7 lg:pb-5 lg:pt-6"
            data-testid="detail-inspector"
          >
            <!-- Top row: breadcrumb + navigation -->
            <div class="flex min-h-[30px] shrink-0 items-center justify-between gap-2 max-lg:pr-12">
              <div
                v-if="detail"
                class="flex min-w-0 items-center gap-1.5 font-sans lm-t-micro font-semibold tracking-[0.06em] text-subtle"
                data-testid="detail-breadcrumb"
              >
                <span class="text-accent">{{ subtypeHeaderLabel }}</span>
              </div>
              <div v-else class="flex items-center gap-1.5" aria-hidden="true">
                <span class="lm-skeleton h-2.5 w-24 rounded" />
              </div>

              <div class="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  class="grid h-10 w-10 place-items-center rounded-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft lg:h-[30px] lg:w-[30px]"
                  :disabled="!hasPrev"
                  :aria-label="t('webui.detail.previousModel', {})"
                  :title="t('webui.detail.previousModel', {})"
                  data-testid="detail-prev"
                  @click="onPrevious"
                >
                  <ChevronLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="grid h-10 w-10 place-items-center rounded-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft lg:h-[30px] lg:w-[30px]"
                  :disabled="!hasNext"
                  :aria-label="t('webui.detail.nextModel', {})"
                  :title="t('webui.detail.nextModel', {})"
                  data-testid="detail-next"
                  @click="onNext"
                >
                  <ChevronRight :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
                <span class="mx-1 h-4 w-px bg-line-strong max-lg:hidden" aria-hidden="true" />
                <button
                  ref="closeButton"
                  type="button"
                  class="fixed right-3 top-3 z-[95] grid h-11 w-11 place-items-center rounded-full border border-line-strong bg-surface text-ink shadow-[var(--lm-shadow)] transition-colors hover:bg-hover lg:static lg:right-auto lg:top-auto lg:z-auto lg:h-[30px] lg:w-[30px] lg:rounded-lg lg:border-transparent lg:bg-transparent lg:text-subtle lg:shadow-none lg:hover:bg-hover lg:hover:text-ink"
                  :aria-label="t('webui.detail.close', {})"
                  :title="t('webui.detail.close', {})"
                  data-testid="detail-close"
                  @click="requestClose"
                >
                  <X :size="16" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>
            </div>

            <!-- Dialog title: model_name identity (never card filename preference). -->
            <div v-if="detail" class="mt-2.5 min-w-0">
              <div v-if="activeInlineField !== 'model'" class="lm-lowfreq-row flex min-w-0 items-center gap-1.5">
                <DialogTitle as="h1" class="lm-t-detail min-w-0 truncate font-semibold leading-[1.25] tracking-[-0.02em] text-ink-strong" :title="headingModelName" data-testid="detail-title">{{ headingModelName }}</DialogTitle>
                <button type="button" class="lm-field-edit-btn lm-lowfreq-edit-btn" :aria-label="t('modals.model.actions.editModelName', {})" :title="t('modals.model.actions.editModelName', {})" data-testid="detail-edit-model-name" @click="startInlineEdit('model', $event.currentTarget)">
                  <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>
              <template v-else>
                <DialogTitle as="h1" class="sr-only">{{ headingModelName }}</DialogTitle>
                <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                  <input v-model="inlineDraft" type="text" class="lm-inline-input h-9 min-w-[170px] flex-1 text-sm font-semibold" :aria-label="t('webui.detail.editMetadataModelName', {})" data-inline-input="true" data-testid="detail-model-name-input" @keydown.enter.prevent="saveInlineEdit">
                  <button type="button" class="lm-inline-cancel-btn" :disabled="inlineBusy" @click="cancelInlineEdit">{{ t('common.actions.cancel', {}) }}</button>
                  <button type="button" class="lm-inline-save-btn" :disabled="inlineBusy" data-testid="detail-model-name-save" @click="saveInlineEdit">{{ t('common.actions.save', {}) }}</button>
                </div>
                <p v-if="inlineError" role="alert" class="mt-1.5 text-xs text-danger" data-testid="detail-inline-error">{{ inlineError }}</p>
              </template>
            </div>
            <DialogTitle v-else as="h1" class="sr-only">{{ t('webui.detail.title', {}) }}</DialogTitle>

            <DialogDescription class="sr-only">
              {{ t('webui.detail.dialogDescription', {}) }}
            </DialogDescription>

            <!-- Loading skeleton -->
            <div
              v-if="detailsLoading"
              class="mt-4 flex flex-1 flex-col gap-4"
              role="status"
              aria-busy="true"
              :aria-label="t('webui.detail.loading', {})"
              data-testid="detail-loading"
            >
              <div class="flex items-center gap-2">
                <span class="lm-skeleton size-5 shrink-0 rounded-full" />
                <span class="lm-skeleton h-2.5 w-28 rounded" />
                <span class="lm-skeleton h-2.5 w-20 rounded" />
              </div>
              <div class="flex flex-wrap gap-1.5">
                <span v-for="n in 4" :key="`tag-${n}`" class="lm-skeleton h-6 w-16 rounded-md" />
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="lm-skeleton h-[34px] w-36 rounded-[9px]" />
                <span class="lm-skeleton h-[34px] w-32 rounded-[9px]" />
                <span class="lm-skeleton size-[34px] rounded-[9px]" />
                <span class="lm-skeleton size-[34px] rounded-[9px]" />
              </div>
              <div class="flex gap-5 border-b border-line pb-3">
                <span v-for="n in 3" :key="`tab-${n}`" class="lm-skeleton h-3 w-16 rounded" />
              </div>
              <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div class="lm-skeleton h-24 rounded-[10px]" />
                <div class="lm-skeleton h-24 rounded-[10px]" />
              </div>
              <div class="lm-skeleton h-32 rounded-[10px]" />
            </div>

            <!-- Error with no data -->
            <div v-else-if="showErrorPanel" class="mt-4 flex flex-1 flex-col" data-testid="detail-error" role="alert">
              <div class="rounded-xl border border-line bg-surface-2 p-4">
                <div class="flex items-start gap-3">
                  <span
                    class="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-ground text-danger"
                    aria-hidden="true"
                  >
                    <TriangleAlert :size="16" :stroke-width="1.8" />
                  </span>
                  <div class="min-w-0 flex-1">
                    <h2 class="lm-t-h2 font-semibold tracking-[-0.01em] text-ink">
                      {{ loadErrorTitle }}
                    </h2>
                    <p class="lm-t-label mt-1 leading-relaxed text-muted">
                      {{ loadErrorBody }}
                    </p>
                    <p
                      v-if="loadErrorDetail"
                      class="mt-2 break-words rounded-md bg-ground px-2 py-1.5 font-mono lm-t-micro leading-relaxed text-subtle"
                      data-testid="detail-error-message"
                    >{{ loadErrorDetail }}</p>
                    <div class="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        v-if="loadErrorIsMissingModel"
                        type="button"
                        class="lm-t-label inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
                        data-testid="detail-back-to-library"
                        @click="backToLibrary"
                      >
                        <ArrowLeft :size="12" :stroke-width="2" aria-hidden="true" />
                        {{ t('webui.library.backToLibrary', {}) }}
                      </button>
                      <button
                        type="button"
                        class="lm-t-label inline-flex h-8 items-center gap-1.5 rounded-lg px-3 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                        :class="
                          loadErrorIsMissingModel
                            ? 'border border-line-strong bg-surface font-medium text-ink-soft hover:bg-hover hover:text-ink'
                            : 'bg-accent font-semibold text-accent-ink hover:bg-accent-strong'
                        "
                        :disabled="detailsRetrying"
                        data-testid="detail-retry"
                        @click="retryDetails"
                      >
                        <LoaderCircle
                          v-if="detailsRetrying"
                          :size="12"
                          :stroke-width="2"
                          class="animate-spin"
                          aria-hidden="true"
                        />
                        <RefreshCw v-else :size="12" :stroke-width="2" aria-hidden="true" />
                        {{ t('common.actions.retry', {}) }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Content -->
            <template v-else-if="detail">
              <!-- Inline warning: keep the initial model data while details refresh failed -->
              <div
                v-if="showWarning"
                class="lm-t-label mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-ink-soft"
                role="status"
                data-testid="detail-warning"
              >
                <TriangleAlert :size="14" :stroke-width="1.8" class="shrink-0 text-amber" aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  {{ t('webui.detail.loadWarning', {}) }}
                </span>
                <button
                  type="button"
                  class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line-strong bg-surface px-2 font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
                  :disabled="detailsRetrying"
                  data-testid="detail-retry"
                  @click="retryDetails"
                >
                  <RefreshCw
                    :size="12"
                    :stroke-width="2"
                    :class="{ 'animate-spin': detailsRetrying }"
                    aria-hidden="true"
                  />
                  {{ t('common.actions.retry', {}) }}
                </button>
              </div>

              <!-- Identity: version + creator meta on one line, tags without Base duplication, clean actions. -->
              <div class="mt-1.5 min-w-0" data-testid="detail-version-area">
                <div v-if="activeInlineField !== 'version'" class="lm-lowfreq-row flex min-h-[28px] min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-testid="detail-version-row">
                  <span class="text-xs text-subtle">{{ t('modals.model.metadata.version', {}) }}</span>
                  <span class="lm-t-base min-w-0 max-w-[260px] truncate font-medium text-ink" :title="detail.versionName || undefined" data-testid="detail-version-name">{{ detail.versionName || '—' }}</span>
                  <button
                    type="button"
                    class="lm-field-edit-btn lm-lowfreq-edit-btn"
                    :aria-label="t('modals.model.actions.editVersionName', {})"
                    :title="t('modals.model.actions.editVersionName', {})"
                    data-testid="detail-edit-version-name"
                    @click="startInlineEdit('version', $event.currentTarget)"
                  >
                    <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>

                  <div v-if="hasCreatorRow" class="ml-auto flex min-w-0 flex-wrap items-center gap-1.5" data-testid="detail-creator-row">
                    <div ref="creatorChipWrapEl" class="relative flex min-w-0 items-center gap-0.5">
                      <template v-if="detail.creatorName">
                        <a
                          v-if="creatorProfileUrl"
                          :href="creatorProfileUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex min-w-0 items-center gap-1.5 rounded hover:text-accent"
                          data-testid="detail-creator-link"
                        >
                          <img
                            v-if="detail.creatorImage && !creatorImageFailed"
                            :src="detail.creatorImage"
                            alt=""
                            class="size-[18px] shrink-0 rounded-full object-cover"
                            loading="lazy"
                            decoding="async"
                            data-testid="detail-creator-avatar"
                            @error="creatorImageFailed = true"
                          >
                          <span v-else class="lm-t-micro grid size-[18px] shrink-0 place-items-center rounded-full bg-accent-soft font-mono font-semibold uppercase text-accent" aria-hidden="true" data-testid="detail-creator-avatar">{{ creatorInitial }}</span>
                          <span class="min-w-0 max-w-[130px] truncate text-xs font-medium text-ink-soft hover:text-accent" :title="detail.creatorName" data-testid="detail-creator-name">{{ detail.creatorName }}</span>
                        </a>
                        <span
                          v-if="detail.creatorSource === 'manual'"
                          class="ml-1 inline-flex h-4 items-center rounded border border-line px-1 lm-t-micro text-subtle"
                          :title="creatorManualHint"
                          data-testid="detail-creator-manual"
                        >{{ t('modals.model.metadata.creatorManual', {}) }}</span>
                        <button
                          type="button"
                          class="lm-field-edit-btn lm-lowfreq-edit-btn"
                          :aria-label="t('modals.model.metadata.creatorEdit', {})"
                          :title="t('modals.model.metadata.creatorEdit', {})"
                          aria-haspopup="dialog"
                          :aria-expanded="creatorPickerOpen"
                          data-testid="detail-edit-creator"
                          @click="toggleCreatorPicker"
                        >
                          <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                        </button>
                      </template>
                      <button
                        v-else
                        type="button"
                        class="inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-line-strong px-2 text-xs text-subtle transition-colors hover:border-accent hover:text-accent"
                        :title="t('modals.model.metadata.creatorAdd', {})"
                        aria-haspopup="dialog"
                        :aria-expanded="creatorPickerOpen"
                        data-testid="detail-add-creator"
                        @click="toggleCreatorPicker"
                      >
                        <Plus :size="12" :stroke-width="2" aria-hidden="true" />
                        {{ t('modals.model.metadata.creatorAdd', {}) }}
                      </button>
                      <CreatorPickerPopover
                        v-model:open="creatorPickerOpen"
                        :file-path="targetFilePath"
                        :creator="currentCreator"
                        :model-type-prefix="creatorMetadataPrefix"
                        :anchor-el="creatorChipWrapEl"
                        @saved="onCreatorSaved"
                      />
                    </div>
                    <span v-if="updatedLabel" class="size-[3px] shrink-0 rounded-full bg-line-bright" aria-hidden="true" />
                    <span v-if="updatedLabel" class="text-xs text-subtle" data-testid="detail-updated">{{ updatedLabel }}</span>
                  </div>
                </div>

                <div v-else class="py-1" data-testid="detail-version-inline-editor">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <label for="detail-version-input" class="sr-only">{{ t('webui.detail.editMetadataVersion', {}) }}</label>
                    <input id="detail-version-input" v-model="inlineDraft" type="text" class="lm-inline-input min-w-[150px] flex-1" data-inline-input="true" data-testid="detail-version-input" @keydown.enter.prevent="saveInlineEdit">
                    <button type="button" class="lm-inline-cancel-btn" :disabled="inlineBusy" @click="cancelInlineEdit">{{ t('common.actions.cancel', {}) }}</button>
                    <button type="button" class="lm-inline-save-btn" :disabled="inlineBusy" data-testid="detail-version-save" @click="saveInlineEdit">{{ t('common.actions.save', {}) }}</button>
                  </div>
                  <p v-if="inlineError" role="alert" class="mt-1.5 text-xs text-danger" data-testid="detail-inline-error">{{ inlineError }}</p>
                </div>
              </div>

              <div class="mt-2 min-w-0" data-testid="detail-tags">
                <div class="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden">
                  <span
                    v-for="tag in visibleTags"
                    :key="tag"
                    class="lm-t-label inline-flex h-7 min-w-0 max-w-[130px] shrink items-center truncate rounded-md bg-surface-2 px-2.5 text-ink-soft"
                    :title="tag"
                    data-testid="detail-tag"
                  >{{ tag }}</span>
                  <span
                    v-if="hiddenTagCount > 0"
                    class="inline-flex h-7 shrink-0 items-center rounded-md bg-surface-2 px-2 font-mono text-xs text-subtle"
                    :title="hiddenTagTitles"
                    data-testid="detail-tags-more"
                  >+{{ hiddenTagCount }}</span>
                  <button
                    v-if="activeInlineField !== 'tags'"
                    type="button"
                    class="lm-t-label inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 font-medium text-accent transition-colors hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    :aria-label="t('webui.detail.addTag', {})"
                    data-testid="detail-add-tag"
                    @click="startInlineEdit('tags', $event.currentTarget)"
                  >
                    <Plus :size="12" :stroke-width="2" aria-hidden="true" />
                    <span>{{ t('webui.detail.addTag', {}) }}</span>
                  </button>
                </div>

                <div v-if="activeInlineField === 'tags'" class="mt-2 rounded-lg border border-line bg-surface p-2.5" data-testid="detail-tags-editor">
                  <div class="flex max-h-[110px] flex-wrap items-center gap-1.5 overflow-y-auto">
                    <div ref="tagSortListEl" class="contents">
                      <template v-for="slot in tagRenderSlots" :key="slot.key">
                        <div
                          v-if="slot.isPlaceholder"
                          class="lm-trig-drop-placeholder"
                          :style="{ width: `${tagSortDrag?.width || 96}px`, height: `${tagSortDrag?.height || 28}px` }"
                          data-testid="detail-tag-drop-placeholder"
                          aria-hidden="true"
                        />
                        <div
                          v-else
                          class="lm-tag-edit-chip"
                          :data-index="slot.sourceIndex"
                          :data-source-index="slot.sourceIndex"
                          data-tag-sort-chip="true"
                        >
                          <span
                            class="inline-flex h-6 w-4 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded text-subtle hover:text-ink"
                            :aria-label="t('common.reorder.dragHandle', {})"
                            data-testid="detail-tag-drag-handle"
                            @pointerdown.stop="onTagHandlePointerDown(slot.sourceIndex, $event)"
                          >
                            <GripVertical :size="12" :stroke-width="2" aria-hidden="true" />
                          </span>
                          <span class="max-w-[180px] truncate" data-testid="detail-tag-draft-chip">{{ tagDrafts[slot.sourceIndex] }}</span>
                          <button type="button" class="grid size-5 shrink-0 place-items-center rounded text-subtle hover:text-danger" :aria-label="t('webui.detail.importRemove', { name: tagDrafts[slot.sourceIndex] })" data-testid="detail-tag-draft-remove" :data-tag="tagDrafts[slot.sourceIndex]" @click="removeTagDraft(tagDrafts[slot.sourceIndex]!)">
                            <X :size="12" :stroke-width="2" aria-hidden="true" />
                          </button>
                        </div>
                      </template>
                    </div>
                    <input
                      v-model="tagInputDraft"
                      type="text"
                      class="lm-t-label h-7 min-w-[120px] flex-1 rounded-md border border-line-strong bg-ground px-2 text-ink focus:border-accent focus:outline-none"
                      :placeholder="t('webui.library.bulkTagsPlaceholder', {})"
                      :aria-label="t('header.filter.modelTags', {})"
                      data-inline-input="true"
                      data-testid="detail-tag-input"
                      @keydown="onTagDraftKeydown"
                    >
                  </div>
                  <div v-if="tagSuggestionsLoading || allTagSuggestions.length" class="mt-2 flex max-h-[96px] flex-wrap items-center gap-1.5 overflow-y-auto" data-testid="detail-tag-suggestions">
                    <span class="lm-t-micro w-full text-subtle">{{ t('webui.detail.suggestionsLabel', {}) }}</span>
                    <button
                      v-for="tag in allTagSuggestions"
                      :key="tag"
                      type="button"
                      class="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors disabled:cursor-default disabled:opacity-50"
                      :class="tagDraftLowerSet.has(tag.toLowerCase()) ? 'border-line bg-surface-2 text-subtle' : 'border-line-strong bg-surface-2 text-ink-soft hover:border-accent hover:text-accent'"
                      :disabled="tagDraftLowerSet.has(tag.toLowerCase())"
                      :data-tag="tag"
                      data-testid="detail-tag-suggestion"
                      @click="applyTagSuggestion(tag)"
                    >
                      <Check v-if="tagDraftLowerSet.has(tag.toLowerCase())" :size="12" :stroke-width="2" aria-hidden="true" />
                      <span>{{ tag }}</span>
                    </button>
                  </div>
                  <p v-if="inlineError" role="alert" class="mt-1.5 text-xs text-danger" data-testid="detail-inline-error">{{ inlineError }}</p>
                  <div class="mt-2 flex justify-end gap-1.5">
                    <button type="button" class="lm-inline-cancel-btn" :disabled="inlineBusy" @click="cancelInlineEdit">{{ t('common.actions.cancel', {}) }}</button>
                    <button type="button" class="lm-inline-save-btn" :disabled="inlineBusy" data-testid="detail-tags-save" @click="saveInlineEdit">{{ t('common.actions.save', {}) }}</button>
                  </div>
                </div>
              </div>

              <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 pb-1" data-testid="detail-actions">
                <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                  <template v-if="isWildcardDetail">
                    <button
                      type="button"
                      class="inline-flex h-[36px] items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
                      :title="wildcardActiveState ? t('wildcards.actions.deactivate', {}) : t('wildcards.actions.activate', {})"
                      :disabled="wildcardActionBusy"
                      :aria-pressed="wildcardActiveState ? 'true' : 'false'"
                      data-testid="detail-wildcard-toggle"
                      @click="onToggleWildcardFromDetail"
                    >
                      <LoaderCircle v-if="wildcardActionBusy" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                      <Zap v-else :size="14" :stroke-width="1.8" :fill="wildcardActiveState ? 'currentColor' : 'none'" aria-hidden="true" />
                      {{ wildcardActiveState ? t('wildcards.actions.deactivate', {}) : t('wildcards.actions.activate', {}) }}
                    </button>
                    <button
                      type="button"
                      class="inline-flex h-[36px] w-[36px] items-center justify-center rounded-lg border border-line-strong bg-surface text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                      :title="t('wildcards.activation.settingsTitle', {})"
                      :aria-label="t('wildcards.activation.settingsTitle', {})"
                      data-testid="detail-wildcard-settings"
                      @click="wildcardSettingsOpen = true"
                    >
                      <SlidersHorizontal :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </template>
                  <div
                    v-if="props.resourceKind !== 'other' && !isWildcardDetail && libraryProfile.sendKind === 'lora'"
                    class="inline-flex"
                  >
                    <button
                      type="button"
                      class="inline-flex h-[36px] items-center gap-1.5 rounded-l-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
                      :title="isWorkflowStandalone ? t('webui.workflow.unavailableStandalone', {}) : sendToWorkflowLabel"
                      :aria-busy="modelSendBusy ? 'true' : undefined"
                      :disabled="modelSendBusy || isWorkflowStandalone"
                      data-testid="detail-send-workflow"
                      @click="onSendModelToWorkflow($event)"
                    >
                      <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                      {{ sendToWorkflowLabel }}
                    </button>
                    <DropdownMenuRoot v-model:open="sendMenuOpen">
                      <DropdownMenuTrigger as-child>
                        <button
                          type="button"
                          class="grid h-[36px] w-8 place-items-center rounded-r-lg border-l border-accent-ink/20 bg-accent text-accent-ink transition-colors hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
                          :disabled="modelSendBusy || isWorkflowStandalone"
                          :aria-label="sendToWorkflowLabel"
                          :title="isWorkflowStandalone ? t('webui.workflow.unavailableStandalone', {}) : sendToWorkflowLabel"
                          data-testid="detail-send-caret"
                        >
                          <ChevronDown :size="14" :stroke-width="1.8" aria-hidden="true" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuPortal>
                        <DropdownMenuContent align="start" :side-offset="4" :collision-padding="10" :class="sendMenuContentClass">
                          <DropdownMenuItem
                            :class="sendMenuItemClass"
                            data-testid="detail-send-mode-append"
                            @select="onSendModelToWorkflow(undefined, 'append')"
                          >
                            {{ t('uiHelpers.nodeSelector.append', {}) }}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            :class="sendMenuItemClass"
                            data-testid="detail-send-mode-replace"
                            @select="onSendModelToWorkflow(undefined, 'replace')"
                          >
                            {{ t('uiHelpers.nodeSelector.replace', {}) }}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenuPortal>
                    </DropdownMenuRoot>
                  </div>
                  <button
                    v-else-if="props.resourceKind !== 'other' && !isWildcardDetail"
                    type="button"
                    class="inline-flex h-[36px] items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
                    :title="isWorkflowStandalone ? t('webui.workflow.unavailableStandalone', {}) : sendToWorkflowLabel"
                    :aria-busy="modelSendBusy ? 'true' : undefined"
                    :disabled="modelSendBusy || isWorkflowStandalone"
                    data-testid="detail-send-workflow"
                    @click="onSendModelToWorkflow($event)"
                  >
                    <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                    {{ sendToWorkflowLabel }}
                  </button>

                  <a
                    v-if="civitaiHeaderLink"
                    :href="civitaiHeaderLink.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex h-[36px] items-center gap-1.5 rounded-lg border border-line-strong bg-transparent px-2.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                    :title="civitaiHeaderLink.label"
                    data-testid="detail-source-link"
                  >
                    <Globe :size="14" :stroke-width="1.8" aria-hidden="true" />
                    {{ civitaiHeaderLink.label }}
                  </a>
                  <a
                    v-if="sourceHeaderLink"
                    :href="sourceHeaderLink.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex h-[36px] items-center gap-1.5 rounded-lg border border-line-strong bg-transparent px-2.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                    :title="sourceHeaderLink.label"
                    :data-testid="civitaiHeaderLink ? 'detail-external-source-link' : 'detail-source-link'"
                  >
                    <Globe :size="14" :stroke-width="1.8" aria-hidden="true" />
                    {{ sourceHeaderLink.label }}
                  </a>

                  <button
                    type="button"
                    class="grid size-[36px] place-items-center rounded-lg border border-line-strong bg-transparent transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    :class="effectiveFavorite ? 'text-gold' : 'text-ink-soft'"
                    :aria-label="favoriteLabel"
                    :title="favoriteLabel"
                    :aria-pressed="effectiveFavorite ? 'true' : 'false'"
                    :aria-busy="favoritePending ? 'true' : undefined"
                    :disabled="favoritePending || !targetFilePath"
                    data-testid="detail-favorite"
                    @click="onToggleFavorite"
                  >
                    <LoaderCircle v-if="favoritePending" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                    <Star v-else :size="14" :stroke-width="1.8" :fill="effectiveFavorite ? 'currentColor' : 'none'" aria-hidden="true" />
                  </button>
                </div>

                <div class="ml-auto flex items-center gap-2">
                  <div
                    v-if="licenseIcons.length"
                    class="flex items-center gap-1.5"
                    role="group"
                    :aria-label="t('modals.model.license.restrictionsLabel', {})"
                    data-testid="detail-license-icons"
                  >
                    <span
                      v-for="item in licenseIcons"
                      :key="item.key"
                      tabindex="0"
                      role="img"
                      class="lm-license-icon"
                      :class="item.tone || 'classic'"
                      :aria-label="item.label"
                      :title="item.label"
                      :style="licenseIconStyle(item.icon)"
                      data-testid="detail-license-icon"
                    />
                  </div>
                  <button
                    type="button"
                    class="grid size-[36px] place-items-center rounded-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:border-danger/45 hover:bg-danger/10 hover:text-danger focus-visible:border-danger/45 focus-visible:text-danger focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
                    :aria-label="deleteModelLabel"
                    :title="`${deleteModelLabel} (Del)`"
                    aria-keyshortcuts="Delete"
                    :disabled="!targetFilePath"
                    data-testid="detail-delete-model"
                    @click="openModelDeleteDialog"
                  >
                    <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <!-- Tabs -->
              <div
                ref="tablistEl"
                role="tablist"
                :aria-label="t('webui.detail.tabsLabel', {})"
                class="mt-4 flex shrink-0 items-center gap-5 border-b border-line"
                data-testid="detail-tabs"
              >
                <button
                  v-for="(tab, index) in availableTabs"
                  :key="tab.key"
                  type="button"
                  role="tab"
                  :id="`detail-tab-${tab.key}`"
                  :aria-selected="activeTab === tab.key ? 'true' : 'false'"
                  :aria-controls="activeTab === tab.key ? `detail-panel-${tab.key}` : undefined"
                  :tabindex="activeTab === tab.key ? 0 : -1"
                  :data-testid="`detail-tab-${tab.key}`"
                  class="lm-t-label relative -mb-px inline-flex h-11 items-center gap-1.5 border-b-2 bg-transparent px-0 transition-colors lg:h-9"
                  :class="
                    activeTab === tab.key
                      ? 'border-accent font-semibold text-ink'
                      : 'border-transparent font-medium text-subtle hover:text-ink'
                  "
                  @click="activateTab(tab.key)"
                  @keydown="onTabKeydown($event, index)"
                >
                  {{ tab.label }}
                  <span
                    v-if="tab.count !== undefined"
                    class="font-mono lm-t-micro font-normal text-faint"
                    data-testid="detail-tab-count"
                  >{{ tab.count }}</span>
                  <span
                    v-if="tab.key === 'versions' && hasEffectiveUpdate"
                    class="lm-t-micro rounded bg-amber/15 px-1 font-mono font-semibold leading-4 text-amber"
                    data-testid="detail-versions-update-badge"
                  >{{ t('modelCard.badges.update', {}) }}</span>
                </button>
              </div>

              <!-- Overview -->
              <div
                v-if="activeTab === 'overview'"
                id="detail-panel-overview"
                role="tabpanel"
                aria-labelledby="detail-tab-overview"
                class="lm-ov-root mt-3 flex flex-1 flex-col"
                data-testid="detail-overview"
              >
                <!-- Common local context: 3 compact full-width rows. -->
                <section class="lm-ov-context" data-testid="detail-file-info">
                  <div v-if="activeInlineField !== 'file'" class="lm-context-row lm-lowfreq-row">
                    <span class="lm-context-label">{{ t('webui.detail.fileNameLabel', {}) }}</span>
                    <span class="lm-ov-mono-val truncate font-mono text-xs font-medium text-ink" :title="actualDiskFileName" data-testid="detail-meta-file">{{ displayFileStem || '—' }}</span>
                    <span class="lm-num-unit shrink-0 font-mono text-xs tabular-nums text-muted" data-testid="detail-meta-size">{{ formatFileSize(detail.fileSize) }}</span>
                    <button type="button" class="lm-field-edit-btn lm-lowfreq-edit-btn" :aria-label="t('webui.detail.renameFile', {})" :title="t('webui.detail.renameFile', {})" data-testid="detail-edit-file-name" @click="startInlineEdit('file', $event.currentTarget)">
                      <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </div>
                  <div v-else class="py-1.5">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <label for="detail-file-name-input" class="sr-only">{{ t('webui.detail.renameFile', {}) }}</label>
                      <input id="detail-file-name-input" v-model="inlineDraft" type="text" class="lm-inline-input min-w-[120px] flex-1 font-mono" data-inline-input="true" data-testid="detail-file-name-input" @keydown.enter.prevent="saveInlineEdit">
                      <span v-if="fileExtensionSuffix" class="font-mono text-xs text-subtle">{{ fileExtensionSuffix }}</span>
                      <button type="button" class="lm-inline-cancel-btn" :disabled="inlineBusy" data-testid="detail-file-name-cancel" @click="cancelInlineEdit">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="lm-inline-save-btn" :disabled="inlineBusy" data-testid="detail-file-name-save" @click="saveInlineEdit">{{ t('common.actions.save', {}) }}</button>
                    </div>
                    <p v-if="inlineError" role="alert" class="mt-1 text-xs text-danger" data-testid="detail-inline-error">{{ inlineError }}</p>
                  </div>

                  <div class="lm-context-row" :class="{ 'lm-context-row--three': !isCentralizedSidecar }">
                    <span class="lm-context-label">{{ t('modals.model.metadata.location', {}) }}</span>
                    <button type="button" class="truncate text-left font-mono text-xs text-ink-soft transition-colors hover:text-accent" :title="detail.location" data-testid="detail-meta-location" @click="onOpenLocation">{{ compactLocationLabel }}</button>
                    <button v-if="isCentralizedSidecar" type="button" class="lm-field-edit-btn" :disabled="sidecarLocationBusy" :aria-label="t('modals.model.actions.openSidecarLocation', {})" :title="t('modals.model.actions.openSidecarLocation', {})" data-testid="detail-open-sidecar-location" @click="onOpenSidecarLocation">
                      <FileText :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <button type="button" class="lm-field-edit-btn" :disabled="locationBusy" :aria-label="t('modals.model.actions.openFileLocation', {})" :title="t('modals.model.actions.openFileLocation', {})" data-testid="detail-open-location" @click="onOpenLocation">
                      <FolderOpen :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </div>

                  <div v-if="activeInlineField !== 'base'" class="lm-context-row lm-context-row--three lm-lowfreq-row">
                    <span class="lm-context-label">{{ t('webui.detail.baseModelLabel', {}) }}</span>
                    <div class="min-w-0">
                      <span
                        class="lm-t-label inline-flex h-7 max-w-full items-center font-semibold"
                        :class="detail.baseModel ? 'text-accent' : 'text-muted'"
                        :title="baseLabel"
                        data-testid="detail-base-chip"
                      >
                        <span class="truncate" data-testid="detail-meta-base">{{ baseLabel }}</span>
                      </span>
                    </div>
                    <button type="button" class="lm-field-edit-btn lm-lowfreq-edit-btn" :aria-label="t('webui.detail.changeBaseModel', {})" :title="t('webui.detail.changeBaseModel', {})" data-testid="detail-edit-base-model" @click="startInlineEdit('base', $event.currentTarget)">
                      <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </div>
                  <div v-else class="py-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <BaseModelCombobox
                        ref="baseComboRef"
                        v-model="inlineDraft"
                        :inference-text="baseInferenceText"
                        :api-prefix="apiPrefix"
                        @submit="saveInlineEdit"
                      />
                      <button type="button" class="lm-inline-cancel-btn" :disabled="inlineBusy" @click="cancelInlineEdit">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="lm-inline-save-btn" :disabled="inlineBusy" data-testid="detail-base-save" @click="saveInlineEdit">{{ t('common.actions.save', {}) }}</button>
                    </div>
                    <p v-if="inlineError" role="alert" class="mt-1.5 text-xs text-danger" data-testid="detail-inline-error">{{ inlineError }}</p>
                  </div>
                </section>

                <!-- LoRA slot: Usage Tips compact strip. -->
                <section
                  v-if="capabilities.usageTips"
                  class="lm-ov-usage @container"
                  :class="{ 'lm-ov-usage--empty': !usageTipChips.length && activeInlineField !== 'usage' }"
                  data-testid="detail-usage-tips-card"
                >
                  <template v-if="activeInlineField !== 'usage'">
                    <div class="lm-ov-usage-row flex min-h-[42px] flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h2 class="lm-t-base shrink-0 font-sans font-semibold text-ink">{{ t('modals.model.metadata.usageTips', {}) }}</h2>
                      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
                        <template v-if="usageTipChips.length">
                          <span v-for="chip in usageTipChips" :key="chip.key" class="lm-t-label inline-flex items-baseline gap-1.5" :title="chip.title" data-testid="detail-usage-tip">
                            <span class="text-muted">{{ chip.label }}</span>{{ ' ' }}
                            <span class="font-mono font-semibold text-ink">{{ chip.value }}</span>
                          </span>
                        </template>
                        <span v-else class="lm-t-label text-muted" data-testid="detail-no-usage-tips">—</span>
                      </div>
                      <div class="ml-auto flex items-center gap-0.5">
                        <button type="button" class="lm-field-edit-btn lm-edit-btn-quiet" :aria-label="t('webui.detail.editUsageTips', {})" :title="t('webui.detail.editUsageTips', {})" data-testid="detail-usage-tips-add" @click="startInlineEdit('usage', $event.currentTarget)">
                          <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </template>

                  <div v-else class="py-2" data-testid="detail-usage-editor">
                    <div class="grid grid-cols-2 gap-x-3 gap-y-2 @md:grid-cols-4">
                      <label class="text-xs text-muted">
                        <span>{{ t('modals.model.usageTips.strength', {}) }}</span>
                        <input v-model="usageDraft.strength" type="text" inputmode="decimal" class="lm-inline-input mt-1 w-full font-mono" data-inline-input="true" data-testid="detail-usage-strength" @keydown.enter.prevent="saveInlineEdit">
                      </label>
                      <label class="text-xs text-muted">
                        <span>{{ t('modals.model.usageTips.clipSkip', {}) }}</span>
                        <input v-model="usageDraft.clipSkip" type="text" inputmode="numeric" class="lm-inline-input mt-1 w-full font-mono" data-testid="detail-usage-clip-skip" @keydown.enter.prevent="saveInlineEdit">
                      </label>
                      <div class="text-xs text-muted">
                        <span>{{ t('modals.model.usageTips.strengthRange', {}) }}</span>
                        <div class="mt-1 flex items-center gap-1">
                          <input v-model="usageDraft.strengthMin" type="text" inputmode="decimal" placeholder="0.6" class="lm-inline-input min-w-0 flex-1 font-mono" :aria-label="t('modals.model.usageTips.strengthMin', {})" data-testid="detail-usage-min" @input="onUsageRangeFieldInput($event)" @keydown.enter.prevent="saveInlineEdit">
                          <span class="shrink-0 text-subtle" aria-hidden="true">–</span>
                          <input v-model="usageDraft.strengthMax" type="text" inputmode="decimal" placeholder="0.9" class="lm-inline-input min-w-0 flex-1 font-mono" :aria-label="t('modals.model.usageTips.strengthMax', {})" data-testid="detail-usage-max" @input="onUsageRangeFieldInput($event)" @keydown.enter.prevent="saveInlineEdit">
                        </div>
                      </div>
                      <label class="text-xs text-muted">
                        <span>{{ t('modals.model.usageTips.clipStrength', {}) }}</span>
                        <input v-model="usageDraft.clipStrength" type="text" inputmode="decimal" class="lm-inline-input mt-1 w-full font-mono" data-testid="detail-usage-clip" @keydown.enter.prevent="saveInlineEdit">
                      </label>
                    </div>
                    <p v-if="inlineError" role="alert" class="mt-1.5 text-xs text-danger" data-testid="detail-inline-error">{{ inlineError }}</p>
                    <div class="mt-2 flex justify-end gap-1.5">
                      <button type="button" class="lm-inline-cancel-btn" :disabled="inlineBusy" data-testid="detail-usage-cancel" @click="cancelInlineEdit">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="lm-inline-save-btn" :disabled="inlineBusy" data-testid="detail-usage-save" @click="saveInlineEdit">{{ t('common.actions.save', {}) }}</button>
                    </div>
                  </div>
                </section>

                <!-- LoRA full Trigger Words module (or compact Embedding strip via capability flag). -->
                <section
                  v-if="capabilities.triggerMode === 'full' || activeInlineField === 'triggers'"
                  class="lm-ov-trigger"
                  data-testid="detail-trigger-words-card"
                >
                  <div class="flex min-h-7 flex-wrap items-center justify-between gap-2">
                    <h2 class="lm-t-base font-sans font-semibold text-ink">
                      {{ t('modals.model.triggerWords.label', {}) }}
                      <span v-if="detail.triggerWords.length" class="lm-t-micro ml-1.5 font-mono font-normal text-subtle">{{ detail.triggerWords.length }}</span>
                    </h2>
                    <div class="flex items-center gap-0.5">
                      <button
                        v-if="(triggerOverflow || triggersExpanded) && activeInlineField !== 'triggers'"
                        type="button"
                        class="rounded-md px-1.5 py-1 text-xs font-medium text-accent hover:bg-accent-soft"
                        :aria-expanded="triggersExpanded ? 'true' : 'false'"
                        data-testid="detail-triggers-expand"
                        @click="triggersExpanded = !triggersExpanded"
                      >{{ triggersExpanded ? t('webui.detail.collapse', {}) : t('webui.detail.expandAll', {}) }}</button>
                      <button
                        v-if="activeInlineField !== 'triggers'"
                        type="button"
                        class="lm-field-edit-btn lm-edit-btn-quiet"
                        :aria-label="t('modals.model.triggerWords.edit', {})"
                        :title="t('modals.model.triggerWords.edit', {})"
                        data-testid="detail-edit-triggers"
                        @click="startInlineEdit('triggers', $event.currentTarget)"
                      >
                        <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <template v-if="activeInlineField === 'triggers'">
                    <div ref="triggerEditListEl" class="lm-trig-edit-list">
                      <template v-for="slot in triggerRenderSlots" :key="slot.key">
                      <div
                        v-if="slot.isPlaceholder"
                        class="lm-trig-drop-placeholder"
                        :style="{ width: `${triggerSortDrag?.width || 120}px`, height: `${triggerSortDrag?.height || 30}px` }"
                        data-testid="detail-trigger-drop-placeholder"
                        aria-hidden="true"
                      />
                      <div
                        v-else
                        class="lm-trig-edit-chip"
                        :data-index="slot.sourceIndex"
                        :data-source-index="slot.sourceIndex"
                        data-trigger-sort-chip="true"
                      >
                        <span
                          class="inline-flex h-7 w-6 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded text-subtle hover:bg-hover hover:text-ink"
                          :aria-label="t('common.reorder.dragHandle', {})"
                          data-testid="detail-trigger-drag-handle"
                          @pointerdown.stop="onTriggerHandlePointerDown(slot.sourceIndex, $event)"
                        >
                          <GripVertical :size="12" :stroke-width="2" aria-hidden="true" />
                        </span>
                        <input v-model="triggerDraft[slot.sourceIndex]" type="text" class="lm-t-label h-7 min-w-[52px] max-w-full flex-1 bg-transparent font-mono text-ink focus:outline-none" :style="{ width: Math.min(250, Math.max(64, triggerDraft[slot.sourceIndex]!.length * 7.1 + 12)) + 'px' }" :aria-label="`${t('modals.model.triggerWords.editWord', {})} ${slot.sourceIndex + 1}`" :data-index="slot.sourceIndex" data-testid="detail-trigger-chip-input" @focus="onTriggerChipFocus(slot.sourceIndex)" @keydown.enter.prevent="commitChipInputAndAdvance(slot.sourceIndex)">
                        <button type="button" class="grid size-6 shrink-0 place-items-center rounded text-subtle hover:bg-hover hover:text-danger" :aria-label="t('webui.detail.triggerRemove', {})" data-testid="detail-trigger-remove" :data-index="slot.sourceIndex" @click="removeTriggerAt(slot.sourceIndex)">
                          <X :size="12" :stroke-width="2" aria-hidden="true" />
                        </button>
                      </div>
                      </template>
                    </div>
                    <div class="mt-2 flex items-center gap-1.5">
                      <input v-model="triggerInputDraft" type="text" class="lm-inline-input h-8 flex-1 font-mono" :placeholder="t('webui.detail.triggerAddPlaceholder', {})" :aria-label="t('webui.detail.triggerAddLabel', {})" data-testid="detail-trigger-add-input" @keydown.enter.prevent="addTriggerPhrase">
                      <button type="button" class="lm-inline-cancel-btn" style="height:32px" data-testid="detail-trigger-add-btn" @click="addTriggerPhrase">{{ t('common.actions.add', {}) }}</button>
                    </div>
                    <div class="lm-t-label mt-2" data-testid="detail-trigger-suggestions">
                      <div v-if="triggerSuggestionsLoading" class="flex items-center gap-1.5 text-subtle" data-testid="detail-trigger-suggestions-loading">
                        <LoaderCircle :size="12" :stroke-width="2" class="animate-spin" aria-hidden="true" />
                        <span>{{ t('modals.model.triggerWords.suggestions.loading', {}) }}</span>
                      </div>
                      <p v-else-if="triggerSuggestionsError" class="text-danger" data-testid="detail-trigger-suggestions-error">
                        {{ t('toast.triggerWords.loadFailed', {}) }}
                      </p>
                      <p v-else-if="!triggerSuggestionsRaw.length" class="text-subtle" data-testid="detail-trigger-suggestions-empty">
                        {{ t('modals.model.triggerWords.suggestions.noSuggestions', {}) }}
                      </p>
                      <template v-else>
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <span class="text-subtle" data-testid="detail-trigger-suggestions-header">{{ t('webui.detail.suggestionsCount', { count: triggerSuggestionsRaw.length }) }}</span>
                          <button
                            v-if="triggerSuggestionsRaw.length > TRIGGER_SUGGESTION_PREVIEW_COUNT"
                            type="button"
                            class="text-xs font-medium text-accent hover:underline"
                            data-testid="detail-trigger-suggestions-toggle"
                            @click="showAllTriggerSuggestions = !showAllTriggerSuggestions"
                          >{{
                            showAllTriggerSuggestions
                              ? t('webui.detail.collapse', {})
                              : t('webui.detail.showAllSuggestions', { count: triggerSuggestionsRaw.length })
                          }}</button>
                        </div>
                        <div class="mt-1.5 flex max-h-[120px] flex-wrap items-center gap-1.5 overflow-y-auto">
                          <button
                            v-for="item in visibleTriggerSuggestions"
                            :key="item.word"
                            type="button"
                            class="lm-t-micro inline-flex h-6 items-center gap-1 rounded border px-1.5 font-mono transition-colors disabled:cursor-default disabled:opacity-55"
                            :class="
                              usedTriggerWordSet.has(item.word)
                                ? 'border-line bg-surface-2 text-subtle'
                                : item.isClassToken
                                  ? 'border-accent-border bg-accent-soft/50 text-accent hover:bg-accent-soft'
                                  : 'border-line-strong bg-surface-2 text-ink-soft hover:bg-accent-soft hover:text-accent'
                            "
                            :disabled="usedTriggerWordSet.has(item.word)"
                            :data-word="item.word"
                            :data-class-token="item.isClassToken ? 'true' : 'false'"
                            data-testid="detail-trigger-suggestion"
                            @click="applyTriggerSuggestion(item.word)"
                          >
                            <Check v-if="usedTriggerWordSet.has(item.word)" :size="12" :stroke-width="2" aria-hidden="true" />
                            <span v-if="item.isClassToken" class="lm-t-micro rounded bg-accent/15 px-1 font-sans font-semibold text-accent">
                              {{ t('webui.detail.classTokenLabel') }}
                            </span>
                            <span>{{ item.word }}</span>
                            <span v-if="!item.isClassToken && item.frequency > 0" class="lm-t-micro font-mono text-subtle" data-testid="detail-trigger-suggestion-freq">{{ item.frequency }}</span>
                          </button>
                        </div>
                      </template>
                    </div>
                    <p v-if="inlineError" role="alert" class="mt-1.5 text-xs text-danger" data-testid="detail-inline-error">{{ inlineError }}</p>
                    <div class="mt-2.5 flex justify-end gap-1.5">
                      <button type="button" class="lm-inline-cancel-btn" :disabled="inlineBusy" data-testid="detail-triggers-cancel" @click="cancelInlineEdit">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="lm-inline-save-btn" :disabled="inlineBusy" data-testid="detail-triggers-save" @click="saveInlineEdit">{{ t('common.actions.save', {}) }}</button>
                    </div>
                  </template>
                  <template v-else>
                    <div
                      v-if="detail.triggerWords.length"
                      ref="triggerListEl"
                      class="lm-ov-trig-list"
                      :class="{ 'is-expanded': triggersExpanded }"
                      data-testid="detail-trigger-list"
                    >
                      <button
                        v-for="(word, index) in detail.triggerWords"
                        :key="word"
                        type="button"
                        class="lm-trig-chip"
                        :title="t('modals.model.triggerWords.copyOrEditWord', {})"
                        data-testid="detail-trigger-word"
                        @click="scheduleTriggerWordCopy(word)"
                        @dblclick="onTriggerChipDoubleClick(word, index, $event)"
                      >
                        <span class="truncate">{{ word }}</span>
                      </button>
                    </div>
                    <p v-else class="mt-1 text-xs text-subtle" data-testid="detail-no-trigger-words">{{ t('modals.model.triggerWords.noTriggerWordsNeeded', {}) }}</p>
                  </template>
                </section>

                <!-- Embedding compact token strip (only mounted when capability says non-empty). -->
                <div v-if="capabilities.triggerMode === 'compact' && activeInlineField !== 'triggers'" class="mt-2.5 flex items-center gap-2 rounded-lg border border-line bg-surface/60 px-3 py-1.5" data-testid="detail-trigger-compact-strip">
                  <span class="shrink-0 text-xs font-medium text-muted">{{ t('modals.model.triggerWords.label', {}) }}</span>
                  <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <button v-for="word in detail.triggerWords" :key="word" type="button" class="lm-trig-chip" style="height:24px" :title="word" data-testid="detail-trigger-word" @click="onCopyTriggerWord(word)"><span class="truncate">{{ word }}</span></button>
                  </div>
                  <button type="button" class="lm-field-edit-btn lm-edit-btn-quiet" :aria-label="t('modals.model.triggerWords.edit', {})" :title="t('modals.model.triggerWords.edit', {})" data-testid="detail-edit-triggers" @click="startInlineEdit('triggers', $event.currentTarget)">
                    <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                </div>

                <!-- Wildcard key browser slot. -->
                <WildcardDetailPanel
                  v-if="isWildcardDetail"
                  :key="targetFilePath"
                  :file-path="targetFilePath"
                  :model="resourcePanelModel"
                  :settings-open="wildcardSettingsOpen"
                  @update:settings-open="wildcardSettingsOpen = $event"
                  @resource-updated="onWildcardResourceUpdated"
                />

                <!-- Checkpoint Sampling Presets slot (Recommended / Custom + send). -->
                <SamplingPresetSection
                  v-if="capabilities.samplingPresets"
                  :key="targetFilePath"
                  :file-path="targetFilePath"
                  :sub-type="detail?.subtype || 'checkpoint'"
                  :standalone="isWorkflowStandalone"
                  @send="onSendSamplingPreset"
                />

                <!-- Notes: direct reading + explicit inline edit, measured ~4-line collapse. -->
                <section class="lm-ov-text-block" data-testid="detail-notes">
                  <div class="flex min-h-7 items-center justify-between gap-2">
                    <h2 class="lm-t-base font-sans font-semibold text-ink">{{ t('webui.detail.notes', {}) }}</h2>
                    <button v-if="!notesEditing" type="button" class="lm-field-edit-btn lm-edit-btn-quiet" :aria-label="t('webui.detail.editNotes', {})" :title="t('webui.detail.editNotes', {})" data-testid="detail-notes-edit" @click="startNotesEdit($event)">
                      <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </div>
                  <template v-if="notesEditing">
                    <textarea
                      v-model="inlineDraft"
                      rows="3"
                      class="lm-inline-textarea mt-1.5"
                      :placeholder="t('modals.model.metadata.addNotesPlaceholder', {})"
                      :aria-label="t('webui.detail.notes', {})"
                      data-inline-input="true"
                      data-testid="detail-notes-input"
                      @keydown.meta.enter.prevent="saveInlineEdit"
                      @keydown.ctrl.enter.prevent="saveInlineEdit"
                    />
                    <p v-if="notesError" role="alert" class="mt-1.5 text-xs text-danger" data-testid="detail-notes-error">{{ notesError }}</p>
                    <div class="mt-2 flex justify-end gap-1.5">
                      <button type="button" class="lm-inline-cancel-btn" :disabled="notesBusy" data-testid="detail-notes-cancel" @click="cancelNotesEdit">{{ t('common.actions.cancel', {}) }}</button>
                      <button
                        type="button"
                        class="lm-inline-save-btn"
                        :disabled="notesBusy"
                        :title="t('webui.detail.notesShortcutHint', {})"
                        data-testid="detail-notes-save"
                        @click="saveInlineEdit"
                      >{{ t('common.actions.save', {}) }}</button>
                    </div>
                  </template>
                  <template v-else-if="detail.notes">
                    <div class="lm-fade-host" :class="{ 'is-clamped': !notesExpanded && notesOverflow }"><p ref="notesBodyEl" class="lm-ov-notes-body" :class="{ 'is-collapsed': !notesExpanded }" data-testid="detail-notes-text">{{ detail.notes }}</p></div>
                    <button v-if="notesOverflow || notesExpanded" type="button" class="lm-text-link-btn" :aria-expanded="notesExpanded ? 'true' : 'false'" data-testid="detail-notes-toggle" @click="notesExpanded = !notesExpanded">{{ notesExpanded ? t('modals.model.notes.showLess', {}) : t('modals.model.notes.showMore', {}) }}</button>
                  </template>
                  <button v-else type="button" class="mt-1 text-left text-xs text-subtle hover:text-accent" data-testid="detail-notes-empty" @click="startNotesEdit($event)">{{ t('modals.model.metadata.addNotesPlaceholder', {}) }}</button>
                </section>

                <!-- About this version: remote version notes (any linked entity type), omitted when empty. -->
                <section v-if="detail.descriptionHtml" class="lm-ov-text-block" data-testid="detail-description-card">
                  <div class="flex min-h-7 items-center justify-between gap-2">
                    <h2 class="lm-t-base font-sans font-semibold text-ink">{{ t('modals.model.metadata.aboutThisVersion', {}) }}</h2>
                    <button v-if="aboutOverflow || aboutExpanded" type="button" class="lm-text-link-btn" :aria-expanded="aboutExpanded ? 'true' : 'false'" data-testid="detail-about-toggle" @click="aboutExpanded = !aboutExpanded">{{ aboutExpanded ? t('modals.model.notes.showLess', {}) : t('modals.model.notes.showMore', {}) }}</button>
                  </div>
                  <div class="lm-fade-host" :class="{ 'is-clamped': !aboutExpanded && aboutOverflow }"><div ref="aboutBodyEl" class="lm-detail-description lm-ov-about-body" :class="{ 'is-collapsed': !aboutExpanded }" data-testid="detail-description" v-html="detail.descriptionHtml" /></div>
                </section>

                <!-- Local model-level description kept accessible without touching non-Overview tabs. -->
                <details v-if="showModelDescription && (detail.modelDescriptionHtml || activeInlineField === 'modelDescription')" :open="activeInlineField === 'modelDescription' || undefined" class="lm-ov-desc-details" data-testid="detail-model-description-card">
                  <summary class="lm-t-base flex cursor-pointer list-none items-center justify-between font-medium text-ink-soft hover:text-ink" @click="activeInlineField === 'modelDescription' && $event.preventDefault()">
                    <span>{{ t('modals.model.tabs.description', {}) }}</span>
                    <span class="inline-flex items-center gap-1">
                      <ChevronDown :size="14" :stroke-width="1.8" class="lm-desc-chevron text-subtle" aria-hidden="true" />
                    </span>
                  </summary>
                  <div v-if="activeInlineField !== 'modelDescription'" class="mt-2 flex items-start justify-between gap-2">
                    <div class="lm-detail-description min-w-0 flex-1 py-0.5" data-testid="detail-model-description" v-html="detail.modelDescriptionHtml" />
                    <button type="button" class="lm-field-edit-btn lm-lowfreq-edit-btn shrink-0" :aria-label="t('modals.model.description.editTitle', {})" :title="t('modals.model.description.editTitle', {})" data-testid="detail-model-description-edit" @click="startInlineEdit('modelDescription', $event.currentTarget)">
                      <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </div>
                  <div v-else class="mt-2" data-testid="detail-model-description-editor">
                    <textarea v-model="inlineDraft" rows="3" class="lm-inline-textarea w-full" :aria-label="t('modals.model.tabs.description', {})" data-inline-input="true" data-testid="detail-model-description-input" @keydown.meta.enter.prevent="saveInlineEdit" @keydown.ctrl.enter.prevent="saveInlineEdit" />
                    <p v-if="inlineError" role="alert" class="mt-1.5 text-xs text-danger" data-testid="detail-inline-error">{{ inlineError }}</p>
                    <div class="mt-2 flex justify-end gap-1.5">
                      <button type="button" class="lm-inline-cancel-btn" :disabled="inlineBusy" data-testid="detail-model-description-cancel" @click="cancelInlineEdit">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="lm-inline-save-btn" :disabled="inlineBusy" data-testid="detail-model-description-save" @click="saveInlineEdit">{{ t('common.actions.save', {}) }}</button>
                    </div>
                  </div>
                </details>
                <div v-else-if="showModelDescription" class="lm-t-base flex items-center justify-between py-2 text-muted" data-testid="detail-model-description-empty">
                  <span>{{ t('modals.model.tabs.description') }}</span>
                  <button type="button" class="font-medium text-accent hover:underline" data-testid="detail-model-description-add" @click="startInlineEdit('modelDescription', $event.currentTarget)">{{ t('common.actions.add') }}</button>
                </div>

                <!-- Quiet pinned Overview footer: hash fingerprints on the left, Civitai IDs on the right, group-level wrap only. -->
                <div class="mt-auto pt-4">
                  <div v-if="detail.legacyFormat" class="mb-3 flex items-center justify-between gap-3 rounded border border-line px-3 py-2" data-testid="detail-legacy-notice">
                    <span class="lm-t-label text-ink-soft">{{ t('webui.detail.legacyNotice', {}) }}</span>
                    <button type="button" class="lm-hash-calc shrink-0" :disabled="convertBusy" data-testid="detail-convert-legacy" @click="onConvertLegacy">{{ convertBusy ? t('webui.detail.legacyConverting', {}) : t('webui.detail.legacyConvert', {}) }}</button>
                  </div>
                  <div class="lm-hash-footnote" role="group" :aria-label="t('webui.detail.hashesAndIds', {})" data-testid="detail-hash-footer">
                    <div class="lm-hash-group">
                      <span class="lm-hash-entry">
                        <button
                          v-if="effectiveSha"
                          type="button"
                          class="lm-hash-chip"
                          :class="{ 'is-copied': copiedKey === 'sha' }"
                          :title="effectiveSha"
                          data-testid="detail-copy-hash"
                          @click="copyInlineValue('sha', effectiveSha, t('webui.detail.hashCopied', {}))"
                        >
                          <span class="sr-only">{{ t('webui.detail.copyHash', {}) }}</span>
                          <span class="lm-hash-kind">SHA256</span>
                          <span class="lm-hash-value" :title="effectiveSha" data-testid="detail-meta-sha">{{ effectiveShaShort }}</span>
                          <Check v-if="copiedKey === 'sha'" :size="12" :stroke-width="2" aria-hidden="true" />
                          <Copy v-else :size="12" :stroke-width="2" aria-hidden="true" />
                        </button>
                        <template v-else-if="isLazyHashPending">
                          <span class="lm-hash-pending" data-testid="detail-hash-status">{{ hashBusy || detail.hashStatus === 'calculating' ? t('modals.model.metadata.hashCalculating', {}) : detail.hashStatus === 'failed' ? t('modals.model.metadata.hashFailed', {}) : t('modals.model.metadata.hashPending', {}) }}</span>
                          <button type="button" class="lm-hash-calc" :disabled="hashBusy" data-testid="detail-calc-hash" @click="onCalculateHash">{{ detail.hashStatus === 'failed' && !hashBusy ? t('common.actions.retry', {}) : t('webui.detail.calculateHash', {}) }}</button>
                        </template>
                        <span v-else class="lm-hash-pending" data-testid="detail-meta-sha">—</span>
                      </span>
                      <button
                        v-if="detail.autov3"
                        type="button"
                        class="lm-hash-chip"
                        :class="{ 'is-copied': copiedKey === 'auto' }"
                        :title="detail.autov3"
                        data-testid="detail-copy-autov3"
                        @click="copyInlineValue('auto', detail.autov3)"
                      >
                        <span class="sr-only">{{ t('webui.detail.copyAutoV3', {}) }}</span>
                        <span class="lm-hash-kind">AutoV3</span>
                        <span class="lm-hash-value" :title="detail.autov3" data-testid="detail-meta-autov3">{{ detail.autov3 }}</span>
                        <Check v-if="copiedKey === 'auto'" :size="12" :stroke-width="2" aria-hidden="true" />
                        <Copy v-else :size="12" :stroke-width="2" aria-hidden="true" />
                      </button>
                    </div>

                    <div v-if="validModelId || validVersionId" class="lm-hash-group" data-testid="detail-id-footer">
                      <button
                        v-if="validModelId"
                        type="button"
                        class="lm-hash-chip"
                        :class="{ 'is-copied': copiedKey === 'mid' }"
                        :title="String(detail.modelId)"
                        data-testid="detail-copy-model-id"
                        @click="copyInlineValue('mid', String(detail.modelId))"
                      >
                        <span class="sr-only">{{ t('webui.detail.copyModelId', {}) }}</span>
                        <span class="lm-hash-kind">{{ t('modals.model.metadata.civitaiModelId', {}) }}</span>
                        <span class="lm-hash-value" data-testid="detail-meta-model-id">{{ detail.modelId }}</span>
                        <Check v-if="copiedKey === 'mid'" :size="12" :stroke-width="2" aria-hidden="true" />
                        <Copy v-else :size="12" :stroke-width="2" aria-hidden="true" />
                      </button>
                      <button
                        v-if="validVersionId"
                        type="button"
                        class="lm-hash-chip"
                        :class="{ 'is-copied': copiedKey === 'vid' }"
                        :title="String(detail.versionId)"
                        data-testid="detail-copy-version-id"
                        @click="copyInlineValue('vid', String(detail.versionId))"
                      >
                        <span class="sr-only">{{ t('webui.detail.copyVersionId', {}) }}</span>
                        <span class="lm-hash-kind">{{ t('modals.model.metadata.civitaiVersionId', {}) }}</span>
                        <span class="lm-hash-value" data-testid="detail-meta-version-id">{{ detail.versionId }}</span>
                        <Check v-if="copiedKey === 'vid'" :size="12" :stroke-width="2" aria-hidden="true" />
                        <Copy v-else :size="12" :stroke-width="2" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <p v-if="hashError" role="alert" class="lm-t-micro mt-1 text-danger" data-testid="detail-hash-error">{{ hashError }}</p>
                </div>
              </div>

              <!-- Examples -->
              <div
                v-if="activeTab === 'examples'"
                id="detail-panel-examples"
                role="tabpanel"
                aria-labelledby="detail-tab-examples"
                class="@container mt-3.5 flex flex-1 flex-col"
                data-testid="detail-examples"
              >
                <div
                  v-if="detail.hiddenExampleCount > 0"
                  class="mb-2.5 flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-muted"
                  data-testid="detail-sfw-hidden-notice"
                >
                  <EyeOff :size="12" :stroke-width="2" class="shrink-0 text-subtle" aria-hidden="true" />
                  <span>{{ t('modals.model.showcase.hiddenBySfw', { count: detail.hiddenExampleCount }) }}</span>
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5" role="group" :aria-label="t('webui.detail.filterExamples', {})">
                    <button
                      type="button"
                      class="lm-t-label inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 font-medium transition-colors lg:h-7"
                      :class="
                        exampleFilter === 'all'
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-line-strong bg-surface-2 text-subtle hover:bg-hover hover:text-ink'
                      "
                      :aria-pressed="exampleFilter === 'all' ? 'true' : 'false'"
                      data-testid="detail-examples-filter-all"
                      @click="setExampleFilter('all')"
                    >
                      {{ t('header.filter.all', {}) }}
                      <span class="font-mono lm-t-micro opacity-70">{{ filterCounts.all }}</span>
                    </button>
                    <button
                      type="button"
                      class="lm-t-label inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 font-medium transition-colors lg:h-7"
                      :class="
                        exampleFilter === 'civitai'
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-line-strong bg-surface-2 text-subtle hover:bg-hover hover:text-ink'
                      "
                      :aria-pressed="exampleFilter === 'civitai' ? 'true' : 'false'"
                      data-testid="detail-examples-filter-civitai"
                      @click="setExampleFilter('civitai')"
                    >
                      {{ remoteExampleFilterLabel }}
                      <span class="font-mono lm-t-micro opacity-70">{{ filterCounts.civitai }}</span>
                    </button>
                    <button
                      type="button"
                      class="lm-t-label inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 font-medium transition-colors lg:h-7"
                      :class="
                        exampleFilter === 'custom'
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-line-strong bg-surface-2 text-subtle hover:bg-hover hover:text-ink'
                      "
                      :aria-pressed="exampleFilter === 'custom' ? 'true' : 'false'"
                      data-testid="detail-examples-filter-custom"
                      @click="setExampleFilter('custom')"
                    >
                      {{ t('modals.model.samplingPresets.custom', {}) }}
                      <span class="font-mono lm-t-micro opacity-70">{{ filterCounts.custom }}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    class="lm-t-label inline-flex h-9 items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-2.5 font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink lg:h-7"
                    data-testid="detail-import-open"
                    @click="openImportDialog"
                  >
                    <Upload :size="12" :stroke-width="2" aria-hidden="true" />
                    {{ t('webui.detail.importExamples', {}) }}
                  </button>
                </div>

                <!-- Missing example_images_path hint banner (shown even when Civitai examples exist) -->
                <div
                  v-if="!exampleImagesPath"
                  class="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber/35 bg-amber/10 px-3 py-2"
                  data-testid="detail-examples-path-banner"
                  role="status"
                >
                  <TriangleAlert :size="14" :stroke-width="1.8" class="shrink-0 text-amber" aria-hidden="true" />
                  <p
                    class="min-w-0 flex-1 font-sans text-xs leading-relaxed text-muted"
                    data-testid="detail-empty-path-hint"
                  >{{ t('webui.detail.noExamplePathHint', {}) }}</p>
                  <button
                    type="button"
                    class="inline-flex h-7 shrink-0 items-center rounded-lg border border-line-strong bg-surface px-2.5 font-sans text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                    data-testid="detail-empty-settings"
                    @click="onImportOpenSettings"
                  >{{ t('uiHelpers.exampleImages.openSettings', {}) }}</button>
                </div>

                <!-- Empty gallery -->
                <div
                  v-if="!examples.length"
                  class="mt-3 flex flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface-2 px-5 py-10 text-center"
                  data-testid="detail-examples-empty"
                >
                  <span class="grid h-11 w-11 place-items-center rounded-xl border border-line bg-ground text-subtle" aria-hidden="true">
                    <Images :size="20" :stroke-width="1.8" />
                  </span>
                  <h3 class="mt-3 lm-t-h2 font-semibold tracking-[-0.01em] text-ink">
                    {{
                      detail.hiddenExampleCount > 0
                        ? t('modals.model.showcase.allFiltered', {})
                        : t('webui.detail.noExamplesTitle', {})
                    }}
                  </h3>
                  <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      class="lm-t-label inline-flex h-10 items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-3 font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink lg:h-8"
                      data-testid="detail-empty-import"
                      @click="openImportDialog"
                    >
                      <Upload :size="14" :stroke-width="1.8" aria-hidden="true" />
                      {{ t('webui.detail.importExamples', {}) }}
                    </button>
                    <a
                      v-if="detail.civitaiUrl"
                      :href="detail.civitaiUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="lm-t-label inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 font-medium text-accent transition-colors hover:bg-accent-soft lg:h-8"
                      data-testid="detail-empty-civitai"
                    >
                      {{ t('webui.detail.openOnCivitai', {}) }}
                      <ExternalLink :size="12" :stroke-width="2" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                <template v-else>
                  <div
                    v-if="filteredExamples.length"
                    class="mt-3 grid grid-cols-2 gap-2.5 @lg:grid-cols-3"
                    data-testid="detail-examples-grid"
                  >
                    <div
                      v-for="example in filteredExamples"
                      :key="example.key"
                      class="group relative aspect-square overflow-hidden rounded-xl border bg-[var(--lm-media-bg)] transition-colors"
                      :class="
                        activeGridKey === example.key
                          ? 'border-accent shadow-[0_0_0_1px_var(--lm-accent)]'
                          : 'border-line hover:border-line-strong'
                      "
                      :data-example-key="example.key"
                      :data-active="activeGridKey === example.key ? 'true' : undefined"
                    >
                      <button
                        type="button"
                        class="block h-full w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        :aria-label="t('webui.detail.selectExample', { index: exampleOrdinal(example) })"
                        :aria-pressed="activeGridKey === example.key ? 'true' : 'false'"
                        data-testid="detail-example-tile"
                        @click="selectExampleFromGrid(example)"
                      >
                        <video
                          v-if="example.isVideo"
                          class="lm-detail-media"
                          :class="{ 'is-blurred': isExampleBlurred(example) }"
                          :src="videoFirstFrameUrl(runtime.mediaUrl(example.url))"
                          :style="exampleBlurStyle(example)"
                          :data-blurred="isExampleBlurred(example) ? 'true' : undefined"
                          muted
                          loop
                          playsinline
                          preload="metadata"
                          data-testid="detail-example-video"
                        />
                        <img
                          v-else
                          v-show="!failedExampleImages.has(example.key)"
                          class="lm-detail-media"
                          :class="{ 'is-blurred': isExampleBlurred(example) }"
                          :src="example.thumbUrl || example.url"
                          :alt="exampleAltFor(example)"
                          :style="exampleBlurStyle(example)"
                          :data-blurred="isExampleBlurred(example) ? 'true' : undefined"
                          loading="lazy"
                          decoding="async"
                          draggable="false"
                          data-testid="detail-example-image"
                          @error="onExampleImageError(example.key)"
                        />
                        <span
                          v-if="failedExampleImages.has(example.key)"
                          class="pointer-events-none absolute inset-0 grid place-items-center text-subtle"
                          aria-hidden="true"
                        >
                          <ImageOff :size="24" :stroke-width="1.8" />
                        </span>
                      </button>

                      <span
                        v-if="example.key === effectivePreviewSourceKey"
                        class="pointer-events-none absolute left-2 top-2 z-20 inline-flex h-5 items-center gap-1 rounded bg-accent px-1.5 font-mono lm-t-micro font-semibold uppercase tracking-[0.04em] text-accent-ink"
                        data-testid="detail-example-preview-badge"
                      >
                        <Star :size="12" :stroke-width="2" fill="currentColor" aria-hidden="true" />
                        {{ t('webui.detail.previewBadge', {}) }}
                      </span>
                      <span
                        class="pointer-events-none absolute bottom-2 left-2 z-20 inline-flex h-5 items-center rounded px-1.5 font-mono lm-t-micro font-medium uppercase tracking-[0.04em]"
                        :class="[
                          example.source === 'custom'
                            ? 'border border-accent-border bg-[rgba(7,10,14,0.62)] uppercase text-[var(--lm-on-art)] backdrop-blur-sm'
                            : 'border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] uppercase text-[var(--lm-on-art)] backdrop-blur-md',
                        ]"
                        data-testid="detail-example-source-badge"
                        :data-source="example.source"
                        :data-archived="example.archivedFromCivitai ? 'true' : undefined"
                      >{{ exampleSourceBadgeLabel(example).toUpperCase() }}</span>

                      <button
                        type="button"
                        class="absolute right-1.5 top-1.5 z-30 grid h-9 w-9 place-items-center rounded-lg border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:h-7 lg:w-7"
                        :aria-label="t('webui.detail.moreExampleActions', {})"
                        :title="t('webui.detail.moreExampleActions', {})"
                        data-testid="detail-example-more"
                        :data-example-key="example.key"
                        @click.stop="openExampleActions(example, $event, 'actions')"
                      >
                        <Ellipsis :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>

                      <span
                        v-if="activeGridKey === example.key"
                        class="pointer-events-none absolute bottom-2 right-2 z-20 grid h-6 w-6 place-items-center rounded-full bg-accent text-accent-ink shadow-[0_2px_8px_rgba(0,0,0,0.35)]"
                        data-testid="detail-example-active"
                        aria-hidden="true"
                      >
                        <Check :size="14" :stroke-width="1.8" />
                      </span>

                      <div
                        v-if="isExampleBlurred(example)"
                        class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[rgba(7,10,14,0.36)] px-2 text-center"
                        role="group"
                        :aria-label="nsfwLabelFor(example.nsfwLevel)"
                        data-testid="detail-example-nsfw-overlay"
                      >
                        <span
                          class="inline-flex max-w-[92%] items-center gap-1 rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-2 py-1 font-sans text-xs font-medium leading-none text-[var(--lm-on-art)]"
                        >
                          <EyeOff :size="12" :stroke-width="2" aria-hidden="true" />
                          <span class="truncate">{{ nsfwLabelFor(example.nsfwLevel) }}</span>
                        </span>
                        <button
                          type="button"
                          class="pointer-events-auto inline-flex h-7 items-center gap-1 rounded-full bg-[var(--lm-accent)] px-3 lm-t-micro font-semibold text-[var(--lm-accent-ink)] transition-colors hover:bg-[var(--lm-accent-strong)]"
                          :aria-label="t('modelCard.actions.show', {})"
                          data-testid="detail-example-nsfw-show"
                          @click.stop="revealExample(example.key)"
                        >
                          <Eye :size="12" :stroke-width="2" aria-hidden="true" />
                          {{ t('modelCard.actions.show', {}) }}
                        </button>
                      </div>
                    </div>
                  </div>
                  <div
                    v-else
                    class="mt-3 flex flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface-2 px-5 py-8 text-center"
                    data-testid="detail-examples-filter-empty"
                  >
                    <p class="lm-t-label text-muted">{{ filteredEmptyLabel }}</p>
                    <div class="mt-3 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        class="lm-t-label inline-flex h-7 items-center rounded-lg border border-line-strong bg-surface px-2.5 font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                        data-testid="detail-filter-clear"
                        @click="setExampleFilter('all')"
                      >
                        {{ t('webui.detail.showAllExamples', {}) }}
                      </button>
                      <button
                        v-if="exampleFilter === 'custom'"
                        type="button"
                        class="lm-t-label inline-flex h-7 items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-2.5 font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink"
                        data-testid="detail-filter-import"
                        @click="openImportDialog"
                      >
                        <Upload :size="12" :stroke-width="2" aria-hidden="true" />
                        {{ t('webui.detail.importExamples', {}) }}
                      </button>
                    </div>
                  </div>
                </template>
              </div>

              <div
                v-if="versionsTabMounted"
                v-show="activeTab === 'versions'"
                id="detail-panel-versions"
                role="tabpanel"
                aria-labelledby="detail-tab-versions"
                class="mt-3.5 flex flex-1 flex-col gap-2.5"
                data-testid="detail-versions"
              >
                <RichVersionsPanel
                  :api-prefix="apiPrefix"
                  :model-id="detail?.modelId ?? null"
                  :current-version-id="detail?.versionId ?? null"
                  :base-model="detail?.baseModel || ''"
                  :current-model-file-path="props.filePath"
                  :current-model-base-model="detail?.baseModel || ''"
                  @open-version-wizard="onRichVersionOpenWizard"
                  @download-versions-batch="onRichVersionsBatchDownload"
                  @view-local-versions="(p) => emit('view-local-versions', { modelId: detail?.modelId || 0, label: detail?.title || detail?.modelName || '', baseModel: p?.baseModel || detail?.baseModel || '', filterMode: p?.filterMode })"
                  @deleted-local="onRichVersionDeleted"
                  @update-availability="onVersionsUpdateAvailability"
                />
              </div>
            </template>
          </div>
        </section>
        <BackToTopButton
          :targets="[sheetEl, inspectorEl, showcaseEl]"
          :threshold="300"
          position-class="bottom-6 right-6 z-[92]"
          data-testid="detail-back-to-top"
        />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>

  <ExampleImportDialog
    :open="importOpen"
    :model-hash="modelHash || null"
    :model-path="targetFilePath || null"
    :example-images-path="exampleImagesPath || null"
    @close="closeImportDialog"
    @imported="onExamplesImported"
    @open-settings="onImportOpenSettings"
  />
  <ExampleDeleteDialog
    :open="deleteDialogOpen"
    :example-name="deleteExampleName"
    :archived="Boolean(deleteTarget?.archivedFromCivitai)"
    :busy="deleteBusy"
    :error="deleteError"
    @cancel="cancelDeleteExample"
    @confirm="confirmDeleteExample"
  />
  <ExampleActionsMenu
    :open="exampleMenu.open"
    :x="exampleMenu.x"
    :y="exampleMenu.y"
    :example="exampleMenuExample"
    :is-preview-source="exampleMenuIsPreviewSource"
    :can-manage="exampleMenu.ratingOnly ? Boolean(targetFilePath) : canManageExamples"
    :initial-view="exampleMenu.initialView"
    :can-send-image="!props.settings.standalone_mode && !ui.settings.standalone_mode"
    :can-create-recipe="exampleMenuCanCreateRecipe"
    :create-recipe-imported="exampleMenuRecipeImported"
    :create-recipe-busy="exampleMenuCreateRecipeBusy"
    :rating-only="exampleMenu.ratingOnly"
    :target-key="exampleMenu.key"
    :rating-level="exampleMenu.ratingOnly ? detail?.previewNsfwLevel ?? null : null"
    :rating-busy="exampleMenu.ratingOnly ? previewRatingBusy : false"
    @close="onExampleMenuClose"
    @set-preview="onExampleMenuSetPreview"
    @copy-prompt="onExampleMenuCopyPrompt"
    @send-image="onLightboxSendImage"
    @create-recipe="onExampleMenuCreateRecipe"
    @set-rating="onExampleMenuSetRating"
    @open-original="onExampleMenuOpenOriginal"
    @delete="onExampleMenuDelete"
  />
  <ShowcaseLightbox
    :open="lightboxOpen"
    :items="lightboxItems"
    :active-key="lightboxKey"
    :can-send-to-workflow="!props.settings.standalone_mode && !ui.settings.standalone_mode"
    :send-image-busy="imageSendBusy"
    :can-create-recipe="lightboxCanCreateRecipe"
    :create-recipe-imported="lightboxExampleRecipeImported"
    :create-recipe-busy="lightboxCreateRecipeBusy"
    @close="lightboxOpen = false"
    @select="onLightboxSelect"
    @reveal="revealByKey"
    @send-image="onLightboxSendImage"
    @create-recipe="onLightboxCreateRecipe"
  />
  <NodeSelectorPopover
    :open="imageSendSelector.open"
    :x="imageSendSelector.x"
    :y="imageSendSelector.y"
    mode="replace"
    :action-label="t('modals.model.showcase.sendImage', {})"
    :elevated="true"
    :nodes="imageSelectorNodes"
    :can-send-all="imageSelectorNodes.length > 1"
    @select="onImageNodeSelect"
    @exclude-class="onImageNodeExclude"
    @close="imageSendSelector.open = false"
  />
  <NodeSelectorPopover
    :open="workflowTextParamSelector.open"
    :x="workflowTextParamSelector.x"
    :y="workflowTextParamSelector.y"
    :mode="workflowTextParamSelector.mode"
    :action-label="workflowTextParamSelector.actionLabel"
    :elevated="true"
    :nodes="workflowTextParamNodes"
    :can-send-all="workflowTextParamNodes.length > 1"
    @select="onWorkflowTextParamSelect"
    @exclude-class="onWorkflowTextParamExclude"
    @close="workflowTextParamSelector.open = false"
  />
  <NodeSelectorPopover
    :open="modelSendSelector.open"
    :x="modelSendSelector.x"
    :y="modelSendSelector.y"
    :mode="modelSendSelector.mode"
    :elevated="true"
    :nodes="modelSendSelector.nodes"
    :can-send-all="modelSendSelector.nodes.length > 1"
    @select="onModelNodeSelect"
    @exclude-class="onModelNodeExclude"
    @close="modelSendSelector.open = false"
  />
  <DiscardChangesDialog
    :open="discardConfirmOpen"
    :testids="{ overlay: 'detail-discard-backdrop', dialog: 'detail-discard-dialog', cancel: 'detail-discard-cancel', accept: 'detail-discard-confirm' }"
    @cancel="cancelDiscardConfirm"
    @confirm="confirmDiscardAndRun"
  />
  <ModelConfirmDialog
    :open="modelDelete.open"
    kind="delete"
    :title-override="resourceKind === 'workflows' ? t('workflows.modals.delete.title', {}) : ''"
    :message-override="resourceKind === 'workflows' ? t('workflows.modals.delete.message', {}) : ''"
    :model-name="detail?.title || ''"
    :file-path="targetFilePath"
    :size-bytes="detail?.fileSize ?? null"
    :preview-url="previewSrc || heroSrc"
    :busy="modelDelete.busy"
    :error="modelDelete.error"
    @confirm="confirmModelDelete"
    @cancel="cancelModelDelete"
  />
  <Teleport to="body">
    <div
      v-if="triggerSortDrag"
      class="lm-trig-drag-ghost"
      :style="{
        left: `${triggerSortDrag.pointerX - triggerSortDrag.offsetX}px`,
        top: `${triggerSortDrag.pointerY - triggerSortDrag.offsetY}px`,
        width: `${triggerSortDrag.width}px`,
        height: `${triggerSortDrag.height}px`,
      }"
      data-testid="detail-trigger-drag-ghost"
      aria-hidden="true"
    >
      <GripVertical :size="12" :stroke-width="2" class="shrink-0 text-accent" />
      <span class="min-w-0 flex-1 truncate font-mono text-xs text-ink">{{ triggerSortDrag.word }}</span>
    </div>
    <div
      v-if="tagSortDrag"
      class="lm-trig-drag-ghost"
      :style="{
        left: `${tagSortDrag.pointerX - tagSortDrag.offsetX}px`,
        top: `${tagSortDrag.pointerY - tagSortDrag.offsetY}px`,
        width: `${tagSortDrag.width}px`,
        height: `${tagSortDrag.height}px`,
      }"
      data-testid="detail-tag-drag-ghost"
      aria-hidden="true"
    >
      <GripVertical :size="12" :stroke-width="2" class="shrink-0 text-accent" />
      <span class="min-w-0 flex-1 truncate text-xs text-ink">{{ tagSortDrag.word }}</span>
    </div>
  </Teleport>
</template>

<style scoped>
.lm-stage-loading-fade {
  animation: lm-stage-fade-in 160ms ease 90ms both;
}
.lm-stage-load-bar {
  animation: lm-stage-slide 1.1s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}
@keyframes lm-stage-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes lm-stage-slide {
  from { transform: translateX(-100%); }
  to { transform: translateX(300%); }
}

.lm-detail-filmstrip {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.lm-detail-filmstrip::-webkit-scrollbar {
  display: none;
}

.lm-detail-filmstrip[data-overflow-left='true']:not([data-overflow-right='true']),
.lm-chip-row[data-overflow-left='true']:not([data-overflow-right='true']) {
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 20px);
  mask-image: linear-gradient(to right, transparent 0, #000 20px);
}

.lm-detail-filmstrip[data-overflow-right='true']:not([data-overflow-left='true']),
.lm-chip-row[data-overflow-right='true']:not([data-overflow-left='true']) {
  -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 20px), transparent 100%);
  mask-image: linear-gradient(to right, #000 calc(100% - 20px), transparent 100%);
}

.lm-detail-filmstrip[data-overflow-left='true'][data-overflow-right='true'],
.lm-chip-row[data-overflow-left='true'][data-overflow-right='true'] {
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 20px, #000 calc(100% - 20px), transparent 100%);
  mask-image: linear-gradient(to right, transparent 0, #000 20px, #000 calc(100% - 20px), transparent 100%);
}

/* Sanitized Civitai descriptions rendered with v-html. */
.lm-detail-description {
  --lm-read-leading: var(--lm-lh-read);
  font-family: var(--font-sans);
  font-size: var(--lm-fs-read);
  line-height: var(--lm-read-leading);
  text-wrap: pretty;
  color: var(--lm-ink-soft);
  overflow-wrap: anywhere;
}

.lm-detail-description :deep(> :first-child) {
  margin-top: 0;
}

.lm-detail-description :deep(> :last-child) {
  margin-bottom: 0;
}

.lm-detail-description :deep(p) {
  margin: 0 0 0.65em;
}

.lm-detail-description :deep(a) {
  color: var(--lm-accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.lm-detail-description :deep(a:hover) {
  color: var(--lm-accent-strong);
}

.lm-detail-description :deep(img) {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0.5em 0;
  border-radius: 8px;
}

.lm-detail-description :deep(h1),
.lm-detail-description :deep(h2),
.lm-detail-description :deep(h3),
.lm-detail-description :deep(h4) {
  margin: 0.9em 0 0.4em;
  color: var(--lm-ink);
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: -0.01em;
}

.lm-detail-description :deep(h1) {
  font-size: 1.25em;
}

.lm-detail-description :deep(h2) {
  font-size: 1.125em;
}

.lm-detail-description :deep(h3),
.lm-detail-description :deep(h4) {
  font-size: 1em;
}

.lm-detail-description :deep(ul),
.lm-detail-description :deep(ol) {
  margin: 0 0 0.65em;
  padding-left: 1.3em;
}

.lm-detail-description :deep(ul) {
  list-style: disc;
}

.lm-detail-description :deep(ol) {
  list-style: decimal;
}

.lm-detail-description :deep(li) {
  margin: 0.2em 0;
}

.lm-detail-description :deep(blockquote) {
  margin: 0.6em 0;
  padding-left: 0.8em;
  border-left: 2px solid var(--lm-line-strong);
  color: var(--lm-subtle);
}

.lm-detail-description :deep(code) {
  padding: 0.1em 0.35em;
  border-radius: 4px;
  background: var(--lm-ground);
  font-family: var(--font-mono);
  font-size: 0.9em;
}

.lm-detail-description :deep(pre) {
  margin: 0.6em 0;
  padding: 0.7em 0.8em;
  overflow-x: auto;
  border-radius: 8px;
  background: var(--lm-ground);
}

.lm-detail-description :deep(pre code) {
  padding: 0;
  background: transparent;
}

.lm-detail-description :deep(hr) {
  margin: 0.9em 0;
  border: 0;
  border-top: 1px solid var(--lm-line);
}

.lm-detail-description :deep(table) {
  display: block;
  max-width: 100%;
  margin: 0.6em 0;
  overflow-x: auto;
  border-collapse: collapse;
  font-size: 0.9em;
}

.lm-detail-description :deep(th),
.lm-detail-description :deep(td) {
  padding: 0.35em 0.55em;
  border: 1px solid var(--lm-line);
  text-align: left;
  vertical-align: top;
}

.lm-detail-description :deep(th) {
  background: var(--lm-ground);
  color: var(--lm-ink);
  font-weight: 600;
}

/* Approved task-first Overview: compact context, domain slots, quiet hash footnote. */
.lm-ov-usage {
  min-width: 0;
  margin-top: 9px;
  border: 1px solid var(--lm-line);
  border-radius: 10px;
  background: var(--lm-surface);
  padding: 4px 14px;
}
.lm-ov-usage--empty {
  margin-top: 10px;
  border-color: transparent;
  border-bottom-color: var(--lm-line);
  border-radius: 0;
  background: transparent;
  padding: 0 0 4px;
}
.lm-ov-usage--empty .lm-ov-usage-row {
  min-height: 28px;
}
.lm-ov-trigger {
  min-width: 0;
  margin-top: 9px;
  border: 1px solid var(--lm-line);
  border-radius: 10px;
  background: var(--lm-surface);
  padding: 8px 14px 9px;
}
.lm-ov-trig-list {
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 6px;
  max-height: 62px;
  margin-top: 7px;
  overflow: hidden;
}
.lm-ov-trig-list.is-expanded {
  max-height: 138px;
  overflow-y: auto;
  padding-right: 4px;
  scrollbar-width: thin;
}
.lm-trig-chip {
  display: inline-flex;
  height: 30px;
  max-width: 100%;
  align-items: center;
  overflow: hidden;
  border: 1px solid var(--lm-line-strong);
  border-radius: 6px;
  background: var(--lm-ground);
  padding: 0 10px;
  font-family: var(--font-mono);
  font-size: var(--lm-fs-label);
  color: var(--lm-ink-soft);
  cursor: copy;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.lm-trig-chip:hover {
  border-color: var(--lm-accent-border);
  background: var(--lm-accent-soft);
  color: var(--lm-ink);
}
.lm-trig-edit-list {
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 6px;
  max-height: 132px;
  margin-top: 8px;
  overflow-y: auto;
  scrollbar-width: thin;
}
.lm-trig-edit-chip {
  display: inline-flex;
  max-width: 100%;
  min-height: 34px;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--lm-line-strong);
  border-radius: 6px;
  background: var(--lm-ground);
  padding: 0 5px 0 4px;
}
.lm-ov-desc-details summary {
  font-size: var(--lm-fs-base);
  color: var(--lm-ink-soft);
}
.lm-ov-desc-details .lm-desc-chevron {
  transform: rotate(-90deg);
  transition: transform 150ms ease-out;
}
.lm-ov-desc-details[open] .lm-desc-chevron {
  transform: rotate(0deg);
}
.lm-ov-about-body,
.lm-ov-desc-details .lm-detail-description {
  font-size: var(--lm-fs-read);
}
.lm-ov-desc-details[open] summary svg {
  transform: rotate(180deg);
}
.lm-ov-about-body {
  margin-top: 4px;
}
.lm-ov-about-body.is-collapsed {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  line-clamp: 4;
}
.lm-ov-about-body :deep(ul),
.lm-ov-about-body :deep(ol) {
  margin-bottom: 0;
}
.lm-ov-desc-details {
  margin-top: 8px;
  border-top: 1px solid var(--lm-line);
  padding-top: 6px;
}
.lm-ov-desc-details summary::-webkit-details-marker {
  display: none;
}
.lm-license-icon {
  display: inline-block;
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 5px;
  background-color: var(--lm-subtle);
  -webkit-mask: var(--license-icon-image) center / 17px 17px no-repeat;
  mask: var(--license-icon-image) center / 17px 17px no-repeat;
  outline: 2px solid transparent;
  outline-offset: 2px;
}
.lm-license-icon.allowed {
  background-color: var(--lm-success);
}
.lm-license-icon.denied {
  background-color: var(--lm-danger);
}
.lm-license-icon:focus-visible {
  outline-color: var(--lm-accent);
}

/* Keep scrollbars from reflowing headers/captions when switching tabs or examples. */

.lm-trig-drop-placeholder {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1.5px dashed var(--lm-accent);
  border-radius: 8px;
  background: var(--lm-accent-soft);
  pointer-events: none;
}
.lm-trig-drag-ghost {
  position: fixed;
  z-index: 120;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--lm-accent);
  border-radius: 8px;
  background: var(--lm-surface);
  box-shadow: var(--lm-shadow);
  cursor: grabbing;
  pointer-events: none;
  opacity: 0.96;
}

</style>
