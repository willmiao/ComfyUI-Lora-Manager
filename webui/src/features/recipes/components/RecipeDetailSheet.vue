<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FolderInput,
  Layers,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Send,
  Share2,
  Star,
  Trash2,
  Undo2,
  Workflow,
  X,
} from '@lucide/vue'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuRoot,
} from 'reka-ui'
import NodeSelectorPopover from '@/features/library/components/NodeSelectorPopover.vue'
import { stripLoraTags } from '@/api/workflow'
import { blurAmount, NSFW_LEVELS, shouldBlurPreview } from '@/lib/nsfw'
import { runtime } from '@/runtime/adapter'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import {
  fetchCheckpointReconnectSuggestions,
  fetchLoraReconnectSuggestions,
  fetchRecipeDetail,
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
  loraDisplayName,
  loraStrength,
  recipeLoraStats,
  recipeParameterItems,
} from '../recipeFormat'
import { useRecipeActions } from '../useRecipeActions'
import type { RecipeDetail, ReconnectSuggestion } from '../recipeTypes'
import RecipeMoveDialog from './RecipeMoveDialog.vue'
import RecipeConfirmDialog from './RecipeConfirmDialog.vue'
import ModelPreviewFallback from '@/components/ModelPreviewFallback.vue'

type EditorField = 'title' | 'tags' | 'base' | 'prompt' | 'negative'

const props = defineProps<{
  recipeId: string
}>()

const emit = defineEmits<{
  close: []
  deleted: [ids: string[]]
}>()

const toast = useToastStore()
const ui = useUiStore()
const queryClient = useQueryClient()
const actions = useRecipeActions()

const detailQuery = useQuery({
  queryKey: computed(() => ['recipes', 'detail', props.recipeId]),
  queryFn: ({ signal }) => fetchRecipeDetail(props.recipeId, signal),
  staleTime: 5_000,
})

const recipe = ref<RecipeDetail | null>(null)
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
    closeEditor()
    void recordRecipeOpen(id).catch(() => {})
    detailQuery.refetch()
  },
)

ui.detailOverlayOpen = true
onMounted(() => {
  ui.detailOverlayOpen = true
  void recordRecipeOpen(props.recipeId).catch(() => {})
})
onBeforeUnmount(() => {
  ui.detailOverlayOpen = false
})

function refreshAll(): void {
  void queryClient.invalidateQueries({ queryKey: ['recipes'] })
}

const stats = computed(() => (recipe.value ? recipeLoraStats(recipe.value) : { total: 0, ready: 0, missing: 0, deleted: 0, nonExcluded: 0, downloadableMissingCount: 0 }))
const paramsItems = computed(() => recipeParameterItems(recipe.value?.gen_params))
const isVideo = computed(() => /\.(mp4|webm)$/i.test(recipe.value?.file_path || ''))
const blurActive = ref(false)
const blurRevealed = ref(false)

watch(
  () => [recipe.value?.preview_nsfw_level, ui.settings.blur_mature_content, ui.settings.mature_blur_level],
  () => {
    blurActive.value = shouldBlurPreview(recipe.value?.preview_nsfw_level, ui.settings)
    blurRevealed.value = false
  },
  { immediate: true },
)

const effectiveBlur = computed(() => blurActive.value && !blurRevealed.value)
const blurStyle = computed(() => (effectiveBlur.value ? { '--lm-blur-px': `${blurAmount(ui.settings)}px` } : undefined))
const imageUrl = computed(() => (recipe.value?.file_url ? runtime.mediaUrl(recipe.value.file_url) : runtime.assetUrl('images/no-preview.png')))
const hasPreviewImage = computed(() => {
  const raw = String(recipe.value?.file_url || '').trim()
  return Boolean(raw) && !raw.toLowerCase().includes('no-preview.png')
})

const ratingOptions = computed(() => [
  { value: NSFW_LEVELS.PG, label: t('webui.recipes.ratingGeneral', {}) },
  { value: NSFW_LEVELS.PG13, label: t('webui.recipes.ratingTeen', {}) },
  { value: NSFW_LEVELS.R, label: t('modelCard.nsfw.matureContent', {}) },
  { value: NSFW_LEVELS.X, label: t('modelCard.nsfw.xRated', {}) },
  { value: NSFW_LEVELS.XXX, label: t('modelCard.nsfw.xxxRated', {}) },
])

const ratingSelectValue = computed(() => {
  const level = Number(recipe.value?.preview_nsfw_level || 1)
  if (level >= NSFW_LEVELS.XXX) return String(NSFW_LEVELS.XXX)
  if (level >= NSFW_LEVELS.X) return String(NSFW_LEVELS.X)
  if (level >= NSFW_LEVELS.R) return String(NSFW_LEVELS.R)
  return String(NSFW_LEVELS.PG)
})

async function onRatingChange(event: Event): Promise<void> {
  const value = Number((event.target as HTMLSelectElement).value)
  if (!recipe.value || !Number.isFinite(value)) return
  const prev = recipe.value.preview_nsfw_level
  recipe.value = { ...recipe.value, preview_nsfw_level: value }
  try {
    await updateRecipe(props.recipeId, { preview_nsfw_level: value })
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
  const incoming = raw.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean)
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
      return baseDraft.value.trim() !== (recipe.value?.base_model || '')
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
    const el = document.querySelector<HTMLElement>('[data-testid="recipe-inline-editor-input"]')
    el?.focus()
  })
}

function startEdit(field: EditorField): void {
  if (editingField.value && editingField.value !== field && inlineDirty.value) {
    discardForSwitch.value = field
    discardAlertOpen.value = true
    return
  }
  inlineError.value = ''
  tagInputDraft.value = ''
  if (field === 'title') titleDraft.value = recipe.value?.title || ''
  else if (field === 'base') baseDraft.value = recipe.value?.base_model || ''
  else if (field === 'tags') tagDrafts.value = [...(recipe.value?.tags || [])]
  else if (field === 'prompt') promptDraft.value = origPrompt.value
  else if (field === 'negative') negativeDraft.value = origNegative.value
  editingField.value = field
  focusEditorInput()
}

const discardAlertOpen = ref(false)
const discardForClose = ref(false)
const discardForSwitch = ref<EditorField | ''>('')

