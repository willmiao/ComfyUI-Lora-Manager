<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Eye,
  EyeOff,
  Layers,
  LoaderCircle,
  Maximize2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Star,
  Trash2,
  Undo2,
  Workflow,
  X,
} from '@lucide/vue'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import NodeSelectorPopover from '@/features/library/components/NodeSelectorPopover.vue'
import ShowcaseLightbox from '@/features/detail/components/ShowcaseLightbox.vue'
import BackToTopButton from '@/components/BackToTopButton.vue'
import BaseModelCombobox from '@/features/detail/components/BaseModelCombobox.vue'
import { openModelFileLocation, saveAppSettings } from '@/api/lora'
import { createModelApi } from '@/api/modelApi'
import { stripLoraTags } from '@/api/workflow'
import { blurAmount, NSFW_LEVELS, nsfwBadgeLabel, shouldBlurPreview } from '@/lib/nsfw'
import { copyText as writeClipboard } from '@/lib/clipboard'
import { buildCivitaiUrl, civitaiHostFromSettings } from '@/lib/civitaiUrl'
import { isVideoPreviewUrl, videoFirstFrameUrl } from '@/lib/media'
import { normalizeBaseModelValue } from '@/lib/baseModel'
import { runtime } from '@/runtime/adapter'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { useTaskStore } from '@/stores/tasks'
import {
  dismissInlineVersionDownload,
  inlineVersionDownloads,
  startInlineVersionDownload,
  type InlineVersionDownloadState,
} from '@/features/download/inlineVersionDownloads'
import { batchSummaryState } from '@/features/download/downloadUiState'
import {
  fetchCheckpointReconnectSuggestions,
  fetchLoraReconnectSuggestions,
  fetchRecipeDetail,
  markCheckpointHashInvalid,
  markLoraHashInvalid,
  reconnectCheckpointEntry,
  reconnectLoraEntry,
  recordRecipeOpen,
  restoreCheckpointEntry,
  restoreLoraEntry,
  updateRecipe,
} from '../recipeApi'
import {
  checkpointDisplayName,
  formatStrength,
  isRecipeResourceDownloadable,
  loraDisplayName,
  loraStrength,
  loraVersionId,
  recipeLoraStats,
  recipeParameterItems,
} from '../recipeFormat'
import {
  isUnresolvableDownloadError,
  isUnresolvableHashLookupError,
  normalizeReconnectTargetName,
  resolveResourceDownloadTarget,
} from '../recipeDownloads'
import { useRecipeActions } from '../useRecipeActions'
import type { RecipeCheckpointEntry, RecipeDetail, RecipeLoraEntry, ReconnectSuggestion } from '../recipeTypes'
import AppConfirmDialog from '@/components/AppConfirmDialog.vue'
import DiscardChangesDialog from '@/components/DiscardChangesDialog.vue'
import RecipeInlineDownloadStatus from './RecipeInlineDownloadStatus.vue'
import RecipeBatchDownloadBanner from './RecipeBatchDownloadBanner.vue'
import { isRecipeMissingBatchActiveFor } from '../recipeBatchDownloadState'
import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import ModelPreviewFallback from '@/components/ModelPreviewFallback.vue'

type EditorField = 'title' | 'tags' | 'base' | 'prompt' | 'negative'

const props = withDefaults(
  defineProps<{
    recipeId: string
    hasPrev?: boolean
    hasNext?: boolean
  }>(),
  {
    hasPrev: false,
    hasNext: false,
  },
)

const emit = defineEmits<{
  close: []
  deleted: [ids: string[]]
  prev: []
  next: []
}>()

const toast = useToastStore()
const ui = useUiStore()
const queryClient = useQueryClient()
const actions = useRecipeActions()

const sheetEl = ref<HTMLElement | null>(null)
const inspectorEl = ref<HTMLElement | null>(null)
const promptBodyEl = ref<HTMLElement | null>(null)
const negativeBodyEl = ref<HTMLElement | null>(null)

const detailQuery = useQuery({
  queryKey: computed(() => ['recipes', 'detail', props.recipeId]),
  queryFn: ({ signal }) => fetchRecipeDetail(props.recipeId, signal),
  staleTime: 5_000,
})

const recipe = ref<RecipeDetail | null>(null)
const failedLoraPreviews = reactive(new Set<string>())

function markLoraPreviewFailed(url: string | undefined): void {
  if (url) failedLoraPreviews.add(url)
}

watch(
  () => detailQuery.data.value,
  (data) => {
    if (data) recipe.value = { ...data, loras: data.loras || [] }
  },
  { immediate: true },
)

watch(
  () => props.recipeId,
  (id) => {
    recipe.value = null
    failedLoraPreviews.clear()
    localModelDetail.value = null
    closeEditor()
    closeReconnect()
    cancelDiscard()
    promptExpanded.value = false
    negativeExpanded.value = false
    void recordRecipeOpen(id).catch(() => {})
    detailQuery.refetch()
  },
)

let previousBodyOverflow = ''
let previousHtmlScrollbarGutter = ''

function lockBodyScroll(): void {
  previousBodyOverflow = document.body.style.overflow
  previousHtmlScrollbarGutter = document.documentElement.style.scrollbarGutter
  document.body.style.overflow = 'hidden'
  document.documentElement.style.scrollbarGutter = 'stable'
}

function unlockBodyScroll(): void {
  if (document.body.style.overflow === 'hidden') {
    document.body.style.overflow = previousBodyOverflow
    document.documentElement.style.scrollbarGutter = previousHtmlScrollbarGutter
  }
}

ui.detailOverlayOpen = true
onMounted(() => {
  ui.detailOverlayOpen = true
  lockBodyScroll()
  void recordRecipeOpen(props.recipeId).catch(() => {})
})
onBeforeUnmount(() => {
  ui.detailOverlayOpen = false
  unlockBodyScroll()
  if (suggestionTimer) clearTimeout(suggestionTimer)
  if (idCopyTimer) clearTimeout(idCopyTimer)
})

function refreshAll(): void {
  void queryClient.invalidateQueries({ queryKey: ['recipes'] })
}

const stats = computed(() =>
  recipe.value
    ? recipeLoraStats(recipe.value)
    : { total: 0, ready: 0, missing: 0, deleted: 0, nonExcluded: 0, downloadableMissingCount: 0 },
)
const resourceCount = computed(() => (recipe.value?.checkpoint ? 1 : 0) + (recipe.value?.loras?.length || 0))
const paramsItems = computed(() => recipeParameterItems(recipe.value?.gen_params))
const isVideo = computed(() => /\.(mp4|webm)$/i.test(recipe.value?.file_path || ''))
const blurActive = ref(false)
const blurRevealed = ref(false)

watch(
  () => [props.recipeId, recipe.value?.preview_nsfw_level, ui.settings.blur_mature_content, ui.settings.mature_blur_level],
  () => {
    blurActive.value = shouldBlurPreview(recipe.value?.preview_nsfw_level, ui.settings)
    blurRevealed.value = false
  },
  { immediate: true },
)

const effectiveBlur = computed(() => blurActive.value && !blurRevealed.value)
const blurStyle = computed(() => (effectiveBlur.value ? { '--lm-blur-px': `${blurAmount(ui.settings)}px` } : undefined))
const imageUrl = computed(() =>
  recipe.value?.file_url ? runtime.mediaUrl(recipe.value.file_url) : runtime.assetUrl('images/no-preview.png'),
)
const previewImageFailed = ref(false)
watch(
  [() => props.recipeId, () => recipe.value?.file_url],
  () => {
    previewImageFailed.value = false
  },
)
const hasPreviewImage = computed(() => {
  if (previewImageFailed.value) return false
  const raw = String(recipe.value?.file_url || '').trim()
  return Boolean(raw) && !raw.toLowerCase().includes('no-preview.png')
})

const stageFit = ref<'contain' | 'cover'>('contain')
const stageFitLabel = computed(() => (stageFit.value === 'contain' ? t('webui.detail.fillShort', {}) : t('webui.detail.fitShort', {})))
const stageFitTitle = computed(() => (stageFit.value === 'contain' ? t('webui.detail.fillFrame', {}) : t('webui.detail.fitToFrame', {})))

function toggleStageFit(): void {
  stageFit.value = stageFit.value === 'contain' ? 'cover' : 'contain'
}

const stageBackdropSrc = computed(() =>
  !effectiveBlur.value && !isVideo.value && hasPreviewImage.value ? imageUrl.value : '',
)
const stageNsfwLabel = computed(() => nsfwBadgeLabel(recipe.value?.preview_nsfw_level))

function onStageClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (target?.closest('button, video')) return
  if (effectiveBlur.value) {
    blurRevealed.value = true
    return
  }
  if (hasPreviewImage.value) lightboxOpen.value = true
}

