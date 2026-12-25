<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Star,
  X,
  ChevronLeft,
  ChevronRight,
  Copy,
  Send,
  Share2,
  Download,
  Trash2,
  Check,
  Eye,
} from '@lucide/vue'
import {
  fetchRecipe,
  recordRecipeOpened,
  updateRecipe,
  deleteRecipe,
  undoDelete,
  fetchRecipeSyntax,
  sendRecipeWorkflow,
  shareRecipe,
  type RecipeDetail,
  type RecipeGenParams,
  type RecipeLora,
  type RecipeSummary,
} from '@/api/recipes'
import { updateLoraCode } from '@/api/workflow'
import { runtime } from '@/runtime/adapter'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import {
  buildLoraSyntax,
  copyTextToClipboard,
  errorMessageOf,
  isLoraDeleted,
  isLoraInLibrary,
  isVideoUrl,
  loraDisplayName,
  loraWeightText,
  recipePreviewUrl,
  stripLoraSyntax,
} from '../utils'

const props = withDefaults(defineProps<{
  item: RecipeSummary
  hasPrev?: boolean
  hasNext?: boolean
}>(), {
  hasPrev: true,
  hasNext: true,
})

const emit = defineEmits<{
  close: []
  prev: []
  next: []
  updated: [id: string, patch: Partial<RecipeSummary>]
  deleted: [payload: { id: string; batchId?: string }]
  restored: [id: string]
}>()

const toasts = useToastStore()
const ui = useUiStore()

const detail = ref<RecipeDetail | null>(null)
const loading = ref(false)
const titleDraft = ref('')
const tagsDraft = ref<string[]>([])
const tagInput = ref('')
const sourceDraft = ref('')
const positiveDraft = ref('')
const negativeDraft = ref('')
const stripLora = ref(false)
const unblurred = ref(false)
const confirmDelete = ref(false)
const deleting = ref(false)
const deletedInfo = ref<{ id: string; batchId?: string } | null>(null)
const savingTitle = ref(false)
const sendingSyntax = ref(false)
const sendingWorkflow = ref(false)

const activeDetail = computed<RecipeDetail>(() => {
  const merged: RecipeDetail = {
    ...(props.item as RecipeDetail),
    ...(detail.value || {}),
    gen_params: {
      ...(props.item.gen_params || {}),
      ...(detail.value?.gen_params || {}),
    },
  }
  return merged
})

const previewUrl = computed(() => recipePreviewUrl(activeDetail.value.file_url))
const isVideo = computed(
  () => Boolean(activeDetail.value.is_video) || isVideoUrl(activeDetail.value.file_url),
)
const shouldBlurPreview = computed(
  () =>
    Number(activeDetail.value.preview_nsfw_level || 0) >= 4 &&
    ui.settings.blur_mature_content !== false &&
    !unblurred.value,
)

const loras = computed<RecipeLora[]>(() =>
  Array.isArray(activeDetail.value.loras) ? activeDetail.value.loras : [],
)

const missingCount = computed(() => loras.value.filter((l) => !isLoraInLibrary(l)).length)

const missingBannerText = computed(() => {
  const params = { missing: missingCount.value, total: loras.value.length }
  return t('recipes.loraStatus.missing', params)
})

const checkpointLabel = computed(() => {
  const cp = activeDetail.value.checkpoint
  if (!cp) return ''
  if (typeof cp === 'string') return cp
  if (typeof cp === 'object') {
    const rec = cp as Record<string, unknown>
    return String(rec.name || rec.file_name || rec.model_name || rec.filename || '')
  }
  return ''
})

interface ParamEntry {
  key: string
  label: string
  value: string
}

