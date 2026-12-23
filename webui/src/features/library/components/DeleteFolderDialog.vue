<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Folder, LoaderCircle, Trash2, TriangleAlert, X } from '@lucide/vue'
import { useQueryClient } from '@tanstack/vue-query'
import { deleteFolderByPath, type DeleteFolderResultDto } from '@/api/lora'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'

type ViewState = 'none' | 'deletable' | 'missing' | 'not_empty' | 'protected' | 'busy' | 'refused'

const props = defineProps<{
  open: boolean
  folderPath: string
  rootLabel?: string
}>()

const emit = defineEmits<{
  close: []
  deleted: [folderPath: string]
}>()

const queryClient = useQueryClient()
const toast = useToastStore()

const dialogRef = ref<HTMLElement | null>(null)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)
const manifest = ref<DeleteFolderResultDto | null>(null)
const loading = ref(false)
const busy = ref(false)
const loadError = ref('')
const actionError = ref('')

let requestSeq = 0
let returnFocus: HTMLElement | null = null
let returnFocusVisible = false

const titleId = 'delete-folder-dialog-title'
const descId = 'delete-folder-dialog-desc'

const pathSegments = computed(() => (props.folderPath || '').split('/'))

const innerManifest = computed<Record<string, unknown> | null>(() => {
  const m = manifest.value
  if (!m) return null
  if (m.manifest && typeof m.manifest === 'object' && !Array.isArray(m.manifest)) {
    return m.manifest as Record<string, unknown>
  }
  return m as Record<string, unknown>
})

function countOf(key: string): number {
  const inner = innerManifest.value?.[key]
  if (typeof inner === 'number' && Number.isFinite(inner)) return inner
  const top = manifest.value?.[key]
  return typeof top === 'number' && Number.isFinite(top) ? top : 0
}

const modelCount = computed(() => countOf('model_count'))
const excludedModelCount = computed(() => countOf('excluded_model_count'))
const fileCount = computed(() => countOf('file_count'))
const dirCount = computed(() => countOf('dir_count'))
const symlinkCount = computed(() => countOf('symlink_count'))
const hasCounts = computed(
  () =>
    innerManifest.value !== null &&
    ('model_count' in innerManifest.value || 'file_count' in innerManifest.value),
)

const viewState = computed<ViewState>(() => {
  const m = manifest.value
  if (!m) return 'none'
  if (m.success === true) return 'deletable'
  if (m.code === 'missing') return 'missing'
  if (m.code === 'not_empty') return 'not_empty'
  if (m.code === 'protected') return 'protected'
  if (m.code === 'busy') return 'busy'
  return 'refused'
})

const serverMessage = computed(() => (typeof manifest.value?.error === 'string' ? manifest.value.error : ''))

const canConfirm = computed(
  () =>
    !busy.value &&
    !loading.value &&
    (viewState.value === 'deletable' || viewState.value === 'missing'),
)

const confirmLabel = computed(() => {
  if (viewState.value === 'missing') {
    return busy.value
      ? t('webui.folderOps.deleteFolder.removingShort', {}, 'Removing…')
      : t('webui.folderOps.deleteFolder.removeFromList', {}, 'Remove from list')
  }
  if (busy.value) return t('webui.folderOps.deleteFolder.deletingShort', {}, 'Deleting…')
  return t('webui.folderOps.deleteFolder.confirmLabel', {}, 'Delete folder')
})

function restoreFocus(): void {
  const target = returnFocus
  const visible = returnFocusVisible
  returnFocus = null
  returnFocusVisible = false
  if (!target?.isConnected) return
  void nextTick(() => {
    if (!target.isConnected) return
    const active = document.activeElement
    if (active && active !== document.body && active !== document.documentElement) return
    target.focus({ preventScroll: true, focusVisible: visible })
  })
}

function closeDialog(): void {
  if (busy.value) return
  emit('close')
}

