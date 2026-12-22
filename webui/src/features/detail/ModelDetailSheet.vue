<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Images,
  ImageOff,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Star,
  TriangleAlert,
  X,
} from '@lucide/vue'
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui'
import { fetchCivitaiVersions, fetchLoraDetails } from '@/api/lora'
import type { AppSettings, CivitaiVersion, LoraDetailMetadata, LoraModel } from '@/api/types'
import { normalizeModelDetail, type ModelDetailData, type ModelDetailExample } from './modelDetail'
import { copyText } from '@/lib/clipboard'
import { formatCount, formatDate, formatFileSize, formatIsoDate } from '@/lib/format'
import { FALLBACK_PREVIEW_PATH, civitaiThumbnailUrl, isVideoPreviewUrl } from '@/lib/media'
import { getSubtypeBadge } from '@/lib/model'
import { blurAmount, nsfwLabelKind, shouldBlurPreview } from '@/lib/nsfw'
import { buildLoraSyntax } from '@/lib/syntax'
import { runtime } from '@/runtime/adapter'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'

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
  title: string
}

interface DetailTabItem {
  key: DetailTab
  label: string
  count?: number
}

const MAX_VISIBLE_TAGS = 12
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
  }>(),
  {
    initialModel: null,
    favorite: undefined,
    favoritePending: false,
    settings: () => ({}),
    hasPrev: false,
    hasNext: false,
  },
)

const emit = defineEmits<{
  close: []
  'toggle-favorite': [filePath: string, next: boolean]
  'edit-classic': [filePath: string]
  'open-classic': [filePath: string]
  prev: []
  next: []
}>()

const toast = useToastStore()

/* ---------------------------------------------------------------------------
 * Data layer
 * ------------------------------------------------------------------------- */

const detailsEnabled = computed(() => props.open && Boolean(props.filePath))

