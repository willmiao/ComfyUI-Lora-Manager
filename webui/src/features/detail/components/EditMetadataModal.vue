<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { Check, ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, X } from '@lucide/vue'
import {
  fetchBaseModels,
  fetchCreators,
  fetchLoraDetails,
  fetchModelSources,
  fetchPriorityTags,
  fetchTrainedWords,
  relinkModelCivitai,
  renameModelFile,
  saveModelMetadata,
  setModelSourceUrl,
  type CreatorSearchItem,
  type ModelSourceInfo,
} from '@/api/lora'
import type { LoraModel } from '@/api/types'
import { t } from '@/i18n'
import { civitaiThumbnailUrl, isVideoPreviewUrl } from '@/lib/media'
import { parseUsageTips } from '@/lib/syntax'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { normalizeModelDetail } from '../modelDetail'
import { parseLinkInput } from '../linkSource'
import {
  MAX_MODEL_NAME_LENGTH,
  MAX_TRIGGER_LENGTH,
  MAX_TRIGGER_PHRASES,
  cleanCreatorName,
  computeMetadataDiff,
  editorStateFromDetail,
  fileExtensionFromPath,
  fileStemFromPath,
  hasValidationErrors,
  isMetadataFieldDirty,
  normalizeTags,
  normalizeTriggerWords,
  parseUsageRange,
  stripModelExtension,
  validateFileStem,
  validateMetadataDraft,
  type MetadataDirtyField,
  type MetadataEditorState,
  type MetadataValidationErrors,
} from '../editMetadata'

/**
 * F04 wide metadata editor modal (1040x880).
 *
 * Teleports to `body` above the detail sheet, fetches full `/details` itself via
 * TanStack Query so it works from grid context menus and the detail sheet alike.
 * All form edits live in one local draft and are submitted in a single metadata
 * patch on Save (plus a filename rename when the stem changed). Relink and
 * external source URL use an inline collapsible panel with immediate Apply that
 * refreshes only non-dirty baseline fields afterwards.
 */

const props = withDefaults(
  defineProps<{
    open: boolean
    filePath: string
    initialModel?: LoraModel | null
    initialSection?: string
  }>(),
  {
    initialModel: null,
    initialSection: '',
  },
)

const emit = defineEmits<{
  close: []
  saved: [filePath: string]
  'path-changed': [newFilePath: string]
}>()

type SectionKey = 'basics' | 'triggers' | 'tags' | 'usage' | 'links' | 'advanced'
type UsagePresetKey = 'strength' | 'strength_range' | 'strength_min' | 'strength_max' | 'clip_strength' | 'clip_skip'

const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const NON_MODAL_OVERLAY_SELECTOR =
  '[data-testid="example-actions-menu"], [data-testid="detail-more-menu"], [role="menu"], [data-reka-popper-content-wrapper], [data-radix-popper-content-wrapper]'

const RATING_OPTIONS = [
  { value: 0, key: '', fallback: 'Unrated' },
  { value: 1, key: 'modals.contentRating.levels.pg', fallback: 'PG' },
  { value: 2, key: 'modals.contentRating.levels.pg13', fallback: 'PG-13' },
  { value: 4, key: 'modals.contentRating.levels.r', fallback: 'R' },
  { value: 8, key: 'modals.contentRating.levels.x', fallback: 'X' },
  { value: 16, key: 'modals.contentRating.levels.xxx', fallback: 'XXX' },
] as const

const QUANT_PRESETS = ['FP8', 'NVFP4', 'INT8', 'Q4_K_M', 'Q5_K_M', 'Q6_K', 'Q8_0'] as const

const inputClass =
  'w-full rounded-[8px] border border-line-strong bg-ground px-3 py-1.5 lm-t-base text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'
const labelClass = 'flex items-center gap-1.5 text-xs font-medium text-ink-soft'
const dirtyInputClass = 'border-accent-border bg-accent-softer'

const toast = useToastStore()
const ui = useUiStore()
const queryClient = useQueryClient()

/* ---------------------------------------------------------------------------
 * Detail query (same cache key & fetcher shape as ModelDetailSheet)
 * ------------------------------------------------------------------------- */

const detailsQuery = useQuery({
  queryKey: computed(() => ['lora', 'detail', props.filePath] as const),
  queryFn: async ({ signal }) => {
    const response = await fetchLoraDetails(props.filePath, undefined, signal)
    if (!response || response.success === false || !response.metadata) {
      const message = (response as { error?: string } | null)?.error || 'Could not load model details'
      throw new Error(message)
    }
    return response
  },
  enabled: computed(() => props.open && Boolean(props.filePath)),
  retry: false,
  staleTime: 30_000,
})

const rawDetails = computed(() => detailsQuery.data.value?.metadata ?? null)
const mergedDetail = computed(() =>
  normalizeModelDetail(props.initialModel ?? null, rawDetails.value, ui.settings?.model_name_display),
)

/* ---------------------------------------------------------------------------
 * Draft & baseline state
 * ------------------------------------------------------------------------- */

function emptyState(): MetadataEditorState {
  return {
    modelName: '',
    versionName: '',
    baseModel: '',
    fileName: '',
    tags: [],
    notes: '',
    triggerWords: [],
    usageStrength: '',
    usageClipStrength: '',
    usageRange: '',
    usageClipSkip: '',
    creator: '',
    creatorImage: '',
    quant: '',
    rating: 0,
    usageTipsObject: {},
    modelDescription: '',
    skipMetadataRefresh: false,
  }
}

function cloneState(state: MetadataEditorState): MetadataEditorState {
  const copy: MetadataEditorState = {
    ...state,
    tags: [...state.tags],
    triggerWords: [...state.triggerWords],
  }
  if (state.usageTipsObject !== undefined) copy.usageTipsObject = { ...state.usageTipsObject }
  return copy
}

function rawCreatorIsManual(): boolean {
  const rawCreator = (rawDetails.value?.civitai?.creator ?? props.initialModel?.civitai?.creator) as
    | Record<string, unknown>
    | undefined
  return rawCreator?.source === 'manual'
}

function buildStateFromSources(): MetadataEditorState {
  const d = mergedDetail.value
  const modelDesc =
    rawDetails.value?.modelDescription !== undefined
      ? String(rawDetails.value.modelDescription ?? '')
      : String((props.initialModel as Record<string, unknown> | null)?.modelDescription ?? '')
  const skip = Boolean(rawDetails.value?.skip_metadata_refresh ?? props.initialModel?.skip_metadata_refresh ?? false)

  let state: MetadataEditorState
  if (d) {
    state = editorStateFromDetail(d, { modelDescription: modelDesc, skipMetadataRefresh: skip })
    const tips = Object.keys(d.usageTips || {}).length
      ? d.usageTips
      : parseUsageTips(props.initialModel?.usage_tips)
    state.usageTipsObject = { ...(tips || {}) }
    if (!state.modelName && props.initialModel?.model_name) state.modelName = props.initialModel.model_name
  } else {
    const list = props.initialModel
    const tips = parseUsageTips(list?.usage_tips)
    state = emptyState()
    state.modelName = String(list?.model_name || '')
    state.versionName = String(list?.civitai?.name || '')
    state.baseModel = String(list?.base_model || '')
    state.tags = [...(list?.tags || [])]
    state.notes = String(list?.notes || '')
    state.usageTipsObject = { ...tips }
    state.creator = String(list?.civitai?.creator?.username || '')
    state.creatorImage = String(list?.civitai?.creator?.image || '')
    state.quant = String(list?.quantization || '')
    state.rating = Number(list?.preview_nsfw_level || 0)
    state.modelDescription = modelDesc
    state.skipMetadataRefresh = skip
  }
  const path = currentFilePath.value || props.filePath || d?.filePath || ''
  state.fileName = fileStemFromPath(path) || stripModelExtension(d?.fileName || props.initialModel?.file_name || '')
  return state
}

const visible = ref(props.open)
const currentFilePath = ref(props.filePath)
const baselineState = shallowRef<MetadataEditorState>(emptyState())
const draft = ref<MetadataEditorState>(emptyState())
const initialStem = ref('')
const renameDraft = ref('')

const tagInput = ref('')
const triggerInput = ref('')
const editingTriggerIndex = ref<number | null>(null)
const triggerEditDraft = ref('')
const triggerWarning = ref('')

const baseModels = ref<string[]>([])
const baseFilterText = ref('')
const baseDropdownOpen = ref(false)
const tagSuggestions = ref<string[]>([])

const weightsOpen = ref(false)
const weightsLoading = ref(false)
const weightsLoaded = ref(false)
const weightsError = ref('')
const weightsClassTokens = ref<string[]>([])
const weightsTrained = ref<Array<[string, number]>>([])

type UsageTipsRecord = Record<string, unknown>
const draftTips = computed<UsageTipsRecord>(() => draft.value.usageTipsObject || {})

const presetKey = ref<UsagePresetKey>('strength')
const presetValue = ref('')
const presetError = ref('')

const creatorInput = ref('')
const creatorEditing = ref(false)
const creatorDropdownOpen = ref(false)
const creatorLoading = ref(false)
const creatorResults = ref<CreatorSearchItem[]>([])
const creatorLoadFailed = ref(false)
const creatorManualSource = ref(false)
const creatorAvatarFailed = ref(false)

const linkPanel = ref<'none' | 'civitai' | 'source'>('none')
const linkUrlDraft = ref('')
const linkError = ref('')
const linkBusy = ref(false)
const modelSources = ref<ModelSourceInfo[]>([])

const busy = ref(false)
const serverError = ref('')
const validationAttempted = ref(false)
const confirmDiscard = ref(false)
const previewFailed = ref(false)

const dialogEl = ref<HTMLElement | null>(null)
const overlayEl = ref<HTMLElement | null>(null)
const confirmDialogEl = ref<HTMLElement | null>(null)
const closeButtonEl = ref<HTMLButtonElement | null>(null)
const keepEditingButtonEl = ref<HTMLButtonElement | null>(null)
const modelNameInputEl = ref<HTMLInputElement | null>(null)
const versionInputEl = ref<HTMLInputElement | null>(null)
const fileStemInputEl = ref<HTMLInputElement | null>(null)

let lastHydratedRaw: object | null = null
let previousFocus: HTMLElement | null = null
let previousFocusVisible = false
let creatorDebounceTimer: ReturnType<typeof setTimeout> | null = null
let creatorBlurTimer: ReturnType<typeof setTimeout> | null = null
let creatorReqSeq = 0
let savedBodyOverflow: string | null = null

function setSectionRef(key: SectionKey, el: unknown): void {
  sectionRefs.value[key] = (el as HTMLElement | null) ?? null
}
const sectionRefs = ref<Record<SectionKey, HTMLElement | null>>({
  basics: null,
  triggers: null,
  tags: null,
  usage: null,
  links: null,
  advanced: null,
})

const fileExt = computed(() => fileExtensionFromPath(currentFilePath.value || props.filePath) || '.safetensors')
const previewUrl = computed(() => {
  const raw = mergedDetail.value?.previewUrl || props.initialModel?.preview_url || ''
  if (!raw || isVideoPreviewUrl(raw)) return ''
  return civitaiThumbnailUrl(raw, 200) || raw
})
const headerSubtitleName = computed(() => {
  const d = mergedDetail.value
  return draft.value.modelName.trim() || d?.title || props.initialModel?.model_name || fileStemFromPath(currentFilePath.value)
})
const displayFileName = computed(() => `${stripModelExtension(fileStemFromPath(currentFilePath.value)) || draft.value.fileName}${fileExt.value}`)
const creatorIsManual = computed(
  () => Boolean(cleanCreatorName(draft.value.creator)) && (creatorManualSource.value || fieldDirty('creator')),
)

const civitaiUrl = computed(() => {
  if (mergedDetail.value?.civitaiUrl) return mergedDetail.value.civitaiUrl
  const modelId = mergedDetail.value?.modelId
  return modelId ? `https://civitai.com/models/${modelId}` : ''
})
const sourceUrl = computed(() => {
  const raw =
    rawDetails.value?.source_url ||
    props.initialModel?.source_url ||
    rawDetails.value?.hf_url ||
    props.initialModel?.hf_url ||
    ''
  if (raw) return String(raw)
  const d = mergedDetail.value
  return d?.sourceUrl && d.sourceUrl !== d.civitaiUrl ? d.sourceUrl : ''
})