function requestClose(): void {
  if (editingField.value && inlineDirty.value) {
    discardForClose.value = true
    discardForSwitch.value = ''
    discardAlertOpen.value = true
    return
  }
  emit('close')
}

function onDiscardConfirm(): void {
  discardAlertOpen.value = false
  closeEditor()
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
  const incoming = tagInputDraft.value.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean)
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
    if (value === (recipe.value.base_model || '')) {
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

/* Prompt strip & copy */
const stripLora = ref(false)
const displayPrompt = computed(() => {
  const text = origPrompt.value
  return stripLora.value ? stripLoraTags(text) : text
})
const displayNegative = computed(() => {
  const text = origNegative.value
  return stripLora.value ? stripLoraTags(text) : text
})

async function copyText(text: string, kind: 'prompt' | 'negative'): Promise<void> {
  if (!text.trim()) return
  try {
    await navigator.clipboard.writeText(text)
    toast.success(kind === 'prompt' ? t('webui.detail.promptCopied', {}) : t('webui.detail.negativePromptCopied', {}))
  } catch {
    toast.error(t('webui.recipes.copyFailed', {}))
  }
}

/* Resources & Reconnect */
const reconnectedLoraIndices = reactive(new Set<number>())
const checkpointReconnected = ref(false)
const reconnectTarget = ref<'checkpoint' | number | null>(null)
const reconnectQuery = ref('')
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

function openReconnect(target: 'checkpoint' | number): void {
  if (reconnectTarget.value === target) {
    closeReconnect()
    return
  }
  reconnectTarget.value = target
  reconnectQuery.value = ''
  void loadSuggestions()
}

function closeReconnect(): void {
  reconnectTarget.value = null
  if (suggestionTimer) clearTimeout(suggestionTimer)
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
  } catch {
    if (seq === suggestionSeq) suggestions.value = []
  } finally {
    if (seq === suggestionSeq) suggestionsLoading.value = false
  }
}

watch(reconnectQuery, () => {
  if (reconnectTarget.value === null) return
  if (suggestionTimer) clearTimeout(suggestionTimer)
  suggestionTimer = setTimeout(() => {
    void loadSuggestions()
  }, 220)
})

function suggestionLabel(item: ReconnectSuggestion): string {
  return item.model_name || item.file_name || item.target_name || ''
}

function showReconnectError(error: unknown): void {
  toast.error(t('webui.recipes.reconnectFailed', { message: (error as Error)?.message || '' }))
}

function warnMismatch(res: { base_model_mismatch?: { recipe_base_model?: string; lora_base_model?: string } }): void {
  const mm = res.base_model_mismatch
  if (mm && mm.lora_base_model && mm.recipe_base_model) {
    const params = { lora: mm.lora_base_model, recipe: mm.recipe_base_model }
    toast.warning(t('webui.recipes.baseModelMismatchWarn', params))
  }
}

async function applyLoraReconnect(index: number, targetName: string): Promise<void> {
  const clean = targetName.trim()
  if (!clean || reconnectBusy.value) return
  reconnectBusy.value = true
  try {
    const res = await reconnectLoraEntry(props.recipeId, index, clean)
    closeReconnect()
    reconnectedLoraIndices.add(index)
    await detailQuery.refetch()
    refreshAll()
    warnMismatch(res)
    toast.success(t('webui.recipes.loraReconnectedToast', {}), {
      actionLabel: t('recipes.resources.undoReconnect', {}),
      onAction: () => {
        void undoLoraReconnect(index)
      },
    })
  } catch (error) {
    showReconnectError(error)
  } finally {
    reconnectBusy.value = false
  }
}

async function applyCheckpointReconnect(targetName: string): Promise<void> {
  const clean = targetName.trim()
  if (!clean || reconnectBusy.value) return
  reconnectBusy.value = true
  try {
    const res = await reconnectCheckpointEntry(props.recipeId, clean)
    closeReconnect()
    checkpointReconnected.value = true
    await detailQuery.refetch()
    refreshAll()
    warnMismatch(res)
    toast.success(t('webui.recipes.checkpointReconnectedToast', {}), {
      actionLabel: t('recipes.resources.undoReconnect', {}),
      onAction: () => {
        void undoCheckpointReconnect()
      },
    })
  } catch (error) {
    showReconnectError(error)
  } finally {
    reconnectBusy.value = false
  }
}

async function undoLoraReconnect(index: number): Promise<void> {
  try {
    await restoreLoraEntry(props.recipeId, index)
    reconnectedLoraIndices.delete(index)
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
    checkpointReconnected.value = false
    await detailQuery.refetch()
    refreshAll()
    toast.success(t('toast.undo.restored', {}))
  } catch (error) {
    toast.error(t('toast.undo.failed', { error: (error as Error)?.message || '' }))
  }
}

function downloadCheckpoint(cp: NonNullable<RecipeDetail['checkpoint']>): void {
  actions.downloadSingleLora(cp as unknown as RecipeDetail['loras'][number])
}

