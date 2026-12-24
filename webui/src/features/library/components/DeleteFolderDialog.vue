<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Folder, LoaderCircle, Trash2, TriangleAlert, X } from '@lucide/vue'
import { useQueryClient } from '@tanstack/vue-query'
import {
  createModelFolder,
  deleteFolderByPath,
  forgetModelFolder,
  resolveFolderOnDisk,
  type DeleteFolderResultDto,
  type ResolveFolderCandidate,
} from '@/api/lora'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'

type ViewState = 'none' | 'multi' | 'deletable' | 'missing' | 'not_empty' | 'protected' | 'busy' | 'refused' | 'symlink'

interface RootCandidateRow {
  folder_path: string
  root?: string
  is_symlink?: boolean
  checked: boolean
  probing: boolean
  result: DeleteFolderResultDto | null
}

const props = defineProps<{
  open: boolean
  folderRel: string
  rootLabel?: string
}>()

const emit = defineEmits<{
  close: []
  deleted: [folderRel: string, removedAll: boolean]
}>()

const queryClient = useQueryClient()
const toast = useToastStore()

const dialogRef = ref<HTMLElement | null>(null)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)
const candidates = ref<ResolveFolderCandidate[]>([])
const symlinkOnly = ref(false)
const rootRows = ref<RootCandidateRow[]>([])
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

const multiRoot = computed(() => candidates.value.length > 1)

const displayPath = computed(() =>
  candidates.value.length === 1 ? candidates.value[0]!.folder_path : props.folderRel || '',
)
const pathSegments = computed(() => displayPath.value.split('/'))