const detailsQuery = useQuery({
  queryKey: computed(() => ['lora', 'detail', props.filePath] as const),
  queryFn: async ({ signal }) => {
    const response = await fetchLoraDetails(props.filePath as string, undefined, signal)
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
const detail = computed<ModelDetailData | null>(() =>
  normalizeModelDetail(props.initialModel ?? null, rawDetails.value, props.settings?.model_name_display),
)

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
  if (!props.filePath && !props.initialModel) return t('webui.detail.noSelection', {}, 'No model selected.')
  return ''
})

const targetFilePath = computed(() => props.filePath || detail.value?.filePath || '')

function retryDetails(): void {
  void detailsQuery.refetch()
}

/* ---------------------------------------------------------------------------
 * Tabs and lazy CivitAI versions
 * ------------------------------------------------------------------------- */

const activeTab = ref<DetailTab>('overview')
const tablistEl = ref<HTMLElement | null>(null)
const inspectorEl = ref<HTMLElement | null>(null)

const hasExamples = computed(() => (detail.value?.examples.length ?? 0) > 0)
const hasVersions = computed(() => detail.value?.modelId != null)

const versionsEnabled = computed(
  () => props.open && activeTab.value === 'versions' && detail.value?.modelId != null,
)

const versionsQuery = useQuery({
  queryKey: computed(() => ['civitai', 'versions', detail.value?.modelId ?? null] as const),
  queryFn: async ({ signal }) => {
    const modelId = detail.value?.modelId
    if (modelId == null) throw new Error('Missing CivitAI model id')
    return fetchCivitaiVersions(modelId, undefined, signal)
  },
  enabled: versionsEnabled,
  retry: false,
  staleTime: 5 * 60_000,
})

const versions = computed<CivitaiVersion[]>(() => versionsQuery.data.value ?? [])
const versionsFetching = computed(() => versionsQuery.isFetching.value)
const versionsLoading = computed(
  () => versionsEnabled.value && versionsFetching.value && versions.value.length === 0,
)
const versionsError = computed(() => versionsEnabled.value && versionsQuery.isError.value && !versionsLoading.value)
const versionsErrorMessage = computed(() => {
  const error = versionsQuery.error.value
  return error ? (error as Error).message || String(error) : ''
})

const availableTabs = computed<DetailTabItem[]>(() => {
  const tabs: DetailTabItem[] = [{ key: 'overview', label: t('webui.detail.overview', {}, 'Overview') }]
  if (hasExamples.value) {
    tabs.push({
      key: 'examples',
      label: t('modals.model.tabs.examples', {}, 'Examples'),
      count: detail.value?.examples.length ?? 0,
    })
  }
  if (hasVersions.value) {
    const count = versionsQuery.data.value?.length
    tabs.push({
      key: 'versions',
      label: t('modals.model.tabs.versions', {}, 'Versions'),
      count: typeof count === 'number' ? count : undefined,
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
  closeMenu()
  if (inspectorEl.value) inspectorEl.value.scrollTop = 0
}

function openExamples(): void {
  if (!hasExamples.value) return
  activateTab('examples')
}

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

function retryVersions(): void {
  void versionsQuery.refetch()
}

function versionUrl(version: CivitaiVersion): string {
  const modelId = detail.value?.modelId
  if (modelId == null) return 'https://civitai.com/models'
  return `https://civitai.com/models/${modelId}?modelVersionId=${version.id}`
}

function versionDate(version: CivitaiVersion): string {
  return formatIsoDate(version.publishedAt) || formatIsoDate(version.createdAt)
}

function versionDownloads(version: CivitaiVersion): number | null {
  const value = version.stats?.downloadCount
  return typeof value === 'number' && Number.isFinite(value) ? value : null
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
  heroRevealed.value = false
  previewFailed.value = false
  creatorImageFailed.value = false
  revealedExamples.value = new Set<string>()
  overlayDismissed = false
  closeMenu()
  if (inspectorEl.value) inspectorEl.value.scrollTop = 0
}

watch(() => [props.open, props.filePath] as const, resetTransientState)

/* ---------------------------------------------------------------------------
 * Derived labels
 * ------------------------------------------------------------------------- */

const subtypeBadge = computed(() => getSubtypeBadge(detail.value?.subtype))
const baseLabel = computed(() => detail.value?.baseModel || t('modals.model.metadata.unknown', {}, 'Unknown'))
const baseLabelUpper = computed(() => baseLabel.value.toUpperCase())

const hasTagsRow = computed(() => Boolean(detail.value && (detail.value.baseModel || detail.value.tags.length)))
const visibleTags = computed(() => detail.value?.tags.slice(0, MAX_VISIBLE_TAGS) ?? [])
const hiddenTagCount = computed(() => Math.max(0, (detail.value?.tags.length ?? 0) - MAX_VISIBLE_TAGS))
const hiddenTagTitles = computed(() => (detail.value?.tags.slice(MAX_VISIBLE_TAGS) ?? []).join(', '))

const creatorInitial = computed(() => (detail.value?.creatorName || '').trim().charAt(0).toUpperCase())

const updatedLabel = computed(() => {
  const current = detail.value
  if (!current) return ''
  const date = formatDate(current.modifiedAt) || formatIsoDate(current.updatedAt)
  if (!date) return ''
  return t('webui.detail.updated', { date }, `Updated ${date}`)
})

const hasCreatorRow = computed(() =>
  Boolean(detail.value && (detail.value.creatorName || updatedLabel.value || detail.value.updateAvailable)),
)

const effectiveFavorite = computed(() => props.favorite ?? detail.value?.favorite ?? false)
const favoriteLabel = computed(() =>
  effectiveFavorite.value
    ? t('modelCard.actions.removeFromFavorites', {}, 'Remove from favorites')
    : t('modelCard.actions.addToFavorites', {}, 'Add to favorites'),
)

const sourceLinkLabel = computed(() => {
  const label = detail.value?.sourceLabel
  if (!label) return ''
  if (label === 'CivitAI') return t('modelCard.actions.viewOnCivitai', {}, 'View on CivitAI')
  if (label === 'Hugging Face') return t('modelCard.actions.viewOnHuggingFace', {}, 'View on Hugging Face')
  return t('modelCard.actions.viewOnSource', { source: label }, `View on ${label}`)
})

const hasSourceLink = computed(() => Boolean(detail.value?.sourceUrl))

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
    chips.push({ key, label: `${base.toUpperCase()} ${value}`, title: `${base}: ${value}` })
  }
  const clip = tips.clip_strength ?? tips.clipStrength
  add('strength', tips.strength, 'modals.model.usageTips.strength', 'Strength')
  add('strength_min', tips.strength_min, 'modals.model.usageTips.strengthMin', 'Strength Min')
  add('strength_max', tips.strength_max, 'modals.model.usageTips.strengthMax', 'Strength Max')
  add('strength_range', tips.strength_range, 'modals.model.usageTips.strengthRange', 'Strength Range')
  add('clip_strength', clip, 'modals.model.usageTips.clipStrength', 'Clip Strength')
  add('clip_skip', tips.clip_skip, 'modals.model.usageTips.clipSkip', 'Clip Skip')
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
  if (status === 'failed') return t('modals.model.metadata.hashFailed', {}, 'Calculation failed')
  if (status === 'pending' || status === 'calculating') {
    return t('modals.model.metadata.hashPending', {}, 'Not calculated yet')
  }
  return '—'
})

const showModelDescription = computed(() => {
  const current = detail.value
  if (!current?.modelDescriptionHtml) return false
  return current.modelDescriptionHtml !== current.descriptionHtml
})

const currentVersionId = computed(() => detail.value?.versionId ?? null)

const idFooter = computed(() => {
  const current = detail.value
  if (!current) return ''
  const parts: string[] = []
  if (current.modelId != null) {
    parts.push(`${t('modals.model.metadata.civitaiModelId', {}, 'Model ID').toUpperCase()} ${current.modelId}`)
  }
  if (current.versionId != null) {
    parts.push(`${t('modals.model.metadata.civitaiVersionId', {}, 'Version ID').toUpperCase()} ${current.versionId}`)
  }
  return parts.join(' · ')
})

const inLibraryLabel = computed(() => {
  const inLibrary = t('modals.model.versions.badges.inLibrary', {}, 'In library')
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
  return t('webui.card.previewAlt', { name }, `${name} preview`)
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

function nsfwLabelFor(level: number | null | undefined): string {
  switch (nsfwLabelKind(level)) {
    case 'xxx':
      return t('modelCard.nsfw.xxxRated', {}, 'XXX-rated Content')
    case 'x':
      return t('modelCard.nsfw.xRated', {}, 'X-rated Content')
    case 'r':
      return t('modelCard.nsfw.rRated', {}, 'R-rated Content')
    default:
      return t('modelCard.nsfw.matureContent', {}, 'Mature Content')
  }
}

const heroNsfwLabel = computed(() => nsfwLabelFor(detail.value?.previewNsfwLevel ?? 0))

function revealHero(): void {
  heroRevealed.value = true
}

function onPreviewError(): void {
  if (usingFallback.value) return
  previewFailed.value = true
}

/**
 * The local preview is normally saved from CivitAI's primary example
 * (`civitai.images[0]`), so putting `examples[0]` beside the hero would show
 * the same picture twice. Skip the primary example in the side thumbs whenever
 * a local image preview exists; the gallery still lists every example.
 * A video/missing preview does not imply that relationship, so keep all.
 */
const skipPrimaryExample = computed(
  () => Boolean(detail.value?.previewUrl) && !detail.value?.previewIsVideo,
)
const showcaseExamples = computed(() => {
  const examples = detail.value?.examples ?? []
  return (skipPrimaryExample.value ? examples.slice(1) : examples).slice(0, 2)
})
const hasShowcaseThumbs = computed(() => showcaseExamples.value.length > 0)

/** Side thumbs render at ≤128px wide; a 240px CDN derivative loads much faster. */
function showcaseThumbSrc(example: ModelDetailExample): string {
  return civitaiThumbnailUrl(example.url, 240) || example.thumbUrl || example.url
}

const examplesCountLabel = computed(() => {
  const count = detail.value?.examples.length ?? 0
  return t('webui.detail.examplesCount', { count }, `${count} EXAMPLES`)
})

function isExampleBlurred(example: ModelDetailExample): boolean {
  return shouldBlurPreview(example.nsfwLevel, props.settings) && !revealedExamples.value.has(example.key)
}

function exampleBlurStyle(example: ModelDetailExample): Record<string, string> | undefined {
  return isExampleBlurred(example) ? { '--lm-blur-px': `${blurPx.value}px` } : undefined
}

function revealExample(key: string): void {
  const next = new Set(revealedExamples.value)
  next.add(key)
  revealedExamples.value = next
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
    toast.error(t('webui.library.clipboardFailed', {}, 'Could not copy to clipboard.'))
    return false
  }
}

async function onCopySyntax(): Promise<void> {
  const current = detail.value
  if (!current) return
  const syntax = buildLoraSyntax(
    {
      folder: current.folder,
      file_name: current.fileName,
      usage_tips: JSON.stringify(current.usageTips || {}),
    },
    props.settings,
  )
  await copyValue(syntax, t('uiHelpers.lora.syntaxCopied', {}, 'LoRA syntax copied to clipboard'))
}

async function onCopyTriggerWord(word: string): Promise<void> {
  await copyValue(word, t('webui.detail.triggerWordCopied', { word }, `${word} copied`))
}

async function onCopyAllTriggerWords(): Promise<void> {
  const words = detail.value?.triggerWords ?? []
  if (!words.length) return
  await copyValue(
    words.join(', '),
    t('webui.detail.triggerWordsCopied', { count: words.length }, `${words.length} trigger words copied`),
  )
}

async function copyHash(): Promise<void> {
  const value = detail.value?.sha256 || ''
  await copyValue(value, t('webui.detail.hashCopied', {}, 'SHA256 hash copied to clipboard.'))
}

/* ---------------------------------------------------------------------------
 * Actions and emits
 * ------------------------------------------------------------------------- */

function onToggleFavorite(): void {
  if (props.favoritePending) return
  if (!targetFilePath.value) return
  emit('toggle-favorite', targetFilePath.value, !effectiveFavorite.value)
}

function onEditClassic(): void {
  if (!targetFilePath.value) return
  emit('edit-classic', targetFilePath.value)
}

function onOpenClassic(): void {
  if (!targetFilePath.value) return
  emit('open-classic', targetFilePath.value)
}

function onPrevious(): void {
  if (!props.hasPrev) return
  emit('prev')
}

function onNext(): void {
  if (!props.hasNext) return
  emit('next')
}

function onDialogOpenChange(value: boolean): void {
  if (value) return
  closeMenu()
  emit('close')
}

function requestClose(): void {
  closeMenu()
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
  event.stopPropagation()
  overlayDismissed = true
  closeMenu()
  emit('close')
}

function onOverlayClick(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  if (overlayDismissed) {
    overlayDismissed = false
    return
  }
  closeMenu()
  emit('close')
}

const closeButton = ref<HTMLButtonElement | null>(null)

function onOpenAutoFocus(event: Event): void {
  event.preventDefault()
  void nextTick(() => closeButton.value?.focus())
}

/* ---------------------------------------------------------------------------
 * More actions menu (small, self-contained popover inside the sheet)
 * ------------------------------------------------------------------------- */

const menuOpen = ref(false)
const moreRoot = ref<HTMLElement | null>(null)
const moreTrigger = ref<HTMLButtonElement | null>(null)
const moreMenu = ref<HTMLElement | null>(null)

function openMenu(focusFirst = false): void {
  menuOpen.value = true
  if (focusFirst) {
    void nextTick(() => moreMenu.value?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus())
  }
}

function closeMenu(returnFocus = false): void {
  if (!menuOpen.value) return
  menuOpen.value = false
  if (returnFocus) void nextTick(() => moreTrigger.value?.focus())
}

function toggleMenu(): void {
  if (menuOpen.value) closeMenu()
  else openMenu()
}

function onMenuTriggerKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    openMenu(true)
  }
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Escape' || event.defaultPrevented) return
  // Intercept Escape in the capture phase so the menu closes first and the
  // dialog closes reliably even when the event does not bubble to window.
  if (menuOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    closeMenu(true)
    return
  }
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

function onDocumentPointerDown(event: Event): void {
  if (!menuOpen.value) return
  const target = event.target
  if (target instanceof Node && moreRoot.value?.contains(target)) return
  closeMenu()
}

function bindOutsideListeners(): void {
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  document.addEventListener('click', onDocumentPointerDown, true)
}

function unbindOutsideListeners(): void {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  document.removeEventListener('click', onDocumentPointerDown, true)
}

watch(menuOpen, (isOpen) => {
  if (isOpen) bindOutsideListeners()
  else unbindOutsideListeners()
})

onMounted(() => {
  document.addEventListener('keydown', onDocumentKeydown, true)
})

onBeforeUnmount(() => {
  unbindOutsideListeners()
  document.removeEventListener('keydown', onDocumentKeydown, true)
})

async function onMenuCopyPath(): Promise<void> {
  closeMenu(true)
  await copyValue(
    targetFilePath.value,
    t('webui.detail.pathCopied', {}, 'File path copied to clipboard.'),
  )
}

async function onMenuCopyFileName(): Promise<void> {
  closeMenu(true)
  await copyValue(
    detail.value?.fileName || '',
    t('webui.detail.fileNameCopied', {}, 'File name copied to clipboard.'),
  )
}

async function onMenuCopyHash(): Promise<void> {
  closeMenu(true)
  await copyHash()
}

function onMenuOpenClassic(): void {
  closeMenu(true)
  onOpenClassic()
}
</script>

<template>
  <DialogRoot :open="open" @update:open="onDialogOpenChange">
    <DialogPortal>
      <DialogOverlay
        data-testid="detail-overlay"
        class="fixed inset-0 z-[80] bg-[rgba(4,6,9,0.76)] backdrop-blur-[5px]"
        @pointerdown="onOverlayPointerDown"
        @click="onOverlayClick"
      />
      <DialogContent
        class="lm-detail-dialog fixed left-1/2 top-1/2 z-[89] h-[min(880px,calc(100vh-48px))] w-[min(1400px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 focus:outline-none max-lg:bottom-2 max-lg:left-2 max-lg:right-2 max-lg:top-2 max-lg:h-auto max-lg:w-auto max-lg:translate-x-0 max-lg:translate-y-0"
        aria-modal="true"
        @open-auto-focus="onOpenAutoFocus"
      >
        <section
          data-testid="detail-sheet"
          class="lm-detail-sheet relative flex h-full w-full flex-col overflow-hidden rounded-[20px] border border-line-strong bg-surface text-ink shadow-[var(--lm-shadow)] max-lg:overflow-y-auto max-lg:overscroll-contain lg:flex-row"
        >
          <!-- Showcase -->
          <div
            data-testid="detail-showcase"
            class="lm-detail-showcase relative flex shrink-0 flex-col border-b border-line px-5 pb-5 pt-5 max-lg:overflow-visible lg:min-h-0 lg:w-[44%] lg:overflow-hidden lg:border-b-0 lg:border-r lg:px-7 lg:pb-5 lg:pt-6"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono lm-t-micro font-medium uppercase tracking-[0.12em] text-subtle">
                {{ t('webui.detail.showcase', {}, 'SHOWCASE') }}
              </span>
              <span
                v-if="detail"
                class="truncate font-mono lm-t-micro uppercase tracking-[0.06em] text-faint max-lg:hidden"
                data-testid="detail-showcase-model"
              >{{ baseLabelUpper }}</span>
            </div>

            <!-- Loading skeleton -->
            <template v-if="detailsLoading">
              <div
                class="mt-4 flex min-h-0 gap-3 max-lg:h-[42vh] max-lg:max-h-[380px] lg:max-h-[58%] lg:flex-1"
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
                class="mt-4 flex items-center justify-center rounded-[14px] border border-line bg-surface-2 max-lg:h-[38vh] max-lg:max-h-[320px] lg:max-h-[58%] lg:min-h-0 lg:flex-1"
                data-testid="detail-showcase-empty"
              >
                <ImageOff :size="28" :stroke-width="1.3" class="text-faint" aria-hidden="true" />
              </div>
            </template>

            <!-- Showcase content -->
            <template v-else>
              <div class="mt-4 flex min-h-0 gap-3 max-lg:h-[42vh] max-lg:max-h-[380px] lg:max-h-[58%] lg:flex-1">
                <div
                  class="lm-detail-hero relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-[14px] border border-[var(--lm-media-border)] bg-[var(--lm-media-bg)] shadow-[var(--lm-shadow)]"
                  data-testid="detail-hero"
                >
                  <video
                    v-if="showHeroVideo"
                    class="lm-detail-media"
                    :class="{ 'is-blurred': heroBlurActive }"
                    :src="previewSrc"
                    :style="heroBlurStyle"
                    :data-blurred="heroBlurActive ? 'true' : undefined"
                    controls
                    loop
                    muted
                    playsinline
                    :autoplay="autoplayVideo"
                    :preload="autoplayVideo ? 'auto' : 'metadata'"
                    :aria-label="heroAlt"
                    data-testid="detail-hero-video"
                    @error="onPreviewError"
                  />
                  <img
                    v-else
                    class="lm-detail-media"
                    :class="{ 'is-blurred': heroBlurActive }"
                    :src="heroSrc"
                    :alt="heroAlt"
                    :style="heroBlurStyle"
                    :data-blurred="heroBlurActive ? 'true' : undefined"
                    :data-fallback="usingFallback ? 'true' : undefined"
                    loading="eager"
                    decoding="async"
                    draggable="false"
                    data-testid="detail-hero-image"
                    @error="onPreviewError"
                  />

                  <div
                    v-if="heroBlurActive"
                    class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[rgba(7,10,14,0.32)] px-4 text-center"
                    role="group"
                    :aria-label="heroNsfwLabel"
                    data-testid="detail-nsfw-overlay"
                  >
                    <span
                      class="inline-flex max-w-[92%] items-center gap-1.5 rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-2.5 py-1 font-mono lm-t-micro font-medium uppercase leading-none tracking-[0.08em] text-[var(--lm-on-art)] backdrop-blur-md"
                    >
                      <EyeOff :size="12" :stroke-width="1.8" aria-hidden="true" />
                      <span class="truncate">{{ heroNsfwLabel }}</span>
                    </span>
                    <button
                      type="button"
                      class="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--lm-accent)] px-3.5 lm-t-xs font-semibold text-[var(--lm-accent-ink)] shadow-[0_3px_12px_rgba(0,0,0,0.35)] transition-colors hover:bg-[var(--lm-accent-strong)]"
                      :aria-label="t('modelCard.actions.show', {}, 'Show')"
                      data-testid="detail-nsfw-show"
                      @click="revealHero"
                    >
                      <Eye :size="13" :stroke-width="1.8" aria-hidden="true" />
                      <span>{{ t('modelCard.actions.show', {}, 'Show') }}</span>
                    </button>
                  </div>
                </div>

                <div
                  v-if="hasShowcaseThumbs"
                  class="flex w-[92px] shrink-0 flex-col gap-3 lg:w-[128px]"
                  data-testid="detail-showcase-thumbs"
                >
                  <div
                    v-for="example in showcaseExamples"
                    :key="example.key"
                    class="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-[var(--lm-media-border)] bg-[var(--lm-media-bg)]"
                  >
                    <button
                      type="button"
                      class="block h-full w-full cursor-pointer text-left"
                      :aria-label="t('webui.detail.openGallery', {}, 'Open gallery')"
                      data-testid="detail-showcase-thumb"
                      @click="openExamples"
                    >
                      <img
                        class="lm-detail-media"
                        :class="{ 'is-blurred': isExampleBlurred(example) }"
                        :src="showcaseThumbSrc(example)"
                        alt=""
                        :style="exampleBlurStyle(example)"
                        :data-blurred="isExampleBlurred(example) ? 'true' : undefined"
                        loading="eager"
                        decoding="async"
                        draggable="false"
                      />
                    </button>
                    <div
                      v-if="isExampleBlurred(example)"
                      class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-[rgba(7,10,14,0.36)] px-1 text-center"
                      role="group"
                      :aria-label="nsfwLabelFor(example.nsfwLevel)"
                    >
                      <EyeOff :size="11" :stroke-width="1.8" class="text-[var(--lm-on-art)]" aria-hidden="true" />
                      <button
                        type="button"
                        class="inline-flex h-6 items-center rounded-full bg-[var(--lm-accent)] px-2 lm-t-micro font-semibold text-[var(--lm-accent-ink)] transition-colors hover:bg-[var(--lm-accent-strong)]"
                        :aria-label="t('modelCard.actions.show', {}, 'Show')"
                        data-testid="detail-showcase-thumb-show"
                        @click.stop="revealExample(example.key)"
                      >
                        {{ t('modelCard.actions.show', {}, 'Show') }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="hasExamples" class="mt-3 flex items-center justify-end">
                <span
                  class="font-mono lm-t-micro uppercase tracking-[0.06em] text-subtle"
                  data-testid="detail-examples-count"
                >{{ examplesCountLabel }}</span>
              </div>

              <div
                v-if="detail.descriptionText"
                class="mt-5 border-t border-line pt-4"
                data-testid="detail-the-look"
              >
                <div class="font-mono lm-t-micro font-medium uppercase tracking-[0.12em] text-subtle">
                  {{ t('webui.detail.theLook', {}, 'THE LOOK') }}
                </div>
                <p
                  class="clamp-3 mt-2 max-w-[462px] lm-t-xs leading-[1.65] text-muted"
                  :title="detail.descriptionText"
                >{{ detail.descriptionText }}</p>
              </div>

              <div class="mt-5 flex items-center justify-between gap-3 pt-4 lg:mt-auto">
                <button
                  type="button"
                  class="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-2.5 lm-t-meta font-medium text-ink-soft transition-colors hover:border-line-bright hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:border-line-strong disabled:hover:bg-surface-2 disabled:hover:text-ink-soft"
                  :disabled="!hasExamples"
                  data-testid="detail-gallery-open"
                  @click="openExamples"
                >
                  <Images :size="13" :stroke-width="1.7" aria-hidden="true" />
                  {{ t('webui.detail.openGallery', {}, 'Open gallery') }}
                </button>
                <span
                  class="min-w-0 truncate text-right lm-t-micro text-subtle"
                  :title="t('webui.detail.generatedWith', { model: baseLabel }, `Generated with ${baseLabel}`)"
                  data-testid="detail-generated-with"
                >{{ t('webui.detail.generatedWith', { model: baseLabel }, `Generated with ${baseLabel}`) }}</span>
              </div>
            </template>
          </div>

          <!-- Inspector -->
          <div
            ref="inspectorEl"
            class="flex min-h-0 min-w-0 flex-1 flex-col px-5 pb-6 pt-5 lg:overflow-y-auto lg:overscroll-contain lg:px-7 lg:pb-5 lg:pt-6"
            data-testid="detail-inspector"
          >
            <!-- Top row: breadcrumb + navigation -->
            <div class="flex min-h-[30px] shrink-0 items-center justify-between gap-2 max-lg:pr-12">
              <div
                v-if="detail"
                class="flex min-w-0 items-center gap-1.5 font-mono lm-t-micro font-medium uppercase tracking-[0.1em] text-subtle"
                data-testid="detail-breadcrumb"
              >
                <span class="text-accent">{{ subtypeBadge.badge }}</span>
                <span class="sr-only">/</span>
                <ChevronRight :size="10" :stroke-width="2" class="shrink-0 text-faint" aria-hidden="true" />
                <span class="truncate">{{ baseLabelUpper }}</span>
              </div>
              <div v-else class="flex items-center gap-1.5" aria-hidden="true">
                <span class="lm-skeleton h-2.5 w-24 rounded" />
              </div>

              <div class="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  class="grid h-[30px] w-[30px] place-items-center rounded-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft"
                  :disabled="!hasPrev"
                  :aria-label="t('webui.detail.previousModel', {}, 'Previous model')"
                  :title="t('webui.detail.previousModel', {}, 'Previous model')"
                  data-testid="detail-prev"
                  @click="onPrevious"
                >
                  <ChevronLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="grid h-[30px] w-[30px] place-items-center rounded-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft"
                  :disabled="!hasNext"
                  :aria-label="t('webui.detail.nextModel', {}, 'Next model')"
                  :title="t('webui.detail.nextModel', {}, 'Next model')"
                  data-testid="detail-next"
                  @click="onNext"
                >
                  <ChevronRight :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
                <span class="mx-1 h-4 w-px bg-line-strong max-lg:hidden" aria-hidden="true" />
                <button
                  ref="closeButton"
                  type="button"
                  class="fixed right-3 top-3 z-[95] grid h-10 w-10 place-items-center rounded-full border border-line-strong bg-surface text-ink shadow-[var(--lm-shadow)] transition-colors hover:bg-hover lg:static lg:right-auto lg:top-auto lg:z-auto lg:h-[30px] lg:w-[30px] lg:rounded-lg lg:border-transparent lg:bg-transparent lg:text-subtle lg:shadow-none lg:hover:bg-hover lg:hover:text-ink"
                  :aria-label="t('webui.detail.close', {}, 'Close details')"
                  :title="t('webui.detail.close', {}, 'Close details')"
                  data-testid="detail-close"
                  @click="requestClose"
                >
                  <X :size="16" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>
            </div>

            <!-- Dialog title: always present for Reka's screen-reader contract. -->
            <DialogTitle
              as="h1"
              :class="
                detail
                  ? 'mt-3 text-balance lm-t-h1 font-semibold leading-[1.15] tracking-[-0.035em] text-ink-strong'
                  : 'sr-only'
              "
              :data-testid="detail ? 'detail-title' : undefined"
            >{{ detail ? detail.title : t('webui.detail.title', {}, 'Model details') }}</DialogTitle>

            <DialogDescription class="sr-only">
              {{ t('webui.detail.dialogDescription', {}, 'Model details, examples, versions and file information.') }}
            </DialogDescription>

            <!-- Loading skeleton -->
            <div
              v-if="detailsLoading"
              class="mt-4 flex flex-1 flex-col gap-4"
              role="status"
              aria-busy="true"
              :aria-label="t('webui.detail.loading', {}, 'Loading model details')"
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
                    <TriangleAlert :size="16" :stroke-width="1.7" />
                  </span>
                  <div class="min-w-0 flex-1">
                    <h2 class="lm-t-h2 font-semibold tracking-[-0.01em] text-ink">
                      {{ t('webui.detail.loadErrorTitle', {}, 'Could not load model details') }}
                    </h2>
                    <p class="mt-1 lm-t-xs leading-relaxed text-muted">
                      {{
                        t(
                          'webui.detail.loadErrorBody',
                          {},
                          'The model details could not be loaded right now. Try again or open the classic UI.',
                        )
                      }}
                    </p>
                    <p
                      v-if="loadErrorDetail"
                      class="mt-2 break-words rounded-md bg-ground px-2 py-1.5 font-mono lm-t-micro leading-relaxed text-subtle"
                      data-testid="detail-error-message"
                    >{{ loadErrorDetail }}</p>
                    <div class="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 lm-t-meta font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
                        :disabled="detailsRetrying"
                        data-testid="detail-retry"
                        @click="retryDetails"
                      >
                        <LoaderCircle
                          v-if="detailsRetrying"
                          :size="12"
                          :stroke-width="1.9"
                          class="animate-spin"
                          aria-hidden="true"
                        />
                        <RefreshCw v-else :size="12" :stroke-width="1.9" aria-hidden="true" />
                        {{ t('common.actions.retry', {}, 'Retry') }}
                      </button>
                      <button
                        type="button"
                        class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 lm-t-meta font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                        :disabled="!targetFilePath"
                        data-testid="detail-open-classic"
                        @click="onOpenClassic"
                      >
                        <ExternalLink :size="12" :stroke-width="1.7" aria-hidden="true" />
                        {{ t('webui.detail.openInClassic', {}, 'Open in classic UI') }}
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
                class="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 lm-t-meta text-ink-soft"
                role="status"
                data-testid="detail-warning"
              >
                <TriangleAlert :size="13" :stroke-width="1.8" class="shrink-0 text-amber" aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  {{ t('webui.detail.loadWarning', {}, 'Could not refresh details. Showing the saved information.') }}
                </span>
                <button
                  type="button"
                  class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line-strong bg-surface px-2 font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
                  :disabled="detailsRetrying"
                  data-testid="detail-retry"
                  @click="retryDetails"
                >
                  <RefreshCw
                    :size="11"
                    :stroke-width="1.8"
                    :class="{ 'animate-spin': detailsRetrying }"
                    aria-hidden="true"
                  />
                  {{ t('common.actions.retry', {}, 'Retry') }}
                </button>
              </div>

              <!-- Creator row -->
              <div
                v-if="hasCreatorRow"
                class="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
                data-testid="detail-creator-row"
              >
                <template v-if="detail.creatorName">
                  <img
                    v-if="detail.creatorImage && !creatorImageFailed"
                    :src="detail.creatorImage"
                    alt=""
                    class="size-5 shrink-0 rounded-full object-cover"
                    loading="lazy"
                    decoding="async"
                    data-testid="detail-creator-avatar"
                    @error="creatorImageFailed = true"
                  />
                  <span
                    v-else
                    class="grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft font-mono lm-t-micro font-semibold uppercase text-accent"
                    aria-hidden="true"
                    data-testid="detail-creator-avatar"
                  >{{ creatorInitial }}</span>
                  <span class="min-w-0 truncate lm-t-xs font-medium text-ink-soft" data-testid="detail-creator-name">
                    {{ detail.creatorName }}
                  </span>
                </template>
                <span
                  v-if="detail.creatorName && updatedLabel"
                  class="size-[3px] shrink-0 rounded-full bg-line-bright"
                  aria-hidden="true"
                />
                <span v-if="updatedLabel" class="lm-t-meta text-subtle" data-testid="detail-updated">
                  {{ updatedLabel }}
                </span>
                <span
                  v-if="detail.updateAvailable"
                  class="inline-flex h-5 items-center rounded-[5px] bg-[#E0A354] px-[7px] font-mono lm-t-update font-semibold uppercase leading-none tracking-[0.06em] text-[#271A08]"
                  :title="t('modelCard.badges.updateAvailable', {}, 'Update available')"
                  :aria-label="t('modelCard.badges.updateAvailable', {}, 'Update available')"
                  data-testid="detail-update-chip"
                >{{ t('modelCard.badges.update', {}, 'Update') }}</span>
              </div>

              <!-- Tags row -->
              <div
                v-if="hasTagsRow"
                class="mt-3 flex flex-wrap items-center gap-1.5"
                data-testid="detail-tags"
              >
                <span
                  v-if="detail.baseModel"
                  class="inline-flex h-6 max-w-full items-center rounded-md border border-accent-border bg-accent-soft px-2 font-mono lm-t-micro font-medium uppercase tracking-[0.03em] text-accent"
                  :title="detail.baseModel"
                  data-testid="detail-base-chip"
                >{{ baseLabelUpper }}</span>
                <span
                  v-for="tag in visibleTags"
                  :key="tag"
                  class="inline-flex h-6 max-w-[240px] items-center rounded-md border border-line-strong bg-surface-2 px-2 lm-t-meta text-ink-soft"
                  :title="tag"
                  data-testid="detail-tag"
                >{{ tag }}</span>
                <span
                  v-if="hiddenTagCount > 0"
                  class="inline-flex h-6 items-center rounded-md border border-line-strong bg-ground px-2 font-mono lm-t-micro text-subtle"
                  :title="hiddenTagTitles"
                  data-testid="detail-tags-more"
                >+{{ hiddenTagCount }}</span>
              </div>

              <!-- Actions -->
              <div class="mt-3.5 flex flex-wrap items-center gap-1.5" data-testid="detail-actions">
                <button
                  type="button"
                  class="inline-flex h-[34px] items-center gap-1.5 rounded-[9px] bg-accent px-3 lm-t-xs font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
                  data-testid="detail-copy-syntax"
                  @click="onCopySyntax"
                >
                  <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
                  {{ t('webui.detail.copySyntax', {}, 'Copy LoRA syntax') }}
                </button>

                <a
                  v-if="hasSourceLink && detail.civitaiUrl"
                  :href="detail.civitaiUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex h-[34px] items-center gap-1.5 rounded-[9px] border border-line-strong bg-transparent px-2.5 lm-t-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  :title="sourceLinkLabel"
                  data-testid="detail-source-link"
                >
                  <Globe :size="14" :stroke-width="1.6" aria-hidden="true" />
                  {{ sourceLinkLabel }}
                </a>

                <button
                  type="button"
                  class="grid h-[34px] w-[34px] place-items-center rounded-[9px] border border-line-strong bg-transparent transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                  :class="effectiveFavorite ? 'text-gold' : 'text-ink-soft'"
                  :aria-label="favoriteLabel"
                  :title="favoriteLabel"
                  :aria-pressed="effectiveFavorite ? 'true' : 'false'"
                  :aria-busy="favoritePending ? 'true' : undefined"
                  :disabled="favoritePending || !targetFilePath"
                  data-testid="detail-favorite"
                  @click="onToggleFavorite"
                >
                  <LoaderCircle
                    v-if="favoritePending"
                    :size="15"
                    :stroke-width="1.8"
                    class="animate-spin"
                    aria-hidden="true"
                  />
                  <Star
                    v-else
                    :size="15"
                    :stroke-width="1.7"
                    :fill="effectiveFavorite ? 'currentColor' : 'none'"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  class="grid h-[34px] w-[34px] place-items-center rounded-[9px] border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                  :aria-label="t('webui.detail.editInClassic', {}, 'Edit metadata')"
                  :title="t('webui.detail.editInClassic', {}, 'Edit metadata')"
                  :disabled="!targetFilePath"
                  data-testid="detail-edit"
                  @click="onEditClassic"
                >
                  <Pencil :size="15" :stroke-width="1.6" aria-hidden="true" />
                </button>

                <div ref="moreRoot" class="relative">
                  <button
                    ref="moreTrigger"
                    type="button"
                    class="grid h-[34px] w-[34px] place-items-center rounded-[9px] border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                    aria-haspopup="menu"
                    :aria-expanded="menuOpen ? 'true' : 'false'"
                    :aria-label="t('webui.detail.moreActions', {}, 'More actions')"
                    :title="t('webui.detail.moreActions', {}, 'More actions')"
                    data-testid="detail-more"
                    @click.stop="toggleMenu"
                    @keydown="onMenuTriggerKeydown"
                  >
                    <Ellipsis :size="16" :stroke-width="1.7" aria-hidden="true" />
                  </button>

                  <div
                    v-if="menuOpen"
                    ref="moreMenu"
                    role="menu"
                    class="absolute right-0 top-[calc(100%+6px)] z-50 min-w-[196px] rounded-xl border border-line-strong bg-surface p-1 shadow-[var(--lm-shadow)]"
                    data-testid="detail-more-menu"
                    :aria-label="t('webui.detail.moreActions', {}, 'More actions')"
                    @click.stop
                  >
                    <button
                      type="button"
                      role="menuitem"
                      class="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left lm-t-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-soft"
                      :disabled="!targetFilePath"
                      data-testid="detail-copy-path"
                      @click="onMenuCopyPath"
                    >
                      <Copy :size="13" :stroke-width="1.7" aria-hidden="true" />
                      {{ t('webui.detail.copyPath', {}, 'Copy file path') }}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      class="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left lm-t-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-soft"
                      :disabled="!detail.fileName"
                      data-testid="detail-copy-file-name"
                      @click="onMenuCopyFileName"
                    >
                      <Copy :size="13" :stroke-width="1.7" aria-hidden="true" />
                      {{ t('webui.detail.copyFileName', {}, 'Copy file name') }}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      class="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left lm-t-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-soft"
                      :disabled="!detail.sha256"
                      data-testid="detail-copy-sha"
                      @click="onMenuCopyHash"
                    >
                      <Copy :size="13" :stroke-width="1.7" aria-hidden="true" />
                      {{ t('webui.detail.copyHash', {}, 'Copy SHA256') }}
                    </button>
                    <div class="my-1 h-px bg-line" role="separator" />
                    <button
                      type="button"
                      role="menuitem"
                      class="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left lm-t-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                      data-testid="detail-open-classic"
                      @click="onMenuOpenClassic"
                    >
                      <ExternalLink :size="13" :stroke-width="1.7" aria-hidden="true" />
                      {{ t('webui.detail.openInClassic', {}, 'Open in classic UI') }}
                    </button>
                  </div>
                </div>
              </div>

              <!-- Tabs -->
              <div
                ref="tablistEl"
                role="tablist"
                :aria-label="t('webui.detail.tabsLabel', {}, 'Model information')"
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
                  class="relative -mb-px inline-flex h-9 items-center gap-1.5 border-b-2 bg-transparent px-0 lm-t-xs transition-colors"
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
                </button>
              </div>

              <!-- Overview -->
              <div
                v-if="activeTab === 'overview'"
                id="detail-panel-overview"
                role="tabpanel"
                aria-labelledby="detail-tab-overview"
                class="mt-3.5 flex flex-1 flex-col gap-3.5"
                data-testid="detail-overview"
              >
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <!-- Trigger words -->
                  <section
                    class="min-w-0 rounded-[10px] border border-line bg-surface-2 px-3 py-2.5"
                    data-testid="detail-trigger-words-card"
                  >
                    <div class="flex min-h-[22px] items-center justify-between gap-2">
                      <span class="font-mono lm-t-micro font-medium uppercase tracking-[0.1em] text-subtle">
                        {{ t('modals.model.triggerWords.label', {}, 'Trigger Words') }}
                      </span>
                      <button
                        type="button"
                        class="grid h-6 w-6 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                        :aria-label="t('webui.detail.copyAllTriggerWords', {}, 'Copy all trigger words')"
                        :title="t('webui.detail.copyAllTriggerWords', {}, 'Copy all trigger words')"
                        :disabled="detail.triggerWords.length === 0"
                        data-testid="detail-copy-all-trigger-words"
                        @click="onCopyAllTriggerWords"
                      >
                        <Copy :size="12" :stroke-width="1.7" aria-hidden="true" />
                      </button>
                    </div>
                    <div v-if="detail.triggerWords.length" class="mt-2 flex flex-wrap gap-1.5">
                      <button
                        v-for="word in detail.triggerWords"
                        :key="word"
                        type="button"
                        class="inline-flex h-6 max-w-full items-center overflow-hidden rounded-md border border-line-strong bg-ground px-1.5 font-mono lm-t-micro text-ink-soft transition-colors hover:border-accent-border hover:text-ink"
                        :title="t('modals.model.triggerWords.copyOrEditWord', {}, 'Click to copy')"
                        data-testid="detail-trigger-word"
                        @click="onCopyTriggerWord(word)"
                      >
                        <span class="truncate">{{ word }}</span>
                      </button>
                    </div>
                    <p
                      v-else
                      class="mt-2 lm-t-meta text-subtle"
                      data-testid="detail-no-trigger-words"
                    >{{ t('webui.detail.noTriggerWords', {}, 'No trigger word needed') }}</p>
                    <p
                      v-if="detail.triggerWords.length"
                      class="mt-2 lm-t-micro text-subtle"
                    >{{ t('webui.detail.triggerWordsHint', {}, 'Click any word to copy it.') }}</p>
                  </section>

                  <!-- Usage tips -->
                  <section
                    class="min-w-0 rounded-[10px] border border-line bg-surface-2 px-3 py-2.5"
                    data-testid="detail-usage-tips-card"
                  >
                    <div class="flex min-h-[22px] items-center justify-between gap-2">
                      <span class="font-mono lm-t-micro font-medium uppercase tracking-[0.1em] text-subtle">
                        {{ t('modals.model.metadata.usageTips', {}, 'Usage Tips') }}
                      </span>
                    </div>
                    <div v-if="usageTipChips.length" class="mt-2 flex flex-wrap gap-1.5">
                      <span
                        v-for="chip in usageTipChips"
                        :key="chip.key"
                        class="inline-flex h-[22px] max-w-full items-center rounded-[5px] border border-accent-border bg-accent-soft px-1.5 font-mono lm-t-micro text-accent"
                        :title="chip.title"
                        data-testid="detail-usage-tip"
                      >{{ chip.label }}</span>
                    </div>
                    <p
                      v-else
                      class="mt-2 lm-t-meta text-subtle"
                      data-testid="detail-no-usage-tips"
                    >{{ t('webui.detail.noUsageTips', {}, 'No usage tips saved') }}</p>
                  </section>
                </div>

                <!-- Notes -->
                <section v-if="detail.notes.trim()" class="min-w-0" data-testid="detail-notes">
                  <div class="mb-1.5 font-mono lm-t-micro font-medium uppercase tracking-[0.1em] text-subtle">
                    {{ t('webui.detail.notes', {}, 'Notes') }}
                  </div>
                  <div
                    class="whitespace-pre-wrap break-words rounded-lg border border-line bg-ground px-3 py-2 lm-t-xs leading-relaxed text-ink-soft"
                    data-testid="detail-notes-text"
                  >{{ detail.notes }}</div>
                </section>

                <!-- File info -->
                <section class="overflow-hidden rounded-[10px] border border-line" data-testid="detail-file-info">
                  <dl class="grid grid-cols-1 gap-px bg-line sm:grid-cols-2">
                    <div class="min-w-0 bg-surface-2 px-3 py-2">
                      <dt class="font-mono lm-t-micro uppercase tracking-[0.1em] text-subtle">
                        {{ t('modals.model.metadata.fileName', {}, 'File Name') }}
                      </dt>
                      <dd class="mt-1 min-w-0 lm-t-meta text-ink-soft">
                        <span class="block truncate" :title="detail.fileName" data-testid="detail-meta-file">
                          {{ detail.fileName || '—' }}
                        </span>
                      </dd>
                    </div>
                    <div class="min-w-0 bg-surface-2 px-3 py-2">
                      <dt class="font-mono lm-t-micro uppercase tracking-[0.1em] text-subtle">
                        {{ t('modals.model.metadata.size', {}, 'Size') }}
                      </dt>
                      <dd class="mt-1 min-w-0 lm-t-meta text-ink-soft">
                        <span data-testid="detail-meta-size">{{ formatFileSize(detail.fileSize) }}</span>
                      </dd>
                    </div>
                    <div class="min-w-0 bg-surface-2 px-3 py-2">
                      <dt class="font-mono lm-t-micro uppercase tracking-[0.1em] text-subtle">
                        {{ t('modals.model.metadata.location', {}, 'Location') }}
                      </dt>
                      <dd class="mt-1 min-w-0 lm-t-meta text-ink-soft">
                        <span class="block truncate" :title="detail.location" data-testid="detail-meta-location">
                          {{ detail.location || '—' }}
                        </span>
                      </dd>
                    </div>
                    <div class="min-w-0 bg-surface-2 px-3 py-2">
                      <dt class="font-mono lm-t-micro uppercase tracking-[0.1em] text-subtle">
                        {{ t('modals.model.metadata.baseModel', {}, 'Base Model') }}
                      </dt>
                      <dd class="mt-1 min-w-0 lm-t-meta text-ink-soft">
                        <span class="block truncate" :title="baseLabel" data-testid="detail-meta-base">
                          {{ baseLabel }}
                        </span>
                      </dd>
                    </div>
                    <div class="min-w-0 bg-surface-2 px-3 py-2">
                      <dt class="font-mono lm-t-micro uppercase tracking-[0.1em] text-subtle">
                        {{ t('webui.detail.sha256', {}, 'SHA256') }}
                      </dt>
                      <dd class="mt-1 flex min-w-0 items-center gap-1.5">
                        <span
                          class="min-w-0 truncate font-mono lm-t-micro text-ink-soft"
                          :title="detail.sha256 || undefined"
                          data-testid="detail-meta-sha"
                        >{{ shaShort }}</span>
                        <button
                          v-if="detail.sha256"
                          type="button"
                          class="grid h-5 w-5 shrink-0 place-items-center rounded text-subtle transition-colors hover:bg-hover hover:text-ink"
                          :aria-label="t('webui.detail.copyHash', {}, 'Copy SHA256')"
                          :title="t('webui.detail.copyHash', {}, 'Copy SHA256')"
                          data-testid="detail-copy-hash"
                          @click="copyHash"
                        >
                          <Copy :size="11" :stroke-width="1.7" aria-hidden="true" />
                        </button>
                      </dd>
                    </div>
                    <div class="min-w-0 bg-surface-2 px-3 py-2">
                      <dt class="font-mono lm-t-micro uppercase tracking-[0.1em] text-subtle">
                        {{ t('modals.model.metadata.civitaiVersionId', {}, 'Version ID') }}
                      </dt>
                      <dd class="mt-1 min-w-0 font-mono lm-t-micro text-ink-soft">
                        <span data-testid="detail-meta-version-id">{{ detail.versionId ?? '—' }}</span>
                      </dd>
                    </div>
                    <div class="min-w-0 bg-surface-2 px-3 py-2">
                      <dt class="font-mono lm-t-micro uppercase tracking-[0.1em] text-subtle">
                        {{ t('modals.model.metadata.civitaiModelId', {}, 'Model ID') }}
                      </dt>
                      <dd class="mt-1 min-w-0 font-mono lm-t-micro text-ink-soft">
                        <span data-testid="detail-meta-model-id">{{ detail.modelId ?? '—' }}</span>
                      </dd>
                    </div>
                  </dl>
                </section>

                <!-- Descriptions -->
                <section
                  v-if="detail.descriptionHtml"
                  class="min-w-0 rounded-[10px] border border-line bg-surface-2 px-3.5 py-3"
                  data-testid="detail-description-card"
                >
                  <h2 class="font-mono lm-t-micro font-medium uppercase tracking-[0.1em] text-subtle">
                    {{ t('modals.model.metadata.aboutThisVersion', {}, 'About this version') }}
                  </h2>
                  <div
                    class="lm-detail-description mt-2"
                    data-testid="detail-description"
                    v-html="detail.descriptionHtml"
                  />
                </section>
                <section
                  v-if="showModelDescription"
                  class="min-w-0 rounded-[10px] border border-line bg-surface-2 px-3.5 py-3"
                  data-testid="detail-model-description-card"
                >
                  <h2 class="font-mono lm-t-micro font-medium uppercase tracking-[0.1em] text-subtle">
                    {{ t('modals.model.tabs.description', {}, 'Model Description') }}
                  </h2>
                  <div
                    class="lm-detail-description mt-2"
                    data-testid="detail-model-description"
                    v-html="detail.modelDescriptionHtml"
                  />
                </section>
                <div
                  v-if="!detail.descriptionHtml && !detail.modelDescriptionHtml"
                  class="rounded-[10px] border border-dashed border-line-strong bg-ground px-3.5 py-4 lm-t-xs text-subtle"
                  data-testid="detail-no-description"
                >{{ t('modals.model.description.noDescription', {}, 'No model description available') }}</div>

                <!-- Status footer -->
                <div
                  class="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-line pt-3"
                  data-testid="detail-footer"
                >
                  <span
                    v-if="idFooter"
                    class="font-mono lm-t-micro uppercase tracking-[0.07em] text-subtle"
                    data-testid="detail-id-footer"
                  >{{ idFooter }}</span>
                  <span
                    class="ml-auto flex items-center gap-1.5 lm-t-micro text-subtle"
                    data-testid="detail-in-library"
                  >
                    <span class="size-[5px] rounded-full bg-success" aria-hidden="true" />
                    {{ inLibraryLabel }}
                  </span>
                </div>
              </div>

              <!-- Examples -->
              <div
                v-else-if="activeTab === 'examples'"
                id="detail-panel-examples"
                role="tabpanel"
                aria-labelledby="detail-tab-examples"
                class="mt-3.5 flex flex-1 flex-col"
                data-testid="detail-examples"
              >
                <div
                  v-if="detail.examples.length"
                  class="grid grid-cols-2 gap-2.5 min-[1600px]:grid-cols-3"
                  data-testid="detail-examples-grid"
                >
                  <div
                    v-for="(example, index) in detail.examples"
                    :key="example.key"
                    class="relative aspect-[3/4] overflow-hidden rounded-xl border border-line bg-[var(--lm-media-bg)]"
                  >
                    <a
                      :href="example.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="block h-full w-full"
                      :aria-label="t('webui.detail.exampleAlt', { name: detail.title, index: index + 1 }, `${detail.title} example ${index + 1}`)"
                      data-testid="detail-example-image"
                    >
                      <img
                        class="lm-detail-media"
                        :class="{ 'is-blurred': isExampleBlurred(example) }"
                        :src="example.thumbUrl || example.url"
                        :alt="t('webui.detail.exampleAlt', { name: detail.title, index: index + 1 }, `${detail.title} example ${index + 1}`)"
                        :style="exampleBlurStyle(example)"
                        :data-blurred="isExampleBlurred(example) ? 'true' : undefined"
                        loading="lazy"
                        decoding="async"
                        draggable="false"
                      />
                    </a>
                    <div
                      v-if="isExampleBlurred(example)"
                      class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[rgba(7,10,14,0.36)] px-2 text-center"
                      role="group"
                      :aria-label="nsfwLabelFor(example.nsfwLevel)"
                      data-testid="detail-example-nsfw-overlay"
                    >
                      <span
                        class="inline-flex max-w-[92%] items-center gap-1 rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-2 py-1 font-mono lm-t-micro font-medium uppercase leading-none tracking-[0.06em] text-[var(--lm-on-art)]"
                      >
                        <EyeOff :size="11" :stroke-width="1.8" aria-hidden="true" />
                        <span class="truncate">{{ nsfwLabelFor(example.nsfwLevel) }}</span>
                      </span>
                      <button
                        type="button"
                        class="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--lm-accent)] px-3 lm-t-micro font-semibold text-[var(--lm-accent-ink)] transition-colors hover:bg-[var(--lm-accent-strong)]"
                        :aria-label="t('modelCard.actions.show', {}, 'Show')"
                        data-testid="detail-example-nsfw-show"
                        @click="revealExample(example.key)"
                      >
                        <Eye :size="12" :stroke-width="1.8" aria-hidden="true" />
                        {{ t('modelCard.actions.show', {}, 'Show') }}
                      </button>
                    </div>
                  </div>
                </div>
                <p v-else class="lm-t-xs text-subtle">{{ t('webui.detail.examplesEmpty', {}, 'No example images yet.') }}</p>
              </div>

              <!-- Versions -->
              <div
                v-else-if="activeTab === 'versions'"
                id="detail-panel-versions"
                role="tabpanel"
                aria-labelledby="detail-tab-versions"
                class="mt-3.5 flex flex-1 flex-col gap-2.5"
                data-testid="detail-versions"
              >
                <p class="lm-t-meta text-subtle">
                  {{ t('webui.detail.versionsHint', {}, 'Version history is loaded from CivitAI.') }}
                </p>

                <!-- Loading skeleton rows -->
                <div
                  v-if="versionsLoading"
                  class="flex flex-col gap-2"
                  role="status"
                  aria-busy="true"
                  :aria-label="t('webui.detail.loading', {}, 'Loading model details')"
                  data-testid="detail-versions-loading"
                >
                  <div
                    v-for="n in 3"
                    :key="`version-skeleton-${n}`"
                    class="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3 py-3"
                  >
                    <div class="flex min-w-0 flex-1 items-center gap-2">
                      <span class="lm-skeleton h-3 w-32 rounded" />
                      <span class="lm-skeleton h-5 w-14 rounded-[5px]" />
                    </div>
                    <div class="flex shrink-0 items-center gap-2">
                      <span class="lm-skeleton h-2.5 w-16 rounded" />
                      <span class="lm-skeleton size-7 rounded-lg" />
                    </div>
                  </div>
                </div>

                <!-- Error -->
                <div
                  v-else-if="versionsError"
                  class="rounded-xl border border-line bg-surface-2 p-3.5"
                  role="alert"
                  data-testid="detail-versions-error"
                >
                  <div class="flex items-start gap-2.5">
                    <TriangleAlert :size="15" :stroke-width="1.7" class="mt-px shrink-0 text-danger" aria-hidden="true" />
                    <div class="min-w-0 flex-1">
                      <p class="lm-t-xs font-medium text-ink">
                        {{ t('webui.detail.versionsError', {}, 'Failed to load versions.') }}
                      </p>
                      <p
                        v-if="versionsErrorMessage"
                        class="mt-1 break-words lm-t-meta text-subtle"
                        data-testid="detail-versions-error-message"
                      >{{ versionsErrorMessage }}</p>
                      <div class="mt-2.5 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-meta font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
                          :disabled="versionsFetching"
                          data-testid="detail-versions-retry"
                          @click="retryVersions"
                        >
                          <RefreshCw
                            :size="12"
                            :stroke-width="1.8"
                            :class="{ 'animate-spin': versionsFetching }"
                            aria-hidden="true"
                          />
                          {{ t('common.actions.retry', {}, 'Retry') }}
                        </button>
                        <a
                          v-if="detail.modelId != null"
                          :href="`https://civitai.com/models/${detail.modelId}`"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 lm-t-meta font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                          data-testid="detail-versions-civitai-link"
                        >
                          <ExternalLink :size="12" :stroke-width="1.7" aria-hidden="true" />
                          {{ t('modelCard.actions.viewOnCivitai', {}, 'View on CivitAI') }}
                        </a>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Empty -->
                <div
                  v-else-if="versions.length === 0"
                  class="rounded-xl border border-dashed border-line-strong bg-ground px-3.5 py-5 text-center lm-t-xs text-subtle"
                  data-testid="detail-versions-empty"
                >{{ t('webui.detail.versionsEmpty', {}, 'No version history available for this model yet.') }}</div>

                <!-- Rows -->
                <ul v-else class="flex flex-col gap-2" data-testid="detail-versions-list">
                  <li
                    v-for="version in versions"
                    :key="version.id"
                    class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-line bg-surface-2 px-3 py-2.5"
                    data-testid="detail-version-row"
                    :data-version-id="version.id"
                  >
                    <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        class="min-w-0 truncate lm-t-xs font-medium text-ink"
                        :title="version.name || ''"
                      >{{ version.name || t('modals.model.versions.labels.unnamed', {}, 'Untitled Version') }}</span>
                      <span
                        v-if="version.id === currentVersionId"
                        class="inline-flex h-5 items-center rounded-[5px] bg-accent px-1.5 font-mono lm-t-micro font-semibold uppercase tracking-[0.05em] text-accent-ink"
                        :title="t('modals.model.versions.badges.currentTooltip', {}, 'This is the version you opened this modal from')"
                        data-testid="detail-version-current"
                      >{{ t('modals.model.versions.badges.current', {}, 'Current') }}</span>
                      <span
                        v-if="version.baseModel"
                        class="inline-flex h-5 items-center rounded-[5px] border border-accent-border bg-accent-soft px-1.5 font-mono lm-t-micro uppercase tracking-[0.04em] text-accent"
                      >{{ version.baseModel }}</span>
                    </div>
                    <div class="flex shrink-0 items-center gap-2.5">
                      <span v-if="versionDate(version)" class="lm-t-micro text-subtle">{{ versionDate(version) }}</span>
                      <span
                        v-if="versionDownloads(version) !== null"
                        class="inline-flex items-center gap-1 lm-t-micro text-subtle"
                        :title="t('webui.detail.downloads', {}, 'Downloads')"
                        :aria-label="t('webui.detail.downloads', {}, 'Downloads')"
                        data-testid="detail-version-downloads"
                      >
                        <Download :size="11" :stroke-width="1.7" aria-hidden="true" />
                        {{ formatCount(versionDownloads(version)) }}
                      </span>
                      <a
                        :href="versionUrl(version)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="grid h-7 w-7 place-items-center rounded-lg border border-line-strong text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                        :aria-label="t('modals.model.versions.actions.viewVersionOnCivitai', {}, 'View version on CivitAI')"
                        :title="t('modals.model.versions.actions.viewVersionOnCivitai', {}, 'View version on CivitAI')"
                        data-testid="detail-version-link"
                      >
                        <ExternalLink :size="12" :stroke-width="1.7" aria-hidden="true" />
                      </a>
                    </div>
                  </li>
                </ul>
              </div>
            </template>
          </div>
        </section>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.lm-detail-showcase {
  background:
    radial-gradient(520px 420px at 38% 28%, var(--lm-glow-strong), transparent 72%),
    var(--lm-ground);
}

.lm-detail-hero {
  background: var(--lm-media-bg);
}

.lm-detail-media {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  user-select: none;
  transition:
    filter 180ms ease,
    transform 220ms ease;
}

.lm-detail-hero .lm-detail-media {
  object-position: 50% 38%;
}

video.lm-detail-media {
  pointer-events: auto;
  object-fit: contain;
}

.lm-detail-media.is-blurred {
  filter: blur(var(--lm-blur-px, 8px));
  transform: scale(1.06);
}

/* Sanitized CivitAI descriptions rendered with v-html. */
.lm-detail-description {
  font-size: var(--lm-fs-xs);
  line-height: 1.65;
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
  font-size: var(--lm-fs-h2);
}

.lm-detail-description :deep(h2) {
  font-size: var(--lm-fs-sm);
}

.lm-detail-description :deep(h3),
.lm-detail-description :deep(h4) {
  font-size: var(--lm-fs-xs);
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
  font-size: var(--lm-fs-micro);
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
  font-size: var(--lm-fs-meta);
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

@media (prefers-reduced-motion: reduce) {
  .lm-detail-media {
    transition: none;
  }
}
</style>