const diff = computed(() => computeMetadataDiff(baselineState.value, draft.value))
// Modal edits tips exclusively through `usageTipsObject` presets, so legacy string
// fields (`usageStrength`/`usageRange`) never gate Save.
const errors = computed(() => {
  const next: MetadataValidationErrors = { ...validateMetadataDraft(draft.value) }
  delete next.usageNumbers
  delete next.usageRange
  return next
})
const fileStemError = computed(() => validateFileStem(renameDraft.value))
const cleanRenameStem = computed(() => stripModelExtension(renameDraft.value.trim()))
const renamePending = computed(() => cleanRenameStem.value !== initialStem.value)

const pendingTagParts = computed(() => tagInput.value.split(',').map((s) => s.trim()).filter(Boolean))
const hasPendingTag = computed(() => pendingTagParts.value.length > 0)
const pendingTriggerWords = computed(() => normalizeTriggerWords(triggerInput.value.split(',')))
const hasPendingTrigger = computed(() => pendingTriggerWords.value.length > 0)
const triggerInputCapWarning = computed(() => {
  if (pendingTriggerWords.value.some((w) => w.length > MAX_TRIGGER_LENGTH)) {
    return t('webui.detail.metaModal.triggerTooLong', { max: MAX_TRIGGER_LENGTH }, 'Trigger phrases can be at most {max} characters.')
  }
  const existing = new Set(draft.value.triggerWords.map((w) => w.toLowerCase()))
  const freshCount = pendingTriggerWords.value.filter((w) => !existing.has(w.toLowerCase())).length
  if (draft.value.triggerWords.length + freshCount > MAX_TRIGGER_PHRASES) {
    return t('webui.detail.metaModal.triggerLimitReached', { max: MAX_TRIGGER_PHRASES }, 'Maximum {max} trigger phrases reached.')
  }
  return ''
})

function fieldDirty(key: MetadataDirtyField): boolean {
  return isMetadataFieldDirty(baselineState.value, draft.value, key)
}

const sectionDirty = computed<Record<SectionKey, boolean>>(() => ({
  basics:
    fieldDirty('modelName') || fieldDirty('versionName') || fieldDirty('baseModel') || renamePending.value,
  triggers: fieldDirty('triggerWords') || Boolean(triggerInput.value.trim()),
  tags:
    fieldDirty('tags') || fieldDirty('notes') || fieldDirty('modelDescription') || Boolean(tagInput.value.trim()),
  usage: fieldDirty('usage'),
  links: fieldDirty('creator') || fieldDirty('skipMetadataRefresh'),
  advanced: fieldDirty('quant') || fieldDirty('rating'),
}))

const hasUncommittedText = computed(() =>
  Boolean(tagInput.value.trim() || triggerInput.value.trim()),
)
const isDirtyAny = computed(
  () => diff.value.hasChanges || renamePending.value || hasUncommittedText.value,
)
const discardCount = computed(() => {
  let count = diff.value.dirtyCount + (renamePending.value ? 1 : 0)
  if (tagInput.value.trim() && !fieldDirty('tags')) count += 1
  if (triggerInput.value.trim() && !fieldDirty('triggerWords')) count += 1
  return Math.max(1, count)
})

const canSave = computed(
  () =>
    !busy.value &&
    !linkBusy.value &&
    !hasValidationErrors(errors.value) &&
    !fileStemError.value &&
    !triggerInputCapWarning.value &&
    (diff.value.hasChanges || renamePending.value || hasPendingTag.value || hasPendingTrigger.value),
)

const showFieldErrors = computed(() => validationAttempted.value || diff.value.hasChanges || renamePending.value)

const footerValidationMessages = computed(() => {
  const list: string[] = []
  if (errors.value.modelName) list.push(errors.value.modelName)
  if (errors.value.versionName) list.push(errors.value.versionName)
  if (errors.value.creator) list.push(errors.value.creator)
  if (fileStemError.value) list.push(fileStemError.value)
  if (triggerInputCapWarning.value) list.push(triggerInputCapWarning.value)
  return list
})
const showFooterValidation = computed(
  () => footerValidationMessages.value.length > 0 && (validationAttempted.value || isDirtyAny.value),
)

/* ---------------------------------------------------------------------------
 * Session lifecycle, baseline merging and focus management
 * ------------------------------------------------------------------------- */

function applyBaseline(fresh: MetadataEditorState, freshStem: string): void {
  const wasClean = !isDirtyAny.value
  if (wasClean) {
    draft.value = cloneState(fresh)
    renameDraft.value = freshStem
    creatorInput.value = fresh.creator
    creatorEditing.value = false
  } else {
    const prevBase = baselineState.value
    const cur = draft.value
    const next = cloneState(cur)
    const mergeField = (field: MetadataDirtyField, assign: () => void) => {
      if (!isMetadataFieldDirty(prevBase, cur, field)) assign()
    }
    mergeField('modelName', () => { next.modelName = fresh.modelName })
    mergeField('versionName', () => { next.versionName = fresh.versionName })
    mergeField('baseModel', () => { next.baseModel = fresh.baseModel })
    mergeField('tags', () => { next.tags = [...fresh.tags] })
    mergeField('notes', () => { next.notes = fresh.notes })
    mergeField('modelDescription', () => { next.modelDescription = fresh.modelDescription ?? '' })
    mergeField('triggerWords', () => { next.triggerWords = [...fresh.triggerWords] })
    mergeField('usage', () => { next.usageTipsObject = { ...(fresh.usageTipsObject || {}) } })
    mergeField('creator', () => {
      next.creator = fresh.creator
      next.creatorImage = fresh.creatorImage
      creatorInput.value = fresh.creator
    })
    mergeField('quant', () => { next.quant = fresh.quant })
    mergeField('rating', () => { next.rating = fresh.rating })
    mergeField('skipMetadataRefresh', () => { next.skipMetadataRefresh = fresh.skipMetadataRefresh })
    if (!renamePending.value) renameDraft.value = freshStem
    draft.value = next
  }
  baselineState.value = cloneState(fresh)
  creatorManualSource.value = rawCreatorIsManual()
}

watch(rawDetails, (raw) => {
  if (!visible.value || !raw || raw === lastHydratedRaw) return
  lastHydratedRaw = raw
  const fresh = buildStateFromSources()
  applyBaseline(fresh, fileStemFromPath(currentFilePath.value))
  if (!creatorEditing.value) creatorInput.value = draft.value.creator
})

function focusOnOpen(): void {
  void nextTick(() => {
    if (!visible.value) return
    const target = modelNameInputEl.value || closeButtonEl.value || dialogEl.value
    target?.focus({ preventScroll: true })
    const hint = (props.initialSection || '').trim().toLowerCase()
    if (hint) {
      const alias: Record<string, SectionKey> = {
        basics: 'basics',
        name: 'basics',
        triggers: 'triggers',
        'trigger-words': 'triggers',
        triggerwords: 'triggers',
        tags: 'tags',
        notes: 'tags',
        usage: 'usage',
        'usage-tips': 'usage',
        usagetips: 'usage',
        links: 'links',
        creator: 'links',
        creators: 'links',
        advanced: 'advanced',
        precision: 'advanced',
        rating: 'advanced',
      }
      const key = alias[hint]
      if (key) scrollToSection(key)
    }
  })
}

function applySessionInit(): void {
  currentFilePath.value = props.filePath
  const initial = buildStateFromSources()
  baselineState.value = initial
  draft.value = cloneState(initial)
  initialStem.value = fileStemFromPath(currentFilePath.value) || initial.fileName
  renameDraft.value = initialStem.value
  lastHydratedRaw = rawDetails.value

  tagInput.value = ''
  triggerInput.value = ''
  editingTriggerIndex.value = null
  triggerEditDraft.value = ''
  triggerWarning.value = ''
  baseFilterText.value = ''
  baseDropdownOpen.value = false
  weightsOpen.value = false
  weightsLoading.value = false
  weightsLoaded.value = false
  weightsError.value = ''
  weightsClassTokens.value = []
  weightsTrained.value = []
  presetKey.value = 'strength'
  presetValue.value = ''
  presetError.value = ''
  creatorInput.value = initial.creator
  creatorEditing.value = false
  creatorDropdownOpen.value = false
  creatorLoading.value = false
  creatorResults.value = []
  creatorLoadFailed.value = false
  creatorManualSource.value = rawCreatorIsManual()
  creatorAvatarFailed.value = false
  linkPanel.value = 'none'
  linkUrlDraft.value = ''
  linkError.value = ''
  linkBusy.value = false
  busy.value = false
  serverError.value = ''
  validationAttempted.value = false
  confirmDiscard.value = false
  previewFailed.value = false
  clearCreatorDebounce()

  if (typeof document !== 'undefined' && savedBodyOverflow === null) {
    savedBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }

  void nextTick(() => loadAuxiliaryLists())
  focusOnOpen()
}

function restoreSessionGlobals(): void {
  clearCreatorDebounce()
  if (savedBodyOverflow !== null && typeof document !== 'undefined') {
    document.body.style.overflow = savedBodyOverflow
    savedBodyOverflow = null
  }
  const target = previousFocus
  const visibleFlag = previousFocusVisible
  previousFocus = null
  previousFocusVisible = false
  if (target && target.isConnected) {
    target.focus({ preventScroll: true, focusVisible: visibleFlag })
  }
}

function rememberPreviousFocus(): void {
  if (typeof document !== 'undefined') {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    previousFocusVisible = Boolean(previousFocus?.matches(':focus-visible'))
  }
}

watch(
  () => props.open,
  (isOpen, wasOpen) => {
    if (isOpen && !visible.value) {
      rememberPreviousFocus()
      visible.value = true
      applySessionInit()
    } else if (!isOpen && visible.value) {
      visible.value = false
      confirmDiscard.value = false
      restoreSessionGlobals()
    } else if (isOpen && !wasOpen) {
      rememberPreviousFocus()
      applySessionInit()
    }
  },
  { immediate: true },
)

watch(
  () => props.filePath,
  (nextPath, prevPath) => {
    if (visible.value && props.open && nextPath !== prevPath) applySessionInit()
  },
)

function doClose(): void {
  if (!visible.value) return
  confirmDiscard.value = false
  visible.value = false
  emit('close')
  restoreSessionGlobals()
}

function requestClose(): void {
  if (busy.value || linkBusy.value) return
  if (isDirtyAny.value) {
    confirmDiscard.value = true
    void nextTick(() => {
      keepEditingButtonEl.value?.focus({ preventScroll: true })
    })
    return
  }
  doClose()
}

function confirmDiscardChanges(): void {
  if (busy.value) return
  confirmDiscard.value = false
  doClose()
}

function keepEditing(): void {
  confirmDiscard.value = false
  void nextTick(() => {
    closeButtonEl.value?.focus({ preventScroll: true })
  })
}

function restoreFocusOnUnmount(): void {
  restoreSessionGlobals()
}

onMounted(() => {
  if (!previousFocus && visible.value) rememberPreviousFocus()
  window.addEventListener('keydown', onWindowKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  restoreFocusOnUnmount()
})

/* ---------------------------------------------------------------------------
 * Focus trap, Escape stacking and keyboard shortcuts
 * ------------------------------------------------------------------------- */

function trapFocusWithin(container: HTMLElement | null, event: KeyboardEvent): void {
  if (!container) return
  const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true' && !el.closest('[hidden]'),
  )
  if (!items.length) {
    event.preventDefault()
    container.focus({ preventScroll: true })
    return
  }
  const first = items[0]!
  const last = items[items.length - 1]!
  const active = document.activeElement
  if (event.shiftKey) {
    if (active === first || !container.contains(active)) {
      event.preventDefault()
      last.focus({ preventScroll: true })
    }
  } else if (active === last || !container.contains(active)) {
    event.preventDefault()
    first.focus({ preventScroll: true })
  }
}

