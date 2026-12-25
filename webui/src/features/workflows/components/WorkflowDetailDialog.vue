<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderInput,
  Heart,
  ImagePlus,
  LoaderCircle,
  Pencil,
  Send,
  Trash2,
  X,
} from '@lucide/vue'
import { t } from '@/i18n'
import { runtime } from '@/runtime/adapter'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import {
  deleteWorkflow,
  excludeWorkflow,
  fetchWorkflowContent,
  fetchWorkflowMetadata,
  moveWorkflow,
  renameWorkflow,
  replaceWorkflowPreview,
  saveWorkflowContent,
  saveWorkflowMetadata,
  sendWorkflowToComfy,
  unexcludeWorkflow,
} from '@/api/workflows'
import type { WorkflowDocument, WorkflowItem, WorkflowMetadata, WorkflowMetadataPatch } from '@/api/workflows'
import {
  computeNodeClassCounts,
  deriveRootFromItem,
  formatFileSize,
  resolveMoveTargetPath,
  shouldBlurWorkflowPreview,
  triggerWorkflowJsonDownload,
  validateWorkflowFileStem,
  withCacheBust,
} from '../utils'

type DetailTab = 'overview' | 'nodes' | 'json'

const props = withDefaults(
  defineProps<{
    open: boolean
    item: WorkflowItem | null
    rootPath?: string
    hasPrev?: boolean
    hasNext?: boolean
    excludedView?: boolean
  }>(),
  {
    rootPath: '',
    hasPrev: false,
    hasNext: false,
    excludedView: false,
  },
)

const emit = defineEmits<{
  close: []
  navigate: [delta: number]
  itemUpdated: [filePath: string, patch: Record<string, unknown>]
  removed: [filePath: string]
  refreshList: []
}>()

const ui = useUiStore()
const toasts = useToastStore()

const activeTab = ref<DetailTab>('overview')
const metadata = ref<WorkflowMetadata>({})
const metadataLoading = ref(false)
const metadataError = ref('')
const savingField = ref('')

const nameDraft = ref('')
const tagsDraft = ref<string[]>([])
const tagInput = ref('')
const notesDraft = ref('')
const descriptionDraft = ref('')

const previewOverride = ref('')
const actionBusy = ref(false)
const previewInput = ref<HTMLInputElement | null>(null)

const renameOpen = ref(false)
const renameDraft = ref('')
const renameError = ref('')

const moveOpen = ref(false)
const moveDraft = ref('')
const moveError = ref('')

const deleteConfirmOpen = ref(false)
const deleteError = ref('')

const workflowDoc = ref<WorkflowDocument | null>(null)
const contentLoadedPath = ref('')
const contentLoading = ref(false)
const contentError = ref('')
const sha256Local = ref('')
const jsonEditing = ref(false)
const jsonDraft = ref('')
const jsonError = ref('')
const jsonSaving = ref(false)

const excludedState = ref(false)

const currentPath = computed(() => props.item?.file_path || '')

const previewSrc = computed(() => {
  const raw =
    previewOverride.value ||
    String(metadata.value.preview_url || props.item?.preview_url || '') ||
    ''
  return runtime.mediaUrl(raw)
})

const isBlurred = computed(() =>
  shouldBlurWorkflowPreview(
    props.item?.preview_nsfw_level,
    ui.settings.blur_mature_content !== false,
  ),
)

const formatLabel = computed(() => {
  const fmt = String(
    metadata.value.workflow_format || props.item?.workflow_format || 'ui',
  ).toLowerCase()
  return fmt === 'api' ? 'API' : 'UI'
})

const nodeCount = computed(() =>
  Number(metadata.value.node_count ?? props.item?.node_count ?? 0) || 0,
)

const formattedJson = computed(() =>
  workflowDoc.value ? JSON.stringify(workflowDoc.value, null, 2) : '',
)

const nodeClassCounts = computed(() =>
  computeNodeClassCounts(
    workflowDoc.value,
    Array.isArray(metadata.value.node_classes)
      ? (metadata.value.node_classes as string[])
      : props.item?.node_classes || [],
  ),
)

const modelRefs = computed<string[]>(() => {
  const raw = metadata.value.model_refs ?? props.item?.model_refs
  if (!Array.isArray(raw)) return []
  return raw.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry)))
})

const civitaiRefs = computed<string[]>(() => {
  const raw = metadata.value.civitai_refs ?? props.item?.civitai_refs
  if (!Array.isArray(raw)) return []
  return raw.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry)))
})

const displayBaseModel = computed(
  () => String(metadata.value.base_model || props.item?.base_model || ''),
)

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error || 'Unknown error')
}

function resetItemState(): void {
  const item = props.item
  const meta = metadata.value
  nameDraft.value = String(meta.model_name || item?.model_name || item?.file_name || '')
  tagsDraft.value = Array.isArray(meta.tags)
    ? [...(meta.tags as string[])]
    : [...(item?.tags || [])]
  notesDraft.value = String(meta.notes ?? item?.notes ?? '')
  descriptionDraft.value =
    typeof meta.modelDescription === 'string' ? meta.modelDescription : ''
  tagInput.value = ''
  previewOverride.value = ''
  renameOpen.value = false
  moveOpen.value = false
  deleteConfirmOpen.value = false
  renameError.value = ''
  moveError.value = ''
  deleteError.value = ''
  excludedState.value = Boolean(meta.exclude || props.excludedView)
}

