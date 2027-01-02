<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Ban, Check, Copy, Ellipsis, Eye, EyeOff, Globe, Send, Share2, Star, TriangleAlert, Workflow, Zap } from '@lucide/vue'
import type { AppSettings, LoraModel } from '@/api/types'
import { getCardSubtypeBadge, getCivitaiTarget, getDisplayName, getModelMetaParts, getSubtypeBadge, type SubtypeBadgeMode } from '@/lib/model'
import type { CardCopyKind, CardSendKind } from '../modelLibraryProfile'
import { fetchExampleImageFiles, fetchLoraMetadata } from '@/api/lora'
import { blurAmount, nsfwLabelKind, shouldBlurPreview } from '@/lib/nsfw'
import {
  FALLBACK_PREVIEW_PATH,
  VIDEO_STILL_FRAME_TIME,
  isVideoPreviewUrl,
  videoFirstFrameUrl,
} from '@/lib/media'
import {
  captureVideoPoster,
  getVideoPoster,
  peekVideoPoster,
} from '@/lib/videoPosterCache'
import { runtime } from '@/runtime/adapter'
import { t } from '@/i18n'
import ModelPreviewFallback from '@/components/ModelPreviewFallback.vue'
import {
  MODEL_CARD_DRAG_MIME_TYPE,
  applyCardDragImage,
  beginCardDragSession,
  endCardDragSession,
  resolveCardDragPaths,
} from '@/features/library/cardDragMove'

/**
 * Studio Console model card.
 *
 * The card is strictly presentational: it never mutates state, opens tabs,
 * touches the clipboard or navigates. The parent owns every side effect and
 * receives the source model through the emitted events below.
 *
 * Layout contract (identical outer height for every card, regardless of title):
 *   cover 4:5  +  6px gap  +  14px meta row
 * The title is overlaid on the bottom of the 4:5 cover (3-line clamp + short
 * bottom fade + strong shadow),
 * so a 1-line and a 3-line name share the same footprint.
 */

export interface ModelCardModifiers {
  shiftKey?: boolean
}

const props = withDefaults(
  defineProps<{
    model: LoraModel
    settings: AppSettings
    /** API prefix of the library this card belongs to (e.g. 'loras', 'checkpoints'). */
    apiPrefix?: string
    bulkMode?: boolean
    selected?: boolean
    favoritePending?: boolean
    eager?: boolean
    groupByModel?: boolean
    /** When the active library sort is usage-based, surface usage_count as `N×`. */
    usageSort?: boolean
    recipeLayout?: 'grid' | 'masonry'
    showSubtype?: boolean
    subtypeBadgeMode?: SubtypeBadgeMode
    sendKind?: CardSendKind
    copyKind?: CardCopyKind
    wildcardActivation?: boolean
    showFavorite?: boolean
    draggableCard?: boolean
    bulkSelectedPaths?: string[]
    bulkAllMatching?: boolean
    bulkSelectionCount?: number
    excluded?: boolean
  }>(),
  {
    apiPrefix: 'loras',
    bulkMode: false,
    selected: false,
    favoritePending: false,
    eager: false,
    groupByModel: undefined,
    usageSort: false,
    recipeLayout: 'grid',
    showSubtype: true,
    subtypeBadgeMode: 'non-dominant',
    sendKind: 'lora',
    wildcardActivation: false,
    showFavorite: true,
    draggableCard: true,
    bulkSelectedPaths: () => [],
    bulkAllMatching: false,
    bulkSelectionCount: 0,
    excluded: false,
  },
)

const isExcludedCard = computed(() => props.excluded || Boolean(props.model.exclude))

const emit = defineEmits<{
  activate: [model: LoraModel, modifiers?: ModelCardModifiers]
  'toggle-favorite': [model: LoraModel]
  'open-source': [model: LoraModel]
  'copy-syntax': [model: LoraModel]
  'share-recipe': [model: LoraModel]
  'toggle-wildcard': [model: LoraModel]
  'send-to-workflow': [model: LoraModel, modifiers: ModelCardModifiers]
  'edit-quant': [model: LoraModel, pos: { x: number; y: number }]
  'drop-preview': [model: LoraModel, file: File]
  'open-versions': [model: LoraModel]
}>()

/* ---------------------------------------------------------------------------
 * Model-derived values
 * ------------------------------------------------------------------------- */

const title = computed(() => getDisplayName(props.model, props.settings))
const metaParts = computed(() => getModelMetaParts(props.model))
const metaText = computed(() => metaParts.value.fullText)

const recipeData = computed(() => (props.model.recipe_data || null) as Record<string, unknown> | null)
const isRecipeCard = computed(() => Boolean(recipeData.value))
const coverStyle = computed(() => {
  if (!isRecipeCard.value || props.recipeLayout !== 'masonry') return undefined
  const w = Number(props.model.width || 4) || 4
  const h = Number(props.model.height || 5) || 5
  return { aspectRatio: `${w} / ${h}` }
})
const recipeBaseModelLabel = computed(() => {
  const bm = String(recipeData.value?.base_model || '').trim()
  return bm && bm !== 'Unknown' ? bm : '—'
})
const recipeLoraAvail = computed(() => {
  const raw = Array.isArray(recipeData.value?.loras) ? (recipeData.value!.loras as Array<Record<string, unknown>>) : []
  const nonExcluded = raw.filter((l) => l && l.exclude !== true)
  const total = nonExcluded.length
  const ready = nonExcluded.filter((l) => Boolean(l.inLibrary)).length
  return { total, ready, allReady: total > 0 && ready === total }
})
const recipeLoraTitle = computed(() => {
  const params = { missing: String(recipeLoraAvail.value.total - recipeLoraAvail.value.ready), total: String(recipeLoraAvail.value.total) }
  return t('recipes.loraStatus.missing', params)
})
const workflowTip = computed(() => t('webui.recipes.hasWorkflowTip', {}))

const subtype = computed(() => getSubtypeBadge(props.model.sub_type))
const hasVisibleSubtype = computed(() => props.showSubtype && props.subtypeBadgeMode !== 'none')
const cardTypeBadge = computed(() => getCardSubtypeBadge(props.model.sub_type, props.subtypeBadgeMode))

const isFavorite = computed(() => props.model.favorite === true)
const favoriteLabel = computed(() =>
  isFavorite.value
    ? t('modelCard.actions.removeFromFavorites', {})
    : t('modelCard.actions.addToFavorites', {}),
)

const sourceTarget = computed(() => getCivitaiTarget(props.model, props.settings))
const sourceAvailable = computed(() => Boolean(sourceTarget.value?.url))
const sourceLabel = computed(() => {
  const target = sourceTarget.value
  if (!target) return t('modelCard.actions.notAvailableFromCivitai', {})
  if (target.label === 'Civitai') return t('modelCard.actions.viewOnCivitai', {})
  if (target.label === 'Hugging Face') return t('modelCard.actions.viewOnHuggingFace', {})
  return t('modelCard.actions.viewOnSource', { source: target.label })
})

const showSendButton = computed(
  () =>
    props.sendKind !== 'none' &&
    !props.wildcardActivation &&
    !(props.sendKind === 'workflow-open' && Boolean(props.settings?.standalone_mode)),
)
const showCopyButton = computed(() => props.copyKind !== 'none' && !props.wildcardActivation)
const wildcardToggleLabel = computed(() =>
  props.model.active
    ? t('wildcards.actions.deactivate', {})
    : t('wildcards.actions.activate', {}),
)
const copyLabel = computed(() => {
  const badge = subtype.value.badge
  if (badge === 'CHECKPOINT') return t('modelCard.actions.copyCheckpointName', {})
  if (badge === 'EMBEDDING') return t('modelCard.actions.copyEmbeddingName', {})
  if (props.copyKind === 'workflow-json') return t('modelCard.actions.copyWorkflowToClipboard', {})
  if (props.copyKind === 'filename') return t('loras.contextMenu.copyFilename', {})
  return t('modelCard.actions.copyLoRASyntax', {})
})