function isTopmostModal(): boolean {
  const own = overlayEl.value
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]'),
  ).filter((el) => !(own && own.contains(el)))
  if (!candidates.length) return true
  const lastExternal = candidates[candidates.length - 1]!
  if (own) {
    const relation = own.compareDocumentPosition(lastExternal)
    if (relation & Node.DOCUMENT_POSITION_FOLLOWING) return false
  }
  return true
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!visible.value) return
  if (event.key === 'Escape') {
    if (event.defaultPrevented) return
    if (confirmDiscard.value) {
      event.preventDefault()
      event.stopImmediatePropagation()
      keepEditing()
      return
    }
    if (editingTriggerIndex.value !== null) {
      event.preventDefault()
      event.stopImmediatePropagation()
      cancelTriggerEdit()
      return
    }
    if (creatorDropdownOpen.value) {
      event.preventDefault()
      event.stopImmediatePropagation()
      creatorDropdownOpen.value = false
      return
    }
    if (baseDropdownOpen.value) {
      event.preventDefault()
      event.stopImmediatePropagation()
      baseDropdownOpen.value = false
      return
    }
    if (!isTopmostModal()) return
    if (document.querySelector(NON_MODAL_OVERLAY_SELECTOR)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (linkPanel.value !== 'none') {
      linkPanel.value = 'none'
      return
    }
    requestClose()
    return
  }

  if (event.key === 'Tab') {
    if (confirmDiscard.value) {
      trapFocusWithin(confirmDialogEl.value, event)
      return
    }
    if (!isTopmostModal()) return
    trapFocusWithin(dialogEl.value, event)
    return
  }

  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.defaultPrevented) {
    if (busy.value) return
    event.preventDefault()
    event.stopPropagation()
    void onSave()
  }
}

/* ---------------------------------------------------------------------------
 * Auxiliary lists & scrolling
 * ------------------------------------------------------------------------- */

function loadAuxiliaryLists(): void {
  if (!visible.value) return
  if (!baseModels.value.length) {
    void fetchBaseModels()
      .then((list) => { baseModels.value = list.map((item) => item.name) })
      .catch(() => {})
  }
  if (!tagSuggestions.value.length) {
    void fetchPriorityTags()
      .then((tags) => { tagSuggestions.value = tags })
      .catch(() => {})
  }
  void fetchModelSources()
    .then((list) => { modelSources.value = list })
    .catch(() => {})
}

function scrollToSection(key: SectionKey): void {
  const el = sectionRefs.value[key] || dialogEl.value?.querySelector<HTMLElement>(`[data-section-ref="${key}"]`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const sectionNavItems = computed(() => [
  { key: 'basics' as const, label: t('webui.detail.metaModal.basics', {}, 'Basics') },
  { key: 'triggers' as const, label: t('modals.model.triggerWords.label', {}, 'Trigger words') },
  { key: 'tags' as const, label: t('webui.detail.metaModal.tagsAndNotes', {}, 'Tags & notes') },
  { key: 'usage' as const, label: t('modals.model.metadata.usageTips', {}, 'Usage tips') },
  { key: 'links' as const, label: t('webui.detail.metaModal.creatorAndLinks', {}, 'Creator & links') },
  { key: 'advanced' as const, label: t('webui.detail.metaModal.precisionAndRating', {}, 'Precision & rating') },
])

/* ---------------------------------------------------------------------------
 * Base model combobox
 * ------------------------------------------------------------------------- */

const inferredBaseModels = computed(() => {
  const hay = `${currentFilePath.value} ${draft.value.modelName}`.toLowerCase()
  const keywords: Array<[string, string[]]> = [
    ['illustrious', ['illustrious', 'ill']],
    ['pony', ['pony']],
    ['sdxl', ['sdxl']],
    ['flux', ['flux']],
    ['kontext', ['kontext']],
    ['chroma', ['chroma']],
    ['qwen', ['qwen']],
    ['wan', ['wan']],
    ['hunyuan', ['hunyuan']],
    ['z-image', ['z-image', 'zimage']],
    ['sd 1.5', ['sd1.5', 'sd15', 'sd-1.5', 'sd_1.5']],
  ]
  const matched: string[] = []
  for (const [needle, aliases] of keywords) {
    if (!aliases.some((alias) => hay.includes(alias))) continue
    for (const option of baseModels.value) {
      if (option.toLowerCase().includes(needle) && !matched.includes(option)) matched.push(option)
    }
  }
  return matched
})

const filteredBaseModels = computed(() => {
  const q = baseFilterText.value.trim().toLowerCase()
  const pool = [...inferredBaseModels.value, ...baseModels.value].filter((v, i, arr) => arr.indexOf(v) === i)
  const filtered = q ? pool.filter((name) => name.toLowerCase().includes(q)) : pool
  const list = filtered.slice(0, 12)
  const custom = draft.value.baseModel.trim()
  return { options: list, inferredCount: inferredBaseModels.value.length, hasExact: pool.some((n) => n.toLowerCase() === custom.toLowerCase()), custom }
})

function openBaseDropdown(): void {
  baseFilterText.value = ''
  baseDropdownOpen.value = true
}

function onBaseInput(): void {
  baseFilterText.value = draft.value.baseModel
  baseDropdownOpen.value = true
}

function selectBaseModel(name: string): void {
  draft.value.baseModel = name
  baseFilterText.value = ''
  baseDropdownOpen.value = false
}

function closeBaseDropdownLater(): void {
  setTimeout(() => { baseDropdownOpen.value = false }, 120)
}

/* ---------------------------------------------------------------------------
 * Trigger words (inline chips, in-place edit, keyboard reorder, weights)
 * ------------------------------------------------------------------------- */

function addTriggerFromInput(): void {
  triggerWarning.value = ''
  const parts = normalizeTriggerWords(triggerInput.value.split(','))
  if (!parts.length) return
  const tooLong = parts.find((w) => w.length > MAX_TRIGGER_LENGTH)
  if (tooLong) {
    triggerWarning.value = t(
      'webui.detail.metaModal.triggerTooLong',
      { max: MAX_TRIGGER_LENGTH },
      'Trigger phrases can be at most {max} characters.',
    )
    return
  }
  const existingLower = new Set(draft.value.triggerWords.map((w) => w.toLowerCase()))
  const fresh = parts.filter((w) => !existingLower.has(w.toLowerCase()))
  if (draft.value.triggerWords.length + fresh.length > MAX_TRIGGER_PHRASES) {
    triggerWarning.value = t(
      'webui.detail.metaModal.triggerLimitReached',
      { max: MAX_TRIGGER_PHRASES },
      'Maximum {max} trigger phrases reached.',
    )
    return
  }
  draft.value.triggerWords = normalizeTriggerWords([...draft.value.triggerWords, ...fresh])
  triggerInput.value = ''
}

function onTriggerInputKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault()
    event.stopPropagation()
    addTriggerFromInput()
  }
}

function startEditTrigger(index: number): void {
  const word = draft.value.triggerWords[index]
  if (word === undefined) return
  editingTriggerIndex.value = index
  triggerEditDraft.value = word
  void nextTick(() => {
    const input = dialogEl.value?.querySelector<HTMLInputElement>('[data-testid="meta-trigger-edit-input"]')
    input?.focus({ preventScroll: true })
    input?.select()
  })
}

function commitTriggerEdit(): void {
  const idx = editingTriggerIndex.value
  if (idx === null) return
  const nextWord = triggerEditDraft.value.trim()
  editingTriggerIndex.value = null
  if (!nextWord) return
  if (nextWord.length > MAX_TRIGGER_LENGTH) {
    triggerWarning.value = t(
      'webui.detail.metaModal.triggerTooLong',
      { max: MAX_TRIGGER_LENGTH },
      'Trigger phrases can be at most {max} characters.',
    )
    return
  }
  const list = [...draft.value.triggerWords]
  if (list[idx] === undefined || list[idx] === nextWord) return
  list[idx] = nextWord
  draft.value.triggerWords = normalizeTriggerWords(list)
}

function cancelTriggerEdit(): void {
  editingTriggerIndex.value = null
  triggerEditDraft.value = ''
}

function removeTriggerWord(index: number): void {
  if (editingTriggerIndex.value === index) cancelTriggerEdit()
  draft.value.triggerWords = draft.value.triggerWords.filter((_, i) => i !== index)
}

function moveTriggerWord(index: number, delta: -1 | 1): void {
  const nextIndex = index + delta
  const list = [...draft.value.triggerWords]
  if (nextIndex < 0 || nextIndex >= list.length || index < 0 || index >= list.length) return
  const current = list[index]!
  list[index] = list[nextIndex]!
  list[nextIndex] = current
  draft.value.triggerWords = list
}

function toggleWeights(): void {
  weightsOpen.value = !weightsOpen.value
  if (!weightsOpen.value || weightsLoaded.value || weightsLoading.value) return
  weightsLoading.value = true
  weightsError.value = ''
  fetchTrainedWords(currentFilePath.value)
    .then((res) => {
      weightsClassTokens.value = res.classTokens || []
      weightsTrained.value = [...(res.trainedWords || [])].sort((a, b) => (b[1] || 0) - (a[1] || 0))
      weightsLoaded.value = true
    })
    .catch((err) => {
      weightsError.value = (err as Error)?.message || 'Could not load suggestions'
    })
    .finally(() => {
      weightsLoading.value = false
    })
}

const weightSuggestions = computed(() => {
  const existing = new Set(draft.value.triggerWords.map((w) => w.toLowerCase()))
  const out: Array<{ word: string; classToken: boolean }> = []
  const seen = new Set<string>()
  const push = (word: string, classToken: boolean) => {
    const trimmed = (word || '').trim()
    const key = trimmed.toLowerCase()
    if (!trimmed || existing.has(key) || seen.has(key) || trimmed.length > MAX_TRIGGER_LENGTH) return
    if (out.length >= 40) return
    seen.add(key)
    out.push({ word: trimmed, classToken })
  }
  for (const token of weightsClassTokens.value) push(token, true)
  for (const [word] of weightsTrained.value) push(word, false)
  return out
})

function addSuggestedTrigger(word: string): void {
  triggerWarning.value = ''
  const trimmed = word.trim()
  if (!trimmed) return
  if (draft.value.triggerWords.length >= MAX_TRIGGER_PHRASES) {
    triggerWarning.value = t(
      'webui.detail.metaModal.triggerLimitReached',
      { max: MAX_TRIGGER_PHRASES },
      'Maximum {max} trigger phrases reached.',
    )
    return
  }
  const existing = new Set(draft.value.triggerWords.map((w) => w.toLowerCase()))
  if (existing.has(trimmed.toLowerCase())) return
  draft.value.triggerWords = [...draft.value.triggerWords, trimmed]
}

/* ---------------------------------------------------------------------------
 * Tags, Notes & model description
 * ------------------------------------------------------------------------- */

const availableTagSuggestions = computed(() => {
  const existing = new Set(draft.value.tags.map((tag) => tag.toLowerCase()))
  const pool = tagSuggestions.value.length ? tagSuggestions.value : ['style', 'character', 'concept', 'background']
  return pool.filter((tag) => !existing.has(tag.toLowerCase())).slice(0, 8)
})

function addTag(): void {
  const parts = normalizeTags(tagInput.value.split(','))
  if (!parts.length) return
  draft.value.tags = normalizeTags([...draft.value.tags, ...parts])
  tagInput.value = ''
}

function onTagKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault()
    event.stopPropagation()
    addTag()
  }
}

function removeTag(tag: string): void {
  draft.value.tags = draft.value.tags.filter((item) => item !== tag)
}

function addSuggestedTag(tag: string): void {
  draft.value.tags = normalizeTags([...draft.value.tags, tag])
}

/* ---------------------------------------------------------------------------
 * Usage tips preset editor (preserves full object & custom keys)
 * ------------------------------------------------------------------------- */

const presetOptions = computed<Array<{ value: UsagePresetKey; label: string }>>(() => [
  { value: 'strength', label: t('modals.model.usageTips.strength', {}, 'Strength') },
  { value: 'strength_range', label: t('modals.model.usageTips.strengthRange', {}, 'Strength range') },
  { value: 'strength_min', label: t('modals.model.usageTips.strengthMin', {}, 'Strength min') },
  { value: 'strength_max', label: t('modals.model.usageTips.strengthMax', {}, 'Strength max') },
  { value: 'clip_strength', label: t('modals.model.usageTips.clipStrength', {}, 'Clip strength') },
  { value: 'clip_skip', label: t('modals.model.usageTips.clipSkip', {}, 'Clip skip') },
])

function numericTipValue(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : null
}