async function loadMetadata(): Promise<void> {
  const path = currentPath.value
  if (!path) return
  metadataLoading.value = true
  metadataError.value = ''
  try {
    const data = await fetchWorkflowMetadata(path)
    if (currentPath.value !== path) return
    metadata.value = data || {}
    resetItemState()
  } catch (error) {
    if (currentPath.value !== path) return
    const params = { message: errorMessage(error) }
    metadataError.value = t('modulePages.workflowsMetadataLoadFailed', params)
  } finally {
    if (currentPath.value === path) metadataLoading.value = false
  }
}

async function ensureContent(force = false): Promise<void> {
  const path = currentPath.value
  if (!path) return
  if (!force && workflowDoc.value && contentLoadedPath.value === path) return
  contentLoading.value = true
  contentError.value = ''
  jsonError.value = ''
  try {
    const doc = await fetchWorkflowContent(path)
    if (currentPath.value !== path) return
    workflowDoc.value = doc
    contentLoadedPath.value = path
    jsonDraft.value = JSON.stringify(doc, null, 2)
    jsonEditing.value = false
    sha256Local.value = props.item?.sha256 || ''
  } catch (error) {
    if (currentPath.value !== path) return
    const params = { message: errorMessage(error) }
    contentError.value = t('modulePages.workflowsJsonLoadFailed', params)
  } finally {
    if (currentPath.value === path) contentLoading.value = false
  }
}

watch(
  () => [props.open, props.item?.file_path] as const,
  ([open], prev) => {
    const wasOpen = prev?.[0] ?? false
    if (!open || !props.item) return
    if (!wasOpen) activeTab.value = 'overview'
    workflowDoc.value = null
    contentLoadedPath.value = ''
    jsonEditing.value = false
    jsonDraft.value = ''
    jsonError.value = ''
    contentError.value = ''
    metadata.value = {}
    resetItemState()
    sha256Local.value = props.item.sha256 || ''
    void loadMetadata()
    if (activeTab.value === 'json' || activeTab.value === 'nodes') {
      void ensureContent(true)
    }
  },
  { immediate: true },
)

watch(activeTab, (tab) => {
  if (props.open && (tab === 'json' || tab === 'nodes')) {
    void ensureContent(false)
  }
})

async function patchMetadata(
  patch: WorkflowMetadataPatch,
  field: string,
  silent = false,
): Promise<boolean> {
  const path = currentPath.value
  if (!path || savingField.value) return false
  savingField.value = field
  try {
    await saveWorkflowMetadata(path, patch)
    metadata.value = { ...metadata.value, ...patch }
    emit('itemUpdated', path, { ...patch } as Record<string, unknown>)
    if (!silent) toasts.success(t('modulePages.workflowsSaved', {}))
    return true
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('modulePages.workflowsSaveFailed', params))
    return false
  } finally {
    savingField.value = ''
  }
}

async function saveName(): Promise<void> {
  const trimmed = nameDraft.value.trim()
  if (!trimmed) return
  await patchMetadata({ model_name: trimmed }, 'name')
}

async function toggleFavorite(): Promise<void> {
  const next = !Boolean(metadata.value.favorite ?? props.item?.favorite)
  metadata.value = { ...metadata.value, favorite: next }
  if (props.item) emit('itemUpdated', props.item.file_path, { favorite: next })
  await patchMetadata({ favorite: next }, 'favorite', true)
}

async function addTag(): Promise<void> {
  const tag = tagInput.value.trim()
  if (!tag) return
  if (tagsDraft.value.includes(tag)) {
    tagInput.value = ''
    return
  }
  const next = [...tagsDraft.value, tag]
  const ok = await patchMetadata({ tags: next }, 'tags', true)
  if (ok) {
    tagsDraft.value = next
    tagInput.value = ''
  }
}

async function removeTag(tag: string): Promise<void> {
  const next = tagsDraft.value.filter((item) => item !== tag)
  const previous = tagsDraft.value
  tagsDraft.value = next
  const ok = await patchMetadata({ tags: next }, 'tags', true)
  if (!ok) tagsDraft.value = previous
}

async function saveNotes(): Promise<void> {
  await patchMetadata({ notes: notesDraft.value }, 'notes')
}

async function saveDescription(): Promise<void> {
  await patchMetadata({ modelDescription: descriptionDraft.value }, 'description')
}

async function openInComfy(): Promise<void> {
  const path = currentPath.value
  if (!path || actionBusy.value) return
  actionBusy.value = true
  try {
    await sendWorkflowToComfy(path)
    toasts.success(t('workflows.sendToComfy.success', {}))
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('workflows.sendToComfy.failed', params))
  } finally {
    actionBusy.value = false
  }
}