const sendLabel = computed(() => {
  if (props.sendKind === 'workflow-open') {
    return t('modelCard.actions.openInComfyUI', {})
  }
  if (props.settings?.standalone_mode) {
    return t('webui.workflow.unavailableStandalone', {})
  }
  if (props.sendKind === 'model-widget') {
    return t('modelCard.actions.sendCheckpointToWorkflow', {})
  }
  if (props.sendKind === 'prompt-append') {
    return t('modelCard.actions.sendEmbeddingToWorkflow', {})
  }
  return t('modelCard.actions.sendToWorkflow', {})
})
const sendDisabled = computed(() => Boolean(props.settings?.standalone_mode))
const shareLabel = computed(() => t('webui.recipes.shareLabel', {}))
const cardSendTitle = computed(() =>
  isRecipeCard.value
    ? sendDisabled.value
      ? t('webui.workflow.unavailableStandalone', {})
      : t('recipes.actions.sendRecipeModes', {})
    : sendLabel.value,
)
const cardSendAriaLabel = computed(() =>
  isRecipeCard.value ? t('webui.recipes.sendRecipe', {}) : sendLabel.value,
)
const cardCopyLabel = computed(() =>
  isRecipeCard.value ? t('webui.recipes.copySyntax', {}) : copyLabel.value,
)
const reblurLabel = computed(() => t('webui.card.reblur', {}))
const quantLabel = computed(() => t('webui.card.editQuantization', {}))
const showLabel = computed(() => t('modelCard.actions.show', {}))
const updateLabel = computed(() => t('modelCard.badges.update', {}))
const updateTitle = computed(() => t('modelCard.badges.updateAvailable', {}))

const checkboxLabel = computed(() =>
  props.selected
    ? t('webui.card.deselect', { name: title.value })
    : t('webui.card.select', { name: title.value }),
)

const cardAriaLabel = computed(() => {
  if (props.bulkMode) return checkboxLabel.value
  return t('webui.card.openDetails', { name: title.value })
})

/* ---------------------------------------------------------------------------
 * Media: preview image / video, fallback, NSFW blur
 * ------------------------------------------------------------------------- */

const fallbackSrc = runtime.assetUrl(FALLBACK_PREVIEW_PATH)
const previewFailed = ref(false)
const nsfwRevealed = ref(false)

const previewSrc = computed(() => runtime.mediaUrl(props.model.preview_url) || '')
const posterSrc = ref('')
const isVideoSource = computed(() => Boolean(previewSrc.value) && isVideoPreviewUrl(previewSrc.value))
const showVideo = computed(() => isVideoSource.value && !previewFailed.value)
const usingFallback = computed(() => previewFailed.value || !previewSrc.value)
const imageSrc = computed(() => (usingFallback.value ? fallbackSrc : previewSrc.value))
const autoplayVideo = computed(() => Boolean(props.settings?.autoplay_video_previews))
const videoSrc = computed(() => {
  if (!previewSrc.value) return ''
  return autoplayVideo.value ? previewSrc.value : videoFirstFrameUrl(previewSrc.value)
})

const previewAlt = computed(() =>
  t('webui.card.previewAlt', { name: title.value }),
)

const nsfwBlurred = computed(() => shouldBlurPreview(props.model.preview_nsfw_level, props.settings))
const blurActive = computed(() => nsfwBlurred.value && !nsfwRevealed.value)
const blurPx = computed(() => Math.max(1, blurAmount(props.settings)))
const blurVars = computed(() =>
  blurActive.value ? { '--lm-blur-px': `${blurPx.value}px` } : undefined,
)

const nsfwLabel = computed(() => {
  switch (nsfwLabelKind(props.model.preview_nsfw_level)) {
    case 'xxx':
      return t('modelCard.nsfw.xxxRated', {})
    case 'x':
      return t('modelCard.nsfw.xRated', {})
    case 'r':
      return t('modelCard.nsfw.rRated', {})
    default:
      return t('modelCard.nsfw.matureContent', {})
  }
})

let posterRequestToken = 0

function loadPosterForCurrentPreview(): void {
  const source = previewSrc.value
  const token = ++posterRequestToken
  posterSrc.value = isVideoSource.value ? peekVideoPoster(source) : ''
  if (!posterSrc.value && isVideoSource.value && source) {
    void getVideoPoster(source).then((url) => {
      if (url && token === posterRequestToken && previewSrc.value === source) {
        posterSrc.value = url
      }
    })
  }
}

function onVideoLoadedData(): void {
  if (posterSrc.value) return
  const source = previewSrc.value
  const el = videoEl.value
  if (!source || !el) return
  void captureVideoPoster(source, el).then((url) => {
    if (url && previewSrc.value === source) posterSrc.value = url
  })
}

loadPosterForCurrentPreview()

// A different file/preview must not inherit the previous card's reveal or
// fallback state (the card may be recycled by a virtualized grid).
watch(
  () => [props.model.file_path, props.model.preview_url] as const,
  () => {
    previewFailed.value = false
    nsfwRevealed.value = false
    loadPosterForCurrentPreview()
  },
)
watch(nsfwBlurred, () => {
  nsfwRevealed.value = false
})

function onPreviewError(): void {
  if (usingFallback.value) return
  previewFailed.value = true
}

function revealNsfw(event?: Event): void {
  event?.stopPropagation()
  nsfwRevealed.value = true
}

/* ---------------------------------------------------------------------------
 * Interaction: every control stops propagation and emits one intent.
 * ------------------------------------------------------------------------- */

function emitActivate(event?: Event): void {
  const shiftKey = event instanceof MouseEvent ? event.shiftKey : false
  if (shiftKey || props.bulkMode) clearNativeTextSelection()
  emit('activate', props.model, { shiftKey })
}

function clearNativeTextSelection(): void {
  try {
    window.getSelection?.()?.removeAllRanges()
  } catch {
    // Selection API may be unavailable in non-browser environments.
  }
}

function onCardMouseDown(event: MouseEvent): void {
  if (event.button !== 0) return
  const target = event.target as Element | null
  if (target?.closest('input, textarea, [contenteditable="true"]')) return
  // Shift-click on cards is a range-selection gesture, never a native text
  // selection gesture (matches classic BulkManager/ModelCard behavior).
  if (event.shiftKey) event.preventDefault()
  // Cards are user-select:none, so a plain click on a card will not collapse an
  // existing native text selection on its own; always clear leftover selection.
  clearNativeTextSelection()
}

/**
 * Drop focus left behind by a mouse click (event.detail > 0) so a later key press
 * (such as Esc closing a dialog or popover) cannot flip it to :focus-visible and
 * leave a focus ring or the hover action pill stuck on the card. Keyboard and
 * assistive-technology activation (detail === 0) keep focus for navigation.
 */
function blurOnMouseClick(event: Event): void {
  if (event instanceof MouseEvent && event.detail > 0 && event.currentTarget instanceof HTMLElement) {
    event.currentTarget.blur()
  }
}

