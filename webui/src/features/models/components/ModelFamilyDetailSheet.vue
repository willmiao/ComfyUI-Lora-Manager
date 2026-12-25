<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from '@lucide/vue'
import { t } from '@/i18n'
import type { CivitaiVersion } from '@/api/types'
import {
  deleteModelByPathForModule,
  downloadModelVersion,
  fetchCivitaiForFile,
  fetchCivitaiVersionsForModel,
  fetchModelFolders,
  fetchModelMetadata,
  moveModelToPath,
  renameModelFile,
  replaceModelPreview,
  setModelExcludedState,
  setModelPreviewFromUrl,
  type ModelItem,
  type ModelModulePrefix,
} from '@/api/modelModules'
import { calculateModelHash, saveModelMetadata, undoDeleteBatch } from '@/api/lora'
import ModelConfirmDialog from '@/features/library/components/ModelConfirmDialog.vue'
import { runtime } from '@/runtime/adapter'
import { FALLBACK_PREVIEW_PATH, isVideoPreviewUrl } from '@/lib/media'
import { formatFileSize } from '@/lib/format'
import { copyText } from '@/lib/clipboard'
import { useToastStore } from '@/stores/toasts'
import { mt, subtypeLabel } from '../i18n'
import { combineTargetDir, resolveRootForFile, stripModelExtension } from '../utils'

const props = withDefaults(
  defineProps<{
    open: boolean
    item: ModelItem | null
    prefix: ModelModulePrefix
    roots?: string[]
    folders?: string[]
  }>(),
  {
    roots: () => [],
    folders: () => [],
  },
)

const emit = defineEmits<{
  close: []
  prev: []
  next: []
  updated: [filePath: string, patch: Record<string, unknown>]
  deleted: [filePath: string]
  refreshList: []
}>()

const toasts = useToastStore()

const metadata = ref<Record<string, unknown> | null>(null)
const loadingMeta = ref(false)
const activeImage = ref('')
const previewOverride = ref('')
const nameDraft = ref('')
const baseModelDraft = ref('')
const notesDraft = ref('')
const tagsDraft = ref<string[]>([])
const tagDraft = ref('')
const descriptionDraft = ref('')
const editingDescription = ref(false)
const nsfwLevel = ref<number>(1)
const favoriteDraft = ref(false)
const localSha256 = ref('')
const hashStatus = ref('')
const hashBusy = ref(false)
const urlInput = ref('')
const showUrlInput = ref(false)
const fileInputEl = ref<HTMLInputElement | null>(null)
const previewBusy = ref(false)

const tab = ref<'description' | 'versions'>('description')
const versions = ref<CivitaiVersion[]>([])
const loadingVersions = ref(false)
const versionsError = ref('')
const versionsLoadedFor = ref('')
const downloadTargetVersion = ref<number | string | null>(null)
const versionRoot = ref('')
const versionBusy = ref(false)

const renameDraft = ref('')
const moveTargetRel = ref('')
const localFolders = ref<string[]>([])
const actionBusy = ref('')

const deleteConfirmOpen = ref(false)
const deleteBusy = ref(false)
const deleteError = ref('')

let lastSavedName = ''
let lastSavedBase = ''
let lastSavedNotes = ''
let metaRequestSeq = 0

const allFolders = computed(() => (props.folders.length ? props.folders : localFolders.value))

const resolvedPreviewBase = computed(() => {
  const candidate = previewOverride.value || activeImage.value || String(props.item?.preview_url || '')
  return runtime.mediaUrl(candidate || FALLBACK_PREVIEW_PATH)
})

const mainPreviewIsVideo = computed(() => isVideoPreviewUrl(previewOverride.value || activeImage.value || props.item?.preview_url))

const exampleImages = computed<string[]>(() => {
  const civitai = (metadata.value?.civitai || props.item?.civitai || null) as { images?: unknown[] } | null
  const raw = civitai?.images
  if (!Array.isArray(raw)) return []
  const urls: string[] = []
  for (const entry of raw) {
    const url = typeof entry === 'string' ? entry : String((entry as { url?: unknown })?.url || '')
    if (url && !urls.includes(url)) urls.push(url)
    if (urls.length >= 8) break
  }
  return urls
})

const civitaiModelId = computed<string>(() => {
  const c1 = (metadata.value?.civitai || null) as { modelId?: unknown; model_id?: unknown } | null
  const c2 = (props.item?.civitai || null) as { modelId?: unknown; model_id?: unknown } | null
  const raw = c1?.modelId ?? c1?.model_id ?? c2?.modelId ?? c2?.model_id ?? metadata.value?.modelId ?? ''
  return raw !== '' && raw !== null && raw !== undefined ? String(raw) : ''
})

