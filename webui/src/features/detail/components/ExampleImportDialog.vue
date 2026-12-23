<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Check,
  Film,
  Folder,
  Image as ImageIcon,
  LoaderCircle,
  TriangleAlert,
  Upload,
  X,
} from '@lucide/vue'
import { importExampleImages } from '@/api/lora'
import { formatFileSize } from '@/lib/format'
import { t } from '@/i18n'

/**
 * Custom-example import dialog for the model detail sheet.
 *
 * Files are uploaded one at a time so a single failure only marks its own row
 * (kept in the queue for retry); successful rows are removed after the run.
 * Missing `example_images_path` or a model identity blocks the dialog before
 * any file input is shown. The parent owns `open`, refreshes the gallery on
 * `imported` and switches to Settings on `open-settings`.
 */

type RowStatus = 'ready' | 'uploading' | 'done' | 'error'
type BlockedReason = 'destination' | 'model'

interface QueueRow {
  id: number
  file: File
  name: string
  ext: string
  isVideo: boolean
  status: RowStatus
  error: string
}

const ACCEPTED_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.avif',
  '.jxl',
  '.mp4',
  '.webm',
] as const
const ACCEPTED_EXTENSION_SET = new Set<string>(ACCEPTED_EXTENSIONS)
const ACCEPT_ATTR = `${ACCEPTED_EXTENSIONS.join(',')},image/*,video/mp4,video/webm`
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm'])

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([type="file"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(',')

const props = withDefaults(
  defineProps<{
    open: boolean
    modelHash?: string | null
    modelPath?: string | null
    exampleImagesPath?: string | null
  }>(),
  {
    modelHash: null,
    modelPath: null,
    exampleImagesPath: null,
  },
)

const emit = defineEmits<{
  close: []
  imported: [summary: { count: number; errors: string[] }]
  'open-settings': []
}>()

const dialogEl = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const browseButton = ref<HTMLButtonElement | null>(null)
const dropzoneEl = ref<HTMLElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const rows = ref<QueueRow[]>([])
const busy = ref(false)
const dragging = ref(false)
const skippedCount = ref(0)

let nextRowId = 1
let runToken = 0
let disposed = false
let previousFocus: HTMLElement | null = null
let previousFocusVisible = false
let backdropPointerAt = 0

/* ---------------------------------------------------------------------------
 * Labels
 * ------------------------------------------------------------------------- */

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

const destination = computed(() => trimmed(props.exampleImagesPath))
const hasModelTarget = computed(() => Boolean(trimmed(props.modelHash) || trimmed(props.modelPath)))
const blockedReason = computed<BlockedReason | null>(() => {
  if (!props.open) return null
  if (!destination.value) return 'destination'
  if (!hasModelTarget.value) return 'model'
  return null
})

const titleLabel = computed(() => t('webui.detail.importTitle', {}, 'Import custom examples'))
const subtitleLabel = computed(() =>
  t(
    'webui.detail.importSubtitle',
    {},
    "Add your own stills or clips to this model's gallery. Files stay on this machine in your examples folder.",
  ),
)
const closeLabel = computed(() => t('webui.detail.importClose', {}, 'Close import dialog'))
const browseLabel = computed(() => t('webui.detail.importBrowse', {}, 'Browse files'))
const dropTitleLabel = computed(() =>
  t('webui.detail.importDropTitle', {}, 'Drop images or videos here'),
)
const dropOrLabel = computed(() => t('modals.model.showcase.or', {}, 'or'))
const formatsLabel = computed(() =>
  t('webui.detail.importFormats', {}, 'JPG · PNG · WEBP · GIF · WEBM · MP4'),
)
const cancelLabel = computed(() => t('common.actions.cancel', {}, 'Cancel'))
const destinationLabel = computed(() => t('webui.detail.importDestination', {}, 'DESTINATION'))
const changeSettingsLabel = computed(() =>
  t('webui.detail.importChangeSettings', {}, 'Change in Settings'),
)
const openSettingsLabel = computed(() =>
  t('settings.civitaiHostBanner.openSettings', {}, 'Open Settings'),
)
const blockedTitle = computed(() =>
  blockedReason.value === 'model'
    ? t('webui.detail.importNotReady', {}, 'Model is not ready to import yet')
    : t('webui.detail.importBlockedTitle', {}, 'Example images folder not set'),
)
const blockedBody = computed(() =>
  blockedReason.value === 'model'
    ? t(
        'webui.detail.importNotReadyBody',
        {},
        'This model needs a file hash or file path before custom examples can be imported.',
      )
    : t(
        'webui.detail.importBlockedBody',
        {},
        'Set example_images_path in Settings to choose where custom examples are stored on this machine, then try again.',
      ),
)
const blockedCancelLabel = computed(() =>
  blockedReason.value === 'model'
    ? t('common.actions.close', {}, 'Close')
    : t('webui.detail.importBlockedCancel', {}, 'Not now'),
)

const importableRows = computed(() =>
  rows.value.filter((row) => row.status === 'ready' || row.status === 'error'),
)
const importableCount = computed(() => importableRows.value.length)
const failedOnly = computed(
  () => rows.value.length > 0 && rows.value.every((row) => row.status === 'error'),
)
const allReady = computed(
  () => rows.value.length > 0 && rows.value.every((row) => row.status === 'ready'),
)
const queueHeading = computed(() => {
  const count = rows.value.length
  return allReady.value
    ? t('webui.detail.importQueueReady', { count }, `${count} FILES READY`)
    : t('webui.detail.importQueueSelected', { count }, `${count} FILES SELECTED`)
})
const totalSize = computed(() =>
  rows.value.reduce((sum, row) => sum + (Number.isFinite(row.file.size) ? row.file.size : 0), 0),
)
const summaryLabel = computed(() => {
  const count = rows.value.length
  const size = formatFileSize(totalSize.value)
  return t('webui.detail.importSummary', { count, size }, `${count} files · ${size}`)
})
const skippedMessage = computed(() => {
  const count = skippedCount.value
  if (count <= 0) return ''
  return t(
    'webui.detail.importUnsupported',
    { count },
    `${count} file(s) skipped: unsupported format.`,
  )
})
const inlineErrors = computed(() =>
  rows.value.filter((row) => row.status === 'error' && row.error).map((row) => row.error),
)
const errorSummaryHeading = computed(() => {
  const count = inlineErrors.value.length
  return t(
    'webui.detail.importErrorSummary',
    { count },
    `${count} file(s) could not be imported.`,
  )
})
const submitLabel = computed(() => {
  if (busy.value) return t('webui.detail.importImporting', {}, 'Importing…')
  if (failedOnly.value) {
    const count = rows.value.length
    return t('webui.detail.importRetryFailed', { count }, `Retry ${count} failed`)
  }
  const count = importableCount.value
  if (count === 1) return t('webui.detail.importSubmit', { count }, `Import ${count} file`)
  return t('webui.detail.importSubmitMany', { count }, `Import ${count} files`)
})
const canSubmit = computed(
  () => !busy.value && !blockedReason.value && importableCount.value > 0,
)

/* ---------------------------------------------------------------------------
 * Queue
 * ------------------------------------------------------------------------- */

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot).toLowerCase()
}