function onCardClick(event: MouseEvent): void {
  if (event.shiftKey) event.preventDefault()
  // Clicks that originate inside an interactive control must never toggle or
  // open the card, even if a control forgot to stop propagation itself.
  const target = event.target
  if (target instanceof Element && target.closest('button, a, input, select, textarea, [data-card-control]')) {
    return
  }
  blurOnMouseClick(event)
  emitActivate(event)
}

function onOpenClick(event: MouseEvent): void {
  if (event.shiftKey) event.preventDefault()
  blurOnMouseClick(event)
  emitActivate(event)
}

function onCheckboxClick(event: MouseEvent): void {
  event.stopPropagation()
  blurOnMouseClick(event)
  emitActivate(event)
}

/* Drag to a sidebar folder to move on disk (single or bulk selection). */
const cardDragging = ref(false)

function onCardDragStart(event: DragEvent): void {
  onCoverCycleLeave()
  if (!props.draggableCard) {
    event.preventDefault()
    return
  }
  const dt = event.dataTransfer
  if (!dt) return

  const scopedBulk = props.bulkMode && props.bulkAllMatching && props.selected
  const { paths, fromBulk } = scopedBulk
    ? { paths: [props.model.file_path], fromBulk: true }
    : resolveCardDragPaths(props.model.file_path, props.bulkMode, props.bulkSelectedPaths)
  const dragCount = scopedBulk ? props.bulkSelectionCount : paths.length
  dt.effectAllowed = 'move'
  try {
    dt.setData(MODEL_CARD_DRAG_MIME_TYPE, paths.join(','))
    dt.setData('text/plain', paths.join(','))
  } catch {
    // Some test environments provide a partial DataTransfer stub.
  }

  cardDragging.value = true
  beginCardDragSession(paths, fromBulk, scopedBulk ? { allMatching: true, count: dragCount } : undefined)
  applyCardDragImage(dt, {
    name: title.value,
    thumbUrl: blurActive.value ? '' : posterSrc.value || imageSrc.value,
    count: dragCount,
  })
}

function onCardDragEnd(): void {
  cardDragging.value = false
  endCardDragSession()
}

function onFavoriteClick(event?: Event): void {
  event?.stopPropagation()
  if (props.favoritePending) return
  if (event) blurOnMouseClick(event)
  emit('toggle-favorite', props.model)
}

function onOpenSource(event?: Event): void {
  event?.stopPropagation()
  if (!sourceAvailable.value) return
  if (event) blurOnMouseClick(event)
  emit('open-source', props.model)
}

function onCardShareClick(event: MouseEvent): void {
  event.stopPropagation()
  blurOnMouseClick(event)
  emit('share-recipe', props.model)
}

function onCopySyntax(event?: Event): void {
  event?.stopPropagation()
  if (event) blurOnMouseClick(event)
  emit('copy-syntax', props.model)
}

function onWildcardToggleClick(event: MouseEvent): void {
  event.stopPropagation()
  emit('toggle-wildcard', props.model)
}

function onSendClick(event: MouseEvent): void {
  event.stopPropagation()
  if (sendDisabled.value) return
  blurOnMouseClick(event)
  emit('send-to-workflow', props.model, { shiftKey: event.shiftKey })
}

/** Touch coarse-pointer menu button: open the same context menu via bubbling contextmenu event on grid. */
function onTouchMenuClick(event: MouseEvent): void {
  event.stopPropagation()
  const target = event.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left, clientY: rect.bottom + 4 }))
}

function onQuantClick(event: MouseEvent): void {
  event.stopPropagation()
  blurOnMouseClick(event)
  emit('edit-quant', props.model, { x: event.clientX, y: event.clientY })
}

function reblurNsfw(event?: Event): void {
  event?.stopPropagation()
  nsfwRevealed.value = false
}

/* Video hover playback when autoplay setting is off (classic behavior). */
const videoEl = ref<HTMLVideoElement | null>(null)

function onCardMouseEnter(): void {
  if (!showVideo.value || autoplayVideo.value || props.bulkMode) return
  const el = videoEl.value
  if (!el) return
  try {
    const promise = el.play()
    if (promise && typeof promise.catch === 'function') promise.catch(() => {})
  } catch {
    // Autoplay restriction or unimplemented media API in tests — ignore.
  }
}

function onCardMouseLeave(): void {
  const el = videoEl.value
  if (!el || autoplayVideo.value) return
  try {
    el.pause()
    el.currentTime = VIDEO_STILL_FRAME_TIME
  } catch {
    // Ignore media state errors during unmount.
  }
}

/* External image / MP4 drop onto cover to replace preview. */
const INTERNAL_CARD_DRAG_MIME = MODEL_CARD_DRAG_MIME_TYPE
const previewDragOver = ref(false)
let previewDragDepth = 0

function isFileDrag(event: DragEvent): boolean {
  const types = Array.from(event.dataTransfer?.types || [])
  if (types.includes(INTERNAL_CARD_DRAG_MIME)) return false
  return types.includes('Files')
}

function onCoverDragEnter(event: DragEvent): void {
  if (isRecipeCard.value) return
  if (!isFileDrag(event)) return
  event.preventDefault()
  previewDragDepth += 1
  previewDragOver.value = true
}