const shortHash = computed(() => {
  if (!localSha256.value) return '—'
  return localSha256.value.length > 20 ? `${localSha256.value.slice(0, 16)}…` : localSha256.value
})

function applyItemToDrafts(item: ModelItem): void {
  nameDraft.value = item.model_name || ''
  baseModelDraft.value = String(item.base_model || '')
  notesDraft.value = String(item.notes || '')
  tagsDraft.value = Array.isArray(item.tags) ? [...item.tags] : []
  nsfwLevel.value = Number(item.preview_nsfw_level || 1) || 1
  favoriteDraft.value = Boolean(item.favorite)
  localSha256.value = item.sha256 || ''
  hashStatus.value = item.hash_status || ''
  renameDraft.value = stripModelExtension(item.file_name || '')
  lastSavedName = nameDraft.value
  lastSavedBase = baseModelDraft.value
  lastSavedNotes = notesDraft.value
}

async function loadMetadata(filePath: string): Promise<void> {
  const seq = ++metaRequestSeq
  loadingMeta.value = true
  try {
    const meta = await fetchModelMetadata(props.prefix, filePath)
    if (seq !== metaRequestSeq) return
    metadata.value = meta
    if (Array.isArray(meta.tags)) tagsDraft.value = [...(meta.tags as string[])]
    if (typeof meta.notes === 'string') {
      notesDraft.value = meta.notes
      lastSavedNotes = meta.notes
    }
    if (typeof meta.modelDescription === 'string') descriptionDraft.value = meta.modelDescription
    if (meta.sha256 && typeof meta.sha256 === 'string') localSha256.value = meta.sha256
    if (!activeImage.value || activeImage.value === props.item?.preview_url) {
      activeImage.value = String(meta.preview_url || props.item?.preview_url || '')
    }
  } catch (err) {
    if (seq === metaRequestSeq) toasts.error((err as Error)?.message || String(err))
  } finally {
    if (seq === metaRequestSeq) loadingMeta.value = false
  }
}

watch(
  () => [props.open, props.item?.file_path] as const,
  ([open, filePath]) => {
    if (!open || !props.item || !filePath) return
    const item = props.item
    metadata.value = null
    previewOverride.value = ''
    activeImage.value = String(item.preview_url || '')
    tagDraft.value = ''
    urlInput.value = ''
    showUrlInput.value = false
    tab.value = 'description'
    editingDescription.value = false
    versions.value = []
    versionsError.value = ''
    versionsLoadedFor.value = ''
    downloadTargetVersion.value = null
    versionRoot.value = props.roots[0] || ''
    descriptionDraft.value = ''
    deleteConfirmOpen.value = false
    deleteError.value = ''
    moveTargetRel.value = ''
    applyItemToDrafts(item)
    void loadMetadata(filePath)
  },
  { immediate: true },
)

watch(
  () => props.roots,
  (roots) => {
    if (!versionRoot.value || !roots.includes(versionRoot.value)) versionRoot.value = roots[0] || ''
  },
)

async function savePatch(patch: Record<string, unknown>, notify = false): Promise<boolean> {
  if (!props.item) return false
  try {
    await saveModelMetadata(props.item.file_path, patch, props.prefix)
    emit('updated', props.item.file_path, patch)
    if (notify) toasts.success(mt('mfSaved'))
    return true
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
    return false
  }
}

async function saveName(): Promise<void> {
  const val = nameDraft.value.trim()
  if (!val || val === lastSavedName) return
  if (await savePatch({ model_name: val })) lastSavedName = val
}

async function saveBaseModel(): Promise<void> {
  const val = baseModelDraft.value.trim()
  if (val === lastSavedBase) return
  if (await savePatch({ base_model: val })) lastSavedBase = val
}

async function saveNotes(): Promise<void> {
  const val = notesDraft.value
  if (val === lastSavedNotes) return
  if (await savePatch({ notes: val }, true)) lastSavedNotes = val
}

async function addTag(raw?: string): Promise<void> {
  const tag = (raw ?? tagDraft.value).trim()
  if (!tag || tagsDraft.value.includes(tag)) return
  const next = [...tagsDraft.value, tag]
  if (await savePatch({ tags: next })) {
    tagsDraft.value = next
    tagDraft.value = ''
  }
}

async function removeTag(tag: string): Promise<void> {
  const next = tagsDraft.value.filter((item) => item !== tag)
  if (await savePatch({ tags: next })) tagsDraft.value = next
}

async function onNsfwChange(ev: Event): Promise<void> {
  const level = Number((ev.target as HTMLSelectElement).value)
  nsfwLevel.value = level
  await savePatch({ preview_nsfw_level: level })
}