function addFiles(fileList: FileList | File[] | null | undefined): void {
  if (busy.value || blockedReason.value) return
  const files = fileList ? Array.from(fileList) : []
  if (!files.length) return
  let skipped = 0
  for (const file of files) {
    const extension = extensionOf(file.name)
    if (!ACCEPTED_EXTENSION_SET.has(extension)) {
      skipped += 1
      continue
    }
    const duplicate = rows.value.some(
      (row) =>
        row.name === file.name &&
        row.file.size === file.size &&
        row.file.lastModified === file.lastModified,
    )
    if (duplicate) continue
    rows.value.push({
      id: nextRowId++,
      file,
      name: file.name,
      ext: extension.slice(1).toUpperCase(),
      isVideo: VIDEO_EXTENSIONS.has(extension),
      status: 'ready',
      error: '',
    })
  }
  skippedCount.value = skipped
}

function onInputChange(event: Event): void {
  const input = event.target as HTMLInputElement | null
  if (!input) return
  addFiles(input.files)
  try {
    input.value = ''
  } catch {
    /* jsdom / older engines may reject clearing a file input value */
  }
}

function browse(): void {
  if (busy.value || blockedReason.value) return
  fileInput.value?.click()
}

function onDragEnter(event: DragEvent): void {
  if (busy.value || blockedReason.value) return
  event.preventDefault()
  dragging.value = true
}

function onDragOver(event: DragEvent): void {
  event.preventDefault()
  if (event.dataTransfer) {
    try {
      event.dataTransfer.dropEffect = 'copy'
    } catch {
      /* read-only on some synthetic events */
    }
  }
  if (!busy.value && !blockedReason.value) dragging.value = true
}