function onCoverDragOver(event: DragEvent): void {
  if (!isFileDrag(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onCoverDragLeave(event: DragEvent): void {
  if (!previewDragOver.value) return
  event.preventDefault()
  previewDragDepth = Math.max(0, previewDragDepth - 1)
  if (previewDragDepth === 0) previewDragOver.value = false
}

function onCoverDrop(event: DragEvent): void {
  if (isRecipeCard.value) return
  if (!isFileDrag(event)) return
  event.preventDefault()
  event.stopPropagation()
  previewDragDepth = 0
  previewDragOver.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) emit('drop-preview', props.model, file)
}

/* Grouped view: clickable "N versions" link opens View Local Versions (VLM). */
const groupedMode = computed(() =>
  props.groupByModel !== undefined ? props.groupByModel : Boolean(props.settings?.group_by_model),
)
const showVersionsLink = computed(
  () => groupedMode.value && Number(props.model.version_count || 0) > 1,
)
const versionsLinkLabel = computed(() => {
  const count = Number(props.model.version_count || 0)
  return t('modelCard.footer.versionCount', { count })
})
const versionsLinkTitle = computed(() => t('modelCard.footer.viewAllVersions', {}))

const showQuantChip = computed(
  () => Boolean(props.model.quantization) && props.settings?.show_quantization_on_card !== false && !showVersionsLink.value,
)
const hlTags = computed<string[]>(() => {
  if (showVersionsLink.value) return []
  const tags = Array.isArray(props.model.auto_tags) ? props.model.auto_tags : []
  const found: string[] = []
  for (const raw of tags) {
    const value = String(raw || '').trim().toUpperCase()
    if ((value === 'HIGH' || value === 'LOW') && !found.includes(value)) found.push(value)
    if (found.length >= 2) break
  }
  return found
})
function hlLabel(tag: string): string {
  const density = props.settings?.display_density || 'default'
  if (density === 'medium' || density === 'compact') return tag === 'HIGH' ? 'H' : 'L'
  return tag
}
const hasMiddleSlot = computed(
  () => showVersionsLink.value || Boolean(metaParts.value.version),
)
const showUsageCount = computed(
  () => props.usageSort && typeof props.model.usage_count === 'number' && Number.isFinite(props.model.usage_count),
)
const usageTitle = computed(() => t('modelCard.usage.timesUsed', {}))
const skipRefreshTitle = computed(() => t('modelCard.badges.skipRefresh', {}))
const metaRowTitle = computed(() => {
  const parts = [metaParts.value.baseFull]
  if (showVersionsLink.value) parts.push(versionsLinkLabel.value)
  else {
    if (metaParts.value.versionFull) parts.push(metaParts.value.versionFull)
    if (hlTags.value.length) parts.push(hlTags.value.join('/'))
  }
  if (metaParts.value.size) parts.push(metaParts.value.size)
  if (showUsageCount.value) parts.push(`${props.model.usage_count}×`)
  return parts.join(' · ')
})

function onVersionsClick(event: MouseEvent): void {
  event.stopPropagation()
  blurOnMouseClick(event)
  emit('open-versions', props.model)
}

/* Hover preview cycling (card_preview_cycle setting): local examples preferred. */
const framesCache = new Map<string, Promise<string[]>>()

function loadCycleFrames(model: LoraModel, settings: AppSettings): Promise<string[]> {
  if (model.recipe_data) return Promise.resolve([])
  const key = model.file_path
  const cached = framesCache.get(key)
  if (cached) return cached
  const promise = (async () => {
    const localFiles = model.sha256
      ? await fetchExampleImageFiles(model.sha256).catch(() => [])
      : []
    const imageLocals = localFiles.filter((f) => f && !f.is_video && typeof f.path === 'string' && f.path)
    const localUrls = imageLocals.map((f) => runtime.mediaUrl(f.path))
    const localNames = imageLocals.map((f) => f.name || '')

    let civitai = model.civitai || {}
    // List cache entries are lightweight and omit civitai.images — fetch full
    // Civitai metadata on hover intent when needed (classic CardPreviewCycler).
    // Bind to this card's library prefix so hovering a checkpoint/other card
    // never reads it through the loras endpoint.
    if (!Array.isArray(civitai.images) || civitai.images.length === 0) {
      const full = await fetchLoraMetadata(
        model.file_path,
        undefined,
        undefined,
        props.apiPrefix || 'loras',
      ).catch(() => null)
      if (full && full.metadata && typeof full.metadata === 'object') {
        civitai = full.metadata as typeof civitai
      }
    }
    const regular = Array.isArray(civitai.images) ? civitai.images : []
    const custom = Array.isArray(civitai.customImages) ? civitai.customImages : []
    const remoteUrls: string[] = []
    const pushRemote = (im: (typeof regular)[number], skip: boolean) => {
      if (skip || !im) return
      if (String(im.type || '').toLowerCase() === 'video') return
      if (typeof im.url !== 'string' || !im.url) return
      if (settings.show_only_sfw && Number(im.nsfwLevel || 0) >= 4) return
      remoteUrls.push(im.url)
    }
    regular.forEach((im, index) => {
      const hasLocal =
        im.localFile
          ? localNames.some((name) => name === im.localFile)
          : !im.archivedFromCivitai && localNames.some((name) => new RegExp(`^image_${index}\\.`).test(name))
      pushRemote(im, hasLocal)
    })
    for (const im of custom) {
      const id = im && typeof im.id === 'string' ? im.id : ''
      const hasLocal = id ? localNames.some((name) => name.startsWith(`custom_${id}`)) : false
      pushRemote(im, hasLocal)
    }
    return [...new Set([...localUrls, ...remoteUrls])]
  })()
  framesCache.set(key, promise)
  return promise
}

// Dwell measured from the last unsettled pointer move, not chained after an
// extra settle window, so startup never feels slower than a fixed hover delay.
const CYCLE_MODE_DELAY_MS = 700
const PREFETCH_DELAY_MS = 200
// Hover intent tracks pointer stillness, not just time since mouseenter. Span
// is measured inside a trailing time window rather than per-event deltas so
// high-polling-rate mice and event coalescing behave consistently. Activation
// needs near-stillness; an active cycle exits only on clearly larger travel
// so hand tremor never flickers the crossfade back and forth.
const MOTION_WINDOW_MS = 150
const SETTLE_MOVE_PX = 6
const EXIT_MOVE_PX = 24
// .lm-card-open spans the whole cover as an activation backdrop, so it is not
// hover chrome; real controls (pill buttons, links, explicit controls) still pause cycling.
const CYCLE_CONTROL_SELECTOR = 'button:not(.lm-card-open), a, [data-card-control], .lm-card-hover-pill'

const cycleActive = ref(false)
const cycleSrc = ref('')
let cycleFrames: string[] = []
let cycleIdx = 0
let coverHovered = false
let pointerInControl = false
let intentTimer: ReturnType<typeof setTimeout> | null = null
let startTimer: ReturnType<typeof setTimeout> | null = null
let nextTimer: ReturnType<typeof setTimeout> | null = null
let cycleToken = 0
let framesPromise: Promise<string[]> | null = null
let framesPromisePath = ''
const motionSamples: Array<{ x: number; y: number; t: number }> = []

function clearCycleTimers(): void {
  if (intentTimer) clearTimeout(intentTimer)
  if (startTimer) clearTimeout(startTimer)
  if (nextTimer) clearTimeout(nextTimer)
  intentTimer = null
  startTimer = null
  nextTimer = null
}

function stopCycle(): void {
  cycleToken += 1
  clearCycleTimers()
  cycleActive.value = false
}

function cycleIntervalMs(): number {
  const raw = Number(props.settings?.card_preview_cycle_interval)
  const seconds = Number.isFinite(raw) && raw > 0 ? raw : 2
  return Math.min(3, Math.max(0.5, seconds)) * 1000
}

function stepCycleImage(token: number): void {
  if (token !== cycleToken || cycleFrames.length < 2) return
  cycleIdx = (cycleIdx + 1) % cycleFrames.length
  const nextSrc = cycleFrames[cycleIdx]
  if (nextSrc) {
    cycleSrc.value = nextSrc
    cycleActive.value = true
  }
  nextTimer = setTimeout(() => stepCycleImage(token), cycleIntervalMs())
}

function prefersReducedMotion(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
}

function canStartCycle(): boolean {
  return !(
    isRecipeCard.value ||
    props.bulkMode ||
    props.settings?.card_preview_cycle === false ||
    blurActive.value ||
    showVideo.value ||
    usingFallback.value ||
    prefersReducedMotion()
  )
}

function isCycleControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(CYCLE_CONTROL_SELECTOR))
}

function ensureFramesLoaded(): Promise<string[]> {
  if (framesPromise && framesPromisePath === props.model.file_path) return framesPromise
  framesPromisePath = props.model.file_path
  framesPromise = loadCycleFrames(props.model, props.settings)
  return framesPromise
}

function armPrefetch(): void {
  if (intentTimer || framesPromise) return
  intentTimer = setTimeout(() => {
    intentTimer = null
    if (!coverHovered || pointerInControl || cycleActive.value || !canStartCycle()) return
    void ensureFramesLoaded()
  }, PREFETCH_DELAY_MS)
}

function pruneMotionSamples(now: number): void {
  const cutoff = now - MOTION_WINDOW_MS
  while (motionSamples.length && motionSamples[0].t < cutoff) motionSamples.shift()
}

function motionSpanPx(): number {
  if (motionSamples.length < 2) return 0
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const sample of motionSamples) {
    if (sample.x < minX) minX = sample.x
    if (sample.y < minY) minY = sample.y
    if (sample.x > maxX) maxX = sample.x
    if (sample.y > maxY) maxY = sample.y
  }
  return Math.hypot(maxX - minX, maxY - minY)
}