const genParamEntries = computed<ParamEntry[]>(() => {
  const gp: RecipeGenParams = activeDetail.value.gen_params || {}
  const cfg = gp.cfg_scale !== undefined ? gp.cfg_scale : gp.cfg
  const size =
    gp.size !== undefined && gp.size !== null && gp.size !== ''
      ? String(gp.size)
      : gp.width !== undefined && gp.height !== undefined
        ? `${gp.width}×${gp.height}`
        : ''
  const raw: Array<{ key: string; label: string; value: unknown }> = [
    { key: 'seed', label: 'Seed', value: gp.seed },
    { key: 'steps', label: 'Steps', value: gp.steps },
    { key: 'cfg', label: 'CFG scale', value: cfg },
    { key: 'sampler', label: 'Sampler', value: gp.sampler },
    { key: 'size', label: 'Size', value: size },
  ]
  return raw
    .filter((entry) => entry.value !== undefined && entry.value !== null && entry.value !== '')
    .map((entry) => ({ key: entry.key, label: entry.label, value: String(entry.value) }))
})

function syncDrafts(rec: RecipeSummary): void {
  titleDraft.value = String(rec.title || '')
  tagsDraft.value = Array.isArray(rec.tags) ? [...rec.tags] : []
  sourceDraft.value = String(rec.source_path || '')
  positiveDraft.value = String(rec.gen_params?.prompt || '')
  negativeDraft.value = String(rec.gen_params?.negative_prompt || '')
}

async function loadDetail(id: string): Promise<void> {
  loading.value = true
  detail.value = null
  deletedInfo.value = null
  confirmDelete.value = false
  unblurred.value = false
  tagInput.value = ''
  syncDrafts(props.item)
  void Promise.resolve(recordRecipeOpened(id)).catch(() => undefined)
  try {
    const fetched = await fetchRecipe(id)
    if (props.item.id !== id) return
    if (fetched && typeof fetched === 'object') {
      detail.value = {
        ...props.item,
        ...fetched,
        gen_params: { ...(props.item.gen_params || {}), ...(fetched.gen_params || {}) },
      }
      syncDrafts(detail.value)
    }
  } catch {
    // Keep showing list-provided data when detail fetch fails.
  } finally {
    if (props.item.id === id) loading.value = false
  }
}

watch(
  () => props.item.id,
  (id) => {
    void loadDetail(id)
  },
  { immediate: true },
)

function applyPatch(patch: Partial<RecipeSummary>): void {
  detail.value = {
    ...activeDetail.value,
    ...patch,
    gen_params: patch.gen_params
      ? { ...patch.gen_params }
      : { ...(activeDetail.value.gen_params || {}) },
  }
  emit('updated', props.item.id, patch)
}

async function saveTitle(): Promise<void> {
  const next = titleDraft.value.trim()
  if (!next || next === String(activeDetail.value.title || '') || savingTitle.value) return
  savingTitle.value = true
  try {
    await updateRecipe(props.item.id, { title: next })
    applyPatch({ title: next })
    toasts.success(t('toast.recipes.nameUpdated', {}))
  } catch (error) {
    const params = { error: errorMessageOf(error) }
    toasts.error(t('toast.recipes.updateFailed', params))
  } finally {
    savingTitle.value = false
  }
}

async function toggleFavorite(): Promise<void> {
  const next = !activeDetail.value.favorite
  try {
    await updateRecipe(props.item.id, { favorite: next })
    applyPatch({ favorite: next })
  } catch (error) {
    const params = { error: errorMessageOf(error) }
    toasts.error(t('toast.recipes.updateFailed', params))
  }
}

async function saveTags(nextTags: string[]): Promise<void> {
  try {
    await updateRecipe(props.item.id, { tags: nextTags })
    tagsDraft.value = [...nextTags]
    applyPatch({ tags: nextTags })
    toasts.success(t('toast.recipes.tagsUpdated', {}))
  } catch (error) {
    const params = { error: errorMessageOf(error) }
    toasts.error(t('toast.recipes.updateFailed', params))
  }
}

async function addTag(): Promise<void> {
  const value = tagInput.value.trim()
  if (!value) return
  tagInput.value = ''
  if (tagsDraft.value.includes(value)) return
  await saveTags([...tagsDraft.value, value])
}

async function removeTag(tag: string): Promise<void> {
  await saveTags(tagsDraft.value.filter((entry) => entry !== tag))
}