const sourceIsUrl = computed(() => Boolean(recipe.value?.source_path && /^https?:\/\//i.test(recipe.value.source_path)))
const sourceHostLabel = computed(() => {
  const raw = recipe.value?.source_path || ''
  try {
    return new URL(raw).hostname.replace(/^www\./, '')
  } catch {
    return raw.replace(/^https?:\/\//i, '')
  }
})

const folderLocationLabel = computed(() => {
  const raw = String(recipe.value?.file_path || '').replace(/\\/g, '/')
  if (!raw) return ''
  return raw.includes('/') ? raw.slice(0, raw.lastIndexOf('/') + 1) : ''
})

/* Content rating menu */
const ratingMenuOptions = computed(() => [
  { value: NSFW_LEVELS.PG, label: t('modals.contentRating.levels.pg', {}) },
  { value: NSFW_LEVELS.PG13, label: t('modals.contentRating.levels.pg13', {}) },
  { value: NSFW_LEVELS.R, label: t('modals.contentRating.levels.r', {}) },
  { value: NSFW_LEVELS.X, label: t('modals.contentRating.levels.x', {}) },
  { value: NSFW_LEVELS.XXX, label: t('modals.contentRating.levels.xxx', {}) },
])

const ratingSelectValue = computed(() => {
  const level = Number(recipe.value?.preview_nsfw_level || 1)
  if (level >= NSFW_LEVELS.XXX) return String(NSFW_LEVELS.XXX)
  if (level >= NSFW_LEVELS.X) return String(NSFW_LEVELS.X)
  if (level >= NSFW_LEVELS.R) return String(NSFW_LEVELS.R)
  if (level >= NSFW_LEVELS.PG13) return String(NSFW_LEVELS.PG13)
  return String(NSFW_LEVELS.PG)
})

const ratingShortLabel = computed(() => {
  const opt = ratingMenuOptions.value.find((item) => String(item.value) === ratingSelectValue.value)
  return opt ? opt.label : t('modals.contentRating.levels.pg', {})
})

const ratingMenuOpen = ref(false)
const sendMenuOpen = ref(false)
const copyMenuOpen = ref(false)

async function onRatingSelect(value: unknown): Promise<void> {
  if (typeof value !== 'string' && typeof value !== 'number') return
  const level = Number(value)
  if (!recipe.value || !Number.isFinite(level) || String(level) === ratingSelectValue.value) return
  const prev = recipe.value.preview_nsfw_level
  recipe.value = { ...recipe.value, preview_nsfw_level: level }
  try {
    await updateRecipe(props.recipeId, { preview_nsfw_level: level })
    refreshAll()
  } catch (error) {
    if (recipe.value) recipe.value = { ...recipe.value, preview_nsfw_level: prev }
    toast.error((error as Error)?.message || '')
  }
}

async function onLoadWorkflow(): Promise<void> {
  await actions.loadWorkflowToComfy(props.recipeId)
}

/* Inline editors */
const editingField = ref<EditorField | ''>('')
const inlineError = ref('')
const saveBusy = ref(false)
const titleDraft = ref('')
const baseDraft = ref('')
const baseComboRef = ref<InstanceType<typeof BaseModelCombobox> | null>(null)
const recipeBaseInferenceText = computed(() => `${recipe.value?.file_path || ''} ${recipe.value?.title || ''}`)
const recipeBaseModel = computed(() => normalizeBaseModelValue(recipe.value?.base_model))
const tagDrafts = ref<string[]>([])
const tagInputDraft = ref('')
const promptDraft = ref('')
const negativeDraft = ref('')

const origTags = computed(() => recipe.value?.tags || [])
const origPrompt = computed(() => String(recipe.value?.gen_params?.prompt ?? ''))
const origNegative = computed(() => String(recipe.value?.gen_params?.negative_prompt ?? ''))

const tagLiveError = computed(() => {
  const raw = tagInputDraft.value.trim()
  if (!raw) return ''
  const incoming = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
  const seen = new Set(tagDrafts.value.map((tag) => tag.toLowerCase()))
  for (const tag of incoming) {
    if (tag.length > 30) return t('modelTags.validation.maxLength', {})
    if (seen.has(tag)) return t('modelTags.validation.duplicate', {})
    seen.add(tag)
  }
  if (tagDrafts.value.length + incoming.length > 30) return t('modelTags.validation.maxCount', {})
  return ''
})

const tagValidationError = computed(() => tagLiveError.value || inlineError.value)

const inlineDirty = computed(() => {
  switch (editingField.value) {
    case 'title':
      return titleDraft.value !== (recipe.value?.title || '')
    case 'tags':
      return JSON.stringify(tagDrafts.value) !== JSON.stringify(origTags.value) || Boolean(tagInputDraft.value.trim())
    case 'base':
      return baseDraft.value.trim() !== recipeBaseModel.value
    case 'prompt':
      return promptDraft.value !== origPrompt.value
    case 'negative':
      return negativeDraft.value !== origNegative.value
    default:
      return false
  }
})

const saveDisabled = computed(() => {
  if (saveBusy.value || tagLiveError.value) return true
  if (editingField.value === 'title' && !titleDraft.value.trim()) return true
  return false
})

function closeEditor(): void {
  editingField.value = ''
  inlineError.value = ''
  tagInputDraft.value = ''
}

function focusEditorInput(): void {
  void nextTick(() => {
    const root = sheetEl.value || document
    const el = root.querySelector<HTMLElement>('[data-testid="recipe-inline-editor-input"]')
    el?.focus()
    if (editingField.value === 'base') baseComboRef.value?.openListbox()
  })
}

function startEdit(field: EditorField): void {
  if (editingField.value && editingField.value !== field && inlineDirty.value) {
    discardForSwitch.value = field
    discardForClose.value = false
    discardForNav.value = ''
    discardAlertOpen.value = true
    return
  }
  inlineError.value = ''
  tagInputDraft.value = ''
  if (field === 'title') titleDraft.value = recipe.value?.title || ''
  else if (field === 'base') baseDraft.value = recipeBaseModel.value
  else if (field === 'tags') tagDrafts.value = [...(recipe.value?.tags || [])]
  else if (field === 'prompt') promptDraft.value = origPrompt.value
  else if (field === 'negative') negativeDraft.value = origNegative.value
  editingField.value = field
  focusEditorInput()
}

const discardAlertOpen = ref(false)
const discardForClose = ref(false)
const discardForSwitch = ref<EditorField | ''>('')
const discardForNav = ref<'prev' | 'next' | ''>('')

function requestClose(): void {
  if (discardAlertOpen.value) return
  if (editingField.value && inlineDirty.value) {
    discardForClose.value = true
    discardForSwitch.value = ''
    discardForNav.value = ''
    discardAlertOpen.value = true
    return
  }
  emit('close')
}

function requestNavigate(direction: 'prev' | 'next'): void {
  if (discardAlertOpen.value) return
  if (direction === 'prev' && !props.hasPrev) return
  if (direction === 'next' && !props.hasNext) return
  if (editingField.value && inlineDirty.value) {
    discardForClose.value = false
    discardForSwitch.value = ''
    discardForNav.value = direction
    discardAlertOpen.value = true
    return
  }
  if (direction === 'prev') emit('prev')
  else emit('next')
}

function onPrevious(): void {
  requestNavigate('prev')
}

function onNext(): void {
  requestNavigate('next')
}

function cancelDiscard(): void {
  discardAlertOpen.value = false
  discardForClose.value = false
  discardForSwitch.value = ''
  discardForNav.value = ''
}

function onDiscardConfirm(): void {
  discardAlertOpen.value = false
  closeEditor()
  const navDirection = discardForNav.value
  discardForNav.value = ''
  if (navDirection) {
    if (navDirection === 'prev') emit('prev')
    else emit('next')
    return
  }
  if (discardForClose.value) {
    discardForClose.value = false
    emit('close')
    return
  }
  const target = discardForSwitch.value
  discardForSwitch.value = ''
  if (target) {
    nextTick(() => startEdit(target))
  }
}

function appendTagTokens(): boolean {
  if (!tagInputDraft.value.trim()) return true
  if (tagLiveError.value) {
    inlineError.value = tagLiveError.value
    return false
  }
  const incoming = tagInputDraft.value
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
  tagDrafts.value = [...tagDrafts.value, ...incoming]
  tagInputDraft.value = ''
  inlineError.value = ''
  return true
}

function onTagKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault()
    appendTagTokens()
  } else if (event.key === 'Backspace' && !tagInputDraft.value && tagDrafts.value.length) {
    tagDrafts.value = tagDrafts.value.slice(0, -1)
  } else if (event.key === 'Escape') {
    event.stopPropagation()
    closeEditor()
  }
}

async function saveInline(): Promise<void> {
  if (!recipe.value || saveBusy.value) return
  inlineError.value = ''
  if (editingField.value === 'title') {
    const value = titleDraft.value.trim()
    if (!value) return
    if (value === recipe.value.title) {
      closeEditor()
      return
    }
    if (await runSave({ title: value })) recipe.value.title = value
  } else if (editingField.value === 'tags') {
    if (!appendTagTokens()) return
    if (!inlineDirty.value) {
      closeEditor()
      return
    }
    const values = [...tagDrafts.value]
    if (await runSave({ tags: values })) recipe.value.tags = values
  } else if (editingField.value === 'base') {
    const value = baseDraft.value.trim()
    if (value === recipeBaseModel.value) {
      closeEditor()
      return
    }
    if (await runSave({ base_model: value })) recipe.value.base_model = value
  } else if (editingField.value === 'prompt') {
    const genParams = { ...(recipe.value.gen_params || {}), prompt: promptDraft.value }
    if (await runSave({ gen_params: genParams })) recipe.value.gen_params = genParams
  } else if (editingField.value === 'negative') {
    const genParams = { ...(recipe.value.gen_params || {}), negative_prompt: negativeDraft.value }
    if (await runSave({ gen_params: genParams })) recipe.value.gen_params = genParams
  }
}

async function runSave(patch: Parameters<typeof updateRecipe>[1]): Promise<boolean> {
  saveBusy.value = true
  try {
    await updateRecipe(props.recipeId, patch)
    closeEditor()
    refreshAll()
    return true
  } catch (error) {
    inlineError.value = (error as Error)?.message || ''
    return false
  } finally {
    saveBusy.value = false
  }
}

/* Strip <lora:> on copy/send: global setting shared with classic UI & ModelDetail */
const STRIP_LORA_STORAGE_KEY = 'lora_manager_strip_lora_on_copy'

function readInitialStripLora(): boolean {
  try {
    const raw = localStorage.getItem(STRIP_LORA_STORAGE_KEY)
    if (raw === 'true' || raw === 'false') return raw === 'true'
  } catch {
    // localStorage unavailable
  }
  return ui.settings.strip_lora_on_copy === true
}

const stripLoraOnCopy = ref(readInitialStripLora())

watch(
  () => ui.settings.strip_lora_on_copy,
  (val) => {
    if (typeof val === 'boolean' && val !== stripLoraOnCopy.value) stripLoraOnCopy.value = val
  },
)

function setStripLoraOnCopy(value: boolean): void {
  const next = Boolean(value)
  stripLoraOnCopy.value = next
  ui.settings.strip_lora_on_copy = next
  try {
    localStorage.setItem(STRIP_LORA_STORAGE_KEY, String(next))
  } catch {
    // localStorage unavailable
  }
  void saveAppSettings({ strip_lora_on_copy: next }).catch(() => {})
}

const promptCopyText = computed(() => (stripLoraOnCopy.value ? stripLoraTags(origPrompt.value) : origPrompt.value))
const negativeCopyText = computed(() => (stripLoraOnCopy.value ? stripLoraTags(origNegative.value) : origNegative.value))

/* Whole-line 4-line collapse with continuous overflow observation (fonts / resize / reflow safe). */
const promptExpanded = ref(false)
const negativeExpanded = ref(false)
const promptOverflow = ref(false)
const negativeOverflow = ref(false)
let textResizeObserver: ResizeObserver | null = null

function measureTextOverflow(): void {
  const pEl = promptBodyEl.value
  if (pEl && !promptExpanded.value) promptOverflow.value = pEl.scrollHeight > pEl.clientHeight + 1
  const nEl = negativeBodyEl.value
  if (nEl && !negativeExpanded.value) negativeOverflow.value = nEl.scrollHeight > nEl.clientHeight + 1
}

function observeTextBodies(): void {
  textResizeObserver?.disconnect()
  textResizeObserver = null
  if (typeof ResizeObserver === 'undefined') return
  textResizeObserver = new ResizeObserver(() => measureTextOverflow())
  for (const el of [promptBodyEl.value, negativeBodyEl.value]) {
    if (!el) continue
    textResizeObserver.observe(el)
    if (el.parentElement) textResizeObserver.observe(el.parentElement)
  }
}

watch([origPrompt, origNegative, editingField, promptExpanded, negativeExpanded], () => {
  void nextTick(() => {
    measureTextOverflow()
    observeTextBodies()
  })
})

onMounted(() => {
  void nextTick(() => {
    measureTextOverflow()
    observeTextBodies()
  })
  void document.fonts?.ready.then(() => measureTextOverflow()).catch(() => {})
})
onBeforeUnmount(() => {
  textResizeObserver?.disconnect()
  textResizeObserver = null
})

async function copyText(text: string, kind: 'prompt' | 'negative'): Promise<void> {
  if (!text.trim()) return
  try {
    await writeClipboard(text)
    toast.success(kind === 'prompt' ? t('webui.detail.promptCopied', {}) : t('webui.detail.negativePromptCopied', {}))
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}))
  }
}

/* Resources & Reconnect */
const reconnectTarget = ref<'checkpoint' | number | null>(null)
const reconnectQuery = ref('')
const reconnectError = ref('')
const suggestions = ref<ReconnectSuggestion[]>([])
const suggestionsLoading = ref(false)
const reconnectBusy = ref(false)
let suggestionTimer: ReturnType<typeof setTimeout> | null = null
let suggestionSeq = 0

function loraChipState(lora: RecipeDetail['loras'][number]): { kind: 'deleted' | 'hash' | 'missing'; label: string } | null {
  if (lora.inLibrary) return null
  if (lora.isDeleted) return { kind: 'deleted', label: t('recipes.resources.deleted', {}) }
  if (lora.hashInvalid) return { kind: 'hash', label: t('recipes.resources.hashInvalid', {}) }
  return { kind: 'missing', label: t('webui.recipes.missingChip', {}) }
}

function checkpointChipState(cp: NonNullable<RecipeDetail['checkpoint']>): { kind: 'deleted' | 'hash' | 'missing'; label: string } | null {
  if (cp.inLibrary) return null
  if (cp.isDeleted) return { kind: 'deleted', label: t('recipes.resources.deleted', {}) }
  if (cp.hashInvalid) return { kind: 'hash', label: t('recipes.resources.hashInvalid', {}) }
  return { kind: 'missing', label: t('webui.recipes.missingChip', {}) }
}

function statusChipClass(kind?: 'deleted' | 'hash' | 'missing'): string {
  return kind === 'deleted' ? 'bg-surface-2 text-muted' : 'bg-amber/15 text-amber'
}

function statusChipTitle(kind: 'deleted' | 'hash' | 'missing' | undefined, isCheckpoint = false): string {
  if (kind === 'deleted') return t(isCheckpoint ? 'recipes.resources.checkpointDeletedTooltip' : 'recipes.resources.deletedTooltip', {})
  if (kind === 'hash') return t(isCheckpoint ? 'recipes.resources.checkpointHashInvalidTooltip' : 'recipes.resources.hashInvalidTooltip', {})
  return t('recipes.resources.notInLibraryTooltip', {})
}

function openReconnect(target: 'checkpoint' | number): void {
  if (reconnectTarget.value === target) {
    closeReconnect()
    return
  }
  if (suggestionTimer) clearTimeout(suggestionTimer)
  reconnectTarget.value = target
  reconnectQuery.value = ''
  reconnectError.value = ''
  suggestions.value = []
  void loadSuggestions()
  focusReconnectInput()
}

function focusReconnectInput(): void {
  void nextTick(() => {
    sheetEl.value?.querySelector<HTMLInputElement>('[data-testid="recipe-reconnect-input"]')?.focus()
  })
}

function closeReconnect(): void {
  if (suggestionTimer) clearTimeout(suggestionTimer)
  reconnectTarget.value = null
  reconnectQuery.value = ''
  reconnectError.value = ''
  suggestions.value = []
  suggestionsLoading.value = false
}