function onDragLeave(event: DragEvent): void {
  const related = event.relatedTarget as Node | null
  if (related && dropzoneEl.value?.contains(related)) return
  dragging.value = false
}

function onDrop(event: DragEvent): void {
  event.preventDefault()
  dragging.value = false
  if (busy.value || blockedReason.value) return
  addFiles(event.dataTransfer?.files ?? null)
}

function removeRow(id: number): void {
  if (busy.value) return
  const row = rows.value.find((item) => item.id === id)
  if (!row || row.status === 'uploading' || row.status === 'done') return
  rows.value = rows.value.filter((item) => item.id !== id)
}

function clearAll(): void {
  if (busy.value) return
  rows.value = []
  skippedCount.value = 0
  dragging.value = false
}

function rowMeta(row: QueueRow): string {
  return `${row.ext} · ${formatFileSize(row.file.size)}`
}

function rowStatusLabel(row: QueueRow): string {
  switch (row.status) {
    case 'uploading':
      return t('webui.detail.importUploading', {}, 'Uploading…')
    case 'done':
      return t('webui.detail.importImported', {}, 'Imported')
    case 'error':
      return row.error || t('webui.detail.importRowFailed', {}, 'Could not import this file.')
    default:
      return t('webui.detail.importReady', {}, 'Ready')
  }
}

function rowStatusClass(row: QueueRow): string {
  if (row.status === 'error') return 'text-danger'
  if (row.status === 'uploading') return 'text-accent'
  return 'text-success'
}

function removeLabel(row: QueueRow): string {
  return t('webui.detail.importRemove', { name: row.name }, `Remove ${row.name}`)
}

/* ---------------------------------------------------------------------------
 * Import
 * ------------------------------------------------------------------------- */

function readableError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  if (typeof error === 'string' && error.trim()) return error.trim()
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message.trim()
  }
  return t('webui.detail.importRowFailed', {}, 'Could not import this file.')
}

function failedMessage(result: { error?: unknown; message?: unknown } | null | undefined): string {
  const detail = result?.error || result?.message
  if (typeof detail === 'string' && detail.trim()) return detail.trim()
  return t('webui.detail.importRowFailed', {}, 'Could not import this file.')
}

async function startImport(): Promise<void> {
  if (busy.value || blockedReason.value) return
  const targets = rows.value.filter((row) => row.status === 'ready' || row.status === 'error')
  if (!targets.length) return
  const token = ++runToken
  busy.value = true
  dragging.value = false
  let successCount = 0
  const errors: string[] = []
  const succeededIds = new Set<number>()

  try {
    for (const row of targets) {
      if (token !== runToken || disposed || !props.open) return
      row.status = 'uploading'
      row.error = ''
      try {
        const result = await importExampleImages({
          modelHash: props.modelHash ?? null,
          modelPath: props.modelPath ?? null,
          files: [row.file],
        })
        if (token !== runToken || disposed || !props.open) return
        if (result && result.success === false) {
          const message = failedMessage(result)
          row.status = 'error'
          row.error = message
          errors.push(message)
        } else {
          row.status = 'done'
          row.error = ''
          successCount += 1
          succeededIds.add(row.id)
        }
      } catch (error) {
        if (token !== runToken || disposed || !props.open) return
        const message = readableError(error)
        row.status = 'error'
        row.error = message
        errors.push(message)
      }
    }
  } finally {
    if (token === runToken && !disposed) busy.value = false
  }

  if (token !== runToken || disposed || !props.open) return

  if (errors.length === 0) {
    rows.value = []
    skippedCount.value = 0
    emit('imported', { count: successCount, errors: [] })
    restoreFocus()
    emit('close')
    return
  }

  rows.value = rows.value.filter((row) => !succeededIds.has(row.id))
  if (successCount > 0) {
    emit('imported', { count: successCount, errors: [...errors] })
  }
}

/* ---------------------------------------------------------------------------
 * Dialog chrome: close paths, focus management and focus trap
 * ------------------------------------------------------------------------- */

function resetState(): void {
  rows.value = []
  skippedCount.value = 0
  dragging.value = false
  busy.value = false
  backdropPointerAt = 0
}

function cancelPendingRun(): void {
  runToken += 1
  busy.value = false
}

function requestClose(): void {
  if (busy.value) return
  restoreFocus()
  emit('close')
}

function openSettings(): void {
  if (busy.value) return
  emit('open-settings')
}