async function copyJson(): Promise<void> {
  const path = currentPath.value
  if (!path) return
  try {
    const doc = await fetchWorkflowContent(path)
    await navigator.clipboard.writeText(JSON.stringify(doc, null, 2))
    toasts.success(t('modulePages.workflowsCopied', {}))
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('workflows.copyWorkflow.failed', params))
  }
}

async function downloadJson(): Promise<void> {
  const path = currentPath.value
  const item = props.item
  if (!path || !item) return
  try {
    const doc = await fetchWorkflowContent(path)
    triggerWorkflowJsonDownload(doc, item.file_name || item.model_name || 'workflow')
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('modulePages.workflowsDownloadFailed', params))
  }
}

function triggerPreviewPicker(): void {
  previewInput.value?.click()
}

async function onPreviewFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const item = props.item
  if (!file || !item) return
  actionBusy.value = true
  try {
    const level = Number(item.preview_nsfw_level) || undefined
    const res = await replaceWorkflowPreview(item.file_path, file, level)
    const rawUrl = res.preview_url || String(metadata.value.preview_url || item.preview_url || '')
    previewOverride.value = withCacheBust(rawUrl)
    metadata.value = { ...metadata.value, preview_url: rawUrl }
    emit('itemUpdated', item.file_path, { preview_url: rawUrl })
    toasts.success(t('modulePages.workflowsPreviewUpdated', {}))
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('modulePages.workflowsPreviewFailed', params))
  } finally {
    actionBusy.value = false
  }
}

function openRename(): void {
  renameDraft.value = props.item?.file_name || ''
  renameError.value = ''
  renameOpen.value = true
  moveOpen.value = false
}

function buildRenamedPath(oldPath: string, stem: string): string {
  const lastSep = Math.max(oldPath.lastIndexOf('/'), oldPath.lastIndexOf('\\'))
  const dir = lastSep >= 0 ? oldPath.slice(0, lastSep + 1) : ''
  const base = lastSep >= 0 ? oldPath.slice(lastSep + 1) : oldPath
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 ? base.slice(dot) : '.json'
  return `${dir}${stem}${ext}`
}

async function confirmRename(): Promise<void> {
  const item = props.item
  if (!item || actionBusy.value) return
  const check = validateWorkflowFileStem(renameDraft.value)
  if (!check.ok) {
    renameError.value = t('modulePages.workflowsRenameInvalid', {})
    return
  }
  actionBusy.value = true
  renameError.value = ''
  try {
    const res = await renameWorkflow(item.file_path, check.stem)
    const newPath =
      (typeof res.new_file_path === 'string' && res.new_file_path) ||
      buildRenamedPath(item.file_path, check.stem)
    const oldPath = item.file_path
    renameOpen.value = false
    emit('itemUpdated', oldPath, { file_path: newPath, file_name: check.stem })
    toasts.success(t('modulePages.workflowsRenameDone', {}))
    emit('refreshList')
  } catch (error) {
    const params = { message: errorMessage(error) }
    renameError.value = t('toast.models.renameFailed', params)
  } finally {
    actionBusy.value = false
  }
}

function openMove(): void {
  moveDraft.value = props.item?.folder || ''
  moveError.value = ''
  moveOpen.value = true
  renameOpen.value = false
}

async function confirmMove(): Promise<void> {
  const item = props.item
  if (!item || actionBusy.value) return
  const root = props.rootPath || deriveRootFromItem(item, '')
  let targetAbs = ''
  try {
    targetAbs = resolveMoveTargetPath(root, moveDraft.value)
  } catch {
    moveError.value = t('modulePages.workflowsMoveInvalid', {})
    return
  }
  actionBusy.value = true
  moveError.value = ''
  try {
    const res = await moveWorkflow(item.file_path, targetAbs)
    const baseName = item.file_path.split(/[\\/]/).pop() || `${item.file_name}.json`
    const sep = targetAbs.includes('\\') && !targetAbs.includes('/') ? '\\' : '/'
    const fallbackPath = `${targetAbs.replace(/[\\/]+$/, '')}${sep}${baseName}`
    const newPath =
      (typeof res.new_file_path === 'string' && res.new_file_path) || fallbackPath
    const relFolder = moveDraft.value.trim().replace(/^[/\\]+|[/\\]+$/g, '')
    const oldPath = item.file_path
    moveOpen.value = false
    emit('itemUpdated', oldPath, { file_path: newPath, folder: relFolder })
    toasts.success(t('modulePages.workflowsMoveDone', {}))
    emit('refreshList')
  } catch (error) {
    const params = { message: errorMessage(error) }
    moveError.value = t('workflows.modals.move.failed', params)
  } finally {
    actionBusy.value = false
  }
}