async function loadSuggestions(): Promise<void> {
  const target = reconnectTarget.value
  if (target === null) return
  const seq = ++suggestionSeq
  suggestionsLoading.value = true
  try {
    const list =
      target === 'checkpoint'
        ? await fetchCheckpointReconnectSuggestions(props.recipeId, reconnectQuery.value)
        : await fetchLoraReconnectSuggestions(props.recipeId, target, reconnectQuery.value)
    if (seq !== suggestionSeq) return
    suggestions.value = list
  } catch (error) {
    if (seq === suggestionSeq) {
      suggestions.value = []
      reconnectError.value = (error as Error)?.message || ''
    }
  } finally {
    if (seq === suggestionSeq) suggestionsLoading.value = false
  }
}

watch(reconnectQuery, () => {
  reconnectError.value = ''
  if (reconnectTarget.value === null) return
  suggestions.value = []
  if (suggestionTimer) clearTimeout(suggestionTimer)
  suggestionsLoading.value = true
  suggestionTimer = setTimeout(() => {
    void loadSuggestions()
  }, 220)
})

function suggestionLabel(item: ReconnectSuggestion): string {
  return item.target_name || item.model_name || item.file_name || ''
}

function warnLoraMismatch(res: { base_model_mismatch?: { recipe_base_model?: string; lora_base_model?: string } }): void {
  const mm = res.base_model_mismatch
  if (mm && mm.lora_base_model && mm.recipe_base_model) {
    const params = { lora: mm.lora_base_model, recipe: mm.recipe_base_model }
    toast.warning(t('webui.recipes.baseModelMismatchWarn', params))
  }
}

function warnCheckpointMismatch(res: { base_model_mismatch?: { recipe_base_model?: string; checkpoint_base_model?: string } }): void {
  const mm = res.base_model_mismatch
  if (mm && mm.checkpoint_base_model && mm.recipe_base_model) {
    const params = { checkpoint: mm.checkpoint_base_model, recipe: mm.recipe_base_model }
    toast.warning(t('webui.recipes.checkpointBaseModelMismatchWarn', params))
  }
}

async function applyLoraReconnect(index: number, targetName: string): Promise<void> {
  const clean = normalizeReconnectTargetName(targetName)
  if (!clean || reconnectBusy.value) return
  reconnectBusy.value = true
  reconnectError.value = ''
  try {
    const res = await reconnectLoraEntry(props.recipeId, index, clean)
    if (res && res.success === false) throw new Error(res.error || t('webui.recipes.reconnectFailed', { message: '' }))
    closeReconnect()
    await detailQuery.refetch()
    refreshAll()
    warnLoraMismatch(res)
    toast.success(t('webui.recipes.loraReconnectedToast', {}), {
      actionLabel: t('recipes.resources.undoReconnect', {}),
      onAction: () => {
        void undoLoraReconnect(index)
      },
    })
  } catch (error) {
    reconnectError.value = (error as Error)?.message || t('webui.recipes.reconnectFailed', { message: '' })
  } finally {
    reconnectBusy.value = false
  }
}

async function applyCheckpointReconnect(targetName: string): Promise<void> {
  const clean = normalizeReconnectTargetName(targetName)
  if (!clean || reconnectBusy.value) return
  reconnectBusy.value = true
  reconnectError.value = ''
  try {
    const res = await reconnectCheckpointEntry(props.recipeId, clean)
    if (res && res.success === false) throw new Error(res.error || t('webui.recipes.reconnectFailed', { message: '' }))
    closeReconnect()
    await detailQuery.refetch()
    refreshAll()
    warnCheckpointMismatch(res)
    toast.success(t('webui.recipes.checkpointReconnectedToast', {}), {
      actionLabel: t('recipes.resources.undoReconnect', {}),
      onAction: () => {
        void undoCheckpointReconnect()
      },
    })
  } catch (error) {
    reconnectError.value = (error as Error)?.message || t('webui.recipes.reconnectFailed', { message: '' })
  } finally {
    reconnectBusy.value = false
  }
}

function submitReconnectInput(): void {
  const target = reconnectTarget.value
  if (target === null || reconnectBusy.value) return
  const clean = normalizeReconnectTargetName(reconnectQuery.value)
  if (!clean) {
    reconnectError.value = t(target === 'checkpoint' ? 'toast.recipes.enterCheckpointName' : 'toast.recipes.enterLoraName', {})
    focusReconnectInput()
    return
  }
  if (target === 'checkpoint') void applyCheckpointReconnect(clean)
  else void applyLoraReconnect(target, clean)
}

function reconnectSnapshotPreviousName(snapshot: unknown, isCheckpoint: boolean): string {
  if (!snapshot || typeof snapshot !== 'object') return ''
  const snap = snapshot as Record<string, unknown>
  const raw = isCheckpoint ? snap.name || snap.file_name || snap.modelName : snap.file_name || snap.modelName || snap.name
  return String(raw || '').trim()
}

function undoReconnectTooltip(snapshot: unknown, isCheckpoint: boolean): string {
  const prev = reconnectSnapshotPreviousName(snapshot, isCheckpoint)
  return prev
    ? t('recipes.resources.undoReconnectTooltipNamed', { name: prev })
    : t('recipes.resources.undoReconnectTooltip', {})
}

async function undoLoraReconnect(index: number): Promise<void> {
  try {
    await restoreLoraEntry(props.recipeId, index)
    await detailQuery.refetch()
    refreshAll()
    toast.success(t('toast.undo.restored', {}))
  } catch (error) {
    toast.error(t('toast.undo.failed', { error: (error as Error)?.message || '' }))
  }
}

async function undoCheckpointReconnect(): Promise<void> {
  try {
    await restoreCheckpointEntry(props.recipeId)
    await detailQuery.refetch()
    refreshAll()
    toast.success(t('toast.undo.restored', {}))
  } catch (error) {
    toast.error(t('toast.undo.failed', { error: (error as Error)?.message || '' }))
  }
}

/* Direct default-path downloads with inline progress (no DownloadWizard) */
const taskStore = useTaskStore()
const preparingDownloadKeys = reactive(new Set<string>())

function loraRowDownloadKey(index: number): string {
  return `recipe-lora-${props.recipeId}-${index}`
}

const checkpointRowDownloadKey = computed(() => `recipe-checkpoint-${props.recipeId}`)

function inlineForKey(key: string): InlineVersionDownloadState | null {
  return inlineVersionDownloads[key] || null
}

function isResourceDownloading(key: string): boolean {
  return preparingDownloadKeys.has(key) || inlineVersionDownloads[key]?.status === 'running'
}

function hasResourceError(key: string): boolean {
  return inlineVersionDownloads[key]?.status === 'error'
}

async function markEntryHashInvalid(recipeId: string, kind: 'checkpoint' | 'lora', index?: number): Promise<void> {
  if (kind === 'checkpoint') await markCheckpointHashInvalid(recipeId)
  else if (typeof index === 'number') await markLoraHashInvalid(recipeId, index)
}

async function startResourceDownload(
  kind: 'checkpoint' | 'lora',
  entry: RecipeLoraEntry | RecipeCheckpointEntry,
  index?: number,
): Promise<void> {
  const key = kind === 'checkpoint' ? checkpointRowDownloadKey.value : loraRowDownloadKey(index ?? 0)
  if (isResourceDownloading(key)) return
  // Clear a lingering completed/cancelled entry from a prior run so a fresh click always starts.
  if (inlineVersionDownloads[key]) dismissInlineVersionDownload(key)
  const originRecipeId = props.recipeId
  const label = kind === 'checkpoint' ? checkpointDisplayName(entry) : loraDisplayName(entry as RecipeLoraEntry)

  let target: { modelId: number | string | null; versionId: string | number }
  preparingDownloadKeys.add(key)
  try {
    target = await resolveResourceDownloadTarget(entry)
  } catch (error) {
    preparingDownloadKeys.delete(key)
    if (isUnresolvableHashLookupError(error)) {
      dismissInlineVersionDownload(key)
      try {
        await markEntryHashInvalid(originRecipeId, kind, index)
      } catch {
        // Even if persistence failed, refresh below.
      }
      if (props.recipeId === originRecipeId) await detailQuery.refetch()
      refreshAll()
      toast.error(t('toast.recipes.hashNotFoundOnCivitai', {}))
    } else {
      toast.error(
        t(kind === 'checkpoint' ? 'toast.recipes.downloadCheckpointFailed' : 'toast.recipes.downloadLoraFailed', {
          message: (error as Error)?.message || String(error || ''),
        }),
      )
    }
    return
  }
  preparingDownloadKeys.delete(key)

  try {
    await startInlineVersionDownload({
      key,
      label,
      modelId: target.modelId,
      version: { versionId: target.versionId, name: label },
      destination: { useDefaultPath: true, rootPath: '', subfolder: '' },
      onSettled: async (summary) => {
        await queryClient.invalidateQueries({ queryKey: ['recipes'] })
        const result = summary.results[0]
        if (!result || result.ok || result.cancelled || result.skipped) return
        const message = result.error || inlineForKey(key)?.errorText || inlineForKey(key)?.detail || ''
        if (isUnresolvableDownloadError(message)) {
          dismissInlineVersionDownload(key)
          try {
            await markEntryHashInvalid(originRecipeId, kind, index)
          } catch {
            // Refresh regardless.
          }
          if (props.recipeId === originRecipeId) await detailQuery.refetch()
          refreshAll()
        }
      },
    })
  } catch (error) {
    preparingDownloadKeys.delete(key)
    toast.error(
      t(kind === 'checkpoint' ? 'toast.recipes.downloadCheckpointFailed' : 'toast.recipes.downloadLoraFailed', {
        message: (error as Error)?.message || String(error || ''),
      }),
    )
  }
}

function civitaiResourceUrl(entry: { modelId?: unknown; modelVersionId?: unknown; id?: unknown; modelName?: unknown; name?: unknown; file_name?: unknown; isDeleted?: boolean }): string | null {
  if (entry.isDeleted) return null
  return buildCivitaiUrl({
    modelId: entry.modelId,
    versionId: loraVersionId(entry as RecipeLoraEntry),
    modelName: entry.modelName || entry.name || entry.file_name,
    host: civitaiHostFromSettings(ui.settings),
  })
}

/* Local model detail sheet opened from in-library resource rows */
const localModelDetail = ref<{ filePath: string; resourceKind: 'loras' | 'checkpoints' } | null>(null)
const localModelFavorite = ref<boolean | undefined>(undefined)
const localModelFavoritePending = ref(false)

function isLocalRowNavigable(entry: { inLibrary?: boolean; localPath?: string } | null | undefined): boolean {
  return Boolean(entry?.inLibrary && entry?.localPath)
}

function openLocalModelDetail(kind: 'loras' | 'checkpoints', entry: { localPath?: string }): void {
  if (!entry.localPath) return
  localModelFavorite.value = undefined
  localModelDetail.value = { filePath: entry.localPath, resourceKind: kind }
}

function onLocalRowClick(kind: 'loras' | 'checkpoints', entry: { inLibrary?: boolean; localPath?: string }, event: MouseEvent): void {
  if (!isLocalRowNavigable(entry)) return
  if (event.target instanceof Element && event.target.closest('button, a, input')) return
  openLocalModelDetail(kind, entry)
}

async function onLocalModelToggleFavorite(filePath: string, next: boolean): Promise<void> {
  if (localModelFavoritePending.value || !localModelDetail.value) return
  const resourceKind = localModelDetail.value.resourceKind
  const previous = localModelFavorite.value
  localModelFavoritePending.value = true
  localModelFavorite.value = next
  try {
    await createModelApi(resourceKind).saveMetadata(filePath, { favorite: next })
    toast.success(next ? t('modelCard.favorites.added', {}) : t('modelCard.favorites.removed', {}))
    void queryClient.invalidateQueries({ queryKey: [resourceKind] })
  } catch {
    localModelFavorite.value = previous
    toast.error(t('modelCard.favorites.updateFailed', {}))
  } finally {
    localModelFavoritePending.value = false
  }
}

watch(localModelDetail, (open) => {
  // Nested ModelDetailSheet resets detailOverlayOpen to false on unmount; the host
  // RecipeDetailSheet is still open behind it, so restore the flag.
  ui.detailOverlayOpen = true
})

/* Lightbox, path/ID copy, keyboard */
const lightboxOpen = ref(false)
const lightboxKey = 'recipe-preview'
const idCopied = ref(false)
let idCopyTimer: ReturnType<typeof setTimeout> | null = null

const lightboxItems = computed(() => {
  if (!recipe.value) return []
  return [
    {
      key: lightboxKey,
      src: imageUrl.value,
      videoSrc: imageUrl.value,
      alt: recipe.value.title,
      isVideo: isVideo.value,
      blurred: effectiveBlur.value,
      nsfwLabel: stageNsfwLabel.value,
      badgeLabel: t('webui.recipes.recipeLabel', {}),
      caption: recipe.value.title,
      originalHref: hasPreviewImage.value ? imageUrl.value : undefined,
    },
  ]
})