/* Overflow menu, lightbox, keyboard */
const lightboxOpen = ref(false)
const sourceIsUrl = computed(() => Boolean(recipe.value?.source_path && /^https?:\/\//i.test(recipe.value.source_path)))

function openSource(): void {
  if (recipe.value?.source_path && sourceIsUrl.value) window.open(recipe.value.source_path, '_blank', 'noopener')
}

async function copyPath(): Promise<void> {
  const path = recipe.value?.recipe_json_path || recipe.value?.file_path
  if (!path) return
  try {
    await navigator.clipboard.writeText(path)
    toast.success(t('webui.recipes.pathCopiedToast', {}))
  } catch {
    // Clipboard blocked — no-op.
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (lightboxOpen.value) {
    lightboxOpen.value = false
    return
  }
  if (discardAlertOpen.value) {
    discardAlertOpen.value = false
    discardForClose.value = false
    discardForSwitch.value = ''
    return
  }
  if (actions.nodeSelector.open) {
    actions.nodeSelector.open = false
    return
  }
  if (actions.deleteState.open) {
    if (!actions.deleteState.busy) actions.deleteState.open = false
    return
  }
  if (actions.moveState.open) {
    actions.moveState.open = false
    return
  }
  if (reconnectTarget.value !== null) {
    closeReconnect()
    return
  }
  if (editingField.value) {
    closeEditor()
    return
  }
  requestClose()
}

onMounted(() => window.addEventListener('keydown', onWindowKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onWindowKeydown, true))

const menuItemClass = 'flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-xs text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)]'
const menuDangerClass = 'flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-xs text-danger outline-none data-[highlighted]:bg-danger/10'
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[115] grid place-items-center p-3 sm:p-6 backdrop-blur-[2px]"
      style="background: var(--lm-overlay)"
      data-testid="recipe-detail-overlay"
      @pointerdown.self="requestClose"
    >
      <div
        role="dialog"
        aria-modal="true"
        :aria-label="recipe?.title || t('header.navigation.recipes', {})"
        class="flex w-[min(1264px,calc(100vw-24px))] h-[min(884px,calc(100dvh-48px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
        data-testid="recipe-detail-sheet"
      >
        <div v-if="detailQuery.isPending.value && !recipe" class="flex flex-1 items-center justify-center gap-2 text-xs text-muted">
          <LoaderCircle :size="16" class="animate-spin" aria-hidden="true" />
          <span>{{ t('common.status.loading', {}) }}</span>
        </div>
        <div v-else-if="!recipe" class="flex flex-1 flex-col items-center justify-center gap-3">
          <p class="m-0 text-sm text-danger">{{ t('webui.recipes.loadFailed', {}) }}</p>
          <button type="button" class="h-8 rounded-lg border border-line px-3 text-xs" @click="detailQuery.refetch()">
            {{ t('common.actions.retry', {}) }}
          </button>
        </div>

        <div v-else class="flex min-h-0 flex-1 flex-row overflow-hidden">
          <!-- Left Showcase column -->
          <div class="hidden w-[clamp(440px,44vw,580px)] flex-none flex-col border-r border-line md:flex">
            <div class="relative min-h-0 flex-1 overflow-hidden bg-black">
              <video
                v-if="isVideo"
                class="h-full w-full object-contain"
                :src="imageUrl"
                controls
                loop
                playsinline
                data-testid="recipe-detail-video"
              />
              <img
                v-else-if="hasPreviewImage"
                :src="imageUrl"
                :alt="recipe.title"
                class="h-full w-full cursor-zoom-in object-contain"
                :class="{ 'lm-card-media is-blurred': effectiveBlur }"
                :style="blurStyle"
                data-testid="recipe-detail-image"
                @click="effectiveBlur ? (blurRevealed = true) : (lightboxOpen = true)"
              />
              <ModelPreviewFallback
                v-else
                data-testid="recipe-detail-fallback"
                :class="{ 'is-blurred': effectiveBlur }"
                :style="blurStyle"
                @click="effectiveBlur && (blurRevealed = true)"
              />
            </div>

            <!-- Context block -->
            <div class="flex-none space-y-2.5 border-t border-line px-4 py-3" data-testid="recipe-detail-context">
              <div class="flex items-center justify-between gap-3">
                <span class="flex items-center gap-1.5 text-xs text-muted">
                  <Workflow :size="13" class="text-accent" aria-hidden="true" />
                  {{ t('webui.recipes.embeddedWorkflowLabel', {}) }}
                </span>
                <button
                  v-if="recipe.has_workflow"
                  type="button"
                  class="inline-flex h-7 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs font-medium text-ink transition hover:bg-hover disabled:opacity-50"
                  :disabled="actions.standalone.value"
                  :title="actions.standalone.value ? t('webui.recipes.standaloneDisabledTip', {}) : t('webui.recipes.loadToComfyUI', {})"
                  data-testid="recipe-load-workflow"
                  @click="onLoadWorkflow"
                >
                  <Send :size="12" aria-hidden="true" />
                  {{ t('webui.recipes.loadToComfyUI', {}) }}
                </button>
                <span v-else class="text-xs text-subtle">—</span>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-xs text-muted">{{ t('webui.recipes.contentRatingLabel', {}) }}</span>
                <select
                  class="h-7 rounded-md border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent-border"
                  :value="ratingSelectValue"
                  :aria-label="t('webui.recipes.contentRatingLabel', {})"
                  data-testid="recipe-rating-select"
                  @change="onRatingChange"
                >
                  <option v-for="opt in ratingOptions" :key="opt.value" :value="String(opt.value)">{{ opt.label }}</option>
                </select>
              </div>

              <div v-if="recipe.source_path" class="flex items-center justify-between gap-3">
                <span class="text-xs text-muted">{{ t('webui.recipes.sourceLabel', {}) }}</span>
                <button
                  v-if="sourceIsUrl"
                  type="button"
                  class="inline-flex max-w-[65%] items-center gap-1 text-xs text-accent hover:underline"
                  :title="recipe.source_path"
                  @click="openSource"
                >
                  <span class="truncate">{{ recipe.source_path.replace(/^https?:\/\//i, '') }}</span>
                  <ExternalLink :size="11" class="flex-none" aria-hidden="true" />
                </button>
                <span v-else class="max-w-[65%] truncate font-mono text-[11px] text-muted" :title="recipe.source_path">{{ recipe.source_path.split(/[/\\]/).pop() }}</span>
              </div>
            </div>
          </div>

          <!-- Right Overview column -->
          <div class="flex min-w-0 flex-1 flex-col">
            <!-- Header -->
            <div class="flex-none border-b border-line px-5 py-3.5 sm:px-6">
              <div class="flex items-center gap-2">
                <template v-if="editingField !== 'title'">
                  <h2 class="m-0 min-w-0 flex-1 truncate text-[17px] font-semibold text-ink-strong" :title="recipe.title">{{ recipe.title }}</h2>
                  <button
                    type="button"
                    class="grid size-7 flex-none place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
                    :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.recipes.titleFieldLabel', {}) })"
                    :title="t('webui.recipes.editFieldAria', { field: t('webui.recipes.titleFieldLabel', {}) })"
                    data-testid="recipe-edit-title-btn"
                    @click="startEdit('title')"
                  >
                    <Pencil :size="14" aria-hidden="true" />
                  </button>
                </template>
                <template v-else>
                  <input
                    v-model="titleDraft"
                    type="text"
                    class="h-9 min-w-0 flex-1 rounded-lg border border-accent bg-surface px-3 text-sm font-semibold text-ink outline-none"
                    :aria-label="t('webui.recipes.titleFieldLabel', {})"
                    data-testid="recipe-inline-editor-input"
                    @keydown.enter.prevent="saveInline"
                    @keydown.esc.stop.prevent="closeEditor"
                  />
                  <button type="button" class="inline-flex h-9 flex-none items-center rounded-lg border border-line px-3 text-xs font-medium text-ink-soft hover:bg-hover" @click="closeEditor">{{ t('common.actions.cancel', {}) }}</button>
                  <button type="button" class="inline-flex h-9 flex-none items-center rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-50" :disabled="saveDisabled" data-testid="recipe-inline-save" @click="saveInline">{{ t('common.actions.save', {}) }}</button>
                </template>

                <button
                  type="button"
                  class="grid size-8 flex-none place-items-center rounded-md transition hover:bg-hover"
                  :class="recipe.favorite ? 'text-amber-400' : 'text-muted hover:text-ink'"
                  :aria-label="t(recipe.favorite ? 'webui.recipes.favoriteRemove' : 'webui.recipes.favoriteAdd', {})"
                  :title="t(recipe.favorite ? 'webui.recipes.favoriteRemove' : 'webui.recipes.favoriteAdd', {})"
                  :aria-pressed="recipe.favorite ? 'true' : 'false'"
                  data-testid="recipe-detail-favorite"
                  @click="actions.toggleFavorite(recipe)"
                >
                  <Star :size="16" :class="recipe.favorite ? 'fill-current' : ''" aria-hidden="true" />
                </button>

                <DropdownMenuRoot>
                  <DropdownMenuTrigger as-child>
                    <button
                      type="button"
                      class="grid size-8 flex-none place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
                      :aria-label="t('common.actions.menu', {})"
                      :title="t('common.actions.menu', {})"
                      data-testid="recipe-detail-more"
                    >
                      <MoreHorizontal :size="16" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuContent align="end" :side-offset="6" :collision-padding="10" class="z-[145] w-[228px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
                      <DropdownMenuItem :class="menuItemClass" @select="actions.openMove([props.recipeId])">
                        <FolderInput :size="14" class="text-muted" aria-hidden="true" />
                        {{ t('webui.recipes.moveToFolder', {}) }}
                      </DropdownMenuItem>
                      <DropdownMenuItem :class="menuItemClass" data-testid="recipe-detail-rematch" @select="actions.rematchOne(recipe)">
                        <RefreshCw :size="14" class="text-muted" aria-hidden="true" />
                        {{ t('webui.recipes.rematchSingle', {}) }}
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="stats.downloadableMissingCount > 0" :class="menuItemClass" @select="actions.openDownloadMissingForRecipe(recipe)">
                        <Download :size="14" class="text-muted" aria-hidden="true" />
                        {{ t('webui.recipes.downloadMissingLoRAs', {}) }}
                      </DropdownMenuItem>
                      <DropdownMenuItem :class="menuItemClass" @select="actions.shareRecipe(props.recipeId)">
                        <Share2 :size="14" class="text-muted" aria-hidden="true" />
                        {{ t('webui.recipes.shareLabel', {}) }}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator class="my-1 h-px bg-line" />
                      <DropdownMenuItem :class="menuDangerClass" data-testid="recipe-detail-delete" @select="actions.openDelete([props.recipeId])">
                        <Trash2 :size="14" aria-hidden="true" />
                        {{ t('common.actions.delete', {}) }}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenuPortal>
                </DropdownMenuRoot>

                <button
                  type="button"
                  class="grid size-8 flex-none place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
                  :aria-label="t('common.actions.close', {})"
                  :title="t('common.actions.close', {})"
                  data-testid="recipe-detail-close"
                  @click="requestClose"
                >
                  <X :size="18" aria-hidden="true" />
                </button>
              </div>
              <p v-if="editingField === 'title' && inlineError" class="mb-0 mt-1.5 text-xs text-danger" role="alert">{{ inlineError }}</p>
            </div>

            <!-- Scrollable Overview body -->
            <div class="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 sm:px-6" data-testid="recipe-detail-body">
              <!-- Primary split CTA -->
              <div class="flex flex-wrap items-center gap-2">
                <div class="inline-flex">
                  <button
                    type="button"
                    class="inline-flex h-9 items-center gap-2 rounded-l-lg bg-accent px-4 text-xs font-semibold text-accent-ink transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
                    :disabled="!stats.nonExcluded"
                    :title="stats.nonExcluded ? t('webui.recipes.sendRecipe', {}) : t('recipes.loraStatus.none', {})"
                    data-testid="recipe-detail-send-primary"
                    @click="(e) => actions.sendRecipeSyntax(props.recipeId, 'append', e)"
                  >
                    <Send :size="14" :stroke-width="2" aria-hidden="true" />
                    <span>{{ t('webui.recipes.sendRecipe', {}) }}</span>
                  </button>
                  <DropdownMenuRoot>
                    <DropdownMenuTrigger as-child>
                      <button
                        type="button"
                        class="grid h-9 w-8 place-items-center rounded-r-lg border-l border-accent-ink/20 bg-accent text-accent-ink transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                        :disabled="!stats.nonExcluded"
                        :aria-label="t('uiHelpers.nodeSelector.append', {})"
                        :title="t('webui.recipes.sendRecipe', {})"
                        data-testid="recipe-detail-send-caret"
                      >
                        <ChevronDown :size="14" aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuPortal>
                      <DropdownMenuContent align="start" :side-offset="4" :collision-padding="10" class="z-[145] min-w-[136px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]">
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

                <button
                  type="button"
                  class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-medium text-ink-soft transition hover:bg-hover hover:text-ink disabled:opacity-45"
                  :disabled="!stats.nonExcluded"
                  :title="t('webui.recipes.copySyntax', {})"
                  data-testid="recipe-detail-copy-syntax"
                  @click="actions.copySyntax(props.recipeId)"
                >
                  <Copy :size="13" aria-hidden="true" />
                  <span>{{ t('settings.about.copy', {}) }}</span>
                </button>
              </div>

              <!-- Tags -->
              <section data-testid="recipe-detail-tags-section">
                <div class="mb-1.5 flex items-center justify-between gap-2">
                  <span class="text-xs font-medium text-ink-soft">{{ t('webui.recipes.tagsLabel', {}) }}</span>
                  <button
                    v-if="editingField !== 'tags'"
                    type="button"
                    class="grid size-6 place-items-center rounded text-muted hover:bg-hover hover:text-ink"
                    :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.recipes.tagsLabel', {}) })"
                    data-testid="recipe-edit-tags-btn"
                    @click="startEdit('tags')"
                  >
                    <Pencil :size="12" aria-hidden="true" />
                  </button>
                </div>
                <div v-if="editingField !== 'tags'" class="flex flex-wrap gap-1.5">
                  <span v-for="tag in recipe.tags || []" :key="tag" class="rounded-md bg-surface-2 px-2 py-0.5 text-xs text-ink-soft">{{ tag }}</span>
                  <span v-if="!(recipe.tags || []).length" class="text-xs text-subtle">—</span>
                </div>
                <div v-else class="space-y-2 rounded-xl border border-accent-border bg-surface p-3" data-testid="recipe-inline-tags">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span v-for="tag in tagDrafts" :key="tag" class="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-xs text-ink">
                      <span>{{ tag }}</span>
                      <button type="button" class="text-muted hover:text-ink" :aria-label="t('webui.library.removeTagAria', { tag })" @click="tagDrafts = tagDrafts.filter((item) => item !== tag)">
                        <X :size="11" aria-hidden="true" />
                      </button>
                    </span>
                    <input
                      v-model="tagInputDraft"
                      type="text"
                      class="h-7 min-w-[120px] flex-1 rounded bg-transparent px-1 text-xs text-ink outline-none"
                      :placeholder="t('recipes.controls.import.addTagPlaceholder', {})"
                      :aria-label="t('webui.recipes.tagsLabel', {})"
                      data-testid="recipe-inline-editor-input"
                      @keydown="onTagKeydown"
                    />
                  </div>
                  <p v-if="tagValidationError" class="m-0 text-xs text-danger" role="alert" data-testid="recipe-tag-error">{{ tagValidationError }}</p>
                  <div class="flex justify-end gap-2">
                    <button type="button" class="inline-flex h-8 items-center rounded-lg border border-line px-3 text-xs font-medium text-ink-soft hover:bg-hover" @click="closeEditor">{{ t('common.actions.cancel', {}) }}</button>
                    <button type="button" class="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-50" :disabled="saveDisabled" data-testid="recipe-inline-save" @click="saveInline">{{ t('common.actions.save', {}) }}</button>
                  </div>
                </div>
              </section>

              <!-- Base model -->
              <section class="flex items-center justify-between gap-3 border-y border-line py-2.5" data-testid="recipe-detail-base-section">
                <div class="flex min-w-0 flex-1 items-center gap-3">
                  <span class="w-[86px] flex-none text-xs font-medium text-ink-soft">{{ t('webui.detail.baseModelLabel', {}) }}</span>
                  <template v-if="editingField !== 'base'">
                    <span class="truncate text-[13px] text-ink">{{ recipe.base_model || '—' }}</span>
                  </template>
                </div>
                <button
                  v-if="editingField !== 'base'"
                  type="button"
                  class="grid size-6 place-items-center rounded text-muted hover:bg-hover hover:text-ink"
                  :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.detail.baseModelLabel', {}) })"
                  data-testid="recipe-edit-base-btn"
                  @click="startEdit('base')"
                >
                  <Pencil :size="12" aria-hidden="true" />
                </button>
              </section>
              <div v-if="editingField === 'base'" class="space-y-2" data-testid="recipe-inline-base">
                <input
                  v-model="baseDraft"
                  type="text"
                  class="h-8 w-full rounded-lg border border-accent bg-surface px-2.5 text-xs text-ink outline-none"
                  :placeholder="t('webui.recipes.baseModelPlaceholder', {})"
                  :aria-label="t('webui.detail.baseModelLabel', {})"
                  data-testid="recipe-inline-editor-input"
                  @keydown.enter.prevent="saveInline"
                  @keydown.esc.stop.prevent="closeEditor"
                />
                <div class="flex justify-end gap-2">
                  <button type="button" class="inline-flex h-8 items-center rounded-lg border border-line px-3 text-xs font-medium text-ink-soft hover:bg-hover" @click="closeEditor">{{ t('common.actions.cancel', {}) }}</button>
                  <button type="button" class="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-50" :disabled="saveDisabled" data-testid="recipe-inline-save" @click="saveInline">{{ t('common.actions.save', {}) }}</button>
                </div>
              </div>

              <!-- One hairline panel: Prompt / Negative / Parameters -->
              <div class="divide-y divide-line overflow-hidden rounded-xl border border-line" data-testid="recipe-detail-prompt-panel">
                <!-- Prompt -->
                <section class="p-4" data-testid="recipe-detail-prompt-section">
                  <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span class="text-xs font-medium text-ink-soft">{{ t('webui.detail.promptLabel', {}) }}</span>
                    <div class="flex flex-wrap items-center gap-2.5">
                      <span class="inline-flex items-center gap-1.5" :title="t('webui.recipes.stripLoraTooltip', {})">
                        <button
                          type="button"
                          role="switch"
                          :aria-checked="stripLora ? 'true' : 'false'"
                          class="relative h-[17px] w-[30px] flex-none rounded-full border transition-colors"
                          :class="stripLora ? 'border-accent bg-accent' : 'border-line-strong bg-surface-3'"
                          data-testid="recipe-strip-lora-switch"
                          @click="stripLora = !stripLora"
                        >
                          <span class="absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform" :class="stripLora ? 'translate-x-[13px]' : ''" aria-hidden="true" />
                        </button>
                        <span class="text-[11px] text-muted">{{ t('webui.recipes.stripLoraLabel', {}) }}</span>
                      </span>
                      <button
                        type="button"
                        class="text-xs font-medium text-accent hover:underline disabled:opacity-40"
                        :disabled="!displayPrompt.trim()"
                        :title="t('webui.detail.sendPromptToWorkflow', {})"
                        data-testid="recipe-prompt-send"
                        @click="(e) => actions.sendPromptText(displayPrompt, e)"
                      >
                        {{ t('uiHelpers.nodeSelector.send', {}) }}
                      </button>
                      <button
                        type="button"
                        class="text-xs font-medium text-ink-soft hover:text-ink disabled:opacity-40"
                        :disabled="!displayPrompt.trim()"
                        :title="t('webui.detail.copyPrompt', {})"
                        data-testid="recipe-prompt-copy"
                        @click="copyText(displayPrompt, 'prompt')"
                      >
                        {{ t('settings.about.copy', {}) }}
                      </button>
                      <button
                        v-if="editingField !== 'prompt'"
                        type="button"
                        class="grid size-6 place-items-center rounded text-muted hover:bg-hover hover:text-ink"
                        :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.detail.promptLabel', {}) })"
                        data-testid="recipe-edit-prompt-btn"
                        @click="startEdit('prompt')"
                      >
                        <Pencil :size="12" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <p v-if="editingField !== 'prompt'" class="m-0 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink" data-testid="recipe-prompt-text">{{ displayPrompt || '—' }}</p>
                  <div v-else class="space-y-2">
                    <textarea v-model="promptDraft" rows="5" class="w-full rounded-lg border border-accent bg-surface p-2.5 text-xs leading-relaxed text-ink outline-none" data-testid="recipe-prompt-textarea" />
                    <p v-if="inlineError" class="m-0 text-xs text-danger" role="alert">{{ inlineError }}</p>
                    <div class="flex justify-end gap-2">
                      <button type="button" class="inline-flex h-8 items-center rounded-lg border border-line px-3 text-xs font-medium text-ink-soft hover:bg-hover" @click="closeEditor">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-50" :disabled="saveDisabled" data-testid="recipe-inline-save" @click="saveInline">{{ t('common.actions.save', {}) }}</button>
                    </div>
                  </div>
                </section>

                <!-- Negative -->
                <section class="p-4" data-testid="recipe-detail-negative-section">
                  <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span class="text-xs font-medium text-ink-soft">{{ t('webui.detail.negativePrompt', {}) }}</span>
                    <div class="flex items-center gap-2.5">
                      <button
                        type="button"
                        class="text-xs font-medium text-accent hover:underline disabled:opacity-40"
                        :disabled="!displayNegative.trim()"
                        :title="t('webui.detail.sendNegativePromptToWorkflow', {})"
                        data-testid="recipe-negative-send"
                        @click="(e) => actions.sendPromptText(displayNegative, e)"
                      >
                        {{ t('uiHelpers.nodeSelector.send', {}) }}
                      </button>
                      <button
                        type="button"
                        class="text-xs font-medium text-ink-soft hover:text-ink disabled:opacity-40"
                        :disabled="!displayNegative.trim()"
                        :title="t('webui.detail.copyNegativePrompt', {})"
                        data-testid="recipe-negative-copy"
                        @click="copyText(displayNegative, 'negative')"
                      >
                        {{ t('settings.about.copy', {}) }}
                      </button>
                      <button
                        v-if="editingField !== 'negative'"
                        type="button"
                        class="grid size-6 place-items-center rounded text-muted hover:bg-hover hover:text-ink"
                        :aria-label="t('webui.recipes.editFieldAria', { field: t('webui.detail.negativePrompt', {}) })"
                        data-testid="recipe-edit-negative-btn"
                        @click="startEdit('negative')"
                      >
                        <Pencil :size="12" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <p v-if="editingField !== 'negative'" class="m-0 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-muted">{{ displayNegative || '—' }}</p>
                  <div v-else class="space-y-2">
                    <textarea v-model="negativeDraft" rows="3" class="w-full rounded-lg border border-accent bg-surface p-2.5 text-xs leading-relaxed text-ink outline-none" data-testid="recipe-negative-textarea" />
                    <p v-if="inlineError" class="m-0 text-xs text-danger" role="alert">{{ inlineError }}</p>
                    <div class="flex justify-end gap-2">
                      <button type="button" class="inline-flex h-8 items-center rounded-lg border border-line px-3 text-xs font-medium text-ink-soft hover:bg-hover" @click="closeEditor">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-50" :disabled="saveDisabled" data-testid="recipe-inline-save" @click="saveInline">{{ t('common.actions.save', {}) }}</button>
                    </div>
                  </div>
                </section>

                <!-- Parameters -->
                <section class="px-4 py-3">
                  <p class="mb-2 text-xs font-medium text-ink-soft">{{ t('webui.recipes.parametersLabel', {}) }}</p>
                  <div class="flex flex-wrap gap-x-5 gap-y-2" data-testid="recipe-detail-params">
                    <div v-for="item in paramsItems" :key="item.key" class="flex items-baseline gap-2">
                      <span class="text-xs text-muted">{{ t(item.labelKey, {}) }}</span>
                      <span class="font-mono text-xs text-ink-strong">{{ item.value }}</span>
                    </div>
                    <span v-if="!paramsItems.length" class="text-xs text-subtle">—</span>
                  </div>
                </section>
              </div>

              <!-- Resources -->
              <section data-testid="recipe-detail-resources">
                <h3 class="mb-2 text-xs font-semibold text-ink-soft">{{ t('webui.recipes.resourcesLabel', {}) }}</h3>
                <div class="divide-y divide-line overflow-hidden rounded-xl border border-line">
                  <!-- Checkpoint -->
                  <div v-if="recipe.checkpoint">
                    <div class="flex items-center gap-3 px-3.5 py-2.5" data-testid="recipe-resource-checkpoint">
                      <span class="grid size-8 flex-none place-items-center rounded-md bg-surface-2 text-muted">
                        <Workflow :size="15" aria-hidden="true" />
                      </span>
                      <span class="min-w-0 flex-1 truncate text-[13px] font-medium text-ink" :title="checkpointDisplayName(recipe.checkpoint)">{{ checkpointDisplayName(recipe.checkpoint) }}</span>
                      <span v-if="checkpointChipState(recipe.checkpoint)" class="flex-none rounded px-1.5 py-0.5 text-[11px] font-medium" :class="checkpointChipState(recipe.checkpoint)?.kind === 'deleted' ? 'bg-surface-2 text-muted' : 'bg-amber-500/12 text-amber'">
                        {{ checkpointChipState(recipe.checkpoint)?.label }}
                      </span>
                      <button v-if="checkpointReconnected" type="button" class="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-accent hover:bg-accent-soft" @click="undoCheckpointReconnect">
                        <Undo2 :size="12" aria-hidden="true" />
                        {{ t('recipes.resources.undoReconnect', {}) }}
                      </button>
                      <button
                        v-if="!recipe.checkpoint.inLibrary && !recipe.checkpoint.isDeleted"
                        type="button"
                        class="inline-flex h-7 items-center rounded-md px-2 text-xs font-medium text-accent transition hover:bg-accent-soft"
                        data-testid="recipe-checkpoint-download"
                        @click="downloadCheckpoint(recipe.checkpoint)"
                      >{{ t('recipes.resources.download', {}) }}</button>
                      <button
                        type="button"
                        class="inline-flex h-7 items-center rounded-md px-2 text-xs text-muted transition hover:bg-hover hover:text-ink"
                        data-testid="recipe-checkpoint-reconnect-btn"
                        @click="openReconnect('checkpoint')"
                      >
                        {{ t('recipes.resources.reconnect', {}) }}
                      </button>
                    </div>
                    <!-- Checkpoint inline reconnect -->
                    <div v-if="reconnectTarget === 'checkpoint'" class="space-y-2 border-t border-line bg-surface/40 px-3.5 py-3" data-testid="recipe-checkpoint-reconnect-panel">
                      <input
                        v-model="reconnectQuery"
                        type="text"
                        class="h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent-border"
                        :placeholder="t('recipes.resources.checkpointReconnectPlaceholder', {})"
                        :aria-label="t('webui.recipes.reconnectQueryAria', {})"
                        data-testid="recipe-reconnect-input"
                        @keydown.enter.prevent="suggestions[0]?.target_name && applyCheckpointReconnect(suggestions[0].target_name)"
                      />
                      <p v-if="suggestionsLoading" class="m-0 text-xs text-muted">{{ t('recipes.resources.reconnectSuggestionsLoading', {}) }}</p>
                      <p v-else-if="!suggestions.length" class="m-0 text-xs text-muted">{{ t('recipes.resources.checkpointReconnectSuggestionsEmpty', {}) }}</p>
                      <div v-else class="max-h-40 space-y-0.5 overflow-y-auto">
                        <button
                          v-for="s in suggestions"
                          :key="s.target_name || s.file_path"
                          type="button"
                          class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition hover:bg-hover disabled:opacity-50"
                          :disabled="reconnectBusy"
                          data-testid="recipe-reconnect-suggestion"
                          @click="s.target_name && applyCheckpointReconnect(s.target_name)"
                        >
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-ink">{{ suggestionLabel(s) }}</span>
                            <span v-if="s.base_model" class="block truncate text-[11px] text-muted">{{ s.base_model }}</span>
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>

                  <!-- LoRAs -->
                  <div v-for="(lora, idx) in recipe.loras || []" :key="`${idx}-${lora.file_name || lora.name}`">
                    <div class="flex items-center gap-3 px-3.5 py-2.5" :class="lora.exclude ? 'opacity-60' : ''" data-testid="recipe-resource-lora">
                      <img
                        v-if="lora.preview_url"
                        :src="runtime.mediaUrl(lora.preview_url)"
                        :alt="loraDisplayName(lora)"
                        class="size-8 flex-none rounded-md object-cover"
                        loading="lazy"
                      />
                      <span v-else class="grid size-8 flex-none place-items-center rounded-md bg-surface-2 text-muted">
                        <Layers :size="15" aria-hidden="true" />
                      </span>
                      <div class="flex min-w-0 flex-1 items-baseline gap-2">
                        <span class="truncate text-[13px] text-ink" :title="loraDisplayName(lora)">{{ loraDisplayName(lora) }}</span>
                        <span class="flex-none font-mono text-xs text-muted">{{ formatStrength(loraStrength(lora)) }}</span>
                      </div>

                      <span v-if="lora.exclude" class="flex-none rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">{{ t('webui.recipes.excludedChip', {}) }}</span>
                      <span
                        v-else-if="loraChipState(lora)"
                        class="flex-none rounded px-1.5 py-0.5 text-[11px] font-medium"
                        :class="loraChipState(lora)?.kind === 'deleted' ? 'bg-surface-2 text-muted' : 'bg-amber-500/12 text-amber'"
                        data-testid="recipe-lora-status-chip"
                      >
                        {{ loraChipState(lora)?.label }}
                      </span>

                      <button v-if="reconnectedLoraIndices.has(idx)" type="button" class="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-accent hover:bg-accent-soft" data-testid="recipe-lora-undo-inline" @click="undoLoraReconnect(idx)">
                        <Undo2 :size="12" aria-hidden="true" />
                        {{ t('recipes.resources.undoReconnect', {}) }}
                      </button>

                      <template v-if="lora.inLibrary && !lora.exclude">
                        <button
                          type="button"
                          class="grid size-7 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
                          :aria-label="t('recipes.resources.copyLoraSyntaxTooltip', {})"
                          :title="t('recipes.resources.copyLoraSyntaxTooltip', {})"
                          data-testid="recipe-lora-row-copy"
                          @click="actions.copySyntax(props.recipeId, idx)"
                        >
                          <Copy :size="13" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          class="grid size-7 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
                          :aria-label="t('recipes.resources.sendLoraTooltip', {})"
                          :title="t('recipes.resources.sendLoraTooltip', {})"
                          data-testid="recipe-lora-row-send"
                          @click="actions.sendSingleLoraToken(props.recipeId, idx)"
                        >
                          <Send :size="13" aria-hidden="true" />
                        </button>
                      </template>

                      <button
                        v-if="!lora.inLibrary && !lora.isDeleted"
                        type="button"
                        class="inline-flex h-7 items-center rounded-md px-2 text-xs font-medium text-accent transition hover:bg-accent-soft"
                        data-testid="recipe-lora-download"
                        @click="actions.downloadSingleLora(lora)"
                      >
                        {{ t('recipes.resources.download', {}) }}
                      </button>
                      <button
                        type="button"
                        class="inline-flex h-7 items-center rounded-md px-2 text-xs text-muted transition hover:bg-hover hover:text-ink"
                        :data-testid="`recipe-lora-reconnect-${idx}`"
                        @click="openReconnect(idx)"
                      >
                        {{ t('recipes.resources.reconnect', {}) }}
                      </button>
                    </div>

                    <!-- LoRA inline reconnect -->
                    <div v-if="reconnectTarget === idx" class="space-y-2 border-t border-line bg-surface/40 px-3.5 py-3" data-testid="recipe-lora-reconnect-panel">
                      <input
                        v-model="reconnectQuery"
                        type="text"
                        class="h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent-border"
                        :placeholder="t('recipes.resources.reconnectPlaceholder', {})"
                        :aria-label="t('webui.recipes.reconnectQueryAria', {})"
                        data-testid="recipe-reconnect-input"
                        @keydown.enter.prevent="suggestions[0]?.target_name && applyLoraReconnect(idx, suggestions[0].target_name)"
                      />
                      <p v-if="suggestionsLoading" class="m-0 text-xs text-muted">{{ t('recipes.resources.reconnectSuggestionsLoading', {}) }}</p>
                      <p v-else-if="!suggestions.length" class="m-0 text-xs text-muted">{{ t('recipes.resources.reconnectSuggestionsEmpty', {}) }}</p>
                      <div v-else class="max-h-44 space-y-0.5 overflow-y-auto">
                        <button
                          v-for="s in suggestions"
                          :key="s.target_name || s.file_path"
                          type="button"
                          class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition hover:bg-hover disabled:opacity-50"
                          :disabled="reconnectBusy"
                          data-testid="recipe-reconnect-suggestion"
                          @click="s.target_name && applyLoraReconnect(idx, s.target_name)"
                        >
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-ink">{{ suggestionLabel(s) }}</span>
                            <span class="block truncate text-[11px] text-muted">
                              {{ [s.base_model, s.file_name].filter(Boolean).join(' · ') }}
                            </span>
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>

                  <p v-if="!(recipe.loras || []).length && !recipe.checkpoint" class="m-0 px-3.5 py-4 text-xs text-muted">
                    {{ t('recipes.loraStatus.none', {}) }}
                  </p>
                </div>
              </section>
            </div>

            <!-- 40px footer without Close (ID + Updated date only) -->
            <div class="flex h-10 flex-none items-center justify-between gap-4 border-t border-line px-5" data-testid="recipe-detail-footer">
              <span class="font-mono text-[11px] text-muted" :title="recipe.id">{{ recipe.id.slice(0, 8) }}</span>
              <span class="text-[11px] text-muted">{{ recipe.modified_formatted || '' }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Lightbox -->
  <Teleport to="body">
    <div
      v-if="lightboxOpen && recipe && hasPreviewImage"
      class="fixed inset-0 z-[145] grid place-items-center bg-black/92 p-6"
      data-testid="recipe-lightbox"
      @click="lightboxOpen = false"
    >
      <img :src="imageUrl" :alt="recipe.title" class="max-h-full max-w-full object-contain" />
      <button
        type="button"
        class="fixed right-5 top-5 grid size-9 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
        :aria-label="t('common.actions.close', {})"
        @click.stop="lightboxOpen = false"
      >
        <X :size="18" aria-hidden="true" />
      </button>
    </div>
  </Teleport>

  <!-- Discard alertdialog -->
  <Teleport to="body">
    <div
      v-if="discardAlertOpen"
      class="fixed inset-0 z-[150] grid place-items-center p-4"
      style="background: var(--lm-overlay)"
      @pointerdown.self="discardAlertOpen = false"
    >
      <div role="alertdialog" aria-modal="true" :aria-label="t('webui.detail.discardInlineTitle', {})" class="w-[min(400px,calc(100vw-32px))] rounded-2xl border border-line-strong bg-sheet p-5 text-ink shadow-2xl" data-testid="recipe-discard-alert">
        <h3 class="m-0 text-sm font-semibold text-ink-strong">{{ t('webui.detail.discardInlineTitle', {}) }}</h3>
        <p class="mb-5 mt-2 text-xs leading-relaxed text-muted">{{ t('webui.detail.metaModal.discardBody', {}) }}</p>
        <div class="flex justify-end gap-2">
          <button type="button" class="inline-flex h-9 items-center rounded-lg border border-line px-3.5 text-xs font-medium text-ink-soft hover:bg-hover" data-testid="recipe-discard-keep" @click="discardAlertOpen = false; discardForClose = false; discardForSwitch = ''">
            {{ t('webui.detail.metaModal.keepEditing', {}) }}
          </button>
          <button type="button" class="inline-flex h-9 items-center rounded-lg bg-danger/15 px-3.5 text-xs font-semibold text-danger hover:bg-danger/25" data-testid="recipe-discard-confirm" @click="onDiscardConfirm">
            {{ t('webui.detail.metaModal.discardChanges', {}) }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Shared overlays -->
  <RecipeMoveDialog :open="actions.moveState.open" :recipe-ids="actions.moveState.ids" @close="actions.moveState.open = false" @moved="actions.onMoveDone" />
  <RecipeConfirmDialog
    :open="actions.deleteState.open"
    :title="t('webui.recipes.deleteTitleOne', {})"
    :body="t('recipes.deleteModal.message', {})"
    :note="t('recipes.deleteModal.note', {})"
    :busy="actions.deleteState.busy"
    :error="actions.deleteState.error"
    @cancel="actions.deleteState.open = false"
    @confirm="actions.confirmDelete((ids) => { emit('deleted', ids); emit('close') })"
  />
  <NodeSelectorPopover
    :open="actions.nodeSelector.open"
    :x="actions.nodeSelector.x"
    :y="actions.nodeSelector.y"
    :mode="actions.nodeSelector.mode"
    :elevated="true"
    :nodes="actions.nodeSelectorItems.value"
    :can-send-all="actions.nodeSelectorItems.value.length > 1"
    @select="(keys) => actions.onNodeSelectorSelect(keys)"
    @exclude-class="actions.onNodeExclude"
    @close="actions.nodeSelector.open = false"
  />
</template>