function onBackdropPointerDown(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  if (busy.value) return
  backdropPointerAt = Date.now()
  requestClose()
}

function onBackdropClick(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  if (busy.value) return
  if (backdropPointerAt && Date.now() - backdropPointerAt < 600) {
    backdropPointerAt = 0
    return
  }
  requestClose()
}

function dialogFocusables(): HTMLElement[] {
  const root = dialogEl.value
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute('disabled') &&
      !element.hasAttribute('hidden') &&
      element.getAttribute('aria-hidden') !== 'true',
  )
}

function focusInitial(): void {
  const target = closeButton.value ?? browseButton.value ?? dialogEl.value
  target?.focus({ preventScroll: true })
}

function restoreFocus(): void {
  const target = previousFocus
  const visible = previousFocusVisible
  previousFocus = null
  previousFocusVisible = false
  if (!target || !target.isConnected) return
  // Do not steal focus if the user already moved it to another control outside
  // this dialog while closing.
  const active = document.activeElement
  if (
    active &&
    active !== document.body &&
    active !== document.documentElement &&
    !dialogEl.value?.contains(active)
  ) {
    return
  }
  target.focus({ preventScroll: true, focusVisible: visible })
}

function trapFocus(event: KeyboardEvent): void {
  const items = dialogFocusables()
  if (!items.length) {
    event.preventDefault()
    dialogEl.value?.focus({ preventScroll: true })
    return
  }
  event.preventDefault()
  const active = document.activeElement as HTMLElement | null
  const index = active ? items.indexOf(active) : -1
  if (index < 0) {
    const edge = event.shiftKey ? items[items.length - 1] : items[0]
    edge?.focus({ preventScroll: true })
    return
  }
  const nextIndex = event.shiftKey
    ? (index - 1 + items.length) % items.length
    : (index + 1) % items.length
  items[nextIndex]?.focus({ preventScroll: true })
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (!busy.value) requestClose()
    return
  }
  if (event.key === 'Tab') {
    trapFocus(event)
  }
}

watch(
  () => props.open,
  (isOpen, wasOpen) => {
    if (isOpen) {
      if (!wasOpen) {
        previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
        previousFocusVisible = Boolean(previousFocus?.matches(':focus-visible'))
        resetState()
      }
      void nextTick(() => {
        if (props.open) focusInitial()
      })
    } else if (wasOpen) {
      cancelPendingRun()
      resetState()
      restoreFocus()
    }
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  disposed = true
  runToken += 1
  busy.value = false
  window.removeEventListener('keydown', onKeydown, true)
  restoreFocus()
})
</script>