async function toggleExclude(): Promise<void> {
  const path = currentPath.value
  if (!path || actionBusy.value) return
  actionBusy.value = true
  try {
    if (excludedState.value) {
      await unexcludeWorkflow(path)
      excludedState.value = false
      toasts.success(t('modulePages.workflowsUnexcludeDone', {}))
    } else {
      await excludeWorkflow(path)
      excludedState.value = true
      toasts.success(t('modulePages.workflowsExcludeDone', {}))
    }
    emit('removed', path)
  } catch (error) {
    const params = { message: errorMessage(error) }
    toasts.error(t('modulePages.workflowsSaveFailed', params))
  } finally {
    actionBusy.value = false
  }
}

async function confirmDelete(): Promise<void> {
  const path = currentPath.value
  if (!path || actionBusy.value) return
  actionBusy.value = true
  deleteError.value = ''
  try {
    await deleteWorkflow(path)
    deleteConfirmOpen.value = false
    toasts.success(t('modulePages.workflowsDeleteDone', {}))
    emit('removed', path)
    emit('close')
  } catch (error) {
    const params = { message: errorMessage(error) }
    deleteError.value = t('workflows.modals.delete.failed', params)
  } finally {
    actionBusy.value = false
  }
}

function startJsonEdit(): void {
  jsonDraft.value = formattedJson.value
  jsonError.value = ''
  jsonEditing.value = true
}

function cancelJsonEdit(): void {
  jsonDraft.value = formattedJson.value
  jsonError.value = ''
  jsonEditing.value = false
}