function onLightboxSendImage(): void {
  if (!recipe.value) return
  lightboxOpen.value = false
  void actions.sendImage(recipe.value)
}

function openSource(): void {
  if (recipe.value?.source_path && sourceIsUrl.value) window.open(recipe.value.source_path, '_blank', 'noopener')
}

const locationBusy = ref(false)
async function onOpenLocation(): Promise<void> {
  if (!recipe.value || locationBusy.value) return
  const openTarget = recipe.value.recipe_json_path || recipe.value.file_path
  if (!openTarget) return
  locationBusy.value = true
  try {
    const res = await openModelFileLocation(openTarget)
    if (res.mode === 'clipboard' && res.path) {
      await navigator.clipboard.writeText(res.path)
      toast.success(t('webui.detail.pathCopied', {}))
    } else {
      toast.success(t('recipes.modal.openFileLocation.success', {}))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.detail.locationOpenFailed', {}))
  } finally {
    locationBusy.value = false
  }
}

async function copyRecipeId(): Promise<void> {
  if (!recipe.value?.id) return
  try {
    await navigator.clipboard.writeText(recipe.value.id)
    idCopied.value = true
    if (idCopyTimer) clearTimeout(idCopyTimer)
    idCopyTimer = setTimeout(() => {
      idCopied.value = false
    }, 1500)
  } catch {
    // Clipboard blocked — no-op.
  }
}

function hasExternalModalOpen(): boolean {
  const sheet = sheetEl.value
  if (!sheet) return false
  const nodes = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"]')
  for (const el of nodes) {
    if (!(sheet.contains(el) || el.contains(sheet))) return true
  }
  return false
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (discardAlertOpen.value) return
  if (event.defaultPrevented) return

  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (
      lightboxOpen.value ||
      hasExternalModalOpen() ||
      reconnectTarget.value !== null ||
      actions.nodeSelector.open ||
      actions.deleteState.open ||
      sendMenuOpen.value ||
      copyMenuOpen.value ||
      ratingMenuOpen.value ||
      document.querySelector('[role="menu"], [role="listbox"]')
    ) {
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const target = event.target as HTMLElement | null
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'VIDEO' ||
        target.isContentEditable ||
        Boolean(target.closest?.('[role="tablist"], [role="menu"], [role="listbox"], [contenteditable="true"]')))
    ) {
      return
    }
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

  if (event.key !== 'Escape' && event.key !== 'Delete') return

  if (event.key === 'Delete') {
    if (
      lightboxOpen.value ||
      hasExternalModalOpen() ||
      editingField.value ||
      sendMenuOpen.value ||
      copyMenuOpen.value ||
      ratingMenuOpen.value ||
      document.querySelector('[role="menu"]')
    ) {
      return
    }
    const target = event.target as HTMLElement | null
    const tag = target?.tagName || ''
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || target?.isContentEditable) return
    event.preventDefault()
    event.stopPropagation()
    actions.openDelete([props.recipeId])
    return
  }

  if (lightboxOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    lightboxOpen.value = false
    return
  }
  if (actions.nodeSelector.open) {
    event.preventDefault()
    actions.nodeSelector.open = false
    return
  }
  if (actions.deleteState.open) {
    if (!actions.deleteState.busy) actions.deleteState.open = false
    return
  }
  if (
    sendMenuOpen.value ||
    copyMenuOpen.value ||
    ratingMenuOpen.value ||
    document.querySelector('[role="menu"]') ||
    hasExternalModalOpen()
  ) {
    return
  }
  if (reconnectTarget.value !== null) {
    event.preventDefault()
    event.stopPropagation()
    closeReconnect()
    return
  }
  if (editingField.value === 'base' && baseComboRef.value?.handleEscape(event)) return
  if (editingField.value) {
    event.preventDefault()
    event.stopPropagation()
    closeEditor()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  requestClose()
}

onMounted(() => window.addEventListener('keydown', onWindowKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onWindowKeydown, true))

const menuItemClass =
  'flex h-8 cursor-pointer select-none items-center gap-2 rounded-[7px] px-[9px] lm-t-menu text-ink outline-none transition-colors data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink disabled:opacity-50'
const menuIconClass = 'text-[var(--lm-menu-icon)]'
const menuContentClass =
  'z-[145] w-[224px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]'
const iconActionClass =
  'grid h-8 w-8 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 lg:h-7 lg:w-7'