async function activateCycle(token: number): Promise<void> {
  const frames = await ensureFramesLoaded().catch(() => [])
  // The token guard rejects activations cancelled by pointer motion while the
  // frame list was still loading.
  if (
    token !== cycleToken ||
    !coverHovered ||
    pointerInControl ||
    cycleActive.value ||
    !canStartCycle()
  ) {
    return
  }
  cycleFrames = frames.filter((u) => u && u !== imageSrc.value)
  if (cycleFrames.length < 2) return
  cycleIdx = 0
  const first = cycleFrames[0]
  if (first) {
    cycleSrc.value = first
    cycleActive.value = true
  }
  nextTimer = setTimeout(() => stepCycleImage(token), cycleIntervalMs())
}

function armCycleTimers(): void {
  if (!coverHovered || pointerInControl || cycleActive.value || startTimer) return
  if (!canStartCycle()) return
  const token = cycleToken
  armPrefetch()
  startTimer = setTimeout(() => {
    startTimer = null
    void activateCycle(token)
  }, CYCLE_MODE_DELAY_MS)
}

function seedMotionSample(event: MouseEvent): void {
  motionSamples.length = 0
  if (typeof event.clientX === 'number' && typeof event.clientY === 'number') {
    motionSamples.push({ x: event.clientX, y: event.clientY, t: Date.now() })
  }
}

function onCoverCycleMouseEnter(event: MouseEvent): void {
  coverHovered = true
  pointerInControl = false
  seedMotionSample(event)
  armCycleTimers()
}

function onCoverCycleMouseOver(event: MouseEvent): void {
  if (isCycleControlTarget(event.target)) {
    pointerInControl = true
    motionSamples.length = 0
    stopCycle()
    return
  }
  pointerInControl = false
  if (!coverHovered) {
    coverHovered = true
    seedMotionSample(event)
  }
  armCycleTimers()
}

function onCoverCyclePointerMove(event: PointerEvent): void {
  if (!coverHovered) return
  if (isCycleControlTarget(event.target)) {
    pointerInControl = true
    motionSamples.length = 0
    stopCycle()
    return
  }
  pointerInControl = false
  if (typeof event.clientX !== 'number' || typeof event.clientY !== 'number') return

  motionSamples.push({ x: event.clientX, y: event.clientY, t: Date.now() })
  pruneMotionSamples(Date.now())
  const span = motionSpanPx()

  if (cycleActive.value) {
    if (span > EXIT_MOVE_PX) {
      stopCycle()
      armCycleTimers()
    }
    return
  }

  // Push the activation deadline to CYCLE_MODE_DELAY_MS after this move so
  // startup begins promptly once motion stops, without an extra settle wait.
  if (span > SETTLE_MOVE_PX) stopCycle()
  armCycleTimers()
}

function onCoverCycleLeave(): void {
  coverHovered = false
  motionSamples.length = 0
  stopCycle()
}

watch(
  () => props.model.file_path,
  () => {
    coverHovered = false
    motionSamples.length = 0
    stopCycle()
  },
)

onBeforeUnmount(() => {
  coverHovered = false
  stopCycle()
})
</script>