async function toggleFavorite(): Promise<void> {
  const next = !favoriteDraft.value
  if (await savePatch({ favorite: next })) favoriteDraft.value = next
}

async function saveDescription(): Promise<void> {
  if (await savePatch({ modelDescription: descriptionDraft.value }, true)) editingDescription.value = false
}

async function setCoverFromCurrentImage(): Promise<void> {
  if (!props.item || previewBusy.value) return
  const url = activeImage.value || previewOverride.value
  if (!url) return
  previewBusy.value = true
  try {
    const level = props.item.preview_nsfw_level ?? undefined
    const res = await setModelPreviewFromUrl(props.prefix, props.item.file_path, url, level ? Number(level) : undefined)
    const newUrl = res.preview_url || url
    previewOverride.value = withBust(newUrl)
    emit('updated', props.item.file_path, { preview_url: res.preview_url || newUrl })
    toasts.success(mt('mfPreviewUpdated'))
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    previewBusy.value = false
  }
}

async function applyPreviewFromUrl(): Promise<void> {
  if (!props.item || !urlInput.value.trim()) return
  previewBusy.value = true
  try {
    const res = await setModelPreviewFromUrl(props.prefix, props.item.file_path, urlInput.value.trim())
    const newUrl = res.preview_url || urlInput.value.trim()
    previewOverride.value = withBust(newUrl)
    emit('updated', props.item.file_path, { preview_url: res.preview_url || newUrl })
    urlInput.value = ''
    showUrlInput.value = false
    toasts.success(mt('mfPreviewUpdated'))
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    previewBusy.value = false
  }
}