<template>
  <Teleport to="body">
    <template v-if="open">
      <div
        data-testid="example-import-overlay"
        class="fixed inset-0 z-[94] bg-[rgba(4,6,9,0.68)] backdrop-blur-[3px]"
        aria-hidden="true"
        @pointerdown="onBackdropPointerDown"
        @click="onBackdropClick"
      />
      <section
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="example-import-title"
        aria-describedby="example-import-desc"
        tabindex="-1"
        data-testid="example-import-dialog"
        class="fixed left-1/2 top-1/2 z-[95] w-[min(580px,calc(100vw-24px))] max-h-[calc(100vh-24px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain rounded-[16px] border border-line-strong bg-surface p-[22px_24px_20px] text-ink shadow-[var(--lm-shadow)] outline-none"
        :style="{ width: 'min(580px, calc(100vw - 24px))', maxHeight: 'calc(100vh - 24px)' }"
      >
        <header class="flex items-start gap-3">
          <span
            class="grid size-[38px] shrink-0 place-items-center rounded-[10px] border border-accent-border bg-accent-soft text-accent"
            aria-hidden="true"
          >
            <Upload :size="18" :stroke-width="1.8" />
          </span>
          <div class="min-w-0 flex-1">
            <h2
              id="example-import-title"
              class="lm-t-h2 font-semibold leading-[1.25] tracking-[-0.02em] text-ink-strong"
            >
              {{ titleLabel }}
            </h2>
            <p id="example-import-desc" class="mt-1 lm-t-sm leading-[1.55] text-subtle">
              {{ subtitleLabel }}
            </p>
          </div>
          <button
            ref="closeButton"
            type="button"
            data-testid="example-import-close"
            :aria-label="closeLabel"
            :disabled="busy"
            class="grid size-[30px] shrink-0 place-items-center rounded-lg text-subtle transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-subtle"
            @click="requestClose"
          >
            <X :size="16" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </header>

        <!-- Blocked: destination folder or model identity missing -->
        <div
          v-if="blockedReason"
          data-testid="example-import-blocked"
          role="alert"
          class="mt-4 flex items-start gap-2.5 rounded-xl border border-amber/40 bg-amber/10 px-3.5 py-3"
        >
          <TriangleAlert
            :size="16"
            :stroke-width="1.8"
            class="mt-0.5 shrink-0 text-amber"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <h3 class="lm-t-sm font-semibold text-ink-strong">{{ blockedTitle }}</h3>
            <p class="mt-1 lm-t-sm leading-relaxed text-muted">{{ blockedBody }}</p>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="example-import-cancel"
                class="inline-flex h-9 items-center rounded-[8px] border border-line-strong bg-transparent px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                @click="requestClose"
              >
                {{ blockedCancelLabel }}
              </button>
              <button
                v-if="blockedReason === 'destination'"
                type="button"
                data-testid="example-import-settings"
                class="inline-flex h-9 items-center rounded-[8px] bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
                @click="openSettings"
              >
                {{ openSettingsLabel }}
              </button>
            </div>
          </div>
        </div>

        <template v-else>
          <!-- Dropzone -->
          <div
            ref="dropzoneEl"
            data-testid="example-import-dropzone"
            :data-dragging="dragging ? 'true' : undefined"
            class="mt-4 flex flex-col items-center rounded-xl border-[1.5px] border-dashed px-4 pb-3.5 pt-4 text-center transition-colors"
            :class="
              dragging
                ? 'border-accent bg-accent-softer'
                : 'border-line-strong bg-surface-2'
            "
            @dragenter.prevent="onDragEnter"
            @dragover.prevent="onDragOver"
            @dragleave="onDragLeave"
            @drop.prevent="onDrop"
          >
            <span
              class="grid size-[34px] place-items-center rounded-full border border-accent-border bg-accent-soft text-accent"
              aria-hidden="true"
            >
              <Upload :size="16" :stroke-width="1.8" />
            </span>
            <div class="mt-1.5 lm-t-xs font-semibold text-ink">{{ dropTitleLabel }}</div>
            <div class="mt-0.5 lm-t-meta text-subtle">{{ dropOrLabel }}</div>
            <button
              ref="browseButton"
              type="button"
              data-testid="example-import-browse"
              :disabled="busy"
              class="mt-1.5 inline-flex h-8 items-center justify-center rounded-lg border border-line-strong bg-surface px-3 lm-t-xs font-medium text-ink-soft transition-colors hover:border-line-bright hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:border-line-strong disabled:hover:bg-surface disabled:hover:text-ink-soft"
              @click="browse"
            >
              {{ browseLabel }}
            </button>
            <input
              ref="fileInput"
              type="file"
              multiple
              class="hidden"
              tabindex="-1"
              data-testid="example-import-file-input"
              :accept="ACCEPT_ATTR"
              :disabled="busy"
              @change="onInputChange"
            />
            <div
              class="mt-2 font-mono lm-t-micro uppercase tracking-[0.04em] text-subtle"
            >
              {{ formatsLabel }}
            </div>
          </div>

          <p
            v-if="skippedMessage"
            data-testid="example-import-skipped"
            role="status"
            class="mt-2 lm-t-meta text-amber"
          >
            {{ skippedMessage }}
          </p>

          <!-- Queue -->
          <div v-if="rows.length" class="mt-3.5">
            <div class="flex items-center justify-between gap-2">
              <span
                class="font-mono lm-t-micro font-medium uppercase tracking-[0.1em] text-accent"
              >
                {{ queueHeading }}
              </span>
              <button
                type="button"
                data-testid="example-import-clear"
                :disabled="busy"
                class="rounded-md px-1.5 py-0.5 lm-t-micro font-medium text-subtle transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-subtle"
                @click="clearAll"
              >
                {{ t('webui.detail.importClearAll', {}, 'Clear all') }}
              </button>
            </div>
            <div
              data-testid="example-import-queue"
              class="mt-1.5 divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-ground"
            >
              <div
                v-for="row in rows"
                :key="row.id"
                data-testid="example-import-row"
                :data-status="row.status"
                class="flex min-h-[46px] items-center gap-[9px] px-2.5 py-1.5"
              >
                <span
                  class="grid size-[30px] shrink-0 place-items-center rounded-[7px] border border-line-strong bg-surface-2 text-accent"
                  aria-hidden="true"
                >
                  <Film v-if="row.isVideo" :size="14" :stroke-width="1.7" />
                  <ImageIcon v-else :size="14" :stroke-width="1.7" />
                </span>
                <div class="min-w-0 flex-1">
                  <div class="truncate lm-t-meta font-medium text-ink" :title="row.name">
                    {{ row.name }}
                  </div>
                  <div
                    class="mt-0.5 truncate font-mono lm-t-micro uppercase tracking-[0.03em] text-subtle"
                  >
                    {{ rowMeta(row) }}
                  </div>
                </div>
                <span
                  class="inline-flex max-w-[190px] shrink-0 items-center gap-1 lm-t-micro font-medium"
                  :class="rowStatusClass(row)"
                  :title="rowStatusLabel(row)"
                >
                  <LoaderCircle
                    v-if="row.status === 'uploading'"
                    :size="11"
                    :stroke-width="2"
                    class="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <TriangleAlert
                    v-else-if="row.status === 'error'"
                    :size="11"
                    :stroke-width="2"
                    aria-hidden="true"
                  />
                  <Check v-else :size="11" :stroke-width="2.2" aria-hidden="true" />
                  <span class="truncate">{{ rowStatusLabel(row) }}</span>
                </span>
                <button
                  type="button"
                  data-testid="example-import-remove"
                  :aria-label="removeLabel(row)"
                  :disabled="busy || row.status === 'done' || row.status === 'uploading'"
                  class="grid size-6 shrink-0 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-danger disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-subtle"
                  @click="removeRow(row.id)"
                >
                  <X :size="12" :stroke-width="1.9" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <!-- Inline import error summary -->
          <div
            v-if="inlineErrors.length"
            data-testid="example-import-error"
            role="alert"
            class="mt-2 flex items-start gap-2 rounded-[10px] border border-danger/35 bg-danger/10 px-2.5 py-2"
          >
            <TriangleAlert
              :size="14"
              :stroke-width="1.8"
              class="mt-0.5 shrink-0 text-danger"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <p class="lm-t-meta font-medium text-ink">{{ errorSummaryHeading }}</p>
              <ul class="mt-1 list-disc space-y-0.5 pl-4 lm-t-xs leading-relaxed text-muted">
                <li
                  v-for="(message, index) in inlineErrors"
                  :key="`${index}-${message}`"
                  class="break-words"
                >
                  {{ message }}
                </li>
              </ul>
            </div>
          </div>

          <!-- Destination -->
          <div
            data-testid="example-import-destination"
            class="mt-2.5 flex items-center gap-2.5 rounded-[9px] border border-line bg-surface-2 px-2.5 py-2"
          >
            <Folder :size="15" :stroke-width="1.7" class="shrink-0 text-subtle" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <div
                class="font-mono lm-t-micro font-medium uppercase tracking-[0.08em] text-subtle"
              >
                {{ destinationLabel }}
              </div>
              <div class="mt-0.5 truncate lm-t-meta text-ink-soft" :title="destination">
                {{ destination }}
              </div>
            </div>
            <button
              type="button"
              data-testid="example-import-settings"
              :disabled="busy"
              class="shrink-0 rounded-md px-1 py-0.5 lm-t-meta font-medium text-accent transition-colors hover:text-accent-strong disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:text-accent"
              @click="openSettings"
            >
              {{ changeSettingsLabel }}
            </button>
          </div>

          <!-- Footer -->
          <footer class="mt-4 flex items-center justify-between gap-3">
            <span
              class="min-w-0 truncate font-mono lm-t-micro uppercase tracking-[0.04em] text-subtle"
            >
              {{ summaryLabel }}
            </span>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="example-import-cancel"
                :disabled="busy"
                class="inline-flex h-9 items-center rounded-[9px] border border-line-strong bg-transparent px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-ink-soft"
                @click="requestClose"
              >
                {{ cancelLabel }}
              </button>
              <button
                type="button"
                data-testid="example-import-submit"
                :disabled="!canSubmit"
                :aria-busy="busy ? 'true' : undefined"
                class="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-accent"
                @click="startImport"
              >
                <LoaderCircle
                  v-if="busy"
                  :size="13"
                  :stroke-width="2"
                  class="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <Upload v-else :size="13" :stroke-width="2" aria-hidden="true" />
                <span>{{ submitLabel }}</span>
              </button>
            </div>
          </footer>
        </template>
      </section>
    </template>
  </Teleport>
</template>