<template>
  <article
    class="lm-model-card model-card group relative flex min-w-0 cursor-pointer flex-col gap-[6px] select-none"
    :class="{
      'is-selected': bulkMode && selected,
      'is-dragging': cardDragging,
      'is-excluded': isExcludedCard,
      'has-legacy-badge': Boolean(model.legacy_format),
    }"
    :draggable="draggableCard"
    :data-preview-dropover="previewDragOver ? 'true' : undefined"
    data-testid="model-card"
    :data-file-path="model.file_path"
    :data-bulk-mode="bulkMode ? 'true' : 'false'"
    :data-selected="bulkMode && selected ? 'true' : 'false'"
    :data-dragging="cardDragging ? 'true' : undefined"
    :data-update-available="model.update_available ? 'true' : undefined"
    @mousedown="onCardMouseDown"
    @click="onCardClick"
    @mouseenter="onCardMouseEnter"
    @mouseleave="onCardMouseLeave"
    @dragstart="onCardDragStart"
    @dragend="onCardDragEnd"
  >
    <!-- 4:5 cover -->
    <div
      class="lm-card-cover relative aspect-[4/5] w-full overflow-hidden rounded-xl border border-[var(--lm-media-border)] bg-[var(--lm-media-bg)]"
      :class="{ 'is-cycling': cycleActive }"
      data-testid="card-cover"
      :style="coverStyle"
      @dragenter="onCoverDragEnter"
      @dragover="onCoverDragOver"
      @dragleave="onCoverDragLeave"
      @drop="onCoverDrop"
      @mouseenter="onCoverCycleMouseEnter"
      @mouseover="onCoverCycleMouseOver"
      @pointermove.passive="onCoverCyclePointerMove"
      @mouseleave="onCoverCycleLeave"
    >
      <!-- Drawn below scrim/badges/pill so every nested control keeps its own
           hit target; the whole cover opens details from mouse and keyboard. -->
      <button
        v-if="!bulkMode"
        type="button"
        class="lm-card-open absolute inset-0 z-[1] rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        :aria-label="cardAriaLabel"
        data-testid="card-open"
        @click="onOpenClick"
      />
      <video
        v-if="showVideo"
        ref="videoEl"
        class="lm-card-media"
        :class="{ 'is-blurred': blurActive }"
        :src="videoSrc"
        :poster="posterSrc || undefined"
        :style="blurVars"
        :data-blurred="blurActive ? 'true' : undefined"
        muted
        :autoplay="autoplayVideo"
        :preload="autoplayVideo ? 'auto' : 'metadata'"
        loop
        playsinline
        aria-hidden="true"
        data-testid="card-video"
        @loadeddata="onVideoLoadedData"
        @error="onPreviewError"
      />
      <img
        v-else-if="!usingFallback"
        class="lm-card-media"
        :class="{ 'is-blurred': blurActive }"
        :src="previewSrc"
        :alt="previewAlt"
        :style="blurVars"
        :data-blurred="blurActive ? 'true' : undefined"
        :loading="eager ? 'eager' : 'lazy'"
        :decoding="eager ? 'sync' : 'async'"
        :fetchpriority="eager ? 'high' : undefined"
        draggable="false"
        data-testid="card-image"
        @error="onPreviewError"
      />
      <ModelPreviewFallback
        v-else
        class="lm-card-media"
        :class="{ 'is-blurred': blurActive }"
        :style="blurVars"
        :data-blurred="blurActive ? 'true' : undefined"
        data-fallback="true"
        data-testid="card-image"
      />

      <!-- Hover preview cycle crossfade layer (below scrim & title) -->
      <img
        v-if="cycleSrc"
        class="lm-card-media pointer-events-none transition-opacity duration-300"
        :class="{ 'opacity-0': !cycleActive }"
        :src="cycleSrc"
        alt=""
        aria-hidden="true"
        draggable="false"
        data-testid="card-cycle-image"
      />

      <!-- short bottom fade + title shadow keep the overlay readable without
           darkening the whole cover -->
      <div class="lm-scrim pointer-events-none absolute inset-0 z-10" aria-hidden="true" />

      <!-- NSFW blur overlay: covers the blurred art; clicking elsewhere still activates -->
      <div
        v-if="blurActive"
        class="lm-card-nsfw absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 pb-8"
        role="group"
        :aria-label="nsfwLabel"
        data-testid="card-nsfw-overlay"
      >
        <span
          class="lm-card-nsfw-label inline-flex max-w-[86%] items-center gap-1.5 rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-2.5 py-1 text-center font-mono lm-t-micro font-medium uppercase leading-none tracking-[0.08em] text-[var(--lm-on-art)] backdrop-blur-md"
        >
          <EyeOff :size="12" :stroke-width="2" aria-hidden="true" />
          <span class="truncate">{{ nsfwLabel }}</span>
        </span>
        <button
          type="button"
          class="lm-card-nsfw-show lm-t-label inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--lm-accent)] px-3.5 font-semibold text-[var(--lm-accent-ink)] shadow-[0_3px_12px_rgba(0,0,0,0.35)] transition-colors hover:bg-[var(--lm-accent-strong)]"
          :aria-label="showLabel"
          data-testid="card-nsfw-show"
          @click="revealNsfw"
        >
          <Eye :size="14" :stroke-width="1.8" aria-hidden="true" />
          <span>{{ showLabel }}</span>
        </button>
      </div>

      <!-- Preview drop-target overlay -->
      <div
        v-if="previewDragOver"
        class="pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-[10px] border-2 border-dashed border-accent bg-[rgba(20,35,70,0.55)] backdrop-blur-[2px]"
        data-testid="card-preview-dropzone"
      >
        <span class="rounded-full bg-[var(--lm-glass)] px-2.5 py-1 text-center font-mono lm-t-micro font-semibold uppercase tracking-[0.06em] text-[var(--lm-on-art)]">
          {{ t('webui.card.dropPreview', {}) }}
        </span>
      </div>

      <!-- Overlaid title: full name is always in the DOM; 3-line clamp only visually -->
      <span
        class="lm-card-title clamp-3 pointer-events-none absolute bottom-[10px] left-[10px] right-[10px] z-30 lm-t-card-title leading-[1.35] tracking-[-0.005em] text-[var(--lm-on-art)]"
        :title="title"
        data-testid="card-title"
      >{{ title }}</span>

      <!-- Unified badges fixed top-left (subtype first, then UPDATE); yield to top-right hover capsule on hover -->
      <button
        v-if="bulkMode"
        type="button"
        role="checkbox"
        :aria-checked="selected ? 'true' : 'false'"
        :aria-label="checkboxLabel"
        :title="checkboxLabel"
        class="lm-card-checkbox absolute right-[9px] top-[9px] z-40 grid place-items-center rounded-full transition-colors"
        :class="
          selected
            ? 'bg-[var(--lm-accent)] text-[var(--lm-accent-ink)] shadow-[0_3px_10px_rgba(0,0,0,0.35)]'
            : 'border-[1.5px] border-white/70 bg-[rgba(7,10,14,0.42)] text-transparent backdrop-blur-[6px]'
        "
        data-testid="card-checkbox"
        data-slot="top-right"
        @click="onCheckboxClick"
      >
        <Check v-if="selected" :size="14" :stroke-width="1.8" aria-hidden="true" />
      </button>

      <!-- Embedded workflow badge persists on hover; preview cycling still hides it -->
      <div
        v-if="isRecipeCard && recipeData?.has_workflow"
        class="lm-card-workflow-badge absolute left-[10px] top-[10px] z-40 flex items-center transition-opacity"
        data-slot="top-left"
      >
        <span
          class="lm-card-workflow-chip grid h-[var(--lm-card-chip-h)] w-[var(--lm-card-chip-h)] place-items-center rounded-md border bg-[var(--lm-glass)] backdrop-blur-md transition-colors duration-150"
          role="img"
          :title="workflowTip"
          :aria-label="workflowTip"
          data-testid="card-workflow-chip"
        >
          <Workflow :size="14" :stroke-width="1.8" aria-hidden="true" />
        </span>
      </div>
      <div
        v-if="!isRecipeCard && (hasVisibleSubtype || model.update_available || isExcludedCard || model.skip_metadata_refresh || model.legacy_format)"
        class="lm-card-top-badges absolute left-[10px] top-[10px] z-40 flex items-center gap-1.5 transition-opacity"
        data-slot="top-left"
      >
        <span
          v-if="isExcludedCard"
          class="rounded-md border border-[#E0A354]/60 bg-[#E0A354] px-[7px] py-1 font-mono lm-t-badge font-semibold uppercase leading-none tracking-[0.06em] text-[#271A08]"
          data-testid="card-excluded-badge"
        >{{ t('webui.library.excludedBadge', {}) }}</span>
        <span
          v-if="hasVisibleSubtype && cardTypeBadge"
          class="lm-card-badge inline-flex items-center rounded-md border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-[8px] font-mono lm-t-badge font-medium uppercase leading-none tracking-[0.06em] text-[var(--lm-on-art)] backdrop-blur-md"
          :title="subtype.full"
          data-testid="card-type-badge"
        >{{ cardTypeBadge }}</span>
        <span
          v-if="model.update_available"
          class="lm-card-update inline-flex items-center rounded-[5px] bg-[#E0A354] px-[7px] font-mono lm-t-update font-semibold uppercase leading-none tracking-[0.06em] text-[#271A08]"
          role="img"
          :title="updateTitle"
          :aria-label="updateTitle"
          data-testid="card-update-chip"
        >{{ updateLabel }}</span>
        <span
          v-if="model.skip_metadata_refresh"
          class="inline-grid size-[18px] place-items-center rounded-[5px] border border-[#F2B563]/45 bg-[rgba(12,15,19,0.8)] text-[#F2B563]"
          role="img"
          :title="skipRefreshTitle"
          :aria-label="skipRefreshTitle"
          data-testid="card-skip-refresh-badge"
        >
          <Ban :size="12" :stroke-width="2" aria-hidden="true" />
        </span>
        <span
          v-if="model.legacy_format"
          class="lm-card-legacy-badge"
          role="img"
          :title="t('webui.card.legacyFormatHint', {})"
          :aria-label="t('webui.card.legacyFormat', {})"
          data-testid="card-legacy-badge"
        >
          <TriangleAlert :size="12" :stroke-width="2" aria-hidden="true" />
        </span>
      </div>

      <!-- Desktop hover action capsule at familiar top-right slot -->
      <div
        v-if="!bulkMode"
        class="lm-card-hover-pill absolute right-[8px] top-[8px] z-40 flex items-center gap-px rounded-lg border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] p-[3px] backdrop-blur-[10px]"
        data-testid="card-hover-pill"
        @click.stop
      >
        <button
          v-if="isRecipeCard || showFavorite"
          type="button"
          class="lm-card-pill-btn grid place-items-center rounded-md text-[var(--lm-on-art)] transition-colors focus-visible:bg-[rgba(255,255,255,0.14)] disabled:cursor-not-allowed disabled:opacity-40"
          :class="isFavorite ? 'text-[var(--lm-gold)]' : ''"
          :aria-label="favoriteLabel"
          :title="favoriteLabel"
          :aria-pressed="isFavorite ? 'true' : 'false'"
          :aria-busy="favoritePending ? 'true' : undefined"
          :disabled="favoritePending"
          data-testid="card-favorite"
          @click="onFavoriteClick"
        >
          <Star :size="14" :stroke-width="1.8" :fill="isFavorite ? 'currentColor' : 'none'" aria-hidden="true" />
        </button>
        <button
          v-if="isRecipeCard"
          type="button"
          class="lm-card-pill-btn grid place-items-center rounded-md text-[var(--lm-on-art)] transition-colors focus-visible:bg-[rgba(255,255,255,0.14)] disabled:cursor-not-allowed disabled:opacity-40"
          :aria-label="shareLabel"
          :title="shareLabel"
          data-testid="card-share"
          @click="onCardShareClick"
        >
          <Share2 :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          v-if="!isRecipeCard"
          type="button"
          class="lm-card-pill-btn grid place-items-center rounded-md text-[var(--lm-on-art)] transition-colors focus-visible:bg-[rgba(255,255,255,0.14)] disabled:cursor-not-allowed disabled:opacity-40"
          :aria-label="sourceLabel"
          :title="sourceLabel"
          :aria-disabled="!sourceAvailable ? 'true' : undefined"
          :disabled="!sourceAvailable"
          data-testid="card-open-source"
          @click="onOpenSource"
        >
          <Globe :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          v-if="!isRecipeCard && wildcardActivation"
          type="button"
          class="lm-card-pill-btn grid place-items-center rounded-md transition-colors focus-visible:bg-[rgba(255,255,255,0.14)] disabled:cursor-not-allowed disabled:opacity-40"
          :class="model.active ? 'text-[var(--lm-gold)]' : 'text-[var(--lm-on-art)]'"
          :title="wildcardToggleLabel"
          :aria-label="wildcardToggleLabel"
          :aria-pressed="model.active ? 'true' : 'false'"
          data-testid="card-wildcard-toggle"
          @click="onWildcardToggleClick"
        >
          <Zap :size="14" :stroke-width="1.8" :fill="model.active ? 'currentColor' : 'none'" aria-hidden="true" />
        </button>
        <button
          v-if="isRecipeCard || showSendButton"
          type="button"
          class="lm-card-pill-btn grid place-items-center rounded-md text-[var(--lm-on-art)] transition-colors focus-visible:bg-[rgba(255,255,255,0.14)] disabled:cursor-not-allowed disabled:opacity-40"
          :aria-label="cardSendAriaLabel"
          :title="cardSendTitle"
          :disabled="sendDisabled"
          data-testid="card-send"
          @click="onSendClick"
        >
          <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          v-if="isRecipeCard || showCopyButton"
          type="button"
          class="lm-card-pill-btn grid place-items-center rounded-md text-[var(--lm-on-art)] transition-colors focus-visible:bg-[rgba(255,255,255,0.14)] disabled:cursor-not-allowed disabled:opacity-40"
          :aria-label="cardCopyLabel"
          :title="cardCopyLabel"
          data-testid="card-copy-syntax"
          @click="onCopySyntax"
        >
          <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          v-if="nsfwBlurred && !blurActive"
          type="button"
          class="lm-card-pill-btn grid place-items-center rounded-md text-[var(--lm-on-art)] transition-colors focus-visible:bg-[rgba(255,255,255,0.14)]"
          :aria-label="reblurLabel"
          :title="reblurLabel"
          data-testid="card-nsfw-reblur"
          @click="reblurNsfw"
        >
          <EyeOff :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- Fixed single-line meta row: BASE · VERSION · SIZE -->
    <div class="lm-card-meta flex min-w-0 items-center justify-between gap-2 px-px" data-testid="card-meta-row">
      <template v-if="isRecipeCard">
        <span class="lm-card-base-chip inline-block min-w-0 max-w-[70%] shrink truncate rounded-[4px] border px-[5px] py-[2px] font-sans lm-t-card-meta font-semibold leading-none tracking-normal text-ink-soft" :title="recipeBaseModelLabel" data-testid="card-meta-base">{{ recipeBaseModelLabel }}</span>
        <span
          v-if="!(bulkMode && !selected)"
          class="flex flex-none items-center gap-1 leading-none"
          data-testid="recipe-lora-avail"
        >
          <span v-if="recipeLoraAvail.total === 0" class="text-muted">—</span>
          <span
            v-else-if="recipeLoraAvail.allReady"
            class="flex items-center gap-1 text-success"
            :title="t('recipes.resources.inLibrary', {})"
          >
            <Check :size="12" :stroke-width="2" aria-hidden="true" />
            <span class="font-mono tabular-nums">{{ recipeLoraAvail.total }}</span>
          </span>
          <span
            v-else
            class="flex items-center gap-1 text-amber"
            :title="recipeLoraTitle"
          >
            <TriangleAlert :size="12" :stroke-width="2" aria-hidden="true" />
            <span class="font-mono tabular-nums">{{ recipeLoraAvail.ready }}/{{ recipeLoraAvail.total }}</span>
          </span>
        </span>
      </template>
      <template v-else>
      <div class="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          v-if="showQuantChip"
          type="button"
          class="shrink-0 rounded border border-accent-border bg-accent-soft px-1.5 py-0.5 font-mono lm-t-micro font-semibold leading-none text-accent transition-colors hover:border-accent"
          :title="`${model.quantization} — ${quantLabel}`"
          :aria-label="quantLabel"
          data-testid="card-quant-badge"
          @click="onQuantClick"
        >{{ model.quantization }}</button>
        <div
          class="lm-card-meta-text flex min-w-0 flex-1 items-center gap-1.5 font-sans lm-t-card-meta leading-none tracking-normal text-muted"
          :title="metaRowTitle"
          data-testid="card-meta"
        >
          <span class="lm-card-base-chip inline-block max-w-[45%] shrink truncate rounded-[4px] border px-[5px] py-[2px] font-semibold text-ink-soft" :title="metaParts.baseFull" data-testid="card-meta-base">{{ metaParts.base }}</span>
          <template v-if="hasMiddleSlot">
            <button
              v-if="showVersionsLink"
              type="button"
              class="min-w-0 flex-1 truncate text-left font-sans lm-t-card-meta font-semibold leading-none text-accent underline-offset-2 hover:underline"
              :title="versionsLinkTitle"
              data-testid="card-versions-link"
              @click="onVersionsClick"
            >{{ versionsLinkLabel }}</button>
            <span
              v-else
              class="min-w-0 flex-1 truncate"
              :title="metaParts.versionFull"
              data-testid="card-meta-version"
            >{{ metaParts.version }}</span>
          </template>
          <span
            v-if="metaParts.size || showUsageCount || hlTags.length"
            class="ml-auto inline-flex shrink-0 items-center gap-1.5"
            data-testid="card-meta-tail"
          >
            <span
              v-for="tag in hlTags"
              :key="tag"
              class="lm-hl-badge inline-flex h-4 shrink-0 items-center rounded-[3px] px-1 font-sans font-semibold leading-none tracking-normal"
              :class="tag === 'HIGH' ? 'lm-hl-high' : 'lm-hl-low'"
              :title="tag"
              :data-testid="`card-hl-${tag.toLowerCase()}`"
            >{{ hlLabel(tag) }}</span>
            <template v-if="metaParts.size">
              <span class="lm-num-unit shrink-0 font-mono tabular-nums" data-testid="card-meta-size">{{ metaParts.size }}</span>
            </template>
            <template v-if="showUsageCount">
              <span v-if="metaParts.size" class="shrink-0 opacity-50" aria-hidden="true">·</span>
              <span class="shrink-0 tabular-nums text-ink-soft" :title="usageTitle" data-testid="card-usage-count">{{ model.usage_count }}×</span>
            </template>
          </span>
        </div>
      </div>
      </template>
          </div>
        <!-- Touch-only single menu button per F05/F07 -->
        <button
          v-if="!bulkMode"
          type="button"
          class="lm-card-touch-menu"
          :aria-label="t('webui.library.moreActions', {})"
          data-testid="card-touch-menu"
          @click.stop="onTouchMenuClick"
        >
          <span class="lm-card-touch-menu-inner" aria-hidden="true">
            <Ellipsis :size="16" :stroke-width="1.8" aria-hidden="true" />
          </span>
        </button>
  </article>