async function saveJson(): Promise<void> {
  const path = currentPath.value
  if (!path || jsonSaving.value) return
  let parsed: WorkflowDocument
  try {
    const value: unknown = JSON.parse(jsonDraft.value)
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Workflow JSON must be an object')
    }
    parsed = value as WorkflowDocument
  } catch (error) {
    const params = { message: errorMessage(error) }
    jsonError.value = t('modulePages.workflowsJsonInvalid', params)
    return
  }

  jsonSaving.value = true
  jsonError.value = ''
  try {
    const baseSha = sha256Local.value || props.item?.sha256 || undefined
    const res = await saveWorkflowContent(path, parsed, baseSha)
    workflowDoc.value = parsed
    contentLoadedPath.value = path
    if (res.sha256) sha256Local.value = res.sha256
    jsonDraft.value = JSON.stringify(parsed, null, 2)
    jsonEditing.value = false
    toasts.success(t('modulePages.workflowsJsonSaved', {}))
  } catch (error) {
    const status = (error as { status?: number })?.status
    const bodyError = (error as { body?: { error?: string } })?.body?.error
    if (status === 409 || bodyError === 'conflict') {
      jsonError.value = t('modulePages.workflowsJsonConflict', {})
    } else {
      const params = { message: errorMessage(error) }
      jsonError.value = t('modulePages.workflowsSaveFailed', params)
    }
  } finally {
    jsonSaving.value = false
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (event.stopImmediatePropagation) event.stopImmediatePropagation()
    if (deleteConfirmOpen.value) {
      deleteConfirmOpen.value = false
      return
    }
    emit('close')
    return
  }
  if (isEditableTarget(event.target)) return
  if (event.key === 'ArrowLeft' && props.hasPrev) {
    event.preventDefault()
    event.stopPropagation()
    emit('navigate', -1)
  } else if (event.key === 'ArrowRight' && props.hasNext) {
    event.preventDefault()
    event.stopPropagation()
    emit('navigate', 1)
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && item"
      class="fixed inset-0 z-[92] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      data-testid="workflow-detail-overlay"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        class="relative flex max-h-[calc(100vh-24px)] w-[min(1080px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-[var(--lm-shadow)]"
        data-testid="workflow-detail-dialog"
      >
        <header class="shrink-0 border-b border-line px-5 pb-3 pt-4">
          <div class="flex items-start justify-between gap-3">
            <div class="flex min-w-0 flex-1 items-center gap-2">
              <input
                v-model="nameDraft"
                type="text"
                class="h-9 min-w-0 flex-1 rounded-lg border border-line bg-ground px-3 text-[15px] font-semibold text-ink outline-none focus:border-accent-border"
                :aria-label="t('loras.controls.sort.name', {})"
                data-testid="detail-name-input"
                @keydown.enter.prevent="saveName"
              >
              <button
                type="button"
                class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
                :disabled="!nameDraft.trim() || Boolean(savingField)"
                data-testid="detail-name-save"
                @click="saveName"
              >
                {{ t('common.actions.save', {}) }}
              </button>
              <button
                type="button"
                class="grid size-9 shrink-0 place-items-center rounded-lg border border-line text-ink-soft hover:bg-hover"
                :class="(metadata.favorite ?? item.favorite) ? 'text-amber' : 'text-muted'"
                :title="(metadata.favorite ?? item.favorite) ? t('modelCard.actions.removeFromFavorites', {}) : t('modelCard.actions.addToFavorites', {})"
                :aria-label="t('loras.controls.favorites.action', {})"
                data-testid="detail-favorite-btn"
                @click="toggleFavorite"
              >
                <Heart :size="16" :fill="(metadata.favorite ?? item.favorite) ? 'currentColor' : 'none'" />
              </button>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-35"
                :disabled="!hasPrev"
                :title="t('modulePages.workflowsPrevItem', {})"
                :aria-label="t('modulePages.workflowsPrevItem', {})"
                data-testid="detail-prev"
                @click="emit('navigate', -1)"
              >
                <ChevronLeft :size="18" />
              </button>
              <button
                type="button"
                class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-35"
                :disabled="!hasNext"
                :title="t('modulePages.workflowsNextItem', {})"
                :aria-label="t('modulePages.workflowsNextItem', {})"
                data-testid="detail-next"
                @click="emit('navigate', 1)"
              >
                <ChevronRight :size="18" />
              </button>
              <button
                type="button"
                class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink"
                :title="t('common.actions.close', {})"
                :aria-label="t('common.actions.close', {})"
                data-testid="detail-close-btn"
                @click="emit('close')"
              >
                <X :size="18" />
              </button>
            </div>
          </div>

          <div class="mt-2.5 flex flex-wrap items-center gap-2">
            <span
              v-if="displayBaseModel"
              class="rounded-md border border-line bg-ground px-2 py-0.5 text-[11.5px] font-medium text-ink-soft"
              data-testid="detail-base-model"
            >{{ displayBaseModel }}</span>
            <span class="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">{{ formatLabel }}</span>
            <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <span
                v-for="tag in tagsDraft"
                :key="tag"
                class="inline-flex items-center gap-1 rounded-full border border-line bg-ground px-2 py-0.5 text-[11.5px] text-ink-soft"
                data-testid="detail-tag-chip"
              >
                {{ tag }}
                <button
                  type="button"
                  class="grid size-4 place-items-center rounded-full text-subtle hover:text-danger"
                  :aria-label="tag"
                  data-testid="detail-tag-remove"
                  :data-tag="tag"
                  @click="removeTag(tag)"
                >
                  <X :size="11" />
                </button>
              </span>
              <input
                v-model="tagInput"
                type="text"
                class="h-7 w-48 max-w-full rounded-md border border-line bg-ground px-2 text-[12px] text-ink outline-none focus:border-accent-border"
                :placeholder="t('modulePages.workflowsTagPlaceholder', {})"
                data-testid="detail-tag-input"
                @keydown.enter.prevent="addTag"
              >
              <button
                type="button"
                class="h-7 rounded-md border border-line px-2 text-[11.5px] font-medium text-ink-soft hover:bg-hover"
                :disabled="!tagInput.trim() || savingField === 'tags'"
                data-testid="detail-tag-add"
                @click="addTag"
              >
                {{ t('common.actions.add', {}) }}
              </button>
            </div>
          </div>

          <div class="mt-3 flex flex-wrap items-center gap-1.5 border-b border-line pb-0">
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'overview'"
              class="-mb-px border-b-2 px-3 py-1.5 text-[12.5px] font-medium transition-colors"
              :class="activeTab === 'overview' ? 'border-accent text-accent' : 'border-transparent text-ink-soft hover:text-ink'"
              data-testid="workflow-tab-overview"
              @click="activeTab = 'overview'"
            >
              {{ t('modulePages.workflowsTabOverview', {}) }}
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'nodes'"
              class="-mb-px border-b-2 px-3 py-1.5 text-[12.5px] font-medium transition-colors"
              :class="activeTab === 'nodes' ? 'border-accent text-accent' : 'border-transparent text-ink-soft hover:text-ink'"
              data-testid="workflow-tab-nodes"
              @click="activeTab = 'nodes'"
            >
              {{ t('modulePages.workflowsTabNodes', {}) }}
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'json'"
              class="-mb-px border-b-2 px-3 py-1.5 text-[12.5px] font-medium transition-colors"
              :class="activeTab === 'json' ? 'border-accent text-accent' : 'border-transparent text-ink-soft hover:text-ink'"
              data-testid="workflow-tab-json"
              @click="activeTab = 'json'"
            >
              {{ t('modulePages.workflowsTabJson', {}) }}
            </button>
          </div>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div
            v-if="metadataLoading"
            class="mb-3 flex items-center gap-2 text-[12px] text-muted"
            data-testid="detail-metadata-loading"
          >
            <LoaderCircle :size="14" class="animate-spin" />
            {{ t('common.status.loading', {}) }}
          </div>
          <div
            v-if="metadataError"
            role="alert"
            class="mb-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger"
            data-testid="detail-metadata-error"
          >
            {{ metadataError }}
          </div>

          <!-- Overview -->
          <div v-if="activeTab === 'overview'" data-testid="detail-panel-overview">
            <div class="grid gap-5 md:grid-cols-[minmax(240px,380px)_minmax(0,1fr)]">
              <div class="overflow-hidden rounded-xl border border-line bg-[var(--lm-media-bg)]">
                <img
                  v-if="previewSrc"
                  :src="previewSrc"
                  :alt="item.model_name || item.file_name"
                  class="aspect-[4/5] max-h-[460px] w-full object-contain transition-transform"
                  :class="isBlurred ? 'scale-110 blur-xl' : ''"
                  data-testid="detail-preview-img"
                >
                <div v-else class="flex aspect-[4/5] max-h-[460px] items-center justify-center p-6 text-center text-[12px] text-subtle">
                  {{ item.model_name || item.file_name }}
                </div>
              </div>

              <div class="flex min-w-0 flex-col gap-4">
                <dl class="grid grid-cols-2 gap-2.5 rounded-xl border border-line bg-ground/60 p-3 text-[12px]">
                  <div class="col-span-2">
                    <dt class="text-[11px] text-subtle">{{ t('modulePages.workflowsFilePathLabel', {}) }}</dt>
                    <dd class="mt-0.5 break-all font-mono text-[11.5px] text-ink" data-testid="detail-file-path">{{ item.file_path }}</dd>
                  </div>
                  <div>
                    <dt class="text-[11px] text-subtle">{{ t('modals.model.metadata.size', {}) }}</dt>
                    <dd class="mt-0.5 tabular-nums text-[12px] text-ink">{{ formatFileSize(item.file_size) }}</dd>
                  </div>
                  <div>
                    <dt class="text-[11px] text-subtle">{{ t('modulePages.workflowsFormatLabel', {}) }}</dt>
                    <dd class="mt-0.5 text-[12px] text-ink">{{ formatLabel }} · {{ t('modulePages.workflowsNodesUnit', { count: nodeCount }) }}</dd>
                  </div>
                </dl>

                <div>
                  <label class="mb-1.5 block text-[12px] font-medium text-ink-soft">{{ t('webui.detail.notes', {}) }}</label>
                  <textarea
                    v-model="notesDraft"
                    rows="2"
                    class="w-full rounded-lg border border-line bg-ground px-3 py-2 text-[12.5px] text-ink outline-none focus:border-accent-border"
                    :placeholder="t('modals.model.metadata.addNotesPlaceholder', {})"
                    data-testid="detail-notes-input"
                  />
                  <div class="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      class="h-8 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-50"
                      :disabled="savingField === 'notes'"
                      data-testid="detail-notes-save"
                      @click="saveNotes"
                    >
                      {{ t('common.actions.save', {}) }}
                    </button>
                  </div>
                </div>

                <div>
                  <label class="mb-1.5 block text-[12px] font-medium text-ink-soft">{{ t('modulePages.workflowsDescription', {}) }}</label>
                  <textarea
                    v-model="descriptionDraft"
                    rows="4"
                    class="w-full rounded-lg border border-line bg-ground px-3 py-2 text-[12.5px] text-ink outline-none focus:border-accent-border"
                    :placeholder="t('modulePages.workflowsDescriptionPlaceholder', {})"
                    data-testid="detail-description-input"
                  />
                  <div class="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      class="h-8 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-50"
                      :disabled="savingField === 'description'"
                      data-testid="detail-description-save"
                      @click="saveDescription"
                    >
                      {{ t('common.actions.save', {}) }}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <button
                v-if="!ui.standalone"
                type="button"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
                :disabled="actionBusy"
                data-testid="detail-open-comfy"
                @click="openInComfy"
              >
                <Send :size="14" />
                {{ t('modelCard.actions.openInComfyUI', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
                data-testid="detail-copy-json"
                @click="copyJson"
              >
                <Copy :size="14" />
                {{ t('modulePages.workflowsCopyJson', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
                data-testid="detail-download-json"
                @click="downloadJson"
              >
                <Download :size="14" />
                {{ t('modulePages.workflowsDownloadJson', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
                :title="t('modelCard.actions.replacePreview', {})"
                data-testid="detail-replace-preview-btn"
                @click="triggerPreviewPicker"
              >
                <ImagePlus :size="14" />
                {{ t('modelCard.actions.replacePreview', {}) }}
              </button>
              <input
                ref="previewInput"
                type="file"
                accept="image/*"
                class="hidden"
                data-testid="detail-preview-input"
                @change="onPreviewFileChange"
              >
              <button
                type="button"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
                data-testid="detail-rename-toggle"
                @click="openRename"
              >
                <Pencil :size="14" />
                {{ t('modulePages.workflowsRename', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
                data-testid="detail-move-toggle"
                @click="openMove"
              >
                <FolderInput :size="14" />
                {{ t('modulePages.workflowsMoveTitle', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
                data-testid="detail-exclude-toggle"
                @click="toggleExclude"
              >
                <Eye v-if="excludedState" :size="14" />
                <EyeOff v-else :size="14" />
                {{ excludedState ? t('modulePages.workflowsUnexclude', {}) : t('modals.exclude.confirm', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-3 text-[12.5px] font-medium text-danger hover:bg-danger/20"
                data-testid="detail-delete-btn"
                @click="deleteConfirmOpen = true; deleteError = ''"
              >
                <Trash2 :size="14" />
                {{ t('common.actions.delete', {}) }}
              </button>
            </div>

            <!-- Rename inline editor -->
            <div
              v-if="renameOpen"
              class="mt-4 rounded-xl border border-line bg-ground p-4"
              data-testid="rename-panel"
            >
              <label class="mb-1.5 block text-[12px] font-medium text-ink">{{ t('modulePages.workflowsRenameTitle', {}) }}</label>
              <input
                v-model="renameDraft"
                type="text"
                class="h-9 w-full rounded-lg border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent-border"
                :title="t('modulePages.workflowsRenameHint', {})"
                data-testid="rename-input"
                @keydown.enter.prevent="confirmRename"
              >
              <p v-if="renameError" role="alert" class="mt-2 text-[12px] text-danger" data-testid="rename-error">{{ renameError }}</p>
              <div class="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  class="h-9 rounded-lg border border-line-strong px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover"
                  data-testid="rename-cancel"
                  @click="renameOpen = false"
                >
                  {{ t('common.actions.cancel', {}) }}
                </button>
                <button
                  type="button"
                  class="h-9 rounded-lg bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink disabled:opacity-50"
                  :disabled="actionBusy"
                  data-testid="rename-confirm"
                  @click="confirmRename"
                >
                  {{ t('common.actions.confirm', {}) }}
                </button>
              </div>
            </div>

            <!-- Move inline editor -->
            <div
              v-if="moveOpen"
              class="mt-4 rounded-xl border border-line bg-ground p-4"
              data-testid="move-panel"
            >
              <label class="mb-1.5 block text-[12px] font-medium text-ink">{{ t('modulePages.workflowsMoveTitle', {}) }}</label>
              <input
                v-model="moveDraft"
                type="text"
                class="h-9 w-full rounded-lg border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent-border"
                :placeholder="t('modulePages.workflowsMovePlaceholder', {})"
                :title="t('modulePages.workflowsMoveHint', {})"
                data-testid="move-input"
                @keydown.enter.prevent="confirmMove"
              >
              <p v-if="moveError" role="alert" class="mt-2 text-[12px] text-danger" data-testid="move-error">{{ moveError }}</p>
              <div class="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  class="h-9 rounded-lg border border-line-strong px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover"
                  data-testid="move-cancel"
                  @click="moveOpen = false"
                >
                  {{ t('common.actions.cancel', {}) }}
                </button>
                <button
                  type="button"
                  class="h-9 rounded-lg bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink disabled:opacity-50"
                  :disabled="actionBusy"
                  data-testid="move-confirm"
                  @click="confirmMove"
                >
                  {{ t('common.actions.confirm', {}) }}
                </button>
              </div>
            </div>
          </div>

          <!-- Nodes & models -->
          <div v-else-if="activeTab === 'nodes'" data-testid="detail-panel-nodes">
            <div class="grid grid-cols-3 gap-3">
              <div class="rounded-xl border border-line bg-ground p-3">
                <div class="text-[11.5px] text-subtle">{{ t('modulePages.workflowsFormatLabel', {}) }}</div>
                <div class="mt-1 text-[18px] font-semibold text-ink">{{ formatLabel }}</div>
              </div>
              <div class="rounded-xl border border-line bg-ground p-3">
                <div class="text-[11.5px] text-subtle">{{ t('modulePages.workflowsNodesLabel', {}) }}</div>
                <div class="mt-1 text-[18px] font-semibold text-ink">{{ nodeCount }}</div>
              </div>
              <div class="rounded-xl border border-line bg-ground p-3">
                <div class="text-[11.5px] text-subtle">{{ t('modulePages.workflowsNodeClasses', {}) }}</div>
                <div class="mt-1 text-[18px] font-semibold text-ink">{{ nodeClassCounts.length }}</div>
              </div>
            </div>

            <section class="mt-4">
              <h3 class="mb-2 text-[12.5px] font-semibold text-ink">{{ t('modulePages.workflowsNodeClasses', {}) }}</h3>
              <div v-if="nodeClassCounts.length" class="flex flex-wrap gap-1.5">
                <span
                  v-for="entry in nodeClassCounts"
                  :key="entry.name"
                  class="rounded-lg border border-line bg-ground px-2.5 py-1 text-[12px] text-ink-soft"
                  data-testid="node-class-chip"
                >
                  {{ entry.name }}
                  <span v-if="entry.count > 0" class="ml-1 text-[11px] text-subtle">×{{ entry.count }}</span>
                </span>
              </div>
              <p v-else class="text-[12px] text-muted">{{ t('modulePages.workflowsNoNodeClasses', {}) }}</p>
            </section>

            <section class="mt-4">
              <h3 class="mb-2 text-[12.5px] font-semibold text-ink">{{ t('modulePages.workflowsModelRefs', {}) }}</h3>
              <div v-if="modelRefs.length" class="flex flex-wrap gap-1.5">
                <span
                  v-for="ref in modelRefs"
                  :key="ref"
                  class="max-w-full break-all rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-[11.5px] text-ink-soft"
                  data-testid="model-ref-chip"
                >{{ ref }}</span>
              </div>
              <p v-else class="text-[12px] text-muted">{{ t('modulePages.workflowsNoModelRefs', {}) }}</p>
            </section>

            <section class="mt-4">
              <h3 class="mb-2 text-[12.5px] font-semibold text-ink">{{ t('modulePages.workflowsCivitaiRefs', {}) }}</h3>
              <div v-if="civitaiRefs.length" class="flex flex-col gap-1.5">
                <code
                  v-for="(ref, index) in civitaiRefs"
                  :key="index"
                  class="block break-all rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-[11.5px] text-ink-soft"
                  data-testid="civitai-ref-item"
                >{{ ref }}</code>
              </div>
              <p v-else class="text-[12px] text-muted">{{ t('modulePages.workflowsNoCivitaiRefs', {}) }}</p>
            </section>
          </div>

          <!-- Workflow JSON -->
          <div v-else data-testid="detail-panel-json">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 text-[12px] font-medium text-ink hover:bg-hover"
                  data-testid="json-copy-btn"
                  @click="copyJson"
                >
                  <Copy :size="13" />
                  {{ t('modulePages.workflowsCopyJson', {}) }}
                </button>
                <button
                  type="button"
                  class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 text-[12px] font-medium text-ink hover:bg-hover"
                  data-testid="json-download-btn"
                  @click="downloadJson"
                >
                  <Download :size="13" />
                  {{ t('modulePages.workflowsDownloadJson', {}) }}
                </button>
                <button
                  type="button"
                  class="h-8 rounded-lg border border-line-strong px-2.5 text-[12px] font-medium text-ink hover:bg-hover"
                  data-testid="json-reload-btn"
                  @click="ensureContent(true)"
                >
                  {{ t('modulePages.workflowsReload', {}) }}
                </button>
              </div>
              <div class="flex items-center gap-2">
                <template v-if="jsonEditing">
                  <button
                    type="button"
                    class="h-8 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-ink-soft hover:bg-hover"
                    data-testid="json-cancel-edit"
                    @click="cancelJsonEdit"
                  >
                    {{ t('common.actions.cancel', {}) }}
                  </button>
                  <button
                    type="button"
                    class="h-8 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink disabled:opacity-50"
                    :disabled="jsonSaving"
                    data-testid="json-save-btn"
                    @click="saveJson"
                  >
                    {{ t('common.actions.save', {}) }}
                  </button>
                </template>
                <button
                  v-else
                  type="button"
                  class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink"
                  data-testid="json-edit-btn"
                  @click="startJsonEdit"
                >
                  <Pencil :size="13" />
                  {{ t('modulePages.workflowsEdit', {}) }}
                </button>
              </div>
            </div>

            <p v-if="jsonError" role="alert" class="mb-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="json-error">{{ jsonError }}</p>
            <p v-if="contentLoading" class="mb-2 flex items-center gap-2 text-[12px] text-muted" data-testid="json-loading">
              <LoaderCircle :size="14" class="animate-spin" />
              {{ t('common.status.loading', {}) }}
            </p>
            <div v-if="contentError" role="alert" class="mb-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="json-load-error">
              {{ contentError }}
            </div>

            <textarea
              v-if="jsonEditing"
              v-model="jsonDraft"
              class="block h-[380px] max-h-[420px] min-h-[220px] w-full resize-y rounded-xl border border-line-strong bg-ground p-3 font-mono text-[11.5px] leading-relaxed text-ink outline-none focus:border-accent-border"
              spellcheck="false"
              data-testid="json-editor"
            />
            <pre
              v-else
              class="font-mono text-[11.5px] max-h-[420px] overflow-auto whitespace-pre rounded-xl border border-line bg-ground p-3 leading-relaxed text-ink-soft"
              data-testid="json-preview"
            >{{ formattedJson }}</pre>
          </div>
        </div>

        <!-- Delete confirmation overlay -->
        <div
          v-if="deleteConfirmOpen"
          class="absolute inset-0 z-30 flex items-center justify-center bg-[var(--lm-overlay)] p-4"
          data-testid="detail-delete-confirm-overlay"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="workflow-delete-title"
            class="w-[min(440px,100%)] rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]"
            data-testid="detail-delete-confirm-box"
          >
            <h3 id="workflow-delete-title" class="text-[15px] font-semibold text-ink">{{ t('workflows.modals.delete.title', {}) }}</h3>
            <p class="mt-2 text-[13px] leading-relaxed text-ink-soft">{{ t('workflows.modals.delete.message', {}) }}</p>
            <p class="mt-2 truncate font-mono text-[11.5px] text-muted" :title="item.file_path">{{ item.file_path }}</p>
            <p v-if="deleteError" role="alert" class="mt-2 text-[12px] text-danger" data-testid="detail-delete-error">{{ deleteError }}</p>
            <div class="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                class="h-9 rounded-lg border border-line-strong px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover"
                data-testid="detail-delete-cancel"
                @click="deleteConfirmOpen = false"
              >
                {{ t('common.actions.cancel', {}) }}
              </button>
              <button
                type="button"
                class="h-9 rounded-lg bg-danger px-3.5 text-[12.5px] font-semibold text-white disabled:opacity-50"
                :disabled="actionBusy"
                data-testid="detail-delete-confirm"
                @click="confirmDelete"
              >
                {{ t('common.actions.delete', {}) }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