async function saveSource(): Promise<void> {
  const next = sourceDraft.value.trim()
  if (next === String(activeDetail.value.source_path || '')) return
  try {
    await updateRecipe(props.item.id, { source_path: next })
    applyPatch({ source_path: next })
    toasts.success(t('toast.recipes.sourceUrlUpdated', {}))
  } catch (error) {
    const params = { error: errorMessageOf(error) }
    toasts.error(t('toast.recipes.updateFailed', params))
  }
}

async function savePrompt(kind: 'positive' | 'negative'): Promise<void> {
  const base = { ...(activeDetail.value.gen_params || {}) }
  const merged: RecipeGenParams =
    kind === 'positive'
      ? { ...base, prompt: positiveDraft.value }
      : { ...base, negative_prompt: negativeDraft.value }
  try {
    await updateRecipe(props.item.id, { gen_params: merged })
    applyPatch({ gen_params: merged })
    toasts.success(
      kind === 'positive'
        ? t('toast.recipes.promptUpdated', {})
        : t('toast.recipes.negativePromptUpdated', {}),
    )
  } catch (error) {
    const params = { error: errorMessageOf(error) }
    toasts.error(t('toast.recipes.updateFailed', params))
  }
}

async function copyPrompt(kind: 'positive' | 'negative'): Promise<void> {
  const text = kind === 'positive' ? positiveDraft.value : negativeDraft.value
  const output = stripLora.value ? stripLoraSyntax(text) : text
  try {
    await copyTextToClipboard(output)
    toasts.success(t('modulePages.recipesCopied', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.copyFailed', params))
  }
}

async function copyAllParams(): Promise<void> {
  try {
    await copyTextToClipboard(JSON.stringify(activeDetail.value.gen_params || {}, null, 2))
    toasts.success(t('modulePages.recipesCopied', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.copyFailed', params))
  }
}

async function copyId(): Promise<void> {
  try {
    await copyTextToClipboard(String(props.item.id))
    toasts.success(t('modulePages.recipesCopied', {}))
  } catch {
    toasts.info(String(props.item.id))
  }
}

async function copyLora(lora: RecipeLora): Promise<void> {
  try {
    await copyTextToClipboard(buildLoraSyntax(lora))
    toasts.success(t('modulePages.recipesCopied', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.copyLoraFailed', params))
  }
}

function localSyntax(): string {
  return loras.value.map((l) => buildLoraSyntax(l)).join(' ')
}

async function resolveSyntax(): Promise<string> {
  try {
    const fromServer = await fetchRecipeSyntax(props.item.id)
    if (fromServer) return fromServer
  } catch {
    // Fall back to locally assembled syntax below.
  }
  return localSyntax()
}

async function onCopySyntax(): Promise<void> {
  try {
    const syntax = await resolveSyntax()
    if (!syntax) {
      toasts.info(t('recipes.loraStatus.none', {}))
      return
    }
    await copyTextToClipboard(syntax)
    toasts.success(t('modulePages.recipesCopied', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.copyFailed', params))
  }
}

async function onSendSyntax(replaceMode: boolean): Promise<void> {
  if (ui.standalone) {
    toasts.info(t('toast.general.cannotInteractStandalone', {}))
    return
  }
  sendingSyntax.value = true
  try {
    const syntax = await resolveSyntax()
    await updateLoraCode({
      lora_code: syntax,
      mode: replaceMode ? 'replace' : 'append',
    })
    toasts.success(t('modulePages.recipesSentToComfyui', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.sendToWorkflowFailed', params))
  } finally {
    sendingSyntax.value = false
  }
}

async function onSendWorkflow(): Promise<void> {
  if (ui.standalone) {
    toasts.info(t('toast.general.cannotInteractStandalone', {}))
    return
  }
  sendingWorkflow.value = true
  try {
    await sendRecipeWorkflow(props.item.id)
    toasts.success(t('recipes.workflow.sent', {}))
  } catch {
    toasts.error(t('recipes.workflow.sendFailed', {}))
  } finally {
    sendingWorkflow.value = false
  }
}

function triggerDownload(href: string, filename: string): void {
  if (typeof document === 'undefined') return
  const a = document.createElement('a')
  a.href = href
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function exportJson(): void {
  const data = JSON.stringify(activeDetail.value, null, 2)
  const safeName = (activeDetail.value.title || 'recipe').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = new Blob([data], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    triggerDownload(url, `${safeName || 'recipe'}.json`)
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

async function onShare(): Promise<void> {
  try {
    const info = await shareRecipe(props.item.id)
    if (!info?.download_url) throw new Error('Missing download URL')
    triggerDownload(runtime.url(info.download_url), info.filename || 'recipe.webp')
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.shareError', params))
  }
}

async function confirmDeleteNow(): Promise<void> {
  deleting.value = true
  try {
    const result = await deleteRecipe(props.item.id)
    const batchId = result?.batch_id
    deletedInfo.value = { id: props.item.id, batchId }
    confirmDelete.value = false
    emit('deleted', { id: props.item.id, batchId })
    toasts.success(t('toast.recipes.deletedSuccessfully', {}))
  } catch (error) {
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.deleteFailed', params))
  } finally {
    deleting.value = false
  }
}

async function onUndoDelete(): Promise<void> {
  const info = deletedInfo.value
  if (!info?.batchId) return
  try {
    await undoDelete(info.batchId)
    deletedInfo.value = null
    emit('restored', info.id)
    toasts.success(t('toast.undo.restored', {}))
    await loadDetail(info.id)
  } catch (error) {
    const params = { error: errorMessageOf(error) }
    toasts.error(t('toast.undo.failed', params))
  }
}

function loraStatusOf(lora: RecipeLora): { text: string; cls: string } {
  if (isLoraDeleted(lora)) {
    return {
      text: t('recipes.resources.deleted', {}),
      cls: 'bg-danger/10 text-danger',
    }
  }
  if (isLoraInLibrary(lora)) {
    return {
      text: t('recipes.resources.inLibrary', {}),
      cls: 'bg-success/10 text-success',
    }
  }
  return {
    text: t('recipes.resources.notInLibrary', {}),
    cls: 'bg-amber/15 text-amber',
  }
}

function loraThumbUrl(lora: RecipeLora): string {
  return lora.preview_url ? runtime.mediaUrl(lora.preview_url) : ''
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function onWindowKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Escape') {
    ev.preventDefault()
    ev.stopPropagation()
    ev.stopImmediatePropagation()
    emit('close')
    return
  }
  if (isEditableTarget(ev.target)) return
  if (ev.key === 'ArrowLeft') {
    ev.preventDefault()
    ev.stopPropagation()
    emit('prev')
  } else if (ev.key === 'ArrowRight') {
    ev.preventDefault()
    ev.stopPropagation()
    emit('next')
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
})

defineExpose({ activeDetail, loadDetail })
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      data-testid="recipe-detail-backdrop"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        class="flex max-h-[92vh] w-full max-w-[1360px] flex-col overflow-hidden rounded-[14px] border border-line bg-surface text-ink shadow-2xl"
        data-testid="recipe-detail-dialog"
      >
        <!-- Header -->
        <header class="shrink-0 border-b border-line bg-surface px-5 py-3.5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-[260px] flex-1">
              <label class="mb-1 block text-[11px] font-medium text-muted">
                {{ t('modulePages.recipesTitleLabel', {}) }}
                <input
                  v-model="titleDraft"
                  type="text"
                  class="mt-1 h-9 w-full rounded-[10px] border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-3 text-[13.5px] font-semibold text-ink outline-none focus:border-accent-border"
                  data-testid="detail-title-input"
                  @blur="saveTitle"
                />
              </label>

              <div class="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-ink-soft">
                <span class="inline-flex items-center gap-1.5">
                  <span class="text-[11px] font-medium text-muted">{{ t('recipes.modal.metadata.baseModel', {}) }}:</span>
                  <span class="font-medium text-ink" data-testid="detail-base-model">{{ activeDetail.base_model || '—' }}</span>
                </span>

                <button
                  type="button"
                  class="grid size-7 place-items-center rounded-lg border border-line bg-surface hover:bg-hover"
                  :class="activeDetail.favorite ? 'text-gold' : 'text-subtle'"
                  :aria-label="t('recipes.controls.favorites.action', {})"
                  data-testid="detail-favorite-btn"
                  @click="toggleFavorite"
                >
                  <Star :size="14" :fill="activeDetail.favorite ? 'currentColor' : 'none'" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="grid size-8 place-items-center rounded-lg border border-line-strong bg-surface text-ink-soft hover:bg-hover disabled:opacity-40"
                :disabled="!hasPrev"
                :title="t('recipes.navigation.previousWithShortcut', {})"
                :aria-label="t('recipes.navigation.previousWithShortcut', {})"
                data-testid="detail-prev"
                @click="emit('prev')"
              >
                <ChevronLeft :size="16" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="grid size-8 place-items-center rounded-lg border border-line-strong bg-surface text-ink-soft hover:bg-hover disabled:opacity-40"
                :disabled="!hasNext"
                :title="t('recipes.navigation.nextWithShortcut', {})"
                :aria-label="t('recipes.navigation.nextWithShortcut', {})"
                data-testid="detail-next"
                @click="emit('next')"
              >
                <ChevronRight :size="16" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="ml-1 grid size-8 place-items-center rounded-lg border border-line bg-surface text-muted hover:bg-hover hover:text-ink"
                :aria-label="t('common.actions.close', {})"
                :title="t('common.actions.close', {})"
                data-testid="detail-close"
                @click="emit('close')"
              >
                <X :size="16" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div class="mt-2.5 flex flex-wrap items-center gap-1.5" data-testid="detail-tags">
            <span class="mr-1 text-[11px] font-medium text-muted">{{ t('modulePages.recipesTagsLabel', {}) }}</span>
            <span
              v-for="tag in tagsDraft"
              :key="tag"
              class="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[11.5px] text-ink-soft"
            >
              <span>{{ tag }}</span>
              <button
                type="button"
                class="grid size-4 place-items-center rounded text-muted hover:text-danger"
                :aria-label="`${t('common.actions.remove', {})} ${tag}`"
                :data-tag="tag"
                data-testid="tag-remove-btn"
                @click="removeTag(tag)"
              >
                <X :size="10" aria-hidden="true" />
              </button>
            </span>
            <input
              v-model="tagInput"
              type="text"
              class="h-7 min-w-[120px] flex-1 max-w-[200px] rounded-lg border border-line bg-[var(--lm-input)] px-2 text-[11.5px] text-ink outline-none focus:border-accent-border"
              :placeholder="t('recipes.controls.import.addTagPlaceholder', {})"
              data-testid="detail-tag-input"
              @keydown.enter.prevent="addTag"
            />
          </div>
        </header>

        <!-- Body -->
        <div class="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto bg-ground p-5 lg:grid-cols-12">
          <!-- Left: Preview and file actions -->
          <section class="flex min-w-0 flex-col gap-3 lg:col-span-3" data-testid="detail-preview-pane">
            <div class="relative overflow-hidden rounded-[12px] border border-line bg-surface">
              <div v-if="shouldBlurPreview" class="relative">
                <video
                  v-if="isVideo"
                  :src="previewUrl"
                  controls
                  class="max-h-[420px] w-full blur-xl"
                />
                <img v-else :src="previewUrl" :alt="activeDetail.title" class="max-h-[420px] w-full object-contain blur-xl" />
                <button
                  type="button"
                  class="absolute inset-0 grid place-items-center bg-black/20 text-[12px] font-medium text-white"
                  data-testid="detail-unblur-btn"
                  @click="unblurred = true"
                >
                  <span class="inline-flex items-center gap-1.5 rounded-lg bg-black/70 px-3 py-1.5">
                    <Eye :size="13" aria-hidden="true" />
                    {{ t('modulePages.recipesUnblur', {}) }}
                  </span>
                </button>
              </div>
              <video
                v-else-if="isVideo"
                :src="previewUrl"
                controls
                class="max-h-[420px] w-full"
                data-testid="detail-video"
              />
              <a
                v-else
                :href="previewUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="block"
                data-testid="detail-preview-link"
              >
                <img :src="previewUrl" :alt="activeDetail.title" class="max-h-[420px] w-full object-contain" />
              </a>
            </div>

            <div class="rounded-[10px] border border-line bg-surface px-2.5 py-2 font-mono text-[11px] break-all text-muted" data-testid="detail-file-path">
              {{ activeDetail.recipe_json_path || activeDetail.file_path || '' }}
            </div>

            <label class="block text-[11px] font-medium text-muted">
              {{ t('modulePages.recipesSourcePath', {}) }}
              <input
                v-model="sourceDraft"
                type="text"
                class="mt-1 h-8 w-full rounded-lg border border-line bg-[var(--lm-input)] px-2.5 text-[11.5px] text-ink outline-none focus:border-accent-border"
                data-testid="detail-source-input"
                @blur="saveSource"
              />
            </label>

            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 text-[11.5px] font-medium text-ink hover:bg-hover"
                data-testid="copy-id-btn"
                @click="copyId"
              >
                <Copy :size="12" aria-hidden="true" />
                {{ t('recipes.modal.actions.copyId', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 text-[11.5px] font-medium text-ink hover:bg-hover"
                data-testid="export-json-btn"
                @click="exportJson"
              >
                <Download :size="12" aria-hidden="true" />
                {{ t('modulePages.recipesExportJson', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 text-[11.5px] font-medium text-ink hover:bg-hover"
                data-testid="share-btn"
                @click="onShare"
              >
                <Share2 :size="12" aria-hidden="true" />
                {{ t('recipes.actions.shareRecipe', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-2 text-[11.5px] font-medium text-danger hover:bg-danger/20"
                data-testid="delete-btn"
                @click="confirmDelete = true"
              >
                <Trash2 :size="12" aria-hidden="true" />
                {{ t('common.actions.delete', {}) }}
              </button>
            </div>

            <div
              v-if="confirmDelete"
              class="rounded-[12px] border border-danger/40 bg-surface p-3"
              data-testid="delete-confirm-box"
            >
              <p class="text-[12px] font-medium text-ink">{{ t('recipes.deleteModal.message', {}) }}</p>
              <p class="mt-1 text-[11.5px] text-muted">{{ t('recipes.deleteModal.note', {}) }}</p>
              <div class="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  class="h-8 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover"
                  data-testid="delete-cancel"
                  @click="confirmDelete = false"
                >
                  {{ t('common.actions.cancel', {}) }}
                </button>
                <button
                  type="button"
                  class="h-8 rounded-lg bg-danger px-3 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                  :disabled="deleting"
                  data-testid="delete-confirm"
                  @click="confirmDeleteNow"
                >
                  {{ t('modulePages.recipesConfirmDelete', {}) }}
                </button>
              </div>
            </div>

            <div
              v-if="deletedInfo"
              class="rounded-[12px] border border-accent-border bg-accent-soft p-3 text-[12px] text-ink"
              data-testid="undo-banner"
            >
              <div class="flex items-center justify-between gap-2">
                <span>{{ t('toast.recipes.deletedSuccessfully', {}) }}</span>
                <button
                  v-if="deletedInfo.batchId"
                  type="button"
                  class="h-7 rounded-lg border border-accent-border bg-surface px-2.5 text-[11.5px] font-semibold text-accent hover:bg-hover"
                  data-testid="undo-delete"
                  @click="onUndoDelete"
                >
                  {{ t('toast.undo.action', {}) }}
                </button>
              </div>
            </div>
          </section>

          <!-- Middle: Prompts and generation parameters -->
          <section class="flex min-w-0 flex-col gap-3 lg:col-span-6" data-testid="detail-prompt-pane">
            <div class="flex flex-wrap items-center gap-2 rounded-[12px] border border-line bg-surface p-3">
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover"
                data-testid="copy-syntax-btn"
                @click="onCopySyntax"
              >
                <Copy :size="13" aria-hidden="true" />
                {{ t('modulePages.recipesCopySyntax', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
                :disabled="sendingSyntax"
                :title="t('recipes.actions.sendRecipeModes', {})"
                data-testid="send-recipe-btn"
                @click="onSendSyntax($event.shiftKey)"
              >
                <Send :size="13" aria-hidden="true" />
                {{ t('recipes.actions.sendRecipe', {}) }}
              </button>
            </div>

            <label class="flex items-center gap-2 text-[11.5px] font-medium text-ink-soft">
              <input
                v-model="stripLora"
                type="checkbox"
                class="accent-[var(--lm-accent)]"
                data-testid="strip-lora-toggle"
              />
              <span>{{ t('modulePages.recipesStripLora', {}) }}</span>
            </label>

            <div class="rounded-[12px] border border-line bg-surface p-3.5">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-[12px] font-semibold text-ink">{{ t('modulePages.recipesPositivePrompt', {}) }}</h3>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    class="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-medium text-ink-soft hover:bg-hover"
                    data-testid="copy-positive"
                    @click="copyPrompt('positive')"
                  >
                    <Copy :size="11" aria-hidden="true" />
                    {{ t('modulePages.recipesCopy', {}) }}
                  </button>
                  <button
                    type="button"
                    class="inline-flex h-7 items-center gap-1 rounded-lg bg-accent-soft px-2.5 text-[11.5px] font-semibold text-accent hover:bg-accent hover:text-accent-ink"
                    data-testid="save-positive"
                    @click="savePrompt('positive')"
                  >
                    <Check :size="11" aria-hidden="true" />
                    {{ t('common.actions.save', {}) }}
                  </button>
                </div>
              </div>
              <textarea
                v-model="positiveDraft"
                rows="6"
                class="mt-2 w-full resize-y rounded-[10px] border border-[var(--lm-input-border)] bg-[var(--lm-input)] p-2.5 font-mono text-[12px] leading-relaxed text-ink outline-none focus:border-accent-border"
                data-testid="positive-prompt"
              />
            </div>

            <div class="rounded-[12px] border border-line bg-surface p-3.5">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-[12px] font-semibold text-ink">{{ t('modulePages.recipesNegativePrompt', {}) }}</h3>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    class="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-medium text-ink-soft hover:bg-hover"
                    data-testid="copy-negative"
                    @click="copyPrompt('negative')"
                  >
                    <Copy :size="11" aria-hidden="true" />
                    {{ t('modulePages.recipesCopy', {}) }}
                  </button>
                  <button
                    type="button"
                    class="inline-flex h-7 items-center gap-1 rounded-lg bg-accent-soft px-2.5 text-[11.5px] font-semibold text-accent hover:bg-accent hover:text-accent-ink"
                    data-testid="save-negative"
                    @click="savePrompt('negative')"
                  >
                    <Check :size="11" aria-hidden="true" />
                    {{ t('common.actions.save', {}) }}
                  </button>
                </div>
              </div>
              <textarea
                v-model="negativeDraft"
                rows="4"
                class="mt-2 w-full resize-y rounded-[10px] border border-[var(--lm-input-border)] bg-[var(--lm-input)] p-2.5 font-mono text-[12px] leading-relaxed text-ink outline-none focus:border-accent-border"
                data-testid="negative-prompt"
              />
            </div>

            <div class="rounded-[12px] border border-line bg-surface p-3.5" data-testid="gen-params-section">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-[12px] font-semibold text-ink">{{ t('modulePages.recipesGenerationParameters', {}) }}</h3>
                <button
                  type="button"
                  class="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-medium text-ink-soft hover:bg-hover"
                  data-testid="copy-params"
                  @click="copyAllParams"
                >
                  <Copy :size="11" aria-hidden="true" />
                  {{ t('modulePages.recipesCopyParams', {}) }}
                </button>
              </div>
              <dl v-if="genParamEntries.length" class="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div
                  v-for="entry in genParamEntries"
                  :key="entry.key"
                  class="rounded-lg border border-line bg-surface-2 px-2.5 py-2"
                  :data-testid="`param-${entry.key}`"
                >
                  <dt class="text-[11px] font-medium text-muted">{{ entry.label }}</dt>
                  <dd class="mt-0.5 truncate font-mono text-[12px] text-ink" :title="entry.value">{{ entry.value }}</dd>
                </div>
              </dl>
            </div>
          </section>

          <!-- Right: Resources -->
          <section class="flex min-w-0 flex-col gap-3 lg:col-span-3" data-testid="detail-resources-pane">
            <div class="flex items-center justify-between">
              <h3 class="text-[12px] font-semibold text-ink">{{ t('modulePages.recipesResources', {}) }}</h3>
            </div>

            <div v-if="checkpointLabel" class="rounded-[10px] border border-line bg-surface p-2.5" data-testid="checkpoint-block">
              <div class="text-[11px] font-medium text-muted">{{ t('modulePages.recipesCheckpoint', {}) }}</div>
              <div class="mt-0.5 break-words text-[12px] font-medium text-ink">{{ checkpointLabel }}</div>
            </div>

            <div
              v-if="loras.length && missingCount > 0"
              class="rounded-[10px] border border-amber/40 bg-amber/15 px-2.5 py-2 text-[11.5px] font-medium text-ink"
              data-testid="missing-lora-banner"
            >
              {{ missingBannerText }}
            </div>
            <div
              v-else-if="loras.length"
              class="rounded-[10px] border border-line bg-surface px-2.5 py-2 text-[11.5px] text-success"
              data-testid="ready-lora-banner"
            >
              {{ t('recipes.loraStatus.allAvailable', {}) }}
            </div>
            <div v-else class="text-[11.5px] text-muted">{{ t('recipes.loraStatus.none', {}) }}</div>

            <ul class="flex flex-col gap-2" data-testid="detail-lora-list">
              <li
                v-for="(lora, idx) in loras"
                :key="`${loraDisplayName(lora)}-${idx}`"
                class="rounded-[12px] border border-line bg-surface p-2.5"
                data-testid="detail-lora-row"
              >
                <div class="flex items-start gap-2.5">
                  <img
                    v-if="loraThumbUrl(lora)"
                    :src="loraThumbUrl(lora)"
                    :alt="loraDisplayName(lora)"
                    class="size-11 shrink-0 rounded-lg border border-line object-cover"
                  />
                  <div
                    v-else
                    class="grid size-11 shrink-0 place-items-center rounded-lg border border-line bg-accent-soft text-[13px] font-semibold text-accent"
                  >
                    {{ loraDisplayName(lora).slice(0, 1).toUpperCase() || 'L' }}
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-[12px] font-semibold text-ink" :title="loraDisplayName(lora)">
                      {{ loraDisplayName(lora) }}
                    </div>
                    <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span v-if="loraWeightText(lora)" class="font-mono text-[11px] text-muted">{{ loraWeightText(lora) }}</span>
                      <span
                        class="rounded px-1.5 py-0.5 text-[10.5px] font-semibold leading-none"
                        :class="loraStatusOf(lora).cls"
                        data-testid="lora-status-badge"
                      >{{ loraStatusOf(lora).text }}</span>
                    </div>
                  </div>
                </div>
                <div class="mt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    class="inline-flex h-7 items-center gap-1 rounded-lg border border-line-strong bg-surface px-2 text-[11px] font-medium text-ink hover:bg-hover"
                    :data-index="idx"
                    data-testid="lora-copy-btn"
                    @click="copyLora(lora)"
                  >
                    <Copy :size="10" aria-hidden="true" />
                    {{ t('modulePages.recipesCopy', {}) }}
                  </button>
                  <a
                    v-if="lora.modelVersionId"
                    :href="`https://civitai.com/model-versions/${lora.modelVersionId}`"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex h-7 items-center rounded-lg border border-line bg-surface px-2 text-[11px] font-medium text-accent hover:bg-hover"
                    data-testid="lora-civitai-link"
                  >
                    CivitAI
                  </a>
                </div>
              </li>
            </ul>

            <button
              v-if="activeDetail.has_workflow"
              type="button"
              class="mt-auto inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[10px] bg-accent px-3 text-[12px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              :disabled="sendingWorkflow"
              data-testid="send-workflow-btn"
              @click="onSendWorkflow"
            >
              <Send :size="13" aria-hidden="true" />
              {{ t('recipes.workflow.sendWorkflow', {}) }}
            </button>
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>