watch(
  () => [props.open, props.folderPath] as const,
  ([open, folderPath], prev) => {
    const wasOpen = prev ? prev[0] : false
    const prevFolderPath = prev ? prev[1] : undefined
    if (open) {
      if (!wasOpen) {
        returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
        returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
        if (prev) {
          void nextTick(() => {
            if (props.open) cancelButtonRef.value?.focus()
          })
        }
      }
      if (!wasOpen || folderPath !== prevFolderPath) {
        void fetchManifest()
      }
    } else if (wasOpen) {
      requestSeq += 1
      restoreFocus()
    }
  },
  { immediate: true },
)

function onKeydown(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Escape') return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (busy.value) return
  closeDialog()
}

function trapTab(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Tab' || !dialogRef.value) return
  const focusables = Array.from(
    dialogRef.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  )
  if (!focusables.length) return
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (active === first || !dialogRef.value.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  if (props.open) cancelButtonRef.value?.focus()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  requestSeq += 1
  restoreFocus()
})

async function fetchManifest(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  manifest.value = null
  loadError.value = ''
  actionError.value = ''
  try {
    const res = await deleteFolderByPath(props.folderPath, true)
    if (seq !== requestSeq || !props.open) return
    manifest.value = res
  } catch (error) {
    if (seq !== requestSeq) return
    loadError.value =
      (error instanceof Error ? error.message : String(error)) ||
      t('webui.folderOps.deleteFolder.loadError', {}, 'Could not inspect folder contents')
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

async function invalidateAfterDelete(): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: ['loras'] })
  await queryClient.invalidateQueries({ queryKey: ['loras', 'folder-index'] })
  await queryClient.invalidateQueries({ queryKey: ['loras', 'unified-folder-tree'] })
}