const rowTextBtnClass =
  'inline-flex h-7 flex-none items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors disabled:opacity-50'
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[80] bg-[rgba(4,6,9,0.76)] backdrop-blur-[5px]"
      aria-hidden="true"
      data-testid="recipe-detail-backdrop"
      @pointerdown.self="requestClose"
      @click.self.stop
    />

    <div
      class="pointer-events-none fixed inset-0 z-[89] flex items-center justify-center max-lg:items-stretch"
    >
      <section
        ref="sheetEl"
        role="dialog"
        aria-modal="true"
        :aria-label="recipe?.title || t('webui.recipes.recipeLabel', {})"
        data-detail-host-sheet
        class="lm-detail-sheet pointer-events-auto relative flex h-[100dvh] w-screen flex-col overflow-y-auto overscroll-contain rounded-none border-0 bg-sheet text-ink shadow-[0_40px_120px_rgba(0,0,0,0.55)] focus:outline-none md:rounded-[20px] md:border md:border-line-strong lg:h-[min(884px,calc(100dvh-48px))] lg:w-[min(1264px,calc(100vw-64px))] lg:flex-row lg:overflow-hidden"
        data-testid="recipe-detail-sheet"
        tabindex="-1"
      >
        <!-- Loading state -->
        <div
          v-if="detailQuery.isPending.value && !recipe"
          class="flex flex-1 items-center justify-center gap-2 text-xs text-muted"
          data-testid="recipe-detail-loading"
        >
          <LoaderCircle :size="16" :stroke-width="1.8" class="animate-spin text-accent" aria-hidden="true" />
          <span>{{ t('common.status.loading', {}) }}</span>
        </div>

        <!-- Error state -->
        <div v-else-if="!recipe" class="flex flex-1 items-center justify-center p-6" data-testid="recipe-detail-error">
          <div class="w-full max-w-md rounded-xl border border-line bg-surface-2 p-4">
            <p class="m-0 text-sm font-semibold text-ink">{{ t('webui.recipes.loadFailed', {}) }}</p>
            <button
              type="button"
              class="lm-t-label mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
              @click="detailQuery.refetch()"
            >
              <RefreshCw :size="12" :stroke-width="2" aria-hidden="true" />
              {{ t('common.actions.retry', {}) }}
            </button>
          </div>
        </div>

        <!-- Detail content -->
        <template v-else>
          <!-- Left Showcase column -->
          <div
            data-testid="recipe-detail-showcase"
            class="lm-detail-showcase relative flex shrink-0 flex-col border-b border-line px-5 pb-5 pt-5 max-lg:overflow-visible lg:min-h-0 lg:w-[clamp(440px,44vw,580px)] lg:shrink-0 lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-7 lg:pb-5 lg:pt-6"
          >
            <div class="flex min-h-[30px] items-center justify-end gap-2 max-lg:pr-12">
              <span
                v-if="recipe.width && recipe.height"
                class="shrink-0 font-mono lm-t-micro tabular-nums text-subtle"
              >{{ recipe.width }} × {{ recipe.height }}</span>
            </div>

            <!-- Stage -->
            <div
              class="lm-detail-hero relative mt-4 h-[260px] min-h-0 shrink-0 cursor-zoom-in overflow-hidden rounded-[14px] border border-[var(--lm-media-border)] bg-[var(--lm-media-bg)] shadow-[var(--lm-shadow)] sm:h-[42vh] sm:max-h-[380px] lg:h-auto lg:max-h-none lg:min-h-[200px] lg:flex-1"
              data-testid="recipe-detail-hero"
              @click="onStageClick"
            >
              <div v-if="stageBackdropSrc" class="lm-stage-backdrop" aria-hidden="true">
                <img :src="stageBackdropSrc" alt="" class="lm-stage-backdrop-img" loading="eager" draggable="false" />
              </div>

              <video
                v-if="isVideo"
                class="lm-detail-media"
                :src="videoFirstFrameUrl(imageUrl)"
                controls
                loop
                playsinline
                :aria-label="recipe.title"
                data-testid="recipe-detail-video"
              />
              <img
                v-else-if="hasPreviewImage"
                class="lm-detail-media transition-opacity duration-200"
                :class="[stageFit === 'contain' ? 'is-contain' : 'is-fill', { 'is-blurred': effectiveBlur }]"
                :src="imageUrl"
                :alt="recipe.title"
                :style="blurStyle"
                draggable="false"
                loading="eager"
                data-testid="recipe-detail-image"
                @error="previewImageFailed = true"
              />
              <ModelPreviewFallback
                v-else
                class="lm-detail-media"
                :class="{ 'is-blurred': effectiveBlur }"
                :style="blurStyle"
                data-testid="recipe-detail-fallback"
              />

              <div class="absolute right-2.5 top-2.5 z-20 flex items-center gap-1.5">
                <button
                  v-if="!isVideo && hasPreviewImage"
                  type="button"
                  class="lm-t-label inline-flex h-11 min-w-[50px] items-center justify-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] px-3 font-semibold text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 lg:h-9"
                  :title="stageFitTitle"
                  :aria-label="stageFitTitle"
                  data-testid="recipe-stage-fit"
                  :data-fit="stageFit"
                  @click="toggleStageFit"
                >
                  {{ stageFitLabel }}
                </button>
                <button
                  v-if="!isVideo && hasPreviewImage && !actions.standalone.value"
                  type="button"
                  class="grid h-11 w-11 place-items-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 disabled:opacity-50 lg:h-9 lg:w-9"
                  :aria-label="t('modals.model.showcase.sendImage', {})"
                  :title="t('modals.model.showcase.sendImage', {})"
                  data-testid="recipe-stage-send-image"
                  @click.stop="actions.sendImage(recipe)"
                >
                  <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
                <button
                  v-if="hasPreviewImage || isVideo"
                  type="button"
                  class="grid h-11 w-11 place-items-center rounded-full border border-[var(--lm-glass-border)] bg-[var(--lm-glass)] text-[var(--lm-on-art)] backdrop-blur-md transition-colors hover:bg-black/60 lg:h-9 lg:w-9"
                  :aria-label="t('webui.detail.openViewer', {})"
                  :title="t('webui.detail.openViewer', {})"
                  data-testid="recipe-stage-expand"
                  @click.stop="lightboxOpen = true"
                >
                  <Maximize2 :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>

              <!-- NSFW blur overlay -->
              <div
                v-if="effectiveBlur"
                class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[rgba(7,10,14,0.32)] px-4 text-center"
                role="group"
                :aria-label="stageNsfwLabel"
                data-testid="recipe-nsfw-overlay"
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
                  data-testid="recipe-nsfw-show"
                  @click="blurRevealed = true"
                >
                  <Eye :size="14" :stroke-width="1.8" aria-hidden="true" />
                  <span>{{ t('modelCard.actions.show', {}) }}</span>
                </button>
              </div>
            </div>

            <!-- Left context slot -->
            <div class="mt-3 shrink-0 border-t border-line pt-2.5" data-testid="recipe-detail-context">
              <div v-if="recipe.has_workflow" class="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span class="lm-t-label font-sans font-semibold tracking-[0.04em] text-muted">
                  {{ t('webui.recipes.embeddedWorkflowLabel', {}) }}
                </span>
                <button
                  type="button"
                  class="lm-t-label inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-2.5 font-medium text-ink-soft transition-colors hover:border-line-bright hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                  :disabled="actions.standalone.value"
                  :title="actions.standalone.value ? t('webui.recipes.standaloneDisabledTip', {}) : t('webui.recipes.loadToComfyUI', {})"
                  data-testid="recipe-load-workflow"
                  @click="onLoadWorkflow"
                >
                  <Workflow :size="14" :stroke-width="1.8" aria-hidden="true" />
                  {{ t('webui.recipes.loadToComfyUI', {}) }}
                </button>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2">
                <DropdownMenuRoot v-model:open="ratingMenuOpen">
                  <DropdownMenuTrigger as-child>
                    <button
                      type="button"
                      class="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-2.5 text-ink-soft transition-colors hover:border-line-bright hover:bg-hover hover:text-ink lg:h-8"
                      :title="t('webui.recipes.contentRatingLabel', {})"
                      aria-haspopup="menu"
                      data-testid="recipe-rating-select"
                    >
                      <Shield :size="12" :stroke-width="2" class="shrink-0 text-subtle" aria-hidden="true" />
                      <span class="lm-t-label font-sans font-medium text-subtle">{{ t('webui.detail.contentRating', {}) }}</span>
                      <span class="lm-t-label font-mono font-semibold text-ink">{{ ratingShortLabel }}</span>
                      <ChevronDown :size="12" :stroke-width="2" class="text-faint" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuContent side="top" align="start" :side-offset="6" :collision-padding="10" :class="menuContentClass">
                      <DropdownMenuRadioGroup :model-value="ratingSelectValue" @update:model-value="onRatingSelect">
                        <DropdownMenuRadioItem
                          v-for="opt in ratingMenuOptions"
                          :key="opt.value"
                          :value="String(opt.value)"
                          :class="menuItemClass"
                          data-testid="recipe-rating-option"
                          :data-level="opt.value"
                        >
                          <span class="flex-1">{{ opt.label }}</span>
                          <Check v-if="ratingSelectValue === String(opt.value)" :size="14" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenuPortal>
                </DropdownMenuRoot>

                <a
                  v-if="sourceIsUrl"
                  :href="recipe.source_path"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="lm-t-label inline-flex h-10 max-w-[60%] items-center gap-1.5 rounded-lg px-2 font-medium text-subtle transition-colors hover:bg-hover hover:text-ink lg:h-8"
                  :title="recipe.source_path"
                  data-testid="recipe-source-link"
                  @click="openSource"
                >
                  <span class="truncate">{{ sourceHostLabel }}</span>
                  <ExternalLink :size="12" :stroke-width="2" class="shrink-0" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>

          <!-- Right Inspector column -->
          <div
            ref="inspectorEl"
            class="lm-detail-inspector flex min-h-0 min-w-0 flex-1 flex-col px-5 pb-6 pt-5 lg:overflow-y-auto lg:overscroll-contain lg:px-7 lg:pb-5 lg:pt-6"
            data-testid="recipe-detail-inspector"
          >
            <!-- Top row: breadcrumb + close -->
            <div class="flex min-h-[30px] shrink-0 items-center justify-between gap-2 max-lg:pr-12">
              <div class="flex min-w-0 items-center gap-1.5 font-sans lm-t-micro font-semibold tracking-[0.06em] text-subtle" data-testid="recipe-detail-breadcrumb">
                <span class="text-accent">{{ t('webui.recipes.recipeLabel', {}) }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-0.5">
                <div
                  class="flex items-center gap-0.5"
                  role="group"
                  :aria-label="t('recipes.navigation.label', {})"
                >
                  <button
                    type="button"
                    class="grid h-10 w-10 place-items-center rounded-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft lg:h-[30px] lg:w-[30px]"
                    :disabled="!hasPrev"
                    :aria-label="t('recipes.navigation.previousWithShortcut', {})"
                    :title="t('recipes.navigation.previousWithShortcut', {})"
                    data-testid="recipe-detail-prev"
                    @click="onPrevious"
                  >
                    <ChevronLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    class="grid h-10 w-10 place-items-center rounded-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft lg:h-[30px] lg:w-[30px]"
                    :disabled="!hasNext"
                    :aria-label="t('recipes.navigation.nextWithShortcut', {})"
                    :title="t('recipes.navigation.nextWithShortcut', {})"
                    data-testid="recipe-detail-next"
                    @click="onNext"
                  >
                    <ChevronRight :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                </div>
                <span class="mx-1 h-4 w-px bg-line-strong max-lg:hidden" aria-hidden="true" />
                <button
                  type="button"
                  class="fixed right-3 top-3 z-[95] grid h-11 w-11 place-items-center rounded-full border border-line-strong bg-surface text-ink shadow-[var(--lm-shadow)] transition-colors hover:bg-hover lg:static lg:right-auto lg:top-auto lg:z-auto lg:h-[30px] lg:w-[30px] lg:rounded-lg lg:border-transparent lg:bg-transparent lg:text-subtle lg:shadow-none lg:hover:bg-hover lg:hover:text-ink"
                  :aria-label="t('common.actions.close', {})"
                  :title="t('common.actions.close', {})"
                  data-testid="recipe-detail-close"
                  @click="requestClose"
                >
                  <X :size="16" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>
            </div>

            <!-- Title -->
            <div class="mt-2.5 min-w-0">
              <div v-if="editingField !== 'title'" class="lm-lowfreq-row flex min-w-0 items-center gap-1.5">
                <h1
                  class="lm-t-detail m-0 min-w-0 truncate font-semibold leading-[1.25] tracking-[-0.02em] text-ink-strong"
                  :title="recipe.title"
                  data-testid="recipe-detail-title"
                >{{ recipe.title }}</h1>
                <button
                  type="button"
                  class="lm-field-edit-btn lm-lowfreq-edit-btn"
                  :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.recipes.titleFieldLabel', {}) })"
                  :title="t('webui.recipes.editFieldAria', { field: t('webui.recipes.titleFieldLabel', {}) })"
                  data-testid="recipe-edit-title-btn"
                  @click="startEdit('title')"
                >
                  <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                </button>
              </div>
              <template v-else>
                <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                  <input
                    v-model="titleDraft"
                    type="text"
                    class="lm-inline-input h-9 min-w-[170px] flex-1 text-sm font-semibold"
                    :aria-label="t('webui.recipes.titleFieldLabel', {})"
                    data-testid="recipe-inline-editor-input"
                    @keydown.enter.prevent="saveInline"
                    @keydown.esc.stop.prevent="closeEditor"
                  />
                  <button type="button" class="lm-inline-cancel-btn" @click="closeEditor">
                    {{ t('common.actions.cancel', {}) }}
                  </button>
                  <button
                    type="button"
                    class="lm-inline-save-btn"
                    :disabled="saveDisabled"
                    data-testid="recipe-inline-save"
                    @click="saveInline"
                  >
                    {{ t('common.actions.save', {}) }}
                  </button>
                </div>
                <p v-if="inlineError" role="alert" class="mt-1.5 text-xs text-danger">{{ inlineError }}</p>
              </template>
            </div>

            <!-- Tags -->
            <div class="mt-2.5 min-w-0" data-testid="recipe-detail-tags-section">
              <div v-if="editingField !== 'tags'" class="flex min-w-0 flex-wrap items-center gap-1.5">
                <span
                  v-for="tag in recipe.tags || []"
                  :key="tag"
                  class="lm-t-label inline-flex h-7 min-w-0 max-w-[160px] shrink items-center truncate rounded-md bg-surface-2 px-2.5 text-ink-soft"
                  :title="tag"
                  data-testid="recipe-detail-tag"
                >{{ tag }}</span>
                <button
                  type="button"
                  class="lm-t-label inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 font-medium text-accent transition-colors hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  :aria-label="t('webui.detail.addTag', {})"
                  data-testid="recipe-edit-tags-btn"
                  @click="startEdit('tags')"
                >
                  <Plus :size="12" :stroke-width="2" aria-hidden="true" />
                  <span>{{ t('webui.detail.addTag', {}) }}</span>
                </button>
              </div>

              <div v-else class="mt-1 rounded-lg border border-line bg-surface p-2.5" data-testid="recipe-inline-tags">
                <div class="flex max-h-[110px] flex-wrap items-center gap-1.5 overflow-y-auto">
                  <span v-for="tag in tagDrafts" :key="tag" class="lm-tag-edit-chip">
                    <span class="max-w-[180px] truncate">{{ tag }}</span>
                    <button
                      type="button"
                      class="grid size-5 shrink-0 place-items-center rounded text-subtle hover:text-danger"
                      :aria-label="t('webui.library.removeTagAria', { tag })"
                      @click="tagDrafts = tagDrafts.filter((item) => item !== tag)"
                    >
                      <X :size="12" :stroke-width="2" aria-hidden="true" />
                    </button>
                  </span>
                  <input
                    v-model="tagInputDraft"
                    type="text"
                    class="lm-t-label h-7 min-w-[120px] flex-1 rounded-md border border-line-strong bg-ground px-2 text-ink focus:border-accent focus:outline-none"
                    :placeholder="t('recipes.controls.import.addTagPlaceholder', {})"
                    :aria-label="t('webui.recipes.tagsLabel', {})"
                    data-testid="recipe-inline-editor-input"
                    @keydown="onTagKeydown"
                  />
                </div>
                <p v-if="tagValidationError" class="m-0 mt-1.5 text-xs text-danger" role="alert" data-testid="recipe-tag-error">
                  {{ tagValidationError }}
                </p>
                <div class="mt-2 flex justify-end gap-1.5">
                  <button type="button" class="lm-inline-cancel-btn" @click="closeEditor">
                    {{ t('common.actions.cancel', {}) }}
                  </button>
                  <button
                    type="button"
                    class="lm-inline-save-btn"
                    :disabled="saveDisabled"
                    data-testid="recipe-inline-save"
                    @click="saveInline"
                  >
                    {{ t('common.actions.save', {}) }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Primary actions -->
            <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 pb-1" data-testid="recipe-detail-actions">
              <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                <!-- Send recipe split CTA -->
                <div class="inline-flex">
                  <button
                    type="button"
                    class="inline-flex h-[36px] items-center gap-1.5 rounded-l-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
                    :disabled="!stats.nonExcluded || actions.standalone.value"
                    :title="
                      actions.standalone.value
                        ? t('webui.recipes.standaloneDisabledTip', {})
                        : stats.nonExcluded
                          ? t('webui.recipes.sendRecipe', {})
                          : t('recipes.loraStatus.none', {})
                    "
                    data-testid="recipe-detail-send-primary"
                    @click="(e) => actions.sendRecipeSyntax(props.recipeId, 'append', e)"
                  >
                    <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                    <span>{{ t('webui.recipes.sendRecipe', {}) }}</span>
                  </button>
                  <DropdownMenuRoot v-model:open="sendMenuOpen">
                    <DropdownMenuTrigger as-child>
                      <button
                        type="button"
                        class="grid h-[36px] w-8 place-items-center rounded-r-lg border-l border-accent-ink/20 bg-accent text-accent-ink transition-colors hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
                        :disabled="!stats.nonExcluded || actions.standalone.value"
                        :aria-label="t('uiHelpers.nodeSelector.append', {})"
                        :title="actions.standalone.value ? t('webui.recipes.standaloneDisabledTip', {}) : t('webui.recipes.sendRecipe', {})"
                        data-testid="recipe-detail-send-caret"
                      >
                        <ChevronDown :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuPortal>
                      <DropdownMenuContent align="start" :side-offset="4" :collision-padding="10" :class="menuContentClass">
                        <DropdownMenuItem :class="menuItemClass" data-testid="recipe-send-mode-append" @select="actions.sendRecipeSyntax(props.recipeId, 'append')">
                          {{ t('uiHelpers.nodeSelector.append', {}) }}
                        </DropdownMenuItem>
                        <DropdownMenuItem :class="menuItemClass" data-testid="recipe-send-mode-replace" @select="actions.sendRecipeSyntax(props.recipeId, 'replace')">
                          {{ t('uiHelpers.nodeSelector.replace', {}) }}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenuPortal>
                  </DropdownMenuRoot>
                </div>

                <div class="inline-flex">
                  <button
                    type="button"
                    class="inline-flex h-[36px] items-center gap-1.5 rounded-l-lg border border-r-0 border-line-strong bg-transparent px-2.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                    :disabled="!stats.nonExcluded"
                    :title="t('webui.recipes.copySyntax', {})"
                    data-testid="recipe-detail-copy-syntax"
                    @click="actions.copySyntax(props.recipeId)"
                  >
                    <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
                    <span>{{ t('settings.about.copy', {}) }}</span>
                  </button>
                  <DropdownMenuRoot v-model:open="copyMenuOpen">
                    <DropdownMenuTrigger as-child>
                      <button
                        type="button"
                        class="grid h-[36px] w-7 place-items-center rounded-r-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                        :aria-label="t('settings.about.copy', {})"
                        :title="t('webui.recipes.copySyntax', {})"
                        aria-haspopup="menu"
                        data-testid="recipe-detail-copy-menu"
                      >
                        <ChevronDown :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuPortal>
                      <DropdownMenuContent align="start" :side-offset="4" :collision-padding="10" :class="menuContentClass">
                        <DropdownMenuItem :class="menuItemClass" :disabled="!promptCopyText.trim()" data-testid="recipe-copy-menu-prompt" @select="copyText(promptCopyText, 'prompt')">
                          <Copy :size="14" :stroke-width="1.8" :class="menuIconClass" aria-hidden="true" />
                          <span class="flex-1">{{ t('webui.detail.copyPrompt', {}) }}</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem :class="menuItemClass" :disabled="!negativeCopyText.trim()" data-testid="recipe-copy-menu-negative" @select="copyText(negativeCopyText, 'negative')">
                          <Copy :size="14" :stroke-width="1.8" :class="menuIconClass" aria-hidden="true" />
                          <span class="flex-1">{{ t('webui.detail.copyNegativePrompt', {}) }}</span>
                        </DropdownMenuItem>
                        <DropdownMenuSeparator class="my-1 h-px bg-[var(--lm-menu-sep)]" />
                        <DropdownMenuCheckboxItem
                          :model-value="stripLoraOnCopy"
                          :class="menuItemClass"
                          :title="t('webui.recipes.stripLoraTooltip', {})"
                          data-testid="recipe-strip-lora-menu-toggle"
                          @update:model-value="setStripLoraOnCopy"
                        >
                          <span class="w-3.5 flex-none" aria-hidden="true">
                            <Check v-if="stripLoraOnCopy" :size="14" :stroke-width="1.8" class="text-accent" />
                          </span>
                          <span class="flex-1">{{ t('webui.recipes.stripLoraLabel', {}) }}</span>
                        </DropdownMenuCheckboxItem>
                      </DropdownMenuContent>
                    </DropdownMenuPortal>
                  </DropdownMenuRoot>
                </div>

                <button
                  type="button"
                  class="grid size-[36px] place-items-center rounded-lg border border-line-strong bg-transparent transition-colors hover:bg-hover"
                  :class="recipe.favorite ? 'text-gold' : 'text-ink-soft'"
                  :aria-label="t(recipe.favorite ? 'webui.recipes.favoriteRemove' : 'webui.recipes.favoriteAdd', {})"
                  :title="t(recipe.favorite ? 'webui.recipes.favoriteRemove' : 'webui.recipes.favoriteAdd', {})"
                  :aria-pressed="recipe.favorite ? 'true' : 'false'"
                  data-testid="recipe-detail-favorite"
                  @click="actions.toggleFavorite(recipe)"
                >
                  <Star :size="14" :stroke-width="1.8" :fill="recipe.favorite ? 'currentColor' : 'none'" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                class="ml-auto grid size-[36px] place-items-center rounded-lg border border-line-strong bg-transparent text-ink-soft transition-colors hover:border-danger/45 hover:bg-danger/10 hover:text-danger focus-visible:border-danger/45 focus-visible:text-danger focus-visible:outline-none"
                :aria-label="t('common.actions.delete', {})"
                :title="t('recipes.actions.deleteRecipeWithShortcut', {})"
                aria-keyshortcuts="Delete"
                data-testid="recipe-detail-delete"
                @click="actions.openDelete([props.recipeId])"
              >
                <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
              </button>
            </div>

            <!-- Overview body -->
            <div class="flex flex-1 flex-col" data-testid="recipe-detail-body">
              <!-- Base model context card -->
              <section class="lm-ov-context mt-2.5" data-testid="recipe-detail-context-panel">
                <div
                  v-if="editingField !== 'base'"
                  class="lm-context-row lm-context-row--three lm-lowfreq-row"
                  data-testid="recipe-detail-base-section"
                >
                  <span class="lm-context-label">{{ t('webui.detail.baseModelLabel', {}) }}</span>
                  <div class="min-w-0">
                    <span
                      v-if="recipeBaseModel"
                      class="lm-t-label inline-flex h-7 max-w-full items-center font-semibold text-accent"
                      :title="recipeBaseModel"
                      data-testid="recipe-base-chip"
                    >
                      <span class="truncate">{{ recipeBaseModel }}</span>
                    </span>
                    <span
                      v-else
                      class="lm-t-label inline-flex h-7 max-w-full items-center font-semibold text-muted"
                      data-testid="recipe-base-unknown"
                    >{{ t('modals.model.metadata.unknown', {}) }}</span>
                  </div>
                  <button
                    type="button"
                    class="lm-field-edit-btn lm-lowfreq-edit-btn"
                    :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.detail.baseModelLabel', {}) })"
                    :title="t('webui.recipes.editFieldAria', { field: t('webui.detail.baseModelLabel', {}) })"
                    data-testid="recipe-edit-base-btn"
                    @click="startEdit('base')"
                  >
                    <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                </div>
                <div v-else class="py-1.5" data-testid="recipe-inline-base">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <BaseModelCombobox
                      ref="baseComboRef"
                      api-prefix="recipes"
                      v-model="baseDraft"
                      :inference-text="recipeBaseInferenceText"
                      input-testid="recipe-inline-editor-input"
                      input-id="recipe-base-input"
                      list-testid="recipe-base-options"
                      option-testid="recipe-base-option"
                      @submit="saveInline"
                    />
                    <button type="button" class="lm-inline-cancel-btn" @click="closeEditor">
                      {{ t('common.actions.cancel', {}) }}
                    </button>
                    <button
                      type="button"
                      class="lm-inline-save-btn"
                      :disabled="saveDisabled"
                      data-testid="recipe-inline-save"
                      @click="saveInline"
                    >
                      {{ t('common.actions.save', {}) }}
                    </button>
                  </div>
                  <p v-if="inlineError" class="m-0 mt-1.5 text-xs text-danger" role="alert">{{ inlineError }}</p>
                </div>
              </section>

              <!-- Generation parameters: flat peer sections Params -> Prompt -> Negative -->
              <section class="lm-ov-text-block" data-testid="recipe-detail-params">
                <div class="flex min-h-7 items-center justify-between gap-2">
                  <h2 class="lm-t-base m-0 font-sans font-semibold text-ink">{{ t('webui.recipes.parametersLabel', {}) }}</h2>
                  <button
                    type="button"
                    :class="iconActionClass"
                    :disabled="!paramsItems.length || actions.standalone.value"
                    :aria-label="t('webui.detail.sendParamsToWorkflow', {})"
                    :title="actions.standalone.value ? t('webui.recipes.standaloneDisabledTip', {}) : t('webui.detail.sendParamsToWorkflow', {})"
                    data-testid="recipe-params-send"
                    @click="(e) => actions.sendGenParams(recipe?.gen_params, e)"
                  >
                    <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                </div>
                <div class="mt-1.5 flex flex-wrap items-baseline gap-x-3.5 gap-y-1.5">
                  <template v-if="paramsItems.length">
                    <span v-for="item in paramsItems" :key="item.key" class="inline-flex items-baseline gap-1">
                      <span class="lm-t-label shrink-0 text-subtle">{{ t(item.labelKey, {}) }}:</span>
                      <span class="lm-t-label shrink-0 font-mono font-medium text-ink">{{ item.value }}</span>
                    </span>
                  </template>
                  <span v-else class="lm-t-label text-muted">—</span>
                </div>
              </section>

              <!-- Prompt -->
              <section class="lm-ov-text-block" data-testid="recipe-detail-prompt-section">
                <div class="flex min-h-7 flex-wrap items-center justify-between gap-2">
                  <h2 class="lm-t-base m-0 font-sans font-semibold text-ink">{{ t('webui.detail.promptLabel', {}) }}</h2>
                  <div class="flex items-center gap-0.5">
                    <button
                      type="button"
                      :class="iconActionClass"
                      :disabled="!promptCopyText.trim() || actions.standalone.value"
                      :aria-label="t('webui.detail.sendPromptToWorkflow', {})"
                      :title="actions.standalone.value ? t('webui.recipes.standaloneDisabledTip', {}) : t('webui.detail.sendPromptToWorkflow', {})"
                      data-testid="recipe-prompt-send"
                      @click="(e) => actions.sendPromptText(promptCopyText, false, e)"
                    >
                      <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      :class="iconActionClass"
                      :disabled="!promptCopyText.trim()"
                      :aria-label="t('webui.detail.copyPrompt', {})"
                      :title="t('webui.detail.copyPrompt', {})"
                      data-testid="recipe-prompt-copy"
                      @click="copyText(promptCopyText, 'prompt')"
                    >
                      <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <button
                      v-if="editingField !== 'prompt'"
                      type="button"
                      class="lm-field-edit-btn lm-edit-btn-quiet"
                      :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.detail.promptLabel', {}) })"
                      :title="t('webui.recipes.editFieldAria', { field: t('webui.detail.promptLabel', {}) })"
                      data-testid="recipe-edit-prompt-btn"
                      @click="startEdit('prompt')"
                    >
                      <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <template v-if="editingField !== 'prompt'">
                  <div class="lm-fade-host" :class="{ 'is-clamped': !promptExpanded && promptOverflow }">
                    <p
                      ref="promptBodyEl"
                      class="lm-ov-notes-body"
                      :class="{ 'lm-text-clamp-4': !promptExpanded }"
                      data-testid="recipe-prompt-text"
                    >{{ origPrompt || '—' }}</p>
                  </div>
                  <button
                    v-if="promptOverflow || promptExpanded"
                    type="button"
                    class="lm-text-link-btn"
                    :aria-expanded="promptExpanded ? 'true' : 'false'"
                    data-testid="recipe-prompt-toggle"
                    @click="promptExpanded = !promptExpanded"
                  >{{ promptExpanded ? t('modals.model.notes.showLess', {}) : t('modals.model.notes.showMore', {}) }}</button>
                </template>
                <div v-else class="mt-1.5" data-testid="recipe-inline-prompt">
                  <textarea
                    v-model="promptDraft"
                    rows="5"
                    class="lm-inline-textarea"
                    :aria-label="t('webui.detail.promptLabel', {})"
                    @keydown.esc.stop.prevent="closeEditor"
                    data-testid="recipe-prompt-textarea"
                  />
                  <p v-if="inlineError" class="m-0 mt-1.5 text-xs text-danger" role="alert">{{ inlineError }}</p>
                  <div class="mt-2 flex justify-end gap-1.5">
                    <button type="button" class="lm-inline-cancel-btn" @click="closeEditor">
                      {{ t('common.actions.cancel', {}) }}
                    </button>
                    <button
                      type="button"
                      class="lm-inline-save-btn"
                      :disabled="saveDisabled"
                      data-testid="recipe-inline-save"
                      @click="saveInline"
                    >
                      {{ t('common.actions.save', {}) }}
                    </button>
                  </div>
                </div>
              </section>

              <!-- Negative -->
              <section class="lm-ov-text-block" data-testid="recipe-detail-negative-section">
                <div class="flex min-h-7 flex-wrap items-center justify-between gap-2">
                  <h2 class="lm-t-base m-0 font-sans font-semibold text-ink">{{ t('webui.detail.negativePrompt', {}) }}</h2>
                  <div class="flex items-center gap-0.5">
                    <button
                      type="button"
                      :class="iconActionClass"
                      :disabled="!negativeCopyText.trim() || actions.standalone.value"
                      :aria-label="t('webui.detail.sendNegativePromptToWorkflow', {})"
                      :title="actions.standalone.value ? t('webui.recipes.standaloneDisabledTip', {}) : t('webui.detail.sendNegativePromptToWorkflow', {})"
                      data-testid="recipe-negative-send"
                      @click="(e) => actions.sendPromptText(negativeCopyText, true, e)"
                    >
                      <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      :class="iconActionClass"
                      :disabled="!negativeCopyText.trim()"
                      :aria-label="t('webui.detail.copyNegativePrompt', {})"
                      :title="t('webui.detail.copyNegativePrompt', {})"
                      data-testid="recipe-negative-copy"
                      @click="copyText(negativeCopyText, 'negative')"
                    >
                      <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                    <button
                      v-if="editingField !== 'negative'"
                      type="button"
                      class="lm-field-edit-btn lm-edit-btn-quiet"
                      :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.detail.negativePrompt', {}) })"
                      :title="t('webui.recipes.editFieldAria', { field: t('webui.detail.negativePrompt', {}) })"
                      data-testid="recipe-edit-negative-btn"
                      @click="startEdit('negative')"
                    >
                      <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <template v-if="editingField !== 'negative'">
                  <div class="lm-fade-host" :class="{ 'is-clamped': !negativeExpanded && negativeOverflow }">
                    <p
                      ref="negativeBodyEl"
                      class="lm-ov-notes-body"
                      :class="{ 'lm-text-clamp-4': !negativeExpanded }"
                      data-testid="recipe-negative-text"
                    >{{ origNegative || '—' }}</p>
                  </div>
                  <button
                    v-if="negativeOverflow || negativeExpanded"
                    type="button"
                    class="lm-text-link-btn"
                    :aria-expanded="negativeExpanded ? 'true' : 'false'"
                    data-testid="recipe-negative-toggle"
                    @click="negativeExpanded = !negativeExpanded"
                  >{{ negativeExpanded ? t('modals.model.notes.showLess', {}) : t('modals.model.notes.showMore', {}) }}</button>
                </template>
                <div v-else class="mt-1.5" data-testid="recipe-inline-negative">
                  <textarea
                    v-model="negativeDraft"
                    rows="3"
                    class="lm-inline-textarea"
                    :aria-label="t('webui.detail.negativePrompt', {})"
                    @keydown.esc.stop.prevent="closeEditor"
                    data-testid="recipe-negative-textarea"
                  />
                  <p v-if="inlineError" class="m-0 mt-1.5 text-xs text-danger" role="alert">{{ inlineError }}</p>
                  <div class="mt-2 flex justify-end gap-1.5">
                    <button type="button" class="lm-inline-cancel-btn" @click="closeEditor">
                      {{ t('common.actions.cancel', {}) }}
                    </button>
                    <button
                      type="button"
                      class="lm-inline-save-btn"
                      :disabled="saveDisabled"
                      data-testid="recipe-inline-save"
                      @click="saveInline"
                    >
                      {{ t('common.actions.save', {}) }}
                    </button>
                  </div>
                </div>
              </section>

              <!-- Resources -->
              <section class="mt-3 min-w-0" data-testid="recipe-detail-resources">
                <div class="flex min-h-7 items-center justify-between gap-2">
                  <h2 class="lm-t-base m-0 font-sans font-semibold text-ink">
                    {{ t('webui.recipes.resourcesLabel', {}) }}
                    <span v-if="resourceCount" class="lm-t-micro ml-1.5 font-mono font-normal text-subtle">{{ resourceCount }}</span>
                  </h2>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <button
                      v-if="stats.downloadableMissingCount > 0"
                      type="button"
                      class="lm-t-badge inline-flex items-center gap-1 rounded bg-danger/10 px-1.5 py-0.5 font-medium text-danger transition-colors hover:bg-danger/20"
                      :disabled="batchSummaryState.running || isRecipeMissingBatchActiveFor(recipe.id)"
                      :title="t('recipes.status.downloadMissingTooltip', {})"
                      :aria-label="t('recipes.status.downloadMissing', { count: stats.downloadableMissingCount })"
                      data-testid="recipe-download-missing"
                      @click="actions.openDownloadMissingForRecipe(recipe)"
                    >
                      <LoaderCircle v-if="isRecipeMissingBatchActiveFor(recipe.id)" :size="12" :stroke-width="2" class="animate-spin" aria-hidden="true" />
                      <Download v-else :size="12" :stroke-width="2" aria-hidden="true" />
                      {{ isRecipeMissingBatchActiveFor(recipe.id) ? t('webui.detail.versions.downloading', {}) : t('recipes.status.missingCount', { count: stats.downloadableMissingCount }) }}
                    </button>
                    <span
                      v-if="stats.deleted > 0"
                      class="lm-t-badge rounded bg-surface-2 px-1.5 py-0.5 text-muted"
                      :title="t('recipes.resources.deletedTooltip', {})"
                    >{{ t('recipes.status.deletedCount', { count: stats.deleted }) }}</span>
                    <span
                      v-if="stats.total > 0 && stats.missing === 0 && stats.deleted === 0 && (!recipe.checkpoint || recipe.checkpoint.inLibrary)"
                      class="lm-t-badge rounded bg-success/15 px-1.5 py-0.5 font-medium text-success"
                    >{{ t('recipes.status.ready', {}) }}</span>
                  </div>
                </div>

                <RecipeBatchDownloadBanner :recipe-id="recipe.id" />

                <div class="mt-1 divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
                  <!-- Checkpoint -->
                  <div v-if="recipe.checkpoint">
                    <div
                      class="recipe-resource-row relative flex min-h-[50px] items-center gap-2.5 px-3.5 py-2"
                      :class="isLocalRowNavigable(recipe.checkpoint) ? 'cursor-pointer transition-colors hover:bg-hover/40' : ''"
                      data-testid="recipe-resource-checkpoint"
                      @click="onLocalRowClick('checkpoints', recipe.checkpoint, $event)"
                    >
                      <button
                        v-if="isLocalRowNavigable(recipe.checkpoint)"
                        type="button"
                        class="recipe-resource-open absolute inset-0 rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
                        :aria-label="t('recipes.resources.openCheckpointDetails', { name: checkpointDisplayName(recipe.checkpoint) })"
                        data-testid="recipe-resource-checkpoint-open"
                        @click.stop="openLocalModelDetail('checkpoints', recipe.checkpoint)"
                      />
                      <span class="grid size-8 flex-none place-items-center rounded-md bg-surface-2 text-muted">
                        <Workflow :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </span>
                      <div class="flex min-w-0 flex-1 items-center gap-1.5">
                        <span class="lm-t-label truncate font-medium text-ink" :title="checkpointDisplayName(recipe.checkpoint)">
                          {{ checkpointDisplayName(recipe.checkpoint) }}
                        </span>
                        <a
                          v-if="civitaiResourceUrl(recipe.checkpoint)"
                          :href="civitaiResourceUrl(recipe.checkpoint) || undefined"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="grid size-6 flex-none place-items-center rounded text-subtle transition-colors hover:bg-hover hover:text-accent"
                          :title="t('recipes.resources.viewOnCivitai', {})"
                          :aria-label="t('recipes.resources.viewOnCivitai', {})"
                          data-testid="recipe-checkpoint-civitai-link"
                          @click.stop
                        >
                          <ExternalLink :size="12" :stroke-width="2" aria-hidden="true" />
                        </a>
                      </div>
                      <span
                        v-if="checkpointChipState(recipe.checkpoint)"
                        class="lm-t-badge flex-none rounded px-1.5 py-0.5 font-medium"
                        :class="statusChipClass(checkpointChipState(recipe.checkpoint)?.kind)"
                        :title="statusChipTitle(checkpointChipState(recipe.checkpoint)?.kind, true)"
                      >{{ checkpointChipState(recipe.checkpoint)?.label }}</span>

                      <div v-if="!isResourceDownloading(checkpointRowDownloadKey)" class="flex flex-none items-center gap-0.5">
                        <button
                          v-if="recipe.checkpoint.inLibrary && recipe.checkpoint.reconnectSnapshot"
                          type="button"
                          :class="[rowTextBtnClass, 'text-accent hover:bg-accent-soft']"
                          :title="undoReconnectTooltip(recipe.checkpoint.reconnectSnapshot, true)"
                          :aria-label="undoReconnectTooltip(recipe.checkpoint.reconnectSnapshot, true)"
                          data-testid="recipe-checkpoint-undo-inline"
                          @click.stop="undoCheckpointReconnect"
                        >
                          <Undo2 :size="12" :stroke-width="2" aria-hidden="true" />
                          {{ t('recipes.resources.undoReconnect', {}) }}
                        </button>
                        <button
                          v-if="recipe.checkpoint.inLibrary && recipe.checkpoint.localPath"
                          type="button"
                          class="grid size-7 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          :disabled="actions.standalone.value"
                          :title="actions.standalone.value ? t('webui.recipes.standaloneDisabledTip', {}) : t('recipes.actions.sendCheckpoint', {})"
                          :aria-label="t('recipes.actions.sendCheckpoint', {})"
                          data-testid="recipe-checkpoint-send"
                          @click.stop="actions.sendCheckpointToWorkflow(recipe.checkpoint, $event)"
                        >
                          <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                        </button>
                        <button
                          v-if="isRecipeResourceDownloadable(recipe.checkpoint)"
                          type="button"
                          :class="[rowTextBtnClass, 'text-accent hover:bg-accent-soft']"
                          :title="t('recipes.resources.download', {})"
                          data-testid="recipe-checkpoint-download"
                          @click.stop="startResourceDownload('checkpoint', recipe.checkpoint)"
                        >
                          {{ t('recipes.resources.download', {}) }}
                        </button>
                        <button
                          v-if="!recipe.checkpoint.inLibrary"
                          type="button"
                          :class="[rowTextBtnClass, reconnectTarget === 'checkpoint' ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-ink']"
                          :title="t('recipes.resources.reconnectCheckpointTooltip', {})"
                          :aria-expanded="reconnectTarget === 'checkpoint' ? 'true' : 'false'"
                          data-testid="recipe-checkpoint-reconnect-btn"
                          @click.stop="openReconnect('checkpoint')"
                        >
                          {{ t('recipes.resources.reconnect', {}) }}
                        </button>
                      </div>
                    </div>

                    <RecipeInlineDownloadStatus
                      v-if="isResourceDownloading(checkpointRowDownloadKey) || hasResourceError(checkpointRowDownloadKey)"
                      :download-key="checkpointRowDownloadKey"
                      :preparing="preparingDownloadKeys.has(checkpointRowDownloadKey)"
                      :state="inlineForKey(checkpointRowDownloadKey)"
                      :fallback-url="civitaiResourceUrl(recipe.checkpoint)"
                      @retry="startResourceDownload('checkpoint', recipe.checkpoint)"
                    />

                    <!-- Checkpoint inline reconnect -->
                    <div
                      v-if="reconnectTarget === 'checkpoint'"
                      class="space-y-2 border-t border-line bg-ground/50 px-3.5 py-3"
                      data-testid="recipe-checkpoint-reconnect-panel"
                    >
                      <p class="m-0 text-xs text-muted">{{ t('recipes.resources.checkpointReconnectInstructions', {}) }}</p>
                      <input
                        v-model="reconnectQuery"
                        type="text"
                        class="h-8 w-full rounded-md border border-line-strong bg-ground px-2.5 text-xs text-ink outline-none focus:border-accent"
                        :disabled="reconnectBusy"
                        :placeholder="t('recipes.resources.checkpointReconnectPlaceholder', {})"
                        :aria-label="t('webui.recipes.reconnectQueryAria', {})"
                        data-testid="recipe-reconnect-input"
                        @keydown.enter.prevent="submitReconnectInput"
                      />
                      <p v-if="reconnectError" class="m-0 text-xs text-danger" role="alert" data-testid="recipe-reconnect-error">{{ reconnectError }}</p>
                      <p v-if="suggestionsLoading" class="m-0 text-xs text-muted">{{ t('recipes.resources.reconnectSuggestionsLoading', {}) }}</p>
                      <p v-else-if="!suggestions.length && !reconnectError" class="m-0 text-xs text-muted">{{ t('recipes.resources.checkpointReconnectSuggestionsEmpty', {}) }}</p>
                      <div v-if="suggestions.length" class="max-h-40 space-y-0.5 overflow-y-auto">
                        <button
                          v-for="s in suggestions"
                          :key="s.target_name || s.file_path || ''"
                          type="button"
                          class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-hover disabled:opacity-50"
                          :disabled="reconnectBusy"
                          data-testid="recipe-reconnect-suggestion"
                          @click.stop="applyCheckpointReconnect(s.target_name || suggestionLabel(s))"
                        >
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-ink">{{ suggestionLabel(s) }}</span>
                            <span v-if="s.base_model" class="lm-t-micro block truncate text-muted">{{ s.base_model }}</span>
                          </span>
                        </button>
                      </div>
                      <div class="flex items-center justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          class="lm-inline-cancel-btn"
                          :disabled="reconnectBusy"
                          data-testid="recipe-reconnect-cancel"
                          @click.stop="closeReconnect"
                        >
                          {{ t('common.actions.cancel', {}) }}
                        </button>
                        <button
                          type="button"
                          class="lm-inline-save-btn"
                          :disabled="reconnectBusy || !reconnectQuery.trim()"
                          data-testid="recipe-reconnect-confirm"
                          @click.stop="submitReconnectInput"
                        >
                          {{ t('recipes.resources.reconnect', {}) }}
                        </button>
                      </div>
                    </div>
                  </div>

                  <!-- LoRAs -->
                  <div v-for="(lora, idx) in recipe.loras || []" :key="`${idx}-${lora.file_name || lora.name}`">
                    <div
                      class="recipe-resource-row relative flex min-h-[50px] items-center gap-2.5 px-3.5 py-2"
                      :class="[lora.exclude ? 'opacity-60' : '', isLocalRowNavigable(lora) ? 'cursor-pointer transition-colors hover:bg-hover/40' : '']"
                      data-testid="recipe-resource-lora"
                      @click="onLocalRowClick('loras', lora, $event)"
                    >
                      <button
                        v-if="isLocalRowNavigable(lora)"
                        type="button"
                        class="recipe-resource-open absolute inset-0 rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
                        :aria-label="t('recipes.resources.openLoraDetails', { name: loraDisplayName(lora) })"
                        data-testid="recipe-resource-lora-open"
                        @click.stop="openLocalModelDetail('loras', lora)"
                      />
                      <template v-if="lora.preview_url && !failedLoraPreviews.has(lora.preview_url)">
                        <video
                          v-if="isVideoPreviewUrl(lora.preview_url)"
                          :src="videoFirstFrameUrl(runtime.mediaUrl(lora.preview_url))"
                          class="size-8 flex-none rounded-md border border-line object-cover"
                          muted
                          playsinline
                          preload="metadata"
                          aria-hidden="true"
                          data-testid="recipe-lora-video-thumbnail"
                          @error="markLoraPreviewFailed(lora.preview_url)"
                        />
                        <img
                          v-else
                          :src="runtime.mediaUrl(lora.preview_url)"
                          :alt="loraDisplayName(lora)"
                          class="size-8 flex-none rounded-md border border-line object-cover"
                          loading="lazy"
                          data-testid="recipe-lora-image-thumbnail"
                          @error="markLoraPreviewFailed(lora.preview_url)"
                        />
                      </template>
                      <span v-else class="grid size-8 flex-none place-items-center rounded-md bg-surface-2 text-muted">
                        <Layers :size="14" :stroke-width="1.8" aria-hidden="true" />
                      </span>
                      <div class="flex min-w-0 flex-1 items-center gap-1.5">
                        <span class="lm-t-label truncate text-ink" :title="loraDisplayName(lora)">{{ loraDisplayName(lora) }}</span>
                        <span class="flex-none font-mono text-xs tabular-nums text-muted">{{ formatStrength(loraStrength(lora)) }}</span>
                        <a
                          v-if="civitaiResourceUrl(lora)"
                          :href="civitaiResourceUrl(lora) || undefined"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="grid size-6 flex-none place-items-center rounded text-subtle transition-colors hover:bg-hover hover:text-accent"
                          :title="t('recipes.resources.viewOnCivitai', {})"
                          :aria-label="t('recipes.resources.viewOnCivitai', {})"
                          data-testid="recipe-lora-civitai-link"
                          @click.stop
                        >
                          <ExternalLink :size="12" :stroke-width="2" aria-hidden="true" />
                        </a>
                      </div>

                      <span
                        v-if="lora.exclude"
                        class="lm-t-badge flex-none rounded bg-surface-2 px-1.5 py-0.5 font-medium text-muted"
                      >{{ t('webui.recipes.excludedChip', {}) }}</span>
                      <span
                        v-else-if="loraChipState(lora)"
                        class="lm-t-badge flex-none rounded px-1.5 py-0.5 font-medium"
                        :class="statusChipClass(loraChipState(lora)?.kind)"
                        data-testid="recipe-lora-status-chip"
                        :title="statusChipTitle(loraChipState(lora)?.kind, false)"
                      >{{ loraChipState(lora)?.label }}</span>

                      <div v-if="!isResourceDownloading(loraRowDownloadKey(idx))" class="flex flex-none items-center gap-0.5">
                        <button
                          v-if="lora.inLibrary && lora.reconnectSnapshot"
                          type="button"
                          :class="[rowTextBtnClass, 'text-accent hover:bg-accent-soft']"
                          :title="undoReconnectTooltip(lora.reconnectSnapshot, false)"
                          :aria-label="undoReconnectTooltip(lora.reconnectSnapshot, false)"
                          data-testid="recipe-lora-undo-inline"
                          @click.stop="undoLoraReconnect(idx)"
                        >
                          <Undo2 :size="12" :stroke-width="2" aria-hidden="true" />
                          {{ t('recipes.resources.undoReconnect', {}) }}
                        </button>

                        <template v-if="lora.inLibrary && !lora.exclude">
                          <button
                            type="button"
                            class="grid size-7 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                            :disabled="actions.standalone.value"
                            :aria-label="t('recipes.resources.sendLoraTooltip', {})"
                            :title="actions.standalone.value ? t('webui.recipes.standaloneDisabledTip', {}) : t('recipes.resources.sendLoraTooltip', {})"
                            data-testid="recipe-lora-row-send"
                            @click.stop="actions.sendSingleLoraToken(props.recipeId, idx)"
                          >
                            <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            class="grid size-7 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
                            :aria-label="t('recipes.resources.copyLoraSyntaxTooltip', {})"
                            :title="t('recipes.resources.copyLoraSyntaxTooltip', {})"
                            data-testid="recipe-lora-row-copy"
                            @click.stop="actions.copySyntax(props.recipeId, idx)"
                          >
                            <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
                          </button>
                        </template>

                        <button
                          v-if="isRecipeResourceDownloadable(lora)"
                          type="button"
                          :class="[rowTextBtnClass, 'text-accent hover:bg-accent-soft']"
                          :title="t('recipes.resources.downloadLoraTooltip', {})"
                          data-testid="recipe-lora-download"
                          @click.stop="startResourceDownload('lora', lora, idx)"
                        >
                          {{ t('recipes.resources.download', {}) }}
                        </button>
                        <button
                          v-if="!lora.inLibrary"
                          type="button"
                          :class="[rowTextBtnClass, reconnectTarget === idx ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-ink']"
                          :title="t('recipes.resources.reconnectTooltip', {})"
                          :aria-expanded="reconnectTarget === idx ? 'true' : 'false'"
                          :data-testid="`recipe-lora-reconnect-${idx}`"
                          @click.stop="openReconnect(idx)"
                        >
                          {{ t('recipes.resources.reconnect', {}) }}
                        </button>
                      </div>
                    </div>

                    <RecipeInlineDownloadStatus
                      v-if="isResourceDownloading(loraRowDownloadKey(idx)) || hasResourceError(loraRowDownloadKey(idx))"
                      :download-key="loraRowDownloadKey(idx)"
                      :preparing="preparingDownloadKeys.has(loraRowDownloadKey(idx))"
                      :state="inlineForKey(loraRowDownloadKey(idx))"
                      :fallback-url="civitaiResourceUrl(lora)"
                      @retry="startResourceDownload('lora', lora, idx)"
                    />

                    <!-- LoRA inline reconnect -->
                    <div
                      v-if="reconnectTarget === idx"
                      class="space-y-2 border-t border-line bg-ground/50 px-3.5 py-3"
                      data-testid="recipe-lora-reconnect-panel"
                    >
                      <p class="m-0 text-xs text-muted">
                        {{ t('recipes.resources.reconnectInstructions', {}) }}
                        <span class="lm-t-micro mt-0.5 block font-mono text-subtle">{{ t('recipes.resources.reconnectExample', {}) }}</span>
                      </p>
                      <input
                        v-model="reconnectQuery"
                        type="text"
                        class="h-8 w-full rounded-md border border-line-strong bg-ground px-2.5 text-xs text-ink outline-none focus:border-accent"
                        :disabled="reconnectBusy"
                        :placeholder="t('recipes.resources.reconnectPlaceholder', {})"
                        :aria-label="t('webui.recipes.reconnectQueryAria', {})"
                        data-testid="recipe-reconnect-input"
                        @keydown.enter.prevent="submitReconnectInput"
                      />
                      <p v-if="reconnectError" class="m-0 text-xs text-danger" role="alert" data-testid="recipe-reconnect-error">{{ reconnectError }}</p>
                      <p v-if="suggestionsLoading" class="m-0 text-xs text-muted">{{ t('recipes.resources.reconnectSuggestionsLoading', {}) }}</p>
                      <p v-else-if="!suggestions.length && !reconnectError" class="m-0 text-xs text-muted">{{ t('recipes.resources.reconnectSuggestionsEmpty', {}) }}</p>
                      <div v-if="suggestions.length" class="max-h-44 space-y-0.5 overflow-y-auto">
                        <button
                          v-for="s in suggestions"
                          :key="s.target_name || s.file_path || ''"
                          type="button"
                          class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-hover disabled:opacity-50"
                          :disabled="reconnectBusy"
                          data-testid="recipe-reconnect-suggestion"
                          @click.stop="applyLoraReconnect(idx, s.target_name || suggestionLabel(s))"
                        >
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-ink">{{ suggestionLabel(s) }}</span>
                            <span class="lm-t-micro block truncate text-muted">
                              {{ [s.base_model, s.file_name].filter(Boolean).join(' · ') }}
                            </span>
                          </span>
                        </button>
                      </div>
                      <div class="flex items-center justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          class="lm-inline-cancel-btn"
                          :disabled="reconnectBusy"
                          data-testid="recipe-reconnect-cancel"
                          @click.stop="closeReconnect"
                        >
                          {{ t('common.actions.cancel', {}) }}
                        </button>
                        <button
                          type="button"
                          class="lm-inline-save-btn"
                          :disabled="reconnectBusy || !reconnectQuery.trim()"
                          data-testid="recipe-reconnect-confirm"
                          @click.stop="submitReconnectInput"
                        >
                          {{ t('recipes.resources.reconnect', {}) }}
                        </button>
                      </div>
                    </div>
                  </div>

                  <p v-if="!(recipe.loras || []).length && !recipe.checkpoint" class="m-0 px-3.5 py-4 text-xs text-muted">
                    {{ t('recipes.loraStatus.none', {}) }}
                  </p>
                </div>
              </section>

              <!-- Meta footer: clickable file location on the left, ID + copy on the right -->
              <div class="mt-auto pt-4">
                <div class="lm-hash-footnote" data-testid="recipe-detail-footer">
                  <button
                    v-if="folderLocationLabel"
                    type="button"
                    class="lm-t-micro inline-flex min-w-0 max-w-[68%] items-center gap-1.5 rounded px-1 py-0.5 font-mono text-subtle transition-colors hover:bg-hover hover:text-accent"
                    :title="folderLocationLabel"
                    :aria-label="`${t('recipes.modal.actions.openFileLocation', {})}: ${folderLocationLabel}`"
                    :disabled="locationBusy"
                    data-testid="recipe-open-location"
                    @click="onOpenLocation"
                  >
                    <FolderOpen :size="14" :stroke-width="1.8" class="shrink-0" aria-hidden="true" />
                    <span class="truncate">{{ folderLocationLabel }}</span>
                  </button>
                  <div class="ml-auto flex shrink-0 items-center gap-2">
                    <span class="inline-flex items-baseline gap-1.5">
                      <span class="lm-hash-kind">{{ t('recipes.modal.metadata.id', {}) }}</span>
                      <span class="lm-hash-value" :title="recipe.id">{{ recipe.id.slice(0, 8) }}</span>
                    </span>
                    <button
                      type="button"
                      class="grid size-6 place-items-center rounded transition-colors hover:bg-hover hover:text-ink"
                      :class="idCopied ? 'text-success' : 'text-subtle'"
                      :title="t('recipes.modal.actions.copyId', {})"
                      :aria-label="t('recipes.modal.actions.copyId', {})"
                      data-testid="recipe-copy-id"
                      @click="copyRecipeId"
                    >
                      <Check v-if="idCopied" :size="12" :stroke-width="2" aria-hidden="true" />
                      <Copy v-else :size="12" :stroke-width="2" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>

        <BackToTopButton
          :targets="[sheetEl, inspectorEl]"
          :threshold="300"
          position-class="bottom-6 right-6 z-[92]"
          data-testid="recipe-back-to-top"
        />
      </section>
    </div>
  </Teleport>

  <!-- Shared Lightbox -->
  <ShowcaseLightbox
    :open="lightboxOpen && (hasPreviewImage || isVideo)"
    :items="lightboxItems"
    :active-key="lightboxKey"
    :can-send-to-workflow="!isVideo && hasPreviewImage && !actions.standalone.value"
    @close="lightboxOpen = false"
    @reveal="blurRevealed = true"
    @send-image="onLightboxSendImage"
  />

  <DiscardChangesDialog
    :open="discardAlertOpen"
    :testids="{ dialog: 'recipe-discard-alert', cancel: 'recipe-discard-keep', accept: 'recipe-discard-confirm' }"
    @cancel="cancelDiscard"
    @confirm="onDiscardConfirm"
  />
  <NodeSelectorPopover
    :open="actions.nodeSelector.open"
    :x="actions.nodeSelector.x"
    :y="actions.nodeSelector.y"
    :mode="actions.nodeSelector.mode"
    :action-label="actions.nodeSelector.actionLabel"
    :elevated="true"
    :nodes="actions.nodeSelectorItems.value"
    :can-send-all="actions.nodeSelectorItems.value.length > 1"
    @select="(keys) => actions.onNodeSelectorSelect(keys)"
    @exclude-class="actions.onNodeExclude"
    @close="actions.nodeSelector.open = false"
  />

  <!-- In-library local model detail opened from resource rows (teleported to body so it stacks above this sheet) -->
  <Teleport to="body">
    <ModelDetailSheet
      v-if="localModelDetail"
      :open="true"
      :file-path="localModelDetail.filePath"
      :resource-kind="localModelDetail.resourceKind"
      :settings="ui.settings"
      :favorite="localModelFavorite"
      :favorite-pending="localModelFavoritePending"
      @close="localModelDetail = null"
      @toggle-favorite="onLocalModelToggleFavorite"
      @path-changed="(path) => { if (localModelDetail) { localModelDetail.filePath = path; localModelFavorite = undefined } }"
    />
  </Teleport>
</template>

<style scoped>
/* Row content stays above the full-row open button so nested controls and
   text selection work exactly as before without nesting interactive roles. */
.recipe-resource-row > :not(.recipe-resource-open) {
  position: relative;
  z-index: 2;
}

.recipe-resource-open {
  z-index: 1;
}
</style>