</template>

<style scoped>
/* Never select card text/badges during click, Shift+click or drag gestures. */
.lm-model-card,
.lm-model-card * {
  -webkit-user-select: none;
  user-select: none;
}

.lm-model-card.is-dragging .lm-card-cover {
  opacity: 0.45;
}

.lm-card-cover {
  transition: border-color 160ms ease;
}

.lm-card-media {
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

.lm-card-media.is-blurred {
  filter: blur(var(--lm-blur-px, 8px));
  transform: scale(1.06);
}

.lm-card-title {
  font-weight: 600;
  overflow-wrap: anywhere;
  /* Tight dark edge + soft halo keeps white titles readable over the short
     bottom fade and on bright artwork without darkening the whole cover. */
  text-shadow:
    0 1px 2px rgba(0, 0, 0, 0.92),
    0 2px 12px rgba(0, 0, 0, 0.65);
}

.lm-card-meta {
  height: var(--lm-card-meta-h);
}

.lm-card-base-chip {
  background: color-mix(in srgb, var(--lm-ink) 7%, transparent);
  border-color: var(--lm-line);
}

.lm-card-badge,
.lm-card-update {
  height: var(--lm-card-chip-h);
}

.lm-model-card.has-legacy-badge .lm-card-top-badges > :not(.lm-card-legacy-badge) {
  transition: opacity 140ms ease;
}

.lm-card-legacy-badge {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: var(--lm-card-chip-h);
  height: var(--lm-card-chip-h);
  border: 1px solid color-mix(in srgb, #f2b563 55%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, #e0a354 16%, rgba(7, 10, 14, 0.78));
  color: #f6c47c;
  line-height: 1;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.lm-card-legacy-badge svg {
  flex: none;
}

.lm-card-pill-btn {
  width: var(--lm-card-pill);
  height: var(--lm-card-pill);
}

/* Lift the accent toward --lm-on-art so the icon stays legible on dark on-art glass
   in light themes too (raw light-theme accent on dark glass can drop below 2:1). */
.lm-card-workflow-chip {
  color: color-mix(in srgb, var(--lm-accent) 45%, var(--lm-on-art));
  border-color: color-mix(in srgb, var(--lm-accent) 50%, transparent);
}

.lm-card-workflow-chip:hover {
  background-color: var(--lm-glass-strong);
  border-color: color-mix(in srgb, var(--lm-accent) 72%, transparent);
}

.lm-card-checkbox {
  width: var(--lm-card-checkbox);
  height: var(--lm-card-checkbox);
}

.lm-card-nsfw {
  background: rgba(7, 10, 14, 0.3);
}

.lm-card-hover-pill {
  opacity: 0;
  pointer-events: none;
  transition: opacity 140ms ease;
}

/* Hover shows top-right capsule and yields top-left badges so narrow cards never overlap */
.lm-model-card:has(.lm-card-cover:hover, .lm-card-hover-pill:hover) .lm-card-hover-pill,
.lm-model-card:has(.lm-card-hover-pill button:focus-visible) .lm-card-hover-pill {
  opacity: 1;
  pointer-events: auto;
}
.lm-model-card:has(.lm-card-cover:hover, .lm-card-hover-pill:hover) .lm-card-top-badges,
.lm-model-card:has(.lm-card-hover-pill button:focus-visible) .lm-card-top-badges {
  opacity: 0;
}

.lm-scrim,
.lm-card-title {
  transition: opacity 250ms ease;
}

/* Hover preview cycling hides card chrome and cursor so frames are unobstructed
   (matches legacy .model-card.cycling; outranks the :has(...) hover rule above). */
.lm-card-cover.is-cycling {
  cursor: none;
}
.lm-model-card .lm-card-cover.is-cycling .lm-card-hover-pill,
.lm-model-card .lm-card-cover.is-cycling .lm-card-top-badges,
.lm-model-card .lm-card-cover.is-cycling .lm-card-workflow-badge,
.lm-card-cover.is-cycling .lm-card-title,
.lm-card-cover.is-cycling .lm-scrim {
  /* Must beat the :has(...) cover-hover rule (wrapped in high-specificity :is() by the CSS minifier). */
  opacity: 0 !important;
  pointer-events: none !important;
}

/* On legacy cards the top-badge row stays mounted on hover: non-legacy badges
   fade out and the warning icon takes the first slot next to the action pill. */
.lm-model-card.has-legacy-badge:has(.lm-card-cover:hover, .lm-card-hover-pill:hover) .lm-card-top-badges,
.lm-model-card.has-legacy-badge:has(.lm-card-hover-pill button:focus-visible) .lm-card-top-badges {
  opacity: 1;
}

.lm-model-card.has-legacy-badge:has(.lm-card-cover:hover, .lm-card-hover-pill:hover) .lm-card-top-badges > :not(.lm-card-legacy-badge),
.lm-model-card.has-legacy-badge:has(.lm-card-hover-pill button:focus-visible) .lm-card-top-badges > :not(.lm-card-legacy-badge) {
  opacity: 0;
}

.lm-model-card.has-legacy-badge:has(.lm-card-cover:hover, .lm-card-hover-pill:hover) .lm-card-top-badges > .lm-card-legacy-badge,
.lm-model-card.has-legacy-badge:has(.lm-card-hover-pill button:focus-visible) .lm-card-top-badges > .lm-card-legacy-badge {
  position: absolute;
  left: 0;
  top: 0;
}

/* Override global [tabindex]:focus-visible outline on the outer article so keyboard focus
   rings only the cover frame (not the whole card including the bottom meta row). */
.lm-model-card:focus-visible {
  outline: none;
}

.lm-model-card:hover .lm-card-cover {
  border-color: var(--lm-media-border-hover);
}

.lm-model-card:focus-visible .lm-card-cover {
  outline: 2px solid var(--lm-focus);
  outline-offset: 2px;
  border-color: var(--lm-accent);
}

.lm-model-card.is-selected .lm-card-cover,
.lm-model-card.is-selected:hover .lm-card-cover {
  border-color: var(--lm-accent);
  box-shadow: 0 0 0 2px var(--lm-accent);
}

.lm-hl-badge {
  font-size: var(--lm-fs-micro);
  line-height: 1;
}
@media (min-width: 1600px) {
  .lm-hl-badge {
    font-size: var(--lm-fs-micro);
  }
}
.lm-hl-high {
  color: color-mix(in srgb, var(--lm-accent) 86%, var(--lm-ink-strong));
  background: color-mix(in srgb, var(--lm-accent) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--lm-accent) 34%, transparent);
}
.lm-hl-low {
  color: color-mix(in srgb, var(--lm-success) 86%, var(--lm-ink-strong));
  background: color-mix(in srgb, var(--lm-success) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--lm-success) 36%, transparent);
}

.lm-card-pill-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.14);
}

/* Phones/tablets have no hover: single 44px-target menu button per F05. */
.lm-card-touch-menu {
  display: none;
}

@media (hover: none) and (pointer: coarse) {
  .lm-card-hover-pill {
    display: none !important;
  }
  .lm-card-touch-menu {
    display: grid;
    position: absolute;
    top: 4px;
    right: 4px;
    z-index: 45;
    width: 44px;
    height: 44px;
    place-items: center;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
  }
  .lm-card-touch-menu-inner {
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    border-radius: 8px;
    background: var(--lm-glass);
    border: 1px solid var(--lm-glass-border);
    backdrop-filter: blur(8px);
    color: var(--lm-on-art);
  }
}

@media (prefers-reduced-motion: reduce) {
  .lm-card-cover,
  .lm-card-media,
  .lm-card-hover-pill {
    transition: none;
  }
}
</style>