const innerManifest = computed<Record<string, unknown> | null>(() => {
  const m = manifest.value
  if (!m || multiRoot.value) return null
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
    !multiRoot.value &&
    innerManifest.value !== null &&
    ('model_count' in innerManifest.value || 'file_count' in innerManifest.value),
)

const viewState = computed<ViewState>(() => {
  if (symlinkOnly.value) return 'symlink'
  if (multiRoot.value) return 'multi'
  const m = manifest.value
  if (!m) return 'none'
  if (m.success === true) return 'deletable'
  if (m.code === 'missing') return 'missing'
  if (m.code === 'not_empty') return 'not_empty'
  if (m.code === 'protected') return 'protected'
  if (m.code === 'busy') return 'busy'
  return 'refused'
})

const isRestorable = computed(
  () => viewState.value === 'deletable' && manifest.value?.restorable === true,
)
const isMultiRestorable = computed(() => {
  if (viewState.value !== 'multi' || anyProbing.value) return false
  const deletable = rootRows.value.filter((r) => !r.is_symlink && r.result?.success === true)
  return deletable.length > 0 && deletable.every((r) => r.result?.restorable === true)
})
const anyProbing = computed(() => rootRows.value.some((r) => r.probing))
const selectedRootRows = computed(() =>
  rootRows.value.filter((r) => r.checked && !r.probing && r.result?.success === true),
)
const deletableRootCount = computed(
  () => rootRows.value.filter((r) => !r.is_symlink && r.result?.success === true).length,
)
const uncheckedDeletableCount = computed(
  () => deletableRootCount.value - selectedRootRows.value.length,
)

const serverMessage = computed(() => (typeof manifest.value?.error === 'string' ? manifest.value.error : ''))
const effectiveRootLabel = computed(
  () => props.rootLabel || (candidates.value.length === 1 ? candidates.value[0]?.root || '' : ''),
)
const subtitle = computed(() => {
  if (isRestorable.value || isMultiRestorable.value) {
    return t('webui.folderOps.deleteFolder.subtitleRestorable', {}, 'Empty folder · Undo available in toast for 20 seconds')
  }
  return effectiveRootLabel.value
    ? t('webui.folderOps.deleteFolder.subtitleWithRoot', { root: effectiveRootLabel.value }, 'Model root: {root} · this action cannot be undone')
    : t('webui.folderOps.deleteFolder.subtitle', {}, 'Review folder contents · this action cannot be undone')
})

const canConfirm = computed(() => {
  if (busy.value || loading.value) return false
  if (viewState.value === 'missing') return true
  if (viewState.value === 'multi') return !anyProbing.value && selectedRootRows.value.length > 0
  return viewState.value === 'deletable'
})

const showConfirm = computed(() => {
  if (['not_empty', 'busy', 'protected', 'refused', 'symlink'].includes(viewState.value)) return false
  if (viewState.value === 'multi' && !anyProbing.value && deletableRootCount.value === 0) return false
  return true
})

const confirmLabel = computed(() => {
  if (viewState.value === 'missing') {
    return busy.value
      ? t('webui.folderOps.deleteFolder.removingShort', {}, 'Removing…')
      : t('sidebar.deleteFolderModal.removeFromList', {}, 'Remove from list')
  }
  if (busy.value) return t('webui.folderOps.deleteFolder.deletingShort', {}, 'Deleting…')
  if (viewState.value === 'multi' && selectedRootRows.value.length > 1) {
    return t(
      'sidebar.deleteFolderModal.confirmMulti',
      { count: selectedRootRows.value.length },
      `Delete ${selectedRootRows.value.length} folders`,
    )
  }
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
  () => [props.open, props.folderRel] as const,
  ([open, folderRel], prev) => {
    const wasOpen = prev ? prev[0] : false
    const prevFolderRel = prev ? prev[1] : undefined
    if (open) {
      if (!wasOpen) {
        returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
        returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
        void nextTick(() => {
          if (props.open) cancelButtonRef.value?.focus()
        })
      }
      if (!wasOpen || folderRel !== prevFolderRel) {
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
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  )
  if (!focusables.length) return
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (active === first || !dialogRef.value.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !dialogRef.value.contains(active))) {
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

async function probeRootRow(seq: number, row: RootCandidateRow): Promise<void> {
  let res: DeleteFolderResultDto
  try {
    res = await deleteFolderByPath(row.folder_path, true)
  } catch (error) {
    res = { success: false, error: (error as Error)?.message || '' }
  }
  if (seq !== requestSeq) return
  row.result = res
  row.checked = !row.is_symlink && res?.success === true
  row.probing = false
}

async function fetchManifest(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  manifest.value = null
  rootRows.value = []
  candidates.value = []
  symlinkOnly.value = false
  loadError.value = ''
  actionError.value = ''
  try {
    const rel = props.folderRel
    const resolved = await resolveFolderOnDisk(rel)
    if (seq !== requestSeq || !props.open) return
    if (!resolved || resolved.success === false) {
      loadError.value = resolved?.error || t('webui.folderOps.deleteFolder.loadError', {}, 'Could not inspect folder contents')
      return
    }
    const cands = (Array.isArray(resolved.candidates) ? resolved.candidates : []).filter(
      (c): c is ResolveFolderCandidate => Boolean(c && c.folder_path),
    )
    candidates.value = cands

    if (!cands.length) {
      manifest.value = { success: false, code: 'missing', error: 'Folder no longer exists' }
      return
    }
    if (cands.every((c) => Boolean(c.is_symlink))) {
      symlinkOnly.value = true
      return
    }
    if (cands.length === 1) {
      manifest.value = await deleteFolderByPath(cands[0]!.folder_path, true)
      return
    }

    rootRows.value = cands.map((c) => ({
      folder_path: c.folder_path,
      root: c.root,
      is_symlink: c.is_symlink,
      checked: !c.is_symlink,
      probing: true,
      result: null,
    }))
    await Promise.all(rootRows.value.map((row) => probeRootRow(seq, row)))
  } catch (error) {
    if (seq !== requestSeq) return
    loadError.value =
      (error instanceof Error ? error.message : String(error)) ||
      t('webui.folderOps.deleteFolder.loadError', {}, 'Could not inspect folder contents')
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function isRootRowSelectable(row: RootCandidateRow): boolean {
  return !row.is_symlink && !row.probing && row.result?.success === true
}

function onRootRowToggle(row: RootCandidateRow, event: Event): void {
  if (!isRootRowSelectable(row)) return
  row.checked = (event.target as HTMLInputElement).checked
}

function rootRowStatusText(row: RootCandidateRow): string {
  if (row.probing) return t('sidebar.folderRoot.checkingStatus', {}, 'checking...')
  if (row.is_symlink) return t('sidebar.folderRoot.symlinkStatus', {}, 'symbolic link — cannot be deleted here')
  const r = row.result
  if (!r) return t('sidebar.folderRoot.unknownStatus', {}, 'could not be checked')
  if (r.success === true) {
    const m = typeof r.model_count === 'number' ? r.model_count : 0
    return m === 0 ? t('sidebar.folderRoot.okStatus', {}, 'no models') : r.error || ''
  }
  if (r.code === 'not_empty') {
    const nested = r.manifest && typeof r.manifest === 'object' ? (r.manifest as Record<string, unknown>) : {}
    const count = Number(r.model_count ?? nested.model_count ?? 0) || 0
    const excluded = Number(r.excluded_model_count ?? nested.excluded_model_count ?? 0) || 0
    return excluded > 0
      ? t('sidebar.folderRoot.notEmptyExcludedStatus', { count, excluded }, `contains ${count} model file(s), ${excluded} excluded`)
      : t('sidebar.folderRoot.notEmptyStatus', { count }, `contains ${count} model file(s) — delete or move them first`)
  }
  if (r.code === 'busy') return t('sidebar.folderRoot.busyStatus', {}, 'a deletion is still pending')
  if (r.code === 'missing') return t('sidebar.folderRoot.missingStatus', {}, 'no longer exists on disk')
  if (r.code === 'protected') return t('sidebar.folderRoot.protectedStatus', {}, 'holds the recipe library — cannot be deleted here')
  return r.error || t('sidebar.folderRoot.unknownStatus', {}, 'could not be checked')
}

async function invalidateAfterDelete(): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: ['loras'] })
  await queryClient.invalidateQueries({ queryKey: ['loras', 'folder-index'] })
  await queryClient.invalidateQueries({ queryKey: ['loras', 'unified-folder-tree'] })
}

function makeUndoAction(absPaths: string[]) {
  let undone = false
  return async () => {
    if (undone) return
    undone = true
    try {
      for (const p of absPaths) await createModelFolder(p)
      await invalidateAfterDelete()
      toast.success(t('sidebar.deleteFolderResult.restored', {}, 'Folder restored'))
    } catch (error) {
      undone = false
      toast.error(
        t('toast.undo.failed', { error: (error as Error)?.message || '' }, `Undo failed: ${(error as Error)?.message || ''}`),
      )
    }
  }
}

function notifyDeleted(items: Array<{ path: string; result: DeleteFolderResultDto }>): void {
  const restorable = items.length > 0 && items.every((d) => d.result?.restorable === true)
  if (restorable) {
    const count = items.length
    toast.success(
      count > 1
        ? t('sidebar.deleteFolderResult.successMulti', { name: props.folderRel, count }, `Folder "${props.folderRel}" deleted from ${count} model roots`)
        : t('sidebar.deleteFolderResult.success', { name: props.folderRel }, `Folder "${props.folderRel}" deleted`),
      {
        duration: 20000,
        fixedDeadline: true,
        actionLabel: t('toast.undo.action', {}, 'Undo'),
        onAction: makeUndoAction(items.map((d) => d.path)),
      },
    )
    return
  }
  const otherItems = items.reduce(
    (sum, d) => sum + (Number(d.result?.file_count) || 0) + (Number(d.result?.dir_count) || 0),
    0,
  )
  if (otherItems > 0) {
    toast.success(
      t('sidebar.deleteFolderResult.successWithFiles', { name: props.folderRel, count: otherItems }, `Folder "${props.folderRel}" deleted along with ${otherItems} other item(s)`),
    )
    return
  }
  toast.success(t('webui.folderOps.deleteFolder.deletedToast', {}, 'Folder deleted permanently'))
}

function openExcludedFromDialog(): void {
  closeDialog()
  window.dispatchEvent(new CustomEvent('lm:open-excluded'))
}

async function runConfirm(): Promise<void> {
  if (!canConfirm.value) return
  const rel = props.folderRel
  busy.value = true
  actionError.value = ''

  try {
    if (viewState.value === 'missing') {
      const res = await forgetModelFolder(rel)
      if (res?.success === true) {
        await invalidateAfterDelete()
        emit('deleted', rel, true)
        emit('close')
        toast.success(t('webui.folderOps.deleteFolder.removedToast', {}, 'Folder removed from library list'))
      } else if (res?.code === 'exists') {
        actionError.value = t('sidebar.deleteFolderResult.exists', {}, 'The folder is back on disk. Delete it instead.')
      } else {
        actionError.value = res?.error || t('webui.folderOps.deleteFolder.deleteFailed', {}, 'Folder could not be deleted. It may have changed on disk.')
      }
      return
    }

    if (viewState.value === 'multi') {
      const targets = selectedRootRows.value.map((r) => r.folder_path)
      const totalCandidateCount = rootRows.value.length
      const succeeded: Array<{ path: string; result: DeleteFolderResultDto }> = []
      const failed: Array<{ path: string; error: string }> = []
      for (const abs of targets) {
        try {
          const res = await deleteFolderByPath(abs, false)
          if (res?.success === true) succeeded.push({ path: abs, result: res })
          else failed.push({ path: abs, error: String(res?.error || '') })
        } catch (error) {
          failed.push({ path: abs, error: (error as Error)?.message || '' })
        }
      }
      if (!succeeded.length) {
        const msg = failed[0]?.error || t('webui.folderOps.deleteFolder.deleteFailed', {}, 'Folder could not be deleted. It may have changed on disk.')
        actionError.value = msg
        toast.error(msg)
        return
      }
      const removedAll = succeeded.length === totalCandidateCount && failed.length === 0
      await invalidateAfterDelete()
      emit('deleted', rel, removedAll)
      emit('close')
      if (failed.length > 0) {
        toast.warning(
          t('sidebar.deleteFolderResult.partial', { count: succeeded.length, total: targets.length, failed: failed.length }, `Deleted ${succeeded.length} of ${targets.length} copies — ${failed.length} could not be deleted.`),
        )
      } else {
        notifyDeleted(succeeded)
      }
      return
    }

    const targetAbs = candidates.value[0]?.folder_path || ''
    const res = await deleteFolderByPath(targetAbs, false)
    if (res.success === true) {
      await invalidateAfterDelete()
      emit('deleted', rel, true)
      emit('close')
      if (res.code === 'missing' || res.already_missing) {
        toast.success(t('webui.folderOps.deleteFolder.removedToast', {}, 'Folder removed from library list'))
      } else {
        notifyDeleted([{ path: targetAbs, result: res }])
      }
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
                {{ viewState === 'symlink' ? t('sidebar.deleteFolderModal.symlinkTitle', {}, 'Folder is a symbolic link') : t('webui.folderOps.deleteFolder.title', {}, 'Delete folder') }}
              </h2>
            </div>
            <p :id="descId" class="text-xs text-muted">
              {{ subtitle }}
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

          <!-- Multi-root copy picker -->
          <div v-if="!loading && multiRoot" class="space-y-2" data-testid="delete-folder-roots">
            <p class="lm-t-xs text-muted">{{ t('sidebar.folderRoot.rootsHint', {}, 'Select the model roots to delete this folder from:') }}</p>
            <div class="space-y-1.5">
              <label
                v-for="row in rootRows"
                :key="row.folder_path"
                class="flex items-start gap-2.5 rounded-lg border border-line bg-surface px-3 py-2"
                :class="isRootRowSelectable(row) ? 'cursor-pointer' : 'opacity-65'"
                data-testid="delete-folder-root-row"
                :data-root-path="row.folder_path"
              >
                <input
                  type="checkbox"
                  class="mt-0.5 accent-[var(--lm-accent)]"
                  :checked="row.checked"
                  :disabled="!isRootRowSelectable(row)"
                  @change="onRootRowToggle(row, $event)"
                />
                <div class="min-w-0 flex-1">
                  <div class="break-all font-mono text-xs text-ink">{{ row.folder_path }}</div>
                  <div class="mt-0.5 lm-t-xs text-muted" data-testid="delete-folder-root-status">
                    {{ rootRowStatusText(row) }}
                  </div>
                </div>
              </label>
            </div>
            <p v-if="uncheckedDeletableCount > 0" class="lm-t-xs text-subtle" data-testid="delete-folder-kept-note">
              {{ t('sidebar.deleteFolderModal.keptNote', {}, 'Unchecked copies keep this folder in the sidebar.') }}
            </p>
          </div>

          <div
            v-if="!loading && !multiRoot && hasCounts"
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

          <!-- Restorable empty folder: 20s Undo offered in the result toast -->
          <div
            v-if="!loading && viewState === 'deletable' && isRestorable"
            class="rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-xs leading-relaxed text-ink-soft"
            data-testid="delete-folder-restorable-note"
          >
            {{ t('webui.folderOps.deleteFolder.restorableBody', {}, 'This folder is completely empty. You can recreate it from the toast Undo action within 20 seconds.') }}
          </div>

          <!-- Permanent removal warning for folders containing stray non-model files -->
          <div
            v-else-if="!loading && viewState === 'deletable'"
            class="space-y-1.5 rounded-xl border border-danger/35 bg-danger/10 px-3.5 py-3 text-xs text-danger"
            data-testid="delete-folder-permanent-warning"
          >
            <div class="flex items-start gap-2 font-semibold">
              <TriangleAlert :size="15" class="mt-0.5 flex-none" aria-hidden="true" />
              <span>{{ t('webui.folderOps.deleteFolder.permanentTitle', {}, 'This permanently deletes the folder and all files inside') }}</span>
            </div>
            <p class="leading-relaxed">
              {{ t('webui.folderOps.deleteFolder.permanentBody', {}, 'Everything on disk in this folder — including non-model files, previews and metadata sidecars — is deleted immediately with no Undo.') }}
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
            <div v-if="excludedModelCount > 0" class="space-y-1.5 leading-relaxed">
              <p>
                {{
                  t(
                    'webui.folderOps.deleteFolder.excludedHint',
                    { count: excludedModelCount },
                    'Some ({count}) are hidden excluded models — use “Manage excluded” in the sidebar to reveal them before moving or deleting.',
                  )
                }}
              </p>
              <button
                type="button"
                class="inline-flex items-center rounded-md border border-amber/40 bg-transparent px-2 py-1 font-medium text-amber hover:bg-amber/10"
                data-testid="delete-folder-manage-excluded"
                @click="openExcludedFromDialog"
              >
                {{ t('globalContextMenu.manageExcludedModels.label', {}, 'Manage Excluded Models') }}
              </button>
            </div>
          </div>

          <!-- Folder already missing on disk -->
          <div
            v-else-if="!loading && viewState === 'missing'"
            class="rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-xs text-ink-soft"
            data-testid="delete-folder-missing-notice"
          >
            {{ t('webui.folderOps.deleteFolder.missingNotice', {}, 'Folder no longer exists on disk — remove from library list') }}
          </div>

          <!-- Symbolic link folder -->
          <div
            v-else-if="!loading && viewState === 'symlink'"
            class="rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-xs leading-relaxed text-ink-soft"
            data-testid="delete-folder-symlink-notice"
          >
            {{ t('sidebar.deleteFolderModal.symlinkMessage', {}, 'Every copy of this folder is a symbolic link; remove the link or its target outside LoRA Manager.') }}
          </div>

          <!-- Protected / busy / other refusal -->
          <div
            v-else-if="!loading && !multiRoot && (viewState === 'protected' || viewState === 'busy' || viewState === 'refused')"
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
            v-if="showConfirm"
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