function withBust(url: string): string {
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}t=${Date.now()}`
}

async function onUploadFile(ev: Event): Promise<void> {
  if (!props.item) return
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || previewBusy.value) return
  previewBusy.value = true
  try {
    const res = await replaceModelPreview(props.prefix, props.item.file_path, file)
    const base = res.preview_url || String(props.item.preview_url || '')
    if (base) previewOverride.value = withBust(base)
    if (res.preview_url) emit('updated', props.item.file_path, { preview_url: res.preview_url })
    toasts.success(mt('mfPreviewUpdated'))
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    previewBusy.value = false
  }
}

async function runCalculateHash(): Promise<void> {
  if (!props.item || hashBusy.value) return
  hashBusy.value = true
  try {
    const res = await calculateModelHash(props.item.file_path, props.prefix)
    if (res.sha256) {
      localSha256.value = res.sha256
      hashStatus.value = 'done'
      emit('updated', props.item.file_path, { sha256: res.sha256, hash_status: 'done' })
    }
    toasts.success(mt('mfHashCalculated'))
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    hashBusy.value = false
  }
}

function isVersionLocal(v: CivitaiVersion): boolean {
  if (v.localPath) return true
  if (Array.isArray(v.downloadedFiles) && v.downloadedFiles.length) return true
  const files = Array.isArray(v.files) ? v.files : []
  if (localSha256.value) {
    const target = localSha256.value.toLowerCase()
    for (const f of files) {
      const hashes = (f as { hashes?: Record<string, unknown> }).hashes
      const sha = String(hashes?.SHA256 || (f as { sha256?: unknown }).sha256 || '').toLowerCase()
      if (sha && sha === target) return true
    }
  }
  return false
}

async function loadVersions(): Promise<void> {
  if (!props.item || loadingVersions.value) return
  const mid = civitaiModelId.value
  if (!mid) return
  if (versionsLoadedFor.value === `${props.item.file_path}:${mid}` && versions.value.length) return
  loadingVersions.value = true
  versionsError.value = ''
  try {
    versions.value = await fetchCivitaiVersionsForModel(props.prefix, mid)
    versionsLoadedFor.value = `${props.item.file_path}:${mid}`
  } catch (err) {
    versionsError.value = (err as Error)?.message || String(err)
  } finally {
    loadingVersions.value = false
  }
}

function switchTab(next: 'description' | 'versions'): void {
  tab.value = next
  if (next === 'versions' && civitaiModelId.value && !versions.value.length) void loadVersions()
}

async function confirmVersionDownload(v: CivitaiVersion): Promise<void> {
  if (versionBusy.value || !versionRoot.value) return
  versionBusy.value = true
  versionsError.value = ''
  try {
    await downloadModelVersion({
      model_id: civitaiModelId.value || undefined,
      model_version_id: v.id,
      model_root: versionRoot.value,
    })
    toasts.success(mt('mfDownloadQueued'))
    downloadTargetVersion.value = null
    emit('refreshList')
  } catch (err) {
    versionsError.value = (err as Error)?.message || String(err)
  } finally {
    versionBusy.value = false
  }
}

async function submitRename(): Promise<void> {
  if (!props.item || actionBusy.value) return
  const clean = stripModelExtension(renameDraft.value)
  if (!clean) return
  actionBusy.value = 'rename'
  try {
    await renameModelFile(props.prefix, props.item.file_path, clean)
    toasts.success(mt('mfSaved'))
    emit('refreshList')
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    actionBusy.value = ''
  }
}

async function submitMove(): Promise<void> {
  if (!props.item || actionBusy.value) return
  const root = resolveRootForFile(props.item.file_path, props.roots)
  const targetDir = combineTargetDir(root, moveTargetRel.value)
  if (!targetDir) return
  actionBusy.value = 'move'
  try {
    await moveModelToPath(props.prefix, props.item.file_path, targetDir)
    toasts.success(mt('mfMoved'))
    emit('refreshList')
    emit('close')
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    actionBusy.value = ''
  }
}

async function fetchMetadataRefresh(): Promise<void> {
  if (!props.item || actionBusy.value) return
  actionBusy.value = 'fetch'
  try {
    await fetchCivitaiForFile(props.prefix, props.item.file_path)
    await loadMetadata(props.item.file_path)
    toasts.success(mt('mfMetadataFetched'))
    emit('refreshList')
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    actionBusy.value = ''
  }
}

async function toggleExclude(): Promise<void> {
  if (!props.item || actionBusy.value) return
  const next = !props.item.exclude
  actionBusy.value = 'exclude'
  try {
    await setModelExcludedState(props.prefix, props.item.file_path, next)
    toasts.success(next ? mt('mfExcludedDone') : mt('mfUnexcludedDone'))
    emit('updated', props.item.file_path, { exclude: next })
    emit('refreshList')
    emit('close')
  } catch (err) {
    toasts.error((err as Error)?.message || String(err))
  } finally {
    actionBusy.value = ''
  }
}

function batchIdsOf(res: { batch_id?: string; batch_ids?: string[] }): string[] {
  const ids: string[] = []
  if (res.batch_id) ids.push(res.batch_id)
  for (const id of res.batch_ids || []) if (id && !ids.includes(id)) ids.push(id)
  return ids
}

async function confirmDelete(): Promise<void> {
  if (!props.item || deleteBusy.value) return
  const targetPath = props.item.file_path
  deleteBusy.value = true
  deleteError.value = ''
  try {
    const res = await deleteModelByPathForModule(props.prefix, targetPath)
    const ids = batchIdsOf(res)
    deleteConfirmOpen.value = false
    emit('deleted', targetPath)
    emit('refreshList')
    emit('close')
    toasts.success(mt('mfModelDeleted'), {
      duration: ids.length ? 20000 : 3600,
      fixedDeadline: ids.length > 0,
      ...(ids.length
        ? {
            actionLabel: mt('mfUndo'),
            onAction: async () => {
              try {
                for (const id of ids) await undoDeleteBatch(id)
                toasts.info(mt('mfUndone'))
                emit('refreshList')
              } catch (err) {
                toasts.error((err as Error)?.message || String(err))
              }
            },
          }
        : {}),
    })
  } catch (err) {
    deleteError.value = (err as Error)?.message || String(err)
  } finally {
    deleteBusy.value = false
  }
}

async function copyPath(): Promise<void> {
  if (!props.item) return
  await copyText(props.item.file_path)
  toasts.info(mt('mfCopied'))
}

function onKeydown(e: KeyboardEvent): void {
  if (!props.open || !props.item || deleteConfirmOpen.value) return
  const target = e.target as HTMLElement | null
  const tag = target?.tagName?.toLowerCase()
  const editing = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable)
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    emit('close')
    return
  }
  if (editing) return
  if (e.key === 'ArrowLeft') {
    e.preventDefault()
    emit('prev')
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    emit('next')
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  if (!props.folders.length) {
    fetchModelFolders(props.prefix)
      .then((list) => { localFolders.value = list })
      .catch(() => {})
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && item"
      class="fixed inset-0 z-[90] flex justify-end bg-black/35 backdrop-blur-[1px]"
      data-testid="mf-detail-overlay"
      @click.self="emit('close')"
    >
      <aside
        role="dialog"
        aria-modal="true"
        class="flex h-full w-[min(980px,100vw)] flex-col border-l border-line-strong bg-ground shadow-[var(--lm-shadow)]"
        data-testid="mf-detail-sheet"
        @click.stop
      >
        <header class="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3">
          <div class="flex min-w-0 items-center gap-2">
            <span class="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
              {{ subtypeLabel(item.sub_type, prefix) }}
            </span>
            <h2 class="truncate text-[15px] font-semibold text-ink">{{ item.model_name }}</h2>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              class="grid size-8 place-items-center rounded-lg border border-line text-ink-soft hover:bg-hover"
              :aria-label="mt('mfPrev')"
              :title="mt('mfPrev')"
              data-testid="mf-detail-prev"
              @click="emit('prev')"
            >
              <ChevronLeft :size="16" />
            </button>
            <button
              type="button"
              class="grid size-8 place-items-center rounded-lg border border-line text-ink-soft hover:bg-hover"
              :aria-label="mt('mfNext')"
              :title="mt('mfNext')"
              data-testid="mf-detail-next"
              @click="emit('next')"
            >
              <ChevronRight :size="16" />
            </button>
            <button
              type="button"
              class="ml-1 grid size-8 place-items-center rounded-lg border border-line text-ink-soft hover:bg-hover"
              :aria-label="t('common.actions.close', {})"
              data-testid="mf-detail-close"
              @click="emit('close')"
            >
              <X :size="16" />
            </button>
          </div>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto p-5">
          <div class="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
            <!-- Left: preview + gallery -->
            <div class="space-y-3">
              <div class="relative overflow-hidden rounded-[14px] border border-line bg-[var(--lm-media-bg)]">
                <video
                  v-if="mainPreviewIsVideo"
                  :src="resolvedPreviewBase"
                  controls
                  class="aspect-[4/5] w-full object-contain"
                  data-testid="detail-main-video"
                />
                <img
                  v-else
                  :src="resolvedPreviewBase"
                  :alt="item.model_name"
                  class="aspect-[4/5] w-full object-contain"
                  data-testid="detail-main-preview"
                >
                <div class="absolute inset-x-2 bottom-2 flex justify-end">
                  <button
                    type="button"
                    class="rounded-lg bg-black/75 px-3 py-1.5 text-[12px] font-medium text-white backdrop-blur-sm hover:bg-black/90 disabled:opacity-50"
                    :disabled="previewBusy || !(activeImage || previewOverride)"
                    data-testid="detail-set-cover"
                    @click="setCoverFromCurrentImage"
                  >
                    {{ mt('mfSetAsCover') }}
                  </button>
                </div>
              </div>

              <div v-if="exampleImages.length" class="grid grid-cols-4 gap-2" data-testid="detail-thumb-strip">
                <button
                  v-for="(url, i) in exampleImages"
                  :key="`${url}-${i}`"
                  type="button"
                  class="overflow-hidden rounded-lg border transition-colors"
                  :class="activeImage === url ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-accent-border'"
                  data-testid="detail-thumb"
                  @click="activeImage = url; previewOverride = ''"
                >
                  <img :src="runtime.mediaUrl(url)" alt="" class="aspect-square w-full object-cover" loading="lazy">
                </button>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <input
                  ref="fileInputEl"
                  type="file"
                  accept="image/*,video/*"
                  class="hidden"
                  data-testid="detail-upload-input"
                  @change="onUploadFile"
                >
                <button
                  type="button"
                  class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover"
                  :disabled="previewBusy"
                  data-testid="detail-upload-btn"
                  @click="fileInputEl?.click()"
                >
                  <Upload :size="13" /> {{ mt('mfUploadPreview') }}
                </button>
                <button
                  type="button"
                  class="h-8 rounded-lg border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-hover"
                  data-testid="detail-url-toggle"
                  @click="showUrlInput = !showUrlInput"
                >
                  {{ mt('mfPreviewFromUrl') }}
                </button>
              </div>
              <form v-if="showUrlInput" class="flex gap-2" @submit.prevent="applyPreviewFromUrl">
                <input
                  v-model="urlInput"
                  type="url"
                  placeholder="https://…"
                  class="h-8 min-w-0 flex-1 rounded-lg border border-line bg-[var(--lm-input)] px-2.5 font-mono text-[11.5px] text-ink outline-none"
                  data-testid="detail-preview-url-input"
                >
                <button
                  type="submit"
                  class="h-8 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink"
                  data-testid="detail-preview-url-apply"
                >
                  {{ mt('mfApply') }}
                </button>
              </form>
            </div>

            <!-- Right: editable metadata + info + tabs -->
            <div class="min-w-0 space-y-4">
              <p v-if="loadingMeta" class="inline-flex items-center gap-2 text-[12px] text-muted" data-testid="detail-meta-loading">
                <LoaderCircle :size="14" class="animate-spin" /> {{ mt('mfLoadingDetails') }}
              </p>

              <section class="rounded-[12px] border border-line bg-surface p-3.5 space-y-3">
                <div class="flex items-end gap-2">
                  <div class="min-w-0 flex-1">
                    <label class="mb-1 block text-[11.5px] font-medium text-muted">{{ mt('mfModelName') }}</label>
                    <input
                      v-model="nameDraft"
                      type="text"
                      class="h-9 w-full rounded-lg border border-line bg-[var(--lm-input)] px-2.5 text-[13px] font-medium text-ink outline-none focus:border-accent-border"
                      data-testid="detail-model-name-input"
                      @blur="saveName"
                      @keyup.enter="saveName"
                    >
                  </div>
                  <button
                    type="button"
                    class="grid size-9 place-items-center rounded-lg border border-line text-muted hover:bg-hover hover:text-ink"
                    :class="favoriteDraft ? 'text-amber-400 hover:text-amber-400' : ''"
                    :aria-label="mt('mfFavorite')"
                    :aria-pressed="favoriteDraft"
                    data-testid="detail-favorite"
                    @click="toggleFavorite"
                  >
                    <Heart :size="15" :class="favoriteDraft ? 'fill-amber-400' : ''" />
                  </button>
                </div>

                <div class="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label class="mb-1 block text-[11.5px] font-medium text-muted">{{ t('header.filter.baseModel', {}) }}</label>
                    <input
                      v-model="baseModelDraft"
                      type="text"
                      class="h-9 w-full rounded-lg border border-line bg-[var(--lm-input)] px-2.5 text-[12.5px] text-ink outline-none focus:border-accent-border"
                      data-testid="detail-base-model-input"
                      @blur="saveBaseModel"
                    >
                  </div>
                  <div>
                    <label class="mb-1 block text-[11.5px] font-medium text-muted">{{ mt('mfRating') }}</label>
                    <select
                      :value="nsfwLevel"
                      class="h-9 w-full rounded-lg border border-line bg-[var(--lm-input)] px-2 text-[12.5px] text-ink outline-none"
                      data-testid="detail-nsfw-select"
                      @change="onNsfwChange"
                    >
                      <option :value="1">1 · PG</option>
                      <option :value="2">2 · PG13</option>
                      <option :value="4">4 · R</option>
                      <option :value="8">8 · X</option>
                      <option :value="16">16 · XXX</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label class="mb-1 block text-[11.5px] font-medium text-muted">{{ mt('mfTags') }}</label>
                  <div class="flex flex-wrap gap-1.5">
                    <span
                      v-for="tag in tagsDraft"
                      :key="tag"
                      class="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] text-accent"
                      data-testid="detail-tag-chip"
                    >
                      {{ tag }}
                      <button type="button" :aria-label="tag" data-testid="detail-tag-remove" @click="removeTag(tag)">
                        <X :size="11" />
                      </button>
                    </span>
                  </div>
                  <form class="mt-1.5 flex gap-2" @submit.prevent="addTag()">
                    <input
                      v-model="tagDraft"
                      type="text"
                      :placeholder="mt('mfTagPlaceholder')"
                      class="h-8 min-w-0 flex-1 rounded-lg border border-line bg-[var(--lm-input)] px-2.5 text-[12px] text-ink outline-none"
                      data-testid="detail-tag-input"
                    >
                    <button
                      type="submit"
                      class="h-8 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-ink hover:bg-hover"
                      data-testid="detail-tag-add"
                    >
                      {{ t('common.actions.add', {}) }}
                    </button>
                  </form>
                </div>

                <div>
                  <label class="mb-1 block text-[11.5px] font-medium text-muted">{{ mt('mfNotes') }}</label>
                  <textarea
                    v-model="notesDraft"
                    rows="2"
                    class="w-full rounded-lg border border-line bg-[var(--lm-input)] px-2.5 py-2 text-[12.5px] text-ink outline-none focus:border-accent-border"
                    data-testid="detail-notes-input"
                  />
                  <div class="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      class="h-8 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink"
                      data-testid="detail-save-notes"
                      @click="saveNotes"
                    >
                      {{ t('common.actions.save', {}) }}
                    </button>
                  </div>
                </div>
              </section>

              <!-- File info -->
              <section class="rounded-[12px] border border-line bg-surface p-3.5 space-y-2 text-[12px]" data-testid="detail-file-info">
                <div class="flex items-center justify-between gap-3">
                  <span class="text-muted">{{ mt('mfFileInfo') }}</span>
                  <span class="text-ink-soft">{{ formatFileSize(item.file_size) }}</span>
                </div>
                <button
                  type="button"
                  class="block w-full truncate text-left font-mono text-[11.5px] text-muted hover:text-ink"
                  :title="item.file_path"
                  data-testid="detail-copy-path"
                  @click="copyPath"
                >
                  {{ item.file_path }}
                </button>
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate font-mono text-[11.5px] text-ink-soft" :title="localSha256 || undefined" data-testid="detail-sha256">
                    {{ shortHash }}
                  </span>
                  <button
                    v-if="hashStatus === 'pending' || !localSha256"
                    type="button"
                    class="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line-strong px-2.5 py-1 text-[11.5px] font-medium text-ink hover:bg-hover"
                    :disabled="hashBusy"
                    data-testid="detail-calculate-hash"
                    @click="runCalculateHash"
                  >
                    <RefreshCw :size="12" :class="hashBusy ? 'animate-spin' : ''" />
                    {{ mt('mfCalculateHash') }}
                  </button>
                </div>
              </section>

              <!-- Tabs -->
              <section class="rounded-[12px] border border-line bg-surface">
                <div class="flex items-center gap-1 border-b border-line px-3 pt-2">
                  <button
                    type="button"
                    class="rounded-t-lg px-3 py-2 text-[12.5px] font-medium"
                    :class="tab === 'description' ? 'bg-surface-2 text-accent' : 'text-muted hover:text-ink'"
                    data-testid="detail-tab-description"
                    @click="switchTab('description')"
                  >
                    {{ mt('mfDescription') }}
                  </button>
                  <button
                    type="button"
                    class="rounded-t-lg px-3 py-2 text-[12.5px] font-medium"
                    :class="tab === 'versions' ? 'bg-surface-2 text-accent' : 'text-muted hover:text-ink'"
                    data-testid="detail-tab-versions"
                    @click="switchTab('versions')"
                  >
                    {{ mt('mfVersions') }}
                  </button>
                </div>

                <div v-if="tab === 'description'" class="p-3.5">
                  <template v-if="editingDescription">
                    <textarea
                      v-model="descriptionDraft"
                      rows="5"
                      :placeholder="mt('mfDescriptionPlaceholder')"
                      class="w-full rounded-lg border border-line bg-[var(--lm-input)] px-3 py-2 text-[12.5px] text-ink outline-none"
                      data-testid="detail-description-input"
                    />
                    <div class="mt-2 flex justify-end gap-2">
                      <button type="button" class="h-8 rounded-lg border border-line-strong px-3 text-[12px] text-ink" @click="editingDescription = false">
                        {{ t('common.actions.cancel', {}) }}
                      </button>
                      <button type="button" class="h-8 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink" data-testid="detail-save-description" @click="saveDescription">
                        {{ t('common.actions.save', {}) }}
                      </button>
                    </div>
                  </template>
                  <template v-else>
                    <pre class="m-0 whitespace-pre-wrap font-sans text-[12.5px] leading-relaxed text-ink-soft" data-testid="detail-description-text">{{ descriptionDraft || '—' }}</pre>
                    <div class="mt-2 flex justify-end">
                      <button
                        type="button"
                        class="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-3 text-[12px] text-ink-soft hover:bg-hover"
                        data-testid="detail-edit-description"
                        @click="editingDescription = true"
                      >
                        <Pencil :size="12" /> {{ mt('mfEditDescription') }}
                      </button>
                    </div>
                  </template>
                </div>

                <div v-else class="p-3.5">
                  <div v-if="!civitaiModelId" class="py-4 text-center text-[12px] text-muted">—</div>
                  <template v-else>
                    <div v-if="!versions.length && !loadingVersions" class="flex justify-center py-2">
                      <button
                        type="button"
                        class="h-8 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-ink hover:bg-hover"
                        data-testid="detail-load-versions"
                        @click="loadVersions"
                      >
                        {{ mt('mfLoadVersions') }}
                      </button>
                    </div>
                    <p v-if="loadingVersions" class="flex items-center justify-center gap-2 py-4 text-[12px] text-muted">
                      <LoaderCircle :size="14" class="animate-spin" />
                    </p>
                    <p v-if="versionsError" class="mb-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="detail-versions-error">
                      {{ versionsError }}
                    </p>
                    <div v-if="versions.length" class="max-h-[280px] space-y-1.5 overflow-y-auto">
                      <div
                        v-for="v in versions"
                        :key="v.id"
                        class="rounded-lg border border-line bg-surface-2 p-2.5"
                        data-testid="detail-version-row"
                      >
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <div class="min-w-0">
                            <p class="truncate text-[12.5px] font-medium text-ink">{{ v.name || `#${v.id}` }}</p>
                            <p class="text-[11px] text-muted">{{ v.baseModel || '' }}</p>
                          </div>
                          <div class="flex items-center gap-2">
                            <span v-if="isVersionLocal(v)" class="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] text-accent" data-testid="detail-version-local">
                              {{ mt('mfDownloaded') }}
                            </span>
                            <button
                              v-else
                              type="button"
                              class="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11.5px] font-semibold text-accent-ink"
                              data-testid="detail-version-download"
                              @click="downloadTargetVersion = downloadTargetVersion === v.id ? null : v.id; versionRoot = versionRoot || roots[0] || ''"
                            >
                              <Download :size="12" /> {{ mt('mfDownload') }}
                            </button>
                          </div>
                        </div>
                        <div v-if="downloadTargetVersion === v.id" class="mt-2 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-2">
                          <select
                            v-model="versionRoot"
                            class="h-8 min-w-[180px] flex-1 rounded-lg border border-line bg-[var(--lm-input)] px-2 font-mono text-[11.5px] text-ink"
                            data-testid="detail-download-root"
                          >
                            <option v-for="r in roots" :key="r" :value="r">{{ r }}</option>
                          </select>
                          <button type="button" class="h-8 rounded-lg border border-line-strong px-3 text-[12px] text-ink" @click="downloadTargetVersion = null">
                            {{ t('common.actions.cancel', {}) }}
                          </button>
                          <button
                            type="button"
                            class="h-8 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink disabled:opacity-50"
                            :disabled="versionBusy || !versionRoot"
                            data-testid="detail-download-confirm"
                            @click="confirmVersionDownload(v)"
                          >
                            {{ t('common.actions.confirm', {}) }}
                          </button>
                        </div>
                      </div>
                    </div>
                  </template>
                </div>
              </section>
            </div>
          </div>
        </div>

        <!-- Bottom action bar -->
        <footer class="shrink-0 space-y-2.5 border-t border-line bg-surface px-5 py-3" data-testid="detail-actions">
          <div class="flex flex-wrap items-center gap-2">
            <input
              v-model="renameDraft"
              type="text"
              :placeholder="mt('mfRenamePlaceholder')"
              class="h-8 w-[200px] rounded-lg border border-line bg-[var(--lm-input)] px-2.5 font-mono text-[11.5px] text-ink outline-none"
              data-testid="detail-rename-input"
            >
            <button
              type="button"
              class="h-8 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-ink hover:bg-hover"
              :disabled="Boolean(actionBusy)"
              data-testid="detail-rename-submit"
              @click="submitRename"
            >
              {{ mt('mfRename') }}
            </button>
            <span class="mx-1 hidden h-4 w-px bg-line sm:inline-block" />
            <select
              v-model="moveTargetRel"
              class="h-8 max-w-[200px] rounded-lg border border-line bg-[var(--lm-input)] px-2 text-[12px] text-ink"
              data-testid="detail-move-select"
            >
              <option value="">{{ mt('mfTargetRoot') }}</option>
              <option v-for="f in allFolders" :key="f" :value="f">{{ f }}</option>
            </select>
            <input
              v-model="moveTargetRel"
              type="text"
              :placeholder="mt('mfTargetFolder')"
              class="h-8 w-[150px] rounded-lg border border-line bg-[var(--lm-input)] px-2.5 text-[12px] text-ink outline-none"
              data-testid="detail-move-input"
            >
            <button
              type="button"
              class="h-8 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-ink hover:bg-hover"
              :disabled="Boolean(actionBusy)"
              data-testid="detail-move-submit"
              @click="submitMove"
            >
              {{ t('common.actions.move', {}) }}
            </button>
          </div>
          <div class="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              class="h-8 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-50"
              :disabled="Boolean(actionBusy)"
              data-testid="detail-fetch-civitai"
              @click="fetchMetadataRefresh"
            >
              {{ mt('mfFetchMetadata') }}
            </button>
            <button
              type="button"
              class="h-8 rounded-lg border border-line-strong px-3 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-50"
              :disabled="Boolean(actionBusy)"
              data-testid="detail-exclude"
              @click="toggleExclude"
            >
              {{ item.exclude ? mt('mfUnexclude') : mt('mfExclude') }}
            </button>
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1 rounded-lg bg-danger px-3 text-[12px] font-semibold text-white"
              data-testid="detail-delete"
              @click="deleteConfirmOpen = true"
            >
              <Trash2 :size="13" /> {{ t('common.actions.delete', {}) }}
            </button>
          </div>
        </footer>

        <ModelConfirmDialog
          :open="deleteConfirmOpen"
          kind="delete"
          :model-name="item.model_name"
          :file-path="item.file_path"
          :size-bytes="item.file_size ?? null"
          :preview-url="runtime.mediaUrl(String(item.preview_url || ''))"
          :busy="deleteBusy"
          :error="deleteError"
          @confirm="confirmDelete"
          @cancel="deleteConfirmOpen = false"
        />
      </aside>
    </div>
  </Teleport>
</template>