function formatTipChipLabel(key: string, value: unknown): string {
  const display =
    typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '')
  switch (key) {
    case 'strength':
      return `${t('modals.model.usageTips.strength', {}, 'Strength')} ${display}`
    case 'strength_min':
      return `Min ${display}`
    case 'strength_max':
      return `Max ${display}`
    case 'strength_range':
      return `${t('modals.model.usageTips.strengthRange', {}, 'Strength range')} ${display}`
    case 'clip_strength':
      return `Clip ${display}`
    case 'clip_skip':
      return `${t('modals.model.usageTips.clipSkip', {}, 'Clip skip')} ${display}`
    default:
      return `${key} ${display}`.trim()
  }
}

const usageChips = computed(() => {
  const tips = draftTips.value
  const knownOrder = ['strength', 'strength_min', 'strength_max', 'strength_range', 'clip_strength', 'clip_skip']
  const keys = [
    ...knownOrder.filter((key) => tips[key] !== undefined && tips[key] !== null && tips[key] !== ''),
    ...Object.keys(tips).filter(
      (key) => !knownOrder.includes(key) && tips[key] !== undefined && tips[key] !== null && tips[key] !== '',
    ),
  ]
  return keys.map((key) => ({ key, label: formatTipChipLabel(key, tips[key]) }))
})

function applyUsagePreset(): void {
  presetError.value = ''
  const raw = presetValue.value.trim()
  if (!raw) {
    presetError.value = t('modals.model.usageTips.invalidValue', {}, 'Please enter a valid number')
    return
  }
  const next: UsageTipsRecord = { ...draftTips.value }
  const key = presetKey.value

  if (key === 'strength_range') {
    const range = parseUsageRange(raw)
    if (!range) {
      presetError.value = t('modals.model.usageTips.invalidRange', {}, 'Invalid range format. Use x.x-y.y')
      return
    }
    // Ranges normalize to `strength_min` / `strength_max` and drop a stale string range.
    next.strength_min = range.min
    next.strength_max = range.max
    delete next.strength_range
  } else if (key === 'strength_min' || key === 'strength_max') {
    const num = numericTipValue(raw)
    if (num === null) {
      presetError.value = t('modals.model.usageTips.invalidValue', {}, 'Please enter a valid number')
      return
    }
    // Convert an existing string range into explicit bounds before setting one side.
    if (typeof next.strength_range === 'string' && next.strength_range.trim()) {
      const existing = parseUsageRange(next.strength_range)
      if (existing) {
        if (next.strength_min === undefined) next.strength_min = existing.min
        if (next.strength_max === undefined) next.strength_max = existing.max
      }
      delete next.strength_range
    }
    next[key] = num
  } else {
    const num = numericTipValue(raw)
    if (num === null) {
      presetError.value = t('modals.model.usageTips.invalidValue', {}, 'Please enter a valid number')
      return
    }
    next[key] = num
    if (key === 'clip_strength') delete next.clipStrength
  }

  draft.value.usageTipsObject = next
  presetValue.value = ''
}

function removeUsageTipKey(key: string): void {
  const next: UsageTipsRecord = { ...draftTips.value }
  delete next[key]
  draft.value.usageTipsObject = next
}

/* ---------------------------------------------------------------------------
 * Creator search picker
 * ------------------------------------------------------------------------- */

function clearCreatorDebounce(): void {
  if (creatorDebounceTimer !== null) {
    clearTimeout(creatorDebounceTimer)
    creatorDebounceTimer = null
  }
}

function runCreatorSearch(query: string): void {
  const seq = ++creatorReqSeq
  creatorLoading.value = true
  creatorLoadFailed.value = false
  fetchCreators(query, 20)
    .then((res) => {
      if (seq !== creatorReqSeq) return
      creatorResults.value = res.creators || []
    })
    .catch(() => {
      if (seq !== creatorReqSeq) return
      creatorLoadFailed.value = true
      creatorResults.value = []
    })
    .finally(() => {
      if (seq === creatorReqSeq) creatorLoading.value = false
    })
}

function scheduleCreatorSearch(delayMs: number): void {
  clearCreatorDebounce()
  const query = creatorInput.value.trim().replace(/^@+/, '')
  creatorDebounceTimer = setTimeout(() => {
    creatorDebounceTimer = null
    if (creatorDropdownOpen.value) runCreatorSearch(query)
  }, delayMs)
}

function openCreatorDropdown(): void {
  creatorDropdownOpen.value = true
  scheduleCreatorSearch(0)
}

function onCreatorFocus(): void {
  if (creatorBlurTimer) {
    clearTimeout(creatorBlurTimer)
    creatorBlurTimer = null
  }
  creatorEditing.value = true
  creatorInput.value = draft.value.creator
  openCreatorDropdown()
}

function onCreatorInput(): void {
  draft.value.creator = creatorInput.value
  const typedClean = cleanCreatorName(creatorInput.value).toLowerCase()
  const baseClean = cleanCreatorName(baselineState.value.creator).toLowerCase()
  // Restore baseline avatar when the text matches the original creator; never keep another name's avatar.
  draft.value.creatorImage = typedClean && typedClean === baseClean ? baselineState.value.creatorImage : ''
  creatorAvatarFailed.value = false
  creatorEditing.value = true
  creatorDropdownOpen.value = true
  scheduleCreatorSearch(200)
}

function onCreatorBlur(): void {
  creatorBlurTimer = setTimeout(() => {
    creatorBlurTimer = null
    commitCreatorText()
    creatorDropdownOpen.value = false
  }, 120)
}

function commitCreatorText(): void {
  const clean = cleanCreatorName(creatorInput.value)
  if (!clean) {
    draft.value.creator = ''
    draft.value.creatorImage = ''
    creatorInput.value = ''
    creatorEditing.value = false
    return
  }
  draft.value.creator = clean
  creatorInput.value = clean
  creatorEditing.value = false
}

function selectLibraryCreator(item: CreatorSearchItem): void {
  if (creatorBlurTimer) {
    clearTimeout(creatorBlurTimer)
    creatorBlurTimer = null
  }
  clearCreatorDebounce()
  draft.value.creator = item.username
  draft.value.creatorImage = item.image || ''
  creatorInput.value = item.username
  creatorAvatarFailed.value = false
  creatorDropdownOpen.value = false
  creatorEditing.value = false
}

function useCustomCreator(): void {
  if (creatorBlurTimer) {
    clearTimeout(creatorBlurTimer)
    creatorBlurTimer = null
  }
  clearCreatorDebounce()
  commitCreatorText()
  creatorDropdownOpen.value = false
}

function startCreatorEdit(): void {
  creatorInput.value = draft.value.creator
  creatorEditing.value = true
  void nextTick(() => {
    const input = dialogEl.value?.querySelector<HTMLInputElement>('[data-testid="meta-creator-input"]')
    input?.focus()
  })
}

function removeCreator(): void {
  draft.value.creator = ''
  draft.value.creatorImage = ''
  creatorInput.value = ''
  creatorEditing.value = false
  creatorDropdownOpen.value = false
}

const creatorErrorMessage = computed(() => errors.value.creator || '')

/* ---------------------------------------------------------------------------
 * Links: inline Relink / Edit source URL panels (immediate Apply)
 * ------------------------------------------------------------------------- */

function toggleLinkPanel(mode: 'civitai' | 'source'): void {
  if (linkPanel.value === mode) {
    linkPanel.value = 'none'
    linkError.value = ''
    return
  }
  linkPanel.value = mode
  linkError.value = ''
  linkUrlDraft.value = mode === 'source' ? sourceUrl.value : civitaiUrl.value
}

const linkPlatformHint = computed(() => {
  const platforms = modelSources.value.map((item) => item.label).filter(Boolean)
  if (platforms.length) return platforms.join(' · ')
  return 'Hugging Face · ModelScope · TensorArt'
})

async function applyInlineLink(): Promise<void> {
  if (linkPanel.value === 'none' || linkBusy.value || busy.value) return
  const parsed = parseLinkInput(linkPanel.value, linkUrlDraft.value)
  if (!parsed.ok) {
    linkError.value = parsed.error
    return
  }
  const fp = currentFilePath.value
  linkBusy.value = true
  linkError.value = ''
  try {
    if (parsed.kind === 'civitai') {
      await relinkModelCivitai(fp, {
        modelId: parsed.modelId,
        modelVersionId: parsed.modelVersionId,
        source: parsed.source,
      })
      toast.success(t('webui.metadata.relinked', {}, 'Model relinked to CivitAI'))
    } else {
      await setModelSourceUrl(fp, parsed.sourceUrl)
      toast.success(t('webui.metadata.sourceLinked', {}, 'Model source URL linked'))
    }
    await queryClient.invalidateQueries({ queryKey: ['lora', 'detail', fp] })
    void queryClient.invalidateQueries({ queryKey: ['loras'] })
    await detailsQuery.refetch()
    if (rawDetails.value) {
      lastHydratedRaw = rawDetails.value
      applyBaseline(buildStateFromSources(), fileStemFromPath(currentFilePath.value))
    }
    linkPanel.value = 'none'
    linkUrlDraft.value = ''
  } catch (error) {
    linkError.value =
      (error as Error)?.message || t('webui.metadata.linkFailed', {}, 'Could not link model source')
  } finally {
    linkBusy.value = false
  }
}

/* ---------------------------------------------------------------------------
 * Quantization & rating
 * ------------------------------------------------------------------------- */

const ratingOptions = computed(() =>
  RATING_OPTIONS.map((opt) => ({
    value: opt.value,
    label: (opt.key ? t(opt.key, {}, opt.fallback) : t('webui.detail.ratingUnrated', {}, 'Unrated')).replace(/^PG13$/, 'PG-13'),
  })),
)

const quantSelectOptions = computed(() => {
  const list: string[] = [...QUANT_PRESETS]
  const current = draft.value.quant.trim()
  if (current && !list.some((q) => q.toUpperCase() === current.toUpperCase())) list.push(current)
  return list
})

/* ---------------------------------------------------------------------------
 * Save transaction (flush -> validate -> metadata patch -> rename -> caches)
 * ------------------------------------------------------------------------- */

function flushPendingInputs(): void {
  const extraTags = normalizeTags(tagInput.value.split(','))
  if (extraTags.length) {
    draft.value.tags = normalizeTags([...draft.value.tags, ...extraTags])
  }
  tagInput.value = ''

  const extraWords = normalizeTriggerWords(triggerInput.value.split(',')).filter(
    (word) => word.length <= MAX_TRIGGER_LENGTH,
  )
  if (extraWords.length) {
    draft.value.triggerWords = normalizeTriggerWords([...draft.value.triggerWords, ...extraWords]).slice(
      0,
      MAX_TRIGGER_PHRASES,
    )
  }
  triggerInput.value = ''
  if (editingTriggerIndex.value !== null) commitTriggerEdit()
}

function focusFirstInvalid(): void {
  void nextTick(() => {
    const target =
      (errors.value.modelName && modelNameInputEl.value) ||
      (errors.value.versionName && versionInputEl.value) ||
      (fileStemError.value && fileStemInputEl.value) ||
      modelNameInputEl.value ||
      dialogEl.value
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
    target?.focus({ preventScroll: true })
  })
}