async function runConfirm(): Promise<void> {
  if (!canConfirm.value) return
  const wasMissing = viewState.value === 'missing'
  const targetPath = props.folderPath
  busy.value = true
  actionError.value = ''

  try {
    const res = await deleteFolderByPath(targetPath, false)
    if (res.success === true || (wasMissing && res.already_missing)) {
      await invalidateAfterDelete()
      toast.success(
        wasMissing
          ? t('webui.folderOps.deleteFolder.removedToast', {}, 'Folder removed from library list')
          : t('webui.folderOps.deleteFolder.deletedToast', {}, 'Folder deleted permanently'),
      )
      emit('deleted', targetPath)
      emit('close')
    } else {
      if (res.code) manifest.value = res
      const fallbackMsg = t(
        'webui.folderOps.deleteFolder.deleteFailed',
        {},
        'Folder could not be deleted. It may have changed on disk.',
      )
      actionError.value =
        (typeof res.error === 'string' && res.error) ||
        (typeof res.message === 'string' && res.message) ||
        fallbackMsg
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    actionError.value = msg || t('webui.folderOps.deleteFolder.deleteFailedNetwork', {}, 'Network error while deleting folder')
    toast.error(actionError.value)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[150] grid place-items-center p-4 backdrop-blur-[3px]"
      style="background: var(--lm-overlay)"
      data-testid="delete-folder-overlay"
      @click.self="closeDialog"
      @keydown="trapTab"
    >
      <div
        ref="dialogRef"
        role="alertdialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        :aria-describedby="descId"
        data-testid="delete-folder-dialog"
        class="flex max-h-[90vh] w-[min(500px,calc(100vw-32px))] flex-col overflow-hidden rounded-[14px] border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <div class="flex flex-none items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div class="min-w-0 space-y-1">
            <div class="flex items-center gap-2">
              <Trash2 :size="16" class="flex-none text-danger" aria-hidden="true" />
              <h2 :id="titleId" class="lm-t-h2 font-semibold text-ink">
                {{ t('webui.folderOps.deleteFolder.title', {}, 'Delete folder') }}
              </h2>
            </div>
            <p :id="descId" class="text-xs text-muted">
              {{
                rootLabel
                  ? t('webui.folderOps.deleteFolder.subtitleWithRoot', { root: rootLabel }, 'Model root: {root} · this action cannot be undone')
                  : t('webui.folderOps.deleteFolder.subtitle', {}, 'Review folder contents · this action cannot be undone')
              }}
            </p>
          </div>
          <button
            type="button"
            class="grid size-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            :aria-label="t('common.actions.close', {}, 'Close')"
            :disabled="busy"
            data-testid="delete-folder-close"
            @click="closeDialog"
          >
            <X :size="16" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          <div class="flex items-start gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2.5">
            <Folder :size="14" class="mt-0.5 flex-none text-muted" aria-hidden="true" />
            <span class="break-words font-mono text-xs leading-relaxed text-ink" data-testid="delete-folder-path">
              <template v-for="(seg, i) in pathSegments" :key="i">
                {{ seg }}<template v-if="i < pathSegments.length - 1">/<wbr></template>
              </template>
            </span>
          </div>

          <div v-if="loading" class="space-y-2" data-testid="delete-folder-loading">
            <div class="h-3.5 w-2/5 animate-pulse rounded bg-surface-2" />
            <div class="h-16 animate-pulse rounded-xl bg-surface-2" />
            <div class="h-12 animate-pulse rounded-xl bg-surface-2" />
          </div>

          <div
            v-if="loadError && !loading"
            class="space-y-2.5 rounded-lg border border-danger/35 bg-danger/10 px-3.5 py-3 text-xs text-danger"
            role="alert"
            data-testid="delete-folder-load-error"
          >
            <p class="break-words">{{ loadError }}</p>
            <button
              type="button"
              class="rounded-md border border-danger/35 px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger/10"
              :disabled="busy"
              data-testid="delete-folder-retry"
              @click="fetchManifest"
            >
              {{ t('common.actions.retry', {}, 'Retry') }}
            </button>
          </div>

          <div
            v-if="actionError"
            class="rounded-lg border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
            role="alert"
            data-testid="delete-folder-error"
          >
            {{ actionError }}
          </div>

          <div
            v-if="!loading && hasCounts"
            class="space-y-1.5 rounded-xl border border-line bg-surface px-3.5 py-3 text-xs"
            data-testid="delete-folder-manifest"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-ink-soft">{{ t('webui.folderOps.deleteFolder.modelsRow', {}, 'Model files') }}</span>
              <span class="font-mono font-semibold text-ink" data-testid="delete-folder-model-count">{{ modelCount }}</span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-ink-soft">{{ t('webui.folderOps.deleteFolder.nonModelRow', {}, 'Other (non-model) files') }}</span>
              <span class="font-mono font-semibold" :class="fileCount > 0 ? 'text-amber' : 'text-ink'" data-testid="delete-folder-file-count">
                {{ fileCount }}
              </span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-ink-soft">{{ t('webui.folderOps.deleteFolder.subfoldersRow', {}, 'Subfolders') }}</span>
              <span class="font-mono font-semibold text-ink" data-testid="delete-folder-dir-count">{{ dirCount }}</span>
            </div>
            <div v-if="symlinkCount > 0" class="flex items-center justify-between gap-2">
              <span class="text-ink-soft">{{ t('webui.folderOps.deleteFolder.symlinksRow', {}, 'Symlinks (links removed, targets kept)') }}</span>
              <span class="font-mono font-semibold text-ink" data-testid="delete-folder-symlink-count">{{ symlinkCount }}</span>
            </div>
            <p v-if="excludedModelCount > 0" class="pt-1 text-amber" data-testid="delete-folder-excluded-warning">
              {{ t('webui.folderOps.deleteFolder.excludedLine', { count: excludedModelCount }, 'Includes {count} hidden/excluded model file(s)') }}
            </p>
          </div>

          <!-- Deletable: permanent removal warning (no Undo toast promise) -->
          <div
            v-if="!loading && viewState === 'deletable'"
            class="space-y-1.5 rounded-xl border border-danger/35 bg-danger/10 px-3.5 py-3 text-xs text-danger"
            data-testid="delete-folder-permanent-warning"
          >
            <div class="flex items-start gap-2 font-semibold">
              <TriangleAlert :size="15" class="mt-0.5 flex-none" aria-hidden="true" />
              <span>{{ t('webui.folderOps.deleteFolder.permanentTitle', {}, 'This permanently deletes the folder and all files inside') }}</span>
            </div>
            <p class="leading-relaxed">
              {{
                t(
                  'webui.folderOps.deleteFolder.permanentBody',
                  {},
                  'Everything on disk in this folder — including non-model files, previews and metadata sidecars — is deleted immediately with no Undo.',
                )
              }}
            </p>
          </div>

          <!-- Blocked because models exist inside -->
          <div
            v-else-if="!loading && viewState === 'not_empty'"
            class="space-y-1.5 rounded-xl border border-amber/35 bg-amber/10 px-3.5 py-3 text-xs text-amber"
            data-testid="delete-folder-not-empty-warning"
          >
            <p class="font-semibold">
              {{ t('webui.folderOps.deleteFolder.notEmptyTitle', { count: modelCount }, 'Folder contains {count} model file(s)') }}
            </p>
            <p class="leading-relaxed">
              {{ t('webui.folderOps.deleteFolder.notEmptyBody', {}, 'Move or delete the model files first. Only folders without model weights can be deleted.') }}
            </p>
            <p v-if="excludedModelCount > 0" class="leading-relaxed">
              {{
                t(
                  'webui.folderOps.deleteFolder.excludedHint',
                  { count: excludedModelCount },
                  'Some ({count}) are hidden excluded models — use “Manage excluded” in the sidebar to reveal them before moving or deleting.',
                )
              }}
            </p>
          </div>

          <!-- Folder already missing on disk -->
          <div
            v-else-if="!loading && viewState === 'missing'"
            class="rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-xs text-ink-soft"
            data-testid="delete-folder-missing-notice"
          >
            {{ t('webui.folderOps.deleteFolder.missingNotice', {}, 'Folder no longer exists on disk — remove from library list') }}
          </div>

          <!-- Protected / busy / other refusal -->
          <div
            v-else-if="!loading && (viewState === 'protected' || viewState === 'busy' || viewState === 'refused')"
            class="space-y-1 rounded-xl border px-3.5 py-3 text-xs"
            :class="viewState === 'busy' ? 'border-amber/35 bg-amber/10 text-amber' : 'border-danger/35 bg-danger/10 text-danger'"
            role="alert"
            data-testid="delete-folder-refusal"
          >
            <p class="font-semibold">
              {{
                viewState === 'protected'
                  ? t('webui.folderOps.deleteFolder.protectedTitle', {}, 'Protected folder')
                  : viewState === 'busy'
                    ? t('webui.folderOps.deleteFolder.busyTitle', {}, 'Folder operation in progress')
                    : t('webui.folderOps.deleteFolder.refusedTitle', {}, 'This folder cannot be deleted')
              }}
            </p>
            <p class="break-words leading-relaxed">{{ serverMessage || t('webui.folderOps.deleteFolder.refusedFallback', {}, 'The server refused to delete this folder.') }}</p>
          </div>
        </div>

        <div class="flex flex-none items-center justify-end gap-2 border-t border-line px-5 py-3.5">
          <button
            ref="cancelButtonRef"
            type="button"
            class="h-9 rounded-lg border border-line-strong px-3.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            :disabled="busy"
            data-testid="delete-folder-cancel"
            @click="closeDialog"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>

          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
            :class="viewState === 'missing' ? 'bg-accent text-accent-ink' : 'bg-danger-solid text-danger-solid-ink'"
            :disabled="!canConfirm"
            data-testid="delete-folder-confirm"
            @click="runConfirm"
          >
            <LoaderCircle v-if="busy" :size="13" class="animate-spin" aria-hidden="true" />
            {{ confirmLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