async function onSave(): Promise<void> {
  if (busy.value || !visible.value) return
  serverError.value = ''
  presetError.value = ''

  flushPendingInputs()

  const validation: MetadataValidationErrors = errors.value
  const stemError = validateFileStem(renameDraft.value)
  if (hasValidationErrors(validation) || stemError) {
    validationAttempted.value = true
    focusFirstInvalid()
    return
  }

  const currentDiff = computeMetadataDiff(baselineState.value, draft.value)
  const targetStem = stripModelExtension(renameDraft.value.trim())
  const wantRename = targetStem !== initialStem.value
  const patch = currentDiff.patch
  const hasPatch = Object.keys(patch).length > 0
  if (!hasPatch && !wantRename) return

  busy.value = true
  const pathBefore = currentFilePath.value
  let metadataSaved = false
  try {
    if (hasPatch) {
      try {
        const res = await saveModelMetadata(pathBefore, patch)
        if (res && (res as { success?: boolean }).success === false) {
          throw new Error(String((res as { error?: string }).error || 'Save failed'))
        }
        metadataSaved = true
      } catch (error) {
        const reason = (error as Error)?.message || t('webui.metadata.saveFailed', {}, 'Could not save metadata')
        serverError.value = reason
        toast.error(reason)
        return
      }
      // Advance baseline so only unsaved changes remain in diff on any later failure.
      baselineState.value = cloneState(draft.value)
      void queryClient.invalidateQueries({ queryKey: ['lora', 'detail'] })
      void queryClient.invalidateQueries({ queryKey: ['loras'] })
    }

    let finalPath = pathBefore
    if (wantRename) {
      try {
        const res = await renameModelFile(pathBefore, targetStem)
        const nextPath = String(res.new_file_path || '').trim()
        finalPath = nextPath || pathBefore
        if (nextPath) {
          currentFilePath.value = nextPath
          initialStem.value = fileStemFromPath(nextPath)
          renameDraft.value = initialStem.value
        } else {
          initialStem.value = targetStem
          renameDraft.value = targetStem
        }
        draft.value.fileName = initialStem.value
        baselineState.value = cloneState({ ...draft.value, fileName: initialStem.value })
      } catch (error) {
        const detailMsg = (error as Error)?.message || t('webui.metadata.renameFailed', {}, 'Could not rename model file')
        const prefix = metadataSaved
          ? t(
              'webui.detail.metaModal.renameAfterSaveFailedPrefix',
              {},
              'Metadata was saved, but file rename failed:',
            )
          : t('webui.metadata.renameFailed', {}, 'Could not rename model file')
        serverError.value = `${prefix} ${detailMsg}`.trim()
        toast.error(serverError.value)
        void queryClient.invalidateQueries({ queryKey: ['lora', 'detail'] })
        void queryClient.invalidateQueries({ queryKey: ['loras'] })
        return
      }
    }

    void queryClient.invalidateQueries({ queryKey: ['lora', 'detail'] })
    void queryClient.invalidateQueries({ queryKey: ['loras'] })
    void queryClient.invalidateQueries({ queryKey: ['loras', 'list'] })
    toast.success(t('webui.metadata.saved', {}, 'Metadata saved'))
    emit('saved', finalPath)
    if (finalPath !== props.filePath) emit('path-changed', finalPath)
    doClose()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="overlayEl"
      data-testid="edit-metadata-modal-overlay"
      class="fixed inset-0 z-[150] flex items-center justify-center p-4"
      style="background: var(--lm-overlay); backdrop-filter: blur(4px);"
      @click.self="requestClose"
    >
      <section
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="meta-modal-title"
        tabindex="-1"
        data-testid="edit-metadata-modal"
        class="flex h-[min(880px,calc(100vh-32px))] w-[min(1040px,calc(100vw-32px))] flex-col overflow-hidden rounded-[16px] border border-line-strong bg-sheet text-ink shadow-[0_32px_90px_rgba(0,0,0,0.45)] outline-none"
        @click.stop
        @pointerdown.stop
      >
        <!-- Header -->
        <header class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 pt-[18px] pb-[15px]">
          <div class="min-w-0">
            <h2 id="meta-modal-title" data-testid="meta-modal-title" class="lm-t-h2 font-semibold text-ink">
              {{ t('webui.detail.editMetadataAria', {}, 'Edit metadata') }}
            </h2>
            <p class="mt-1 flex items-center gap-1.5 truncate text-xs text-muted">
              <span class="truncate font-medium text-ink-soft">{{ headerSubtitleName }}</span>
              <span aria-hidden="true" class="text-muted">·</span>
              <span class="shrink-0 font-mono text-[11.5px]">{{ displayFileName }}</span>
            </p>
          </div>
          <div class="flex flex-none items-center gap-3">
            <span
              v-if="isDirtyAny"
              data-testid="meta-modal-dirty-pill"
              class="inline-flex h-6 items-center gap-1.5 rounded-full border border-accent-border bg-accent-soft px-2.5 text-xs font-medium text-accent"
            >
              <span class="size-1.5 rounded-full bg-accent" aria-hidden="true" />
              {{
                t(
                  'webui.detail.metaModal.unsavedPill',
                  { count: Math.max(diff.dirtyCount, discardCount) },
                  '{count} unsaved',
                )
              }}
            </span>
            <button
              ref="closeButtonEl"
              type="button"
              data-testid="meta-modal-close"
              :disabled="busy"
              :aria-label="t('webui.detail.editMetadataClose', {}, 'Close metadata editor')"
              class="grid size-8 place-items-center rounded-lg border border-line-strong text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              @click="requestClose"
            >
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <!-- Body: summary rail + scrollable form -->
        <div class="flex min-h-0 flex-1">
          <aside class="flex w-[224px] flex-none flex-col gap-4 border-r border-line bg-surface p-4">
            <div class="flex items-start gap-3">
              <div class="h-[70px] w-[56px] flex-none overflow-hidden rounded-[8px] border border-line-strong bg-surface-2">
                <img
                  v-if="previewUrl && !previewFailed"
                  :src="previewUrl"
                  alt=""
                  data-testid="meta-preview-img"
                  class="size-full object-cover"
                  @error="previewFailed = true"
                />
                <div v-else class="grid size-full place-items-center text-xs font-semibold text-muted">
                  {{ (headerSubtitleName || 'M').slice(0, 1).toUpperCase() }}
                </div>
              </div>
              <div class="min-w-0">
                <p class="line-clamp-2 text-xs font-semibold leading-snug text-ink">{{ headerSubtitleName }}</p>
                <p v-if="draft.versionName" class="mt-1 truncate text-xs text-muted">{{ draft.versionName }}</p>
                <div class="mt-1.5 flex flex-wrap gap-1">
                  <span
                    v-if="draft.baseModel"
                    class="rounded-[4px] bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-soft"
                  >
                    {{ draft.baseModel }}
                  </span>
                  <span
                    v-if="draft.quant"
                    class="rounded-[4px] bg-accent-softer px-1.5 py-0.5 text-[11px] text-accent"
                  >
                    {{ draft.quant }}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <p class="mb-2 text-xs font-semibold text-muted">
                {{ t('webui.detail.metaModal.sections', {}, 'Sections') }}
              </p>
              <nav class="flex flex-col gap-0.5" :aria-label="t('webui.detail.metaModal.sections', {}, 'Sections')">
                <button
                  v-for="item in sectionNavItems"
                  :key="item.key"
                  type="button"
                  data-testid="meta-section-nav"
                  :data-section="item.key"
                  class="flex h-[30px] items-center justify-between rounded-[7px] px-2.5 text-left text-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  :class="sectionDirty[item.key] ? 'bg-accent-softer text-accent font-medium' : ''"
                  @click="scrollToSection(item.key)"
                >
                  <span class="truncate">{{ item.label }}</span>
                  <span
                    v-if="sectionDirty[item.key]"
                    data-testid="meta-section-dirty-dot"
                    :data-section-dot="item.key"
                    class="size-1.5 flex-none rounded-full bg-accent"
                  />
                </button>
              </nav>
            </div>

            <p class="mt-auto border-t border-line pt-3 text-xs leading-relaxed text-muted">
              {{
                t(
                  'webui.detail.metaModal.railBatchNote',
                  {},
                  'All metadata changes submit together on Save. File rename runs right after. Tags and trigger words still in the input box are added automatically.',
                )
              }}
            </p>
          </aside>

          <div ref="formScrollEl" data-testid="meta-form-scroll" class="min-w-0 flex-1 overflow-y-auto px-6 py-4">
            <!-- 1. BASICS -->
            <section
              id="meta-basics"
              :ref="(el) => setSectionRef('basics', el)"
              data-section-ref="basics"
              data-testid="meta-section-basics"
              class="pb-1"
            >
              <div class="mb-2.5 flex items-center justify-between">
                <h3 class="lm-t-base font-semibold text-ink">
                  {{ t('webui.detail.metaModal.basics', {}, 'Basics') }}
                </h3>
              </div>

              <div class="grid grid-cols-2 gap-4">
                <div>
                  <div class="flex items-center justify-between">
                    <label for="meta-fm-model" :class="labelClass">
                      {{ t('webui.detail.editMetadataModelName', {}, 'Model name') }}
                      <span
                        v-if="fieldDirty('modelName')"
                        data-testid="meta-dirty-dot"
                        data-field="modelName"
                        class="size-1.5 rounded-full bg-accent"
                      />
                    </label>
                    <span class="text-xs text-muted">{{ draft.modelName.length }}/{{ MAX_MODEL_NAME_LENGTH }}</span>
                  </div>
                  <input
                    id="meta-fm-model"
                    ref="modelNameInputEl"
                    v-model="draft.modelName"
                    type="text"
                    :maxlength="MAX_MODEL_NAME_LENGTH"
                    data-testid="meta-input-model-name"
                    :class="[inputClass, 'mt-1.5', fieldDirty('modelName') ? dirtyInputClass : '']"
                    @keydown.enter.prevent.stop
                  />
                  <p
                    v-if="showFieldErrors && errors.modelName"
                    data-testid="meta-error-model-name"
                    class="mt-1 text-xs text-danger"
                  >
                    {{ errors.modelName }}
                  </p>
                </div>

                <div>
                  <label for="meta-fm-ver" :class="labelClass">
                    {{ t('webui.detail.editMetadataVersion', {}, 'Version name') }}
                    <span
                      v-if="fieldDirty('versionName')"
                      data-testid="meta-dirty-dot"
                      data-field="versionName"
                      class="size-1.5 rounded-full bg-accent"
                    />
                  </label>
                  <input
                    id="meta-fm-ver"
                    ref="versionInputEl"
                    v-model="draft.versionName"
                    type="text"
                    maxlength="100"
                    data-testid="meta-input-version"
                    :class="[inputClass, 'mt-1.5', fieldDirty('versionName') ? dirtyInputClass : '']"
                    @keydown.enter.prevent.stop
                  />
                  <p
                    v-if="showFieldErrors && errors.versionName"
                    data-testid="meta-error-version"
                    class="mt-1 text-xs text-danger"
                  >
                    {{ errors.versionName }}
                  </p>
                </div>
              </div>

              <div class="mt-3 grid grid-cols-2 gap-4">
                <div class="relative">
                  <label for="meta-fm-base" :class="labelClass">
                    {{ t('modals.model.metadata.baseModel', {}, 'Base model') }}
                    <span
                      v-if="fieldDirty('baseModel')"
                      data-testid="meta-dirty-dot"
                      data-field="baseModel"
                      class="size-1.5 rounded-full bg-accent"
                    />
                  </label>
                  <div class="relative mt-1.5">
                    <input
                      id="meta-fm-base"
                      v-model="draft.baseModel"
                      type="text"
                      autocomplete="off"
                      :placeholder="t('modals.model.metadata.baseModelSearchPlaceholder', {}, 'Search base model...')"
                      data-testid="meta-input-base-model"
                      :class="[inputClass, 'pr-8', fieldDirty('baseModel') ? dirtyInputClass : '']"
                      @focus="openBaseDropdown"
                      @input="onBaseInput"
                      @blur="closeBaseDropdownLater"
                    />
                    <button
                      type="button"
                      aria-label="Toggle base model list"
                      tabindex="-1"
                      class="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-muted hover:text-ink"
                      @click="baseDropdownOpen ? (baseDropdownOpen = false) : openBaseDropdown()"
                    >
                      <ChevronDown class="size-3.5" aria-hidden="true" />
                    </button>
                    <div
                      v-if="baseDropdownOpen"
                      data-testid="meta-base-model-dropdown"
                      role="listbox"
                      class="absolute left-0 right-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-[10px] border border-line-strong bg-surface-2 p-1 shadow-lg"
                    >
                      <p v-if="inferredBaseModels.length" class="px-2 py-1 text-xs font-medium text-muted">
                        {{ t('modals.model.metadata.baseModelSuggested', {}, 'Suggested') }}
                      </p>
                      <button
                        v-for="name in filteredBaseModels.options"
                        :key="name"
                        type="button"
                        role="option"
                        :aria-selected="draft.baseModel === name"
                        data-testid="meta-base-model-option"
                        :data-value="name"
                        class="flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-left lm-t-base text-ink hover:bg-hover"
                        @mousedown.prevent
                        @click="selectBaseModel(name)"
                      >
                        <span class="truncate">{{ name }}</span>
                        <span
                          v-if="inferredBaseModels.includes(name) && baseFilterText.trim()"
                          class="ml-2 text-[11px] text-accent"
                        >
                          {{ t('modals.model.metadata.baseModelSuggested', {}, 'Suggested') }}
                        </span>
                      </button>
                      <p
                        v-if="!filteredBaseModels.options.length"
                        class="px-2 py-1.5 text-xs text-muted"
                      >
                        {{ t('modals.model.metadata.baseModelNoMatch', {}, 'No matching base models') }}
                      </p>
                    </div>
                  </div>
                </div>

                <div>
                  <label for="meta-fm-file" :class="labelClass">
                    {{ t('modals.model.metadata.fileName', {}, 'File name') }}
                    <span class="font-normal text-muted">
                      ({{ t('webui.detail.metaModal.renamesOnSave', {}, 'renames on Save') }})
                    </span>
                    <span
                      v-if="renamePending"
                      data-testid="meta-dirty-dot"
                      data-field="rename"
                      class="size-1.5 rounded-full bg-accent"
                    />
                  </label>
                  <div
                    class="mt-1.5 flex items-center overflow-hidden rounded-[8px] border border-line-strong bg-ground focus-within:border-accent"
                    :class="renamePending ? 'border-accent-border bg-accent-softer' : ''"
                  >
                    <input
                      id="meta-fm-file"
                      ref="fileStemInputEl"
                      v-model="renameDraft"
                      type="text"
                      data-testid="meta-input-file-stem"
                      class="min-w-0 flex-1 bg-transparent px-3 py-1.5 lm-t-base text-ink outline-none"
                    />
                    <span
                      data-testid="meta-file-ext"
                      class="flex h-[34px] flex-none items-center border-l border-line bg-surface-2 px-2.5 font-mono text-xs text-muted"
                    >
                      {{ fileExt }}
                    </span>
                  </div>
                  <p
                    v-if="fileStemError"
                    data-testid="meta-error-file-stem"
                    class="mt-1 text-xs text-danger"
                  >
                    {{ fileStemError }}
                  </p>
                </div>
              </div>
            </section>

            <!-- 2. TRIGGER WORDS -->
            <section
              id="meta-triggers"
              :ref="(el) => setSectionRef('triggers', el)"
              data-section-ref="triggers"
              data-testid="meta-section-triggers"
              class="mt-4 border-t border-line pt-4"
            >
              <div class="mb-2 flex items-center justify-between gap-3">
                <h3 class="flex items-center gap-2 lm-t-base font-semibold text-ink">
                  {{ t('modals.model.triggerWords.label', {}, 'Trigger Words') }}
                  <span
                    v-if="fieldDirty('triggerWords')"
                    data-testid="meta-dirty-dot"
                    data-field="triggerWords"
                    class="size-1.5 rounded-full bg-accent"
                  />
                </h3>
                <div class="flex items-center gap-3 text-xs font-normal text-muted">
                  <span class="hidden sm:inline">
                    {{ t('webui.detail.metaModal.triggerEditHint', {}, 'Click text to edit · arrows reorder') }}
                  </span>
                  <span data-testid="meta-trigger-count">{{ draft.triggerWords.length }} / {{ MAX_TRIGGER_PHRASES }}</span>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-1.5">
                <div
                  v-for="(word, idx) in draft.triggerWords"
                  :key="`${word}-${idx}`"
                  data-testid="meta-trigger-chip"
                  :data-index="idx"
                  class="group inline-flex h-[26px] max-w-full items-center gap-1 rounded-[6px] border px-2 text-xs"
                  :class="
                    editingTriggerIndex === idx
                      ? 'border-accent-border bg-accent-soft text-ink'
                      : 'border-line-strong bg-surface-2 text-ink'
                  "
                >
                  <span class="select-none text-muted" aria-hidden="true">⠿</span>
                  <input
                    v-if="editingTriggerIndex === idx"
                    v-model="triggerEditDraft"
                    type="text"
                    data-testid="meta-trigger-edit-input"
                    class="min-w-[60px] rounded bg-ground px-1 py-0 text-xs text-ink outline-none"
                    style="width: auto;"
                    :size="Math.max(4, triggerEditDraft.length + 1)"
                    @keydown.enter.prevent.stop="commitTriggerEdit"
                    @blur="commitTriggerEdit"
                  />
                  <template v-else>
                    <button
                      type="button"
                      data-testid="meta-trigger-edit"
                      :data-index="idx"
                      :title="t('modals.model.triggerWords.editWord', {}, 'Edit trigger word')"
                      class="max-w-[220px] truncate text-ink hover:text-accent"
                      @click="startEditTrigger(idx)"
                    >
                      {{ word }}
                    </button>
                    <span class="flex items-center">
                      <button
                        type="button"
                        data-testid="meta-trigger-move-prev"
                        :data-index="idx"
                        :disabled="idx === 0"
                        :aria-label="t('webui.detail.metaModal.moveTriggerLeft', {}, 'Move trigger word left')"
                        class="grid size-4 place-items-center rounded text-muted hover:text-ink disabled:opacity-30"
                        @click="moveTriggerWord(idx, -1)"
                      >
                        <ChevronLeft class="size-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        data-testid="meta-trigger-move-next"
                        :data-index="idx"
                        :disabled="idx === draft.triggerWords.length - 1"
                        :aria-label="t('webui.detail.metaModal.moveTriggerRight', {}, 'Move trigger word right')"
                        class="grid size-4 place-items-center rounded text-muted hover:text-ink disabled:opacity-30"
                        @click="moveTriggerWord(idx, 1)"
                      >
                        <ChevronRight class="size-3" aria-hidden="true" />
                      </button>
                    </span>
                  </template>
                  <button
                    type="button"
                    data-testid="meta-trigger-remove"
                    :data-index="idx"
                    :aria-label="t('webui.detail.triggerRemove', {}, 'Remove trigger word')"
                    class="grid size-4 place-items-center rounded text-muted hover:bg-danger/10 hover:text-danger"
                    @click="removeTriggerWord(idx)"
                  >
                    <X class="size-3" aria-hidden="true" />
                  </button>
                </div>

                <div class="min-w-[170px] flex-1 rounded-[7px] border border-dashed border-line-strong bg-ground px-2.5 py-1 focus-within:border-accent">
                  <input
                    v-model="triggerInput"
                    type="text"
                    data-testid="meta-trigger-input"
                    :aria-label="t('webui.detail.metaModal.addTriggerAria', {}, 'Add trigger word')"
                    :placeholder="t('webui.detail.metaModal.addTriggerPlaceholder', {}, '+ Add trigger word…')"
                    class="w-full bg-transparent text-xs text-ink placeholder:text-muted focus:outline-none"
                    @keydown="onTriggerInputKeydown"
                  />
                </div>
              </div>
              <p v-if="triggerWarning || triggerInputCapWarning" data-testid="meta-trigger-warning" class="mt-1.5 text-xs text-amber">
                {{ triggerWarning || triggerInputCapWarning }}
              </p>

              <div class="mt-2.5">
                <button
                  type="button"
                  data-testid="meta-weights-toggle"
                  :aria-expanded="weightsOpen"
                  class="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-ink"
                  @click="toggleWeights"
                >
                  <ChevronDown
                    class="size-3.5 transition-transform"
                    :class="weightsOpen ? '' : '-rotate-90'"
                    aria-hidden="true"
                  />
                  {{ t('webui.detail.metaModal.suggestedFromWeights', {}, 'Suggested from model weights') }}
                </button>
                <div v-if="weightsOpen" data-testid="meta-weights-panel" class="mt-2">
                  <p v-if="weightsLoading" class="text-xs text-muted">
                    {{ t('modals.model.triggerWords.suggestions.loading', {}, 'Loading suggestions...') }}
                  </p>
                  <p v-else-if="weightsError" class="text-xs text-danger">{{ weightsError }}</p>
                  <template v-else-if="weightSuggestions.length">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <button
                        v-for="item in weightSuggestions"
                        :key="item.word"
                        type="button"
                        data-testid="meta-weight-suggestion"
                        :data-word="item.word"
                        :disabled="draft.triggerWords.length >= MAX_TRIGGER_PHRASES"
                        class="inline-flex h-[24px] items-center rounded-[5px] border border-line-strong bg-surface px-2 text-xs text-accent transition-colors hover:bg-accent-softer disabled:cursor-not-allowed disabled:opacity-40"
                        @click="addSuggestedTrigger(item.word)"
                      >
                        <span class="text-muted mr-0.5">+</span>{{ item.word }}
                        <span
                          v-if="item.classToken"
                          class="ml-1.5 text-[10.5px] text-muted"
                        >
                          · {{ t('modals.model.triggerWords.suggestions.classToken', {}, 'Class Token') }}
                        </span>
                      </button>
                    </div>
                  </template>
                  <p v-else class="text-xs text-muted">
                    {{ t('modals.model.triggerWords.suggestions.noTrainedWords', {}, 'No trained words found in this model.') }}
                  </p>
                </div>
              </div>
            </section>

            <!-- 3. TAGS & NOTES -->
            <section
              id="meta-tags"
              :ref="(el) => setSectionRef('tags', el)"
              data-section-ref="tags"
              data-testid="meta-section-tags"
              class="mt-4 border-t border-line pt-4"
            >
              <div class="grid grid-cols-2 gap-5">
                <div>
                  <h3 class="mb-2 flex items-center gap-1.5 lm-t-base font-semibold text-ink">
                    {{ t('webui.detail.tagsLabel', {}, 'Tags') }}
                    <span
                      v-if="fieldDirty('tags')"
                      data-testid="meta-dirty-dot"
                      data-field="tags"
                      class="size-1.5 rounded-full bg-accent"
                    />
                  </h3>
                  <div
                    class="flex min-h-[66px] flex-wrap items-center gap-1.5 rounded-[8px] border border-line-strong bg-ground p-2 focus-within:border-accent"
                    @click="($event.currentTarget as HTMLElement).querySelector('input')?.focus()"
                  >
                    <span
                      v-for="tag in draft.tags"
                      :key="tag"
                      data-testid="meta-tag-chip"
                      :data-tag="tag"
                      class="inline-flex h-[24px] items-center gap-1 rounded-[5px] bg-accent-soft px-2 text-xs text-ink"
                    >
                      {{ tag }}
                      <button
                        type="button"
                        data-testid="meta-tag-remove"
                        :data-tag="tag"
                        :aria-label="`Remove tag ${tag}`"
                        class="grid size-4 place-items-center rounded-full text-muted hover:text-danger"
                        @click.stop="removeTag(tag)"
                      >
                        <X class="size-3" aria-hidden="true" />
                      </button>
                    </span>
                    <input
                      v-model="tagInput"
                      type="text"
                      data-testid="meta-tag-input"
                      :aria-label="t('webui.detail.tagsLabel', {}, 'Tags')"
                      :placeholder="t('webui.detail.metaModal.addTagPlaceholder', {}, 'Add tag…')"
                      class="h-6 min-w-[70px] flex-1 bg-transparent text-xs text-ink placeholder:text-muted focus:outline-none"
                      @keydown="onTagKeydown"
                    />
                  </div>
                  <div class="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span class="text-muted">{{ t('webui.detail.metaModal.tagSuggestions', {}, 'Suggestions:') }}</span>
                    <button
                      v-for="tag in availableTagSuggestions"
                      :key="tag"
                      type="button"
                      data-testid="meta-tag-suggestion"
                      :data-tag="tag"
                      class="rounded-[4px] px-1 text-accent hover:bg-accent-softer"
                      @click="addSuggestedTag(tag)"
                    >
                      {{ tag }}
                    </button>
                  </div>
                </div>

                <div>
                  <h3 class="mb-2 flex items-center gap-1.5 lm-t-base font-semibold text-ink">
                    {{ t('webui.detail.notesLabel', {}, 'Notes') }}
                    <span
                      v-if="fieldDirty('notes')"
                      data-testid="meta-dirty-dot"
                      data-field="notes"
                      class="size-1.5 rounded-full bg-accent"
                    />
                  </h3>
                  <textarea
                    v-model="draft.notes"
                    rows="3"
                    data-testid="meta-notes-input"
                    :aria-label="t('webui.detail.notesLabel', {}, 'Notes')"
                    :placeholder="t('modals.model.metadata.addNotesPlaceholder', {}, 'Add your notes here...')"
                    :class="[inputClass, 'resize-y leading-relaxed']"
                  />
                </div>
              </div>

              <div class="mt-3">
                <label for="meta-model-description" :class="labelClass">
                  {{ t('modals.model.tabs.description', {}, 'Model Description') }}
                  <span
                    v-if="fieldDirty('modelDescription')"
                    data-testid="meta-dirty-dot"
                    data-field="modelDescription"
                    class="size-1.5 rounded-full bg-accent"
                  />
                </label>
                <textarea
                  id="meta-model-description"
                  v-model="draft.modelDescription"
                  rows="2"
                  data-testid="meta-model-description"
                  :class="[inputClass, 'mt-1.5 resize-y leading-relaxed']"
                />
              </div>
            </section>

            <!-- 4. USAGE TIPS -->
            <section
              id="meta-usage"
              :ref="(el) => setSectionRef('usage', el)"
              data-section-ref="usage"
              data-testid="meta-section-usage"
              class="mt-4 border-t border-line pt-4"
            >
              <div class="mb-2 flex items-center justify-between gap-3">
                <h3 class="flex items-center gap-1.5 lm-t-base font-semibold text-ink">
                  {{ t('modals.model.metadata.usageTips', {}, 'Usage Tips') }}
                  <span
                    v-if="fieldDirty('usage')"
                    data-testid="meta-dirty-dot"
                    data-field="usage"
                    class="size-1.5 rounded-full bg-accent"
                  />
                </h3>
                <span class="text-xs font-normal text-muted">
                  {{ t('webui.detail.metaModal.usagePresetsHint', {}, 'Preset parameters · existing custom entries stay') }}
                </span>
              </div>

              <div class="flex items-center gap-2">
                <select
                  v-model="presetKey"
                  data-testid="meta-usage-key"
                  :aria-label="t('modals.model.metadata.usageTips', {}, 'Usage Tips')"
                  class="h-8 w-[155px] flex-none rounded-[8px] border border-line-strong bg-ground px-2 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option v-for="opt in presetOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
                <input
                  v-model="presetValue"
                  type="text"
                  data-testid="meta-usage-value"
                  :placeholder="presetKey === 'strength_range' ? '0.6–1.0' : t('modals.model.usageTips.valuePlaceholder', {}, 'Value')"
                  :aria-label="t('modals.model.usageTips.valuePlaceholder', {}, 'Value')"
                  class="h-8 min-w-0 flex-1 rounded-[8px] border border-line-strong bg-ground px-2.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  @keydown.enter.prevent.stop="applyUsagePreset"
                />
                <button
                  type="button"
                  data-testid="meta-usage-add"
                  class="h-8 flex-none rounded-[8px] border border-line-strong bg-surface-2 px-3 text-xs font-medium text-ink-soft hover:bg-hover hover:text-ink"
                  @click="applyUsagePreset"
                >
                  {{ t('modals.model.usageTips.add', {}, 'Add') }}
                </button>
              </div>
              <p v-if="presetError" data-testid="meta-usage-preset-error" class="mt-1.5 text-xs text-danger">
                {{ presetError }}
              </p>

              <div v-if="usageChips.length" class="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span
                  v-for="chip in usageChips"
                  :key="chip.key"
                  data-testid="meta-usage-chip"
                  :data-tip-key="chip.key"
                  class="inline-flex h-[26px] items-center gap-1.5 rounded-[6px] border border-accent-border bg-accent-soft px-2 text-xs text-ink"
                >
                  <span>{{ chip.label }}</span>
                  <button
                    type="button"
                    data-testid="meta-usage-chip-remove"
                    :data-tip-key="chip.key"
                    :aria-label="`${t('common.actions.remove', {}, 'Remove')} ${chip.key}`"
                    class="grid size-4 place-items-center rounded text-muted hover:text-danger"
                    @click="removeUsageTipKey(chip.key)"
                  >
                    <X class="size-3" aria-hidden="true" />
                  </button>
                </span>
              </div>
              <p v-else class="mt-2 text-xs text-muted">
                {{ t('webui.detail.noUsageTips', {}, 'No usage tips saved') }}
              </p>
            </section>

            <!-- 5. CREATOR, LINKS & PROTECTION -->
            <section
              id="meta-links"
              :ref="(el) => setSectionRef('links', el)"
              data-section-ref="links"
              data-testid="meta-section-links"
              class="mt-4 border-t border-line pt-4"
            >
              <div class="grid grid-cols-[1fr_1.25fr] gap-5">
                <div>
                  <h3 class="mb-2 flex items-center gap-1.5 lm-t-base font-semibold text-ink">
                    {{ t('modals.model.metadata.creator', {}, 'Creator') }}
                    <span
                      v-if="fieldDirty('creator')"
                      data-testid="meta-dirty-dot"
                      data-field="creator"
                      class="size-1.5 rounded-full bg-accent"
                    />
                  </h3>

                  <div
                    v-if="draft.creator && !creatorEditing"
                    data-testid="meta-creator-display"
                    class="flex h-9 items-center gap-2 rounded-[8px] border border-line-strong bg-ground px-2.5"
                  >
                    <span class="relative grid size-6 flex-none place-items-center overflow-hidden rounded-full bg-accent-soft text-xs font-semibold text-accent">
                      <img
                        v-if="draft.creatorImage && !creatorAvatarFailed"
                        :src="draft.creatorImage"
                        alt=""
                        data-testid="meta-creator-avatar"
                        class="size-full object-cover"
                        @error="creatorAvatarFailed = true"
                      />
                      <span v-else>{{ cleanCreatorName(draft.creator).slice(0, 1).toUpperCase() }}</span>
                    </span>
                    <button
                      type="button"
                      class="min-w-0 flex-1 truncate text-left text-xs font-medium text-ink hover:text-accent"
                      @click="startCreatorEdit"
                    >
                      {{ draft.creator }}
                    </button>
                    <span
                      v-if="creatorIsManual"
                      data-testid="meta-creator-manual"
                      :title="t('modals.model.metadata.creatorManualHint', {}, 'Added manually. Metadata refresh will not overwrite it.')"
                      class="flex-none rounded bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-medium text-accent"
                    >
                      {{ t('modals.model.metadata.creatorManual', {}, 'Manual') }}
                    </span>
                    <button
                      type="button"
                      data-testid="meta-creator-remove"
                      :aria-label="t('modals.model.metadata.creatorRemove', {}, 'Remove creator')"
                      class="grid size-5 flex-none place-items-center rounded text-muted hover:text-danger"
                      @click="removeCreator"
                    >
                      <X class="size-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div v-else class="relative">
                    <input
                      ref="creatorInputEl"
                      v-model="creatorInput"
                      type="text"
                      autocomplete="off"
                      data-testid="meta-creator-input"
                      :placeholder="t('modals.model.metadata.creatorSearchPlaceholder', {}, 'Search creators or type a new name...')"
                      :aria-label="t('modals.model.metadata.creator', {}, 'Creator')"
                      :class="[inputClass, 'h-9 py-0', creatorErrorMessage ? 'border-danger' : '']"
                      @focus="onCreatorFocus"
                      @input="onCreatorInput"
                      @blur="onCreatorBlur"
                      @keydown.enter.prevent.stop="useCustomCreator"
                    />
                    <div
                      v-if="creatorDropdownOpen"
                      data-testid="meta-creator-dropdown"
                      class="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-[10px] border border-line-strong bg-surface-2 p-1 shadow-lg"
                    >
                      <p v-if="creatorLoading" data-testid="meta-creator-loading" class="px-2 py-2 text-xs text-muted">
                        {{ t('modals.model.metadata.creatorLoading', {}, 'Loading creators...') }}
                      </p>
                      <p v-if="creatorLoadFailed" class="px-2 py-1.5 text-xs text-amber">
                        {{ t('modals.model.metadata.creatorLoadFailed', {}, 'Could not load creators. You can still type a new name.') }}
                      </p>
                      <button
                        v-for="item in creatorResults"
                        :key="item.username"
                        type="button"
                        data-testid="meta-creator-option"
                        :data-username="item.username"
                        class="flex h-9 w-full items-center gap-2 rounded-[7px] px-2 text-left text-xs text-ink hover:bg-hover"
                        @mousedown.prevent
                        @click="selectLibraryCreator(item)"
                      >
                        <span class="grid size-6 flex-none place-items-center overflow-hidden rounded-full bg-accent-soft text-[11px] font-semibold text-accent">
                          <img v-if="item.image" :src="item.image" alt="" class="size-full object-cover" />
                          <span v-else>{{ item.username.slice(0, 1).toUpperCase() }}</span>
                        </span>
                        <span class="min-w-0 flex-1 truncate font-medium">{{ item.username }}</span>
                        <span class="flex-none text-muted">
                          {{
                            item.model_count === 1
                              ? t('modals.model.metadata.creatorModelCountOne', { count: 1 }, '{count} model')
                              : t('modals.model.metadata.creatorModelCount', { count: item.model_count }, '{count} models')
                          }}
                        </span>
                        <Check
                          v-if="cleanCreatorName(draft.creator).toLowerCase() === item.username.toLowerCase()"
                          class="size-3.5 flex-none text-accent"
                          aria-hidden="true"
                        />
                      </button>
                      <button
                        v-if="cleanCreatorName(creatorInput)"
                        type="button"
                        data-testid="meta-creator-use-custom"
                        class="mt-0.5 flex h-8 w-full items-center border-t border-line px-2 text-left text-xs text-accent hover:bg-hover"
                        @mousedown.prevent
                        @click="useCustomCreator"
                      >
                        {{
                          t('modals.model.metadata.creatorCreate', { name: cleanCreatorName(creatorInput) }, 'Create “{name}”')
                        }}
                      </button>
                    </div>
                  </div>
                  <p v-if="creatorErrorMessage" data-testid="meta-error-creator" class="mt-1 text-xs text-danger">
                    {{ creatorErrorMessage }}
                  </p>
                </div>

                <div>
                  <h3 class="mb-2 lm-t-base font-semibold text-ink">
                    {{ t('webui.detail.metaModal.linksLabel', {}, 'Links') }}
                  </h3>
                  <div class="space-y-2 text-xs">
                    <div class="flex items-center gap-2">
                      <span class="w-14 flex-none font-medium text-ink-soft">CivitAI</span>
                      <span data-testid="meta-civitai-url" :title="civitaiUrl || undefined" class="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-soft">
                        {{ civitaiUrl || '—' }}
                      </span>
                      <a
                        v-if="civitaiUrl"
                        :href="civitaiUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="meta-open-civitai"
                        class="flex-none font-medium text-accent hover:underline"
                      >
                        {{ t('webui.detail.metaModal.openExternal', {}, 'Open ↗') }}
                      </a>
                      <button
                        type="button"
                        data-testid="meta-open-relink"
                        :aria-expanded="linkPanel === 'civitai'"
                        class="flex-none rounded-[6px] border border-line-strong bg-surface px-2 py-1 text-xs font-medium text-ink-soft hover:bg-hover hover:text-ink"
                        @click="toggleLinkPanel('civitai')"
                      >
                        {{ t('webui.detail.metaModal.relinkShort', {}, 'Relink') }}
                      </button>
                    </div>

                    <div class="flex items-center gap-2">
                      <span class="w-14 flex-none font-medium text-ink-soft">
                        {{ t('webui.detail.metaModal.sourceShort', {}, 'Source') }}
                      </span>
                      <span data-testid="meta-source-url" :title="sourceUrl || undefined" class="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-soft">
                        {{ sourceUrl || '—' }}
                      </span>
                      <a
                        v-if="sourceUrl"
                        :href="sourceUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="meta-open-source-url"
                        class="flex-none font-medium text-accent hover:underline"
                      >
                        {{ t('webui.detail.metaModal.openExternal', {}, 'Open ↗') }}
                      </a>
                      <button
                        type="button"
                        data-testid="meta-open-link-source"
                        :aria-expanded="linkPanel === 'source'"
                        class="flex-none rounded-[6px] border border-line-strong bg-surface px-2 py-1 text-xs font-medium text-ink-soft hover:bg-hover hover:text-ink"
                        @click="toggleLinkPanel('source')"
                      >
                        {{ t('webui.detail.linkEditAction', {}, 'Link / Edit…') }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Inline collapsible Relink / Edit source URL panel -->
              <div
                v-if="linkPanel !== 'none'"
                data-testid="meta-link-inline-panel"
                :data-mode="linkPanel"
                class="mt-3 rounded-[10px] border border-line-strong bg-surface p-3"
              >
                <template v-if="linkPanel === 'civitai'">
                  <p class="text-xs font-semibold text-amber">
                    {{ t('modals.relinkCivitai.warning', {}, 'Warning:') }}
                    {{ t('modals.relinkCivitai.warningText', {}, 'This is a potentially destructive operation. Re-linking will:') }}
                  </p>
                  <ul class="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted">
                    <li>{{ t('modals.relinkCivitai.warningList.overrideMetadata', {}, 'Override existing metadata') }}</li>
                    <li>{{ t('modals.relinkCivitai.warningList.modifyHash', {}, 'Potentially modify the model hash') }}</li>
                  </ul>
                </template>
                <template v-else>
                  <p class="text-xs text-muted">
                    {{ t('modals.linkModelSource.infoText', {}, 'Paste the model page URL to associate this model with its source.') }}
                  </p>
                  <p class="mt-1 text-xs text-ink-soft">
                    {{ t('webui.detail.metaModal.supportedPlatforms', {}, 'Supported:') }} {{ linkPlatformHint }}
                  </p>
                </template>

                <label for="meta-link-url" class="mt-2.5 block text-xs font-medium text-ink-soft">
                  {{
                    linkPanel === 'civitai'
                      ? t('modals.relinkCivitai.urlLabel', {}, 'CivitAI Model URL:')
                      : t('modals.linkModelSource.urlLabel', {}, 'Model Page URL:')
                  }}
                </label>
                <input
                  id="meta-link-url"
                  v-model="linkUrlDraft"
                  type="text"
                  data-testid="meta-link-url-input"
                  :placeholder="
                    linkPanel === 'civitai'
                      ? t('modals.relinkCivitai.urlPlaceholder', {}, 'https://civitai.com/models/12345?modelVersionId=67890')
                      : t('modals.linkModelSource.urlPlaceholder', {}, 'https://huggingface.co/user/repo')
                  "
                  :class="[inputClass, 'mt-1.5 h-8 py-0 font-mono text-xs']"
                  @keydown.enter.prevent.stop="applyInlineLink"
                />
                <p class="mt-1.5 text-xs text-muted">
                  {{
                    t(
                      'webui.detail.metaModal.linkImmediateNote',
                      {},
                      'Applies immediately on Apply and refreshes unchanged fields only; your form edits here stay untouched.',
                    )
                  }}
                </p>
                <p v-if="linkError" data-testid="meta-link-error" role="alert" class="mt-1.5 text-xs text-danger">
                  {{ linkError }}
                </p>
                <div class="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    data-testid="meta-link-cancel"
                    :disabled="linkBusy"
                    class="h-8 rounded-[8px] border border-line-strong px-3 text-xs font-medium text-ink-soft hover:bg-hover disabled:opacity-40"
                    @click="linkPanel = 'none'; linkError = ''"
                  >
                    {{ t('common.actions.cancel', {}, 'Cancel') }}
                  </button>
                  <button
                    type="button"
                    data-testid="meta-link-apply"
                    :disabled="linkBusy || busy || !linkUrlDraft.trim()"
                    class="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-40"
                    @click="applyInlineLink"
                  >
                    <LoaderCircle v-if="linkBusy" class="size-3.5 animate-spin" aria-hidden="true" />
                    {{ linkBusy ? t('webui.detail.linkWorking', {}, 'Working…') : t('common.actions.save', {}, 'Save') }}
                  </button>
                </div>
              </div>
            </section>

            <!-- 6. PRECISION & RATING -->
            <section
              id="meta-advanced"
              :ref="(el) => setSectionRef('advanced', el)"
              data-section-ref="advanced"
              data-testid="meta-section-advanced"
              class="mt-4 border-t border-line pt-4 pb-1"
            >
              <div class="grid grid-cols-[230px_1fr] items-start gap-5">
                <div>
                  <label for="meta-quant-select" :class="labelClass">
                    {{ t('webui.detail.quantLabel', {}, 'Quantization') }}
                    <span
                      v-if="fieldDirty('quant')"
                      data-testid="meta-dirty-dot"
                      data-field="quant"
                      class="size-1.5 rounded-full bg-accent"
                    />
                  </label>
                  <select
                    id="meta-quant-select"
                    v-model="draft.quant"
                    data-testid="meta-quant-select"
                    class="mt-1.5 h-[34px] w-full rounded-[8px] border border-line-strong bg-ground px-2 lm-t-base text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="">{{ t('modals.model.metadata.precisionAuto', {}, 'Auto') }}</option>
                    <option v-for="q in quantSelectOptions" :key="q" :value="q">{{ q }}</option>
                  </select>
                  <input
                    v-model="draft.quant"
                    type="text"
                    data-testid="meta-quant-input"
                    :placeholder="t('webui.detail.metaModal.customQuantPlaceholder', {}, 'Custom precision…')"
                    class="mt-1.5 h-8 w-full rounded-[8px] border border-line bg-ground px-2 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                  <div v-if="draft.quant" class="mt-1.5 space-y-1">
                    <p data-testid="meta-quant-manual-hint" class="text-[11.5px] leading-snug text-amber">
                      {{ t('modals.model.metadata.precisionManualHint', {}, 'Manually set — relinks and rescans will not change it') }}
                    </p>
                    <button
                      type="button"
                      data-testid="meta-quant-reset"
                      class="text-xs font-medium text-accent hover:underline"
                      @click="draft.quant = ''"
                    >
                      {{ t('webui.detail.metaModal.resetToAuto', {}, 'Reset to Auto') }}
                    </button>
                  </div>
                </div>

                <div>
                  <div class="mb-1.5 flex items-center gap-1.5">
                    <span :class="labelClass">
                      {{ t('webui.detail.contentRating', {}, 'Content rating') }}
                    </span>
                    <span
                      v-if="fieldDirty('rating')"
                      data-testid="meta-dirty-dot"
                      data-field="rating"
                      class="size-1.5 rounded-full bg-accent"
                    />
                  </div>
                  <div class="grid grid-cols-6 gap-1.5">
                    <button
                      v-for="opt in ratingOptions"
                      :key="opt.value"
                      type="button"
                      data-testid="meta-rating-option"
                      :data-level="opt.value"
                      :aria-pressed="Number(draft.rating) === opt.value"
                      class="h-[34px] rounded-[7px] border text-xs font-medium transition-colors"
                      :class="
                        Number(draft.rating) === opt.value
                          ? 'border-accent bg-accent-soft font-semibold text-accent'
                          : 'border-line-strong bg-surface text-ink-soft hover:bg-hover hover:text-ink'
                      "
                      @click="draft.rating = opt.value"
                    >
                      {{ opt.label }}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>

        <!-- Sticky footer with always-visible error banners above action row -->
        <footer class="flex-none border-t border-line bg-surface px-6 py-3">
          <div
            v-if="serverError"
            data-testid="meta-modal-server-error"
            role="alert"
            class="mb-2.5 flex items-center justify-between gap-3 rounded-[9px] border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            <span class="min-w-0 flex-1 leading-snug">{{ serverError }}</span>
            <button
              type="button"
              data-testid="meta-modal-retry-save"
              :disabled="busy"
              class="h-7 flex-none rounded-[7px] border border-danger/35 px-2.5 text-xs font-medium text-danger hover:bg-danger/10 disabled:opacity-40"
              @click="onSave"
            >
              {{ t('webui.detail.metaModal.retrySave', {}, 'Retry save') }}
            </button>
          </div>
          <div
            v-else-if="showFooterValidation"
            data-testid="meta-modal-validation-summary"
            role="alert"
            class="mb-2.5 rounded-[9px] border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {{ footerValidationMessages.join(' · ') }}
          </div>

          <div class="flex items-center justify-between gap-4">
            <div class="flex min-w-0 items-center gap-3 text-xs text-muted">
              <label class="flex cursor-pointer items-center gap-2 text-ink-soft">
                <button
                  type="button"
                  role="switch"
                  data-testid="meta-skip-refresh-toggle"
                  :aria-checked="Boolean(draft.skipMetadataRefresh)"
                  :title="t('webui.detail.metaModal.skipRefreshHint', {}, 'Protect manual edits from being overwritten by metadata refresh')"
                  class="relative inline-flex h-4 w-7 flex-none items-center rounded-full transition-colors"
                  :class="draft.skipMetadataRefresh ? 'bg-accent' : 'bg-line-strong'"
                  @click="draft.skipMetadataRefresh = !draft.skipMetadataRefresh"
                >
                  <span
                    class="size-3 rounded-full bg-sheet transition-transform"
                    :class="draft.skipMetadataRefresh ? 'translate-x-3.5' : 'translate-x-0.5'"
                  />
                </button>
                <span>{{ t('webui.detail.metaModal.skipMetadataRefresh', {}, 'Skip metadata refresh') }}</span>
              </label>
              <span aria-hidden="true" class="text-muted">·</span>
              <span data-testid="meta-dirty-count" class="truncate">
                {{
                  diff.dirtyCount > 0
                    ? t('webui.detail.metaModal.fieldsChanged', { count: diff.dirtyCount }, '{count} fields changed')
                    : renamePending || hasUncommittedText
                      ? t('webui.detail.metaModal.pendingChanges', {}, 'Pending changes')
                      : t('webui.detail.metaModal.noChanges', {}, 'No changes')
                }}
              </span>
            </div>

            <div class="flex flex-none items-center gap-2.5">
              <span class="hidden font-mono text-[11px] text-muted sm:inline">Ctrl ↵</span>
              <button
                type="button"
                data-testid="meta-modal-cancel"
                :disabled="busy"
                class="h-9 rounded-[9px] border border-line-strong bg-transparent px-3.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"
                @click="requestClose"
              >
                {{ t('common.actions.cancel', {}, 'Cancel') }}
              </button>
              <button
                type="button"
                data-testid="meta-modal-save"
                :disabled="!canSave"
                class="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                @click="onSave"
              >
                <LoaderCircle v-if="busy" class="size-3.5 animate-spin" aria-hidden="true" />
                {{
                  busy
                    ? t('webui.detail.savingLabel', {}, 'Saving…')
                    : t('modals.bulkAddTags.saveChanges', {}, 'Save changes')
                }}
              </button>
            </div>
          </div>
        </footer>

        <!-- Dirty-close confirmation overlay inside modal -->
        <div
          v-if="confirmDiscard"
          data-testid="meta-discard-backdrop"
          class="absolute inset-0 z-50 flex items-center justify-center p-4"
          style="background: var(--lm-overlay);"
          @click.self="keepEditing"
        >
          <div
            ref="confirmDialogEl"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="meta-discard-title"
            data-testid="meta-discard-confirm"
            class="w-full max-w-[420px] rounded-[14px] border border-line-strong bg-sheet p-5 text-ink shadow-2xl"
          >
            <h3 id="meta-discard-title" class="lm-t-base text-[16px] font-semibold text-ink">
              {{
                t('webui.detail.metaModal.discardTitle', { count: discardCount }, 'Discard {count} unsaved changes?')
              }}
            </h3>
            <p class="mt-2 text-xs leading-relaxed text-muted">
              {{
                t(
                  'webui.detail.metaModal.discardBody',
                  {},
                  'Your edits since opening this editor will be lost.',
                )
              }}
            </p>
            <div class="mt-4 flex items-center justify-end gap-2">
              <button
                ref="keepEditingButtonEl"
                type="button"
                data-testid="meta-discard-cancel"
                class="h-[34px] rounded-[8px] border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink-soft hover:bg-hover hover:text-ink"
                @click="keepEditing"
              >
                {{ t('webui.detail.metaModal.keepEditing', {}, 'Keep editing') }}
              </button>
              <button
                type="button"
                data-testid="meta-discard-confirm-btn"
                class="h-[34px] rounded-[9px] bg-danger-solid px-3.5 text-xs font-semibold text-danger-solid-ink hover:opacity-90"
                @click="confirmDiscardChanges"
              >
                {{ t('webui.detail.metaModal.discardChanges', {}, 'Discard changes') }}
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>
