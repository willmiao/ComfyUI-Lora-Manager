<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { LoaderCircle, TriangleAlert, X } from '@lucide/vue'
import { useQueryClient } from '@tanstack/vue-query'
import { cancelCurrentLoraTask, runFilenameTemplate, type FilenameTemplateRunDto } from '@/api/lora'
import { t } from '@/i18n'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { openLegacy } from '@/runtime/bridge'
import { runtime } from '@/runtime/adapter'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'

interface RenameIssue {
  key: string
  model: string
  message: string
}

const props = withDefaults(
  defineProps<{
    open: boolean
    filePaths?: string[]
    folderPaths?: string[]
  }>(),
  { filePaths: () => [], folderPaths: () => [] },
)

const emit = defineEmits<{
  close: []
  applied: []
  'open-settings': []
}>()

const queryClient = useQueryClient()
const uiStore = useUiStore()
const toast = useToastStore()
const instance = getCurrentInstance()

const dialogRef = ref<HTMLElement | null>(null)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)
const preview = ref<FilenameTemplateRunDto | null>(null)
const applyResult = ref<FilenameTemplateRunDto | null>(null)
const running = ref(false)
const runningMode = ref<'' | 'preview' | 'apply'>('')
const errorMsg = ref('')
const applySummaryMessage = ref('')
const applyProgress = ref<number | null>(null)
const cancelRequested = ref(false)
const cancelledNotice = ref(false)

let requestSeq = 0
let cancelSentForRun = false
let returnFocus: HTMLElement | null = null
let returnFocusVisible = false

const currentTemplate = computed(() => {
  const raw = uiStore.settings?.download_filename_templates
  let map: Record<string, unknown> = {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map = parsed as Record<string, unknown>
      }
    } catch {
      map = {}
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    map = raw as Record<string, unknown>
  }
  const value = map.lora ?? map.loras
  return typeof value === 'string' ? value : ''
})

const scopeText = computed(() => {
  if (props.filePaths.length > 0) {
    return t('webui.folderOps.filenameTemplate.scopeFiles', { count: props.filePaths.length }, '{count} selected file(s)')
  }
  if (props.folderPaths.length > 0) {
    return t('webui.folderOps.filenameTemplate.scopeFolders', { count: props.folderPaths.length }, '{count} folder(s)')
  }
  const total = preview.value?.summary?.total
  if (typeof total === 'number') {
    return t('webui.folderOps.filenameTemplate.scopeAllCount', { count: total }, 'All library models ({count})')
  }
  return t('webui.library.autoOrganize.scopeAll', {}, 'All library models')
})

const activeResult = computed(() => applyResult.value ?? preview.value)

const summaryCounts = computed(() => {
  const p = activeResult.value
  const moves = Array.isArray(p?.planned_moves) ? p?.planned_moves.length ?? 0 : 0
  return {
    success: p?.summary?.success ?? moves,
    skipped: p?.summary?.skipped ?? 0,
    failures: p?.summary?.failures ?? 0,
    total: p?.summary?.total ?? 0,
  }
})

// Keep the Apply button tied to preview renameability, while summary cards reflect apply results.
const renameCount = computed(() => {
  const p = preview.value
  return p?.summary?.success ?? (Array.isArray(p?.planned_moves) ? p.planned_moves.length : 0)
})

function readStr(entry: Record<string, unknown>, key: string): string {
  const value = entry[key]
  return typeof value === 'string' ? value : ''
}

function isFailureEntry(entry: Record<string, unknown>): boolean {
  if (entry.success === false) return true
  const status = readStr(entry, 'status')
  return status === 'error' || status === 'failed' || status === 'failure'
}

/** Merge results and sample_results (deduped) so truncated runs never drop sampled failures. */
function collectResultEntries(dto: FilenameTemplateRunDto | null): Array<Record<string, unknown>> {
  if (!dto) return []
  const rawResults = Array.isArray(dto.results) ? (dto.results as Array<Record<string, unknown>>) : []
  const sampleResults = Array.isArray(dto.sample_results)
    ? (dto.sample_results as Array<Record<string, unknown>>)
    : []
  const merged: Array<Record<string, unknown>> = []
  const seenPaths = new Set<string>()
  const seenSignatures = new Set<string>()
  for (const entry of [...rawResults, ...sampleResults]) {
    if (!entry || typeof entry !== 'object') continue
    const filePath = readStr(entry, 'file_path') || readStr(entry, 'from') || readStr(entry, 'path')
    const model = readStr(entry, 'model')
    const message = readStr(entry, 'message') || readStr(entry, 'error') || readStr(entry, 'reason')
    const signature = `${model}\u0000${message}`
    if ((filePath && seenPaths.has(filePath)) || seenSignatures.has(signature)) continue
    if (filePath) seenPaths.add(filePath)
    seenSignatures.add(signature)
    merged.push(entry)
  }
  return merged
}

const plannedMoves = computed<Array<{ model?: string; from?: string; to?: string }>>(() => {
  const res = applyResult.value
  if (!res) return preview.value?.planned_moves ?? []
  if (Array.isArray(res.planned_moves) && res.planned_moves.length) return res.planned_moves
  // Real apply runs omit planned_moves; surface any non-failure rows reported in results instead.
  return collectResultEntries(res)
    .filter((entry) => !isFailureEntry(entry))
    .map((entry) => ({
      model: readStr(entry, 'model') || readStr(entry, 'file_path') || readStr(entry, 'from'),
      from: readStr(entry, 'from') || readStr(entry, 'file_path'),
      to: readStr(entry, 'to'),
    }))
})

const showTruncatedNote = computed(
  () =>
    Boolean(applyResult.value?.results_truncated) ||
    Boolean(preview.value?.results_truncated) ||
    plannedMoves.value.length > 300 ||
    issues.value.length > 300,
)

function extractIssues(dto: FilenameTemplateRunDto | null): RenameIssue[] {
  return collectResultEntries(dto)
    .filter(isFailureEntry)
    .map((entry, idx) => {
      const path = readStr(entry, 'file_path') || readStr(entry, 'from')
      return {
        key: `${path || idx}-${readStr(entry, 'model')}`,
        model:
          readStr(entry, 'model') ||
          path ||
          t('webui.folderOps.filenameTemplate.unknownFile', {}, 'Unknown file'),
        message:
          readStr(entry, 'message') ||
          readStr(entry, 'error') ||
          readStr(entry, 'reason') ||
          t('webui.folderOps.filenameTemplate.unknownIssue', {}, 'Could not rename this file'),
      }
    })
}

const issues = computed(() => extractIssues(activeResult.value))
const partialFailureCount = computed(() => applyResult.value?.summary?.failures ?? issues.value.length)
const isCancelledApply = computed(() => applyResult.value?.status === 'cancelled')
const showCancelledBanner = computed(() => cancelledNotice.value || isCancelledApply.value)
const emptyResultText = computed(() =>
  applyResult.value
    ? t('webui.folderOps.filenameTemplate.applyNoRows', {}, 'No per-file failures reported for this run — see summary counts above.')
    : t('webui.folderOps.filenameTemplate.emptyPlan', {}, 'All matching filenames already follow the template — nothing to rename.'),
)

const applyDisabled = computed(() => running.value || !preview.value || renameCount.value <= 0)

function requestPayload(dryRun: boolean) {
  return {
    filePaths: props.filePaths.length ? [...props.filePaths] : undefined,
    folderPaths: props.folderPaths.length ? [...props.folderPaths] : undefined,
    dryRun,
  }
}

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

function focusInitialTarget(): void {
  if (!props.open) return
  const cancel = cancelButtonRef.value
  if (cancel && !cancel.disabled) cancel.focus()
  else dialogRef.value?.focus()
}

function closeDialog(): void {
  if (running.value) return
  emit('close')
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      requestSeq += 1
      preview.value = null
      applyResult.value = null
      errorMsg.value = ''
      applySummaryMessage.value = ''
      applyProgress.value = null
      cancelRequested.value = false
      cancelledNotice.value = false
      cancelSentForRun = false
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      if (!wasOpen) {
        void nextTick(focusInitialTarget)
      }
      void runPreview()
    } else if (wasOpen) {
      requestSeq += 1
      restoreFocus()
    }
  },
  { immediate: true },
)

function onKeydown(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Escape') return
  // Let a Settings modal opened above this dialog own its Escape key.
  if (uiStore.settingsDialogOpen) return
  event.preventDefault()
  event.stopImmediatePropagation()
  // Never emit close underneath an active run; busy users can use the Cancel button to cancel.
  if (running.value) return
  closeDialog()
}

function requestCancelOrClose(): void {
  if (!running.value) {
    closeDialog()
    return
  }
  if (cancelSentForRun || cancelRequested.value) return
  cancelSentForRun = true
  cancelRequested.value = true
  void cancelCurrentLoraTask().catch(() => {
    // Best-effort cancel request; the in-flight task response will settle the dialog state.
  })
}

function trapTab(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Tab' || !dialogRef.value) return
  const focusables = Array.from(
    dialogRef.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
  focusInitialTarget()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  requestSeq += 1
  restoreFocus()
})

async function runPreview(): Promise<void> {
  if (running.value || !props.open) return
  const seq = ++requestSeq
  running.value = true
  runningMode.value = 'preview'
  errorMsg.value = ''
  applyResult.value = null
  applySummaryMessage.value = ''
  cancelRequested.value = false
  cancelledNotice.value = false
  cancelSentForRun = false
  try {
    const res = await runFilenameTemplate(requestPayload(true))
    if (seq !== requestSeq || !props.open) return
    if (res.status === 'cancelled') {
      preview.value = res
      cancelledNotice.value = true
      toast.warning(t('webui.filename.cancelledNotice', {}, 'Rename/move task cancelled — partial results are shown below'))
      return
    }
    if (res.success === false && !res.summary && !res.planned_moves?.length) {
      preview.value = null
      errorMsg.value = res.error || res.message || t('webui.folderOps.filenameTemplate.previewError', {}, 'Could not compute rename preview')
      return
    }
    preview.value = res
  } catch (error) {
    if (seq !== requestSeq) return
    preview.value = null
    errorMsg.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (seq === requestSeq) {
      running.value = false
      runningMode.value = ''
      void nextTick(() => {
        if (!props.open || running.value) return
        const active = document.activeElement
        if (active === dialogRef.value || !dialogRef.value?.contains(active)) {
          cancelButtonRef.value?.focus()
        }
      })
    }
  }
}

async function runApply(): Promise<void> {
  if (applyDisabled.value) return
  running.value = true
  runningMode.value = 'apply'
  errorMsg.value = ''
  applyResult.value = null
  applySummaryMessage.value = ''
  applyProgress.value = 0
  cancelRequested.value = false
  cancelledNotice.value = false
  cancelSentForRun = false

  let socket: { close: () => void } = { close: () => {} }
  try {
    try {
      socket = openDownloadProgressSocket(runtime.wsUrl('/ws/fetch-progress'), (msg: Record<string, unknown>) => {
        const frame = msg as { type?: unknown; progress?: unknown; processed?: unknown; total?: unknown }
        if (!frame || frame.type !== 'filename_template_progress') return
        const raw = Number(frame.progress)
        if (Number.isFinite(raw)) {
          applyProgress.value = Math.min(100, Math.max(0, raw))
        } else {
          const processed = Number(frame.processed)
          const total = Number(frame.total)
          if (Number.isFinite(processed) && Number.isFinite(total) && total > 0) {
            applyProgress.value = Math.min(100, Math.max(0, Math.round((processed / total) * 100)))
          }
        }
      })
    } catch {
      socket = { close: () => {} }
    }

    const res = await runFilenameTemplate(requestPayload(false))

    if (res.status === 'cancelled') {
      applyResult.value = res
      cancelledNotice.value = true
      applySummaryMessage.value = res.message || ''
      toast.warning(t('webui.filename.cancelledNotice', {}, 'Rename/move task cancelled — partial results are shown below'))
      await queryClient.invalidateQueries({ queryKey: ['loras'] })
      return
    }

    const failures = res.summary?.failures ?? 0
    const hardFailure = res.success === false && !res.summary
    const partialFailure = !hardFailure && (failures > 0 || res.success === false)

    if (hardFailure) {
      const msg = res.error || res.message || t('webui.folderOps.filenameTemplate.applyError', {}, 'Rename failed')
      errorMsg.value = msg
      toast.error(msg)
      return
    }

    await queryClient.invalidateQueries({ queryKey: ['loras'] })

    if (partialFailure) {
      applyResult.value = res
      applySummaryMessage.value =
        res.message ||
        t('webui.folderOps.filenameTemplate.partialSummary', { count: failures }, '{count} file(s) could not be renamed.')
      return
    }

    toast.success(
      t('webui.folderOps.filenameTemplate.appliedToast', { count: res.summary?.success ?? renameCount.value }, 'Renamed {count} file(s)'),
    )
    emit('applied')
    emit('close')
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    errorMsg.value = msg
    toast.error(msg)
  } finally {
    try {
      socket.close()
    } catch {
      /* ignore socket close errors */
    }
    running.value = false
    runningMode.value = ''
    applyProgress.value = null
  }
}

function openSettings(): void {
  emit('open-settings')
  const propsRecord = (instance?.vnode.props ?? {}) as Record<string, unknown>
  if (typeof propsRecord.onOpenSettings !== 'function') {
    openLegacy('/loras', { newTab: true })
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[150] grid place-items-center p-4 backdrop-blur-[3px]"
      style="background: var(--lm-overlay)"
      data-testid="filename-template-overlay"
      @click.self="closeDialog"
      @keydown="trapTab"
    >
      <div
        ref="dialogRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="filename-template-dialog-title"
        tabindex="-1"
        data-testid="filename-template-dialog"
        class="flex max-h-[90vh] w-[min(860px,calc(100vw-32px))] flex-col overflow-hidden rounded-[14px] border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <div class="flex flex-none items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2.5">
              <h2 id="filename-template-dialog-title" class="lm-t-h2 font-semibold text-ink">
                {{ t('webui.folderOps.filenameTemplate.title', {}, 'Filename template · Preview') }}
              </h2>
            </div>
            <p class="text-xs text-muted" data-testid="filename-template-scope">{{ scopeText }}</p>
          </div>
          <button
            type="button"
            class="grid size-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            :aria-label="t('common.actions.close', {}, 'Close')"
            :disabled="running"
            data-testid="filename-template-close"
            @click="closeDialog"
          >
            <X :size="16" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5">
            <div class="min-w-0 space-y-0.5">
              <div class="text-xs font-medium text-ink-soft">
                {{ t('webui.folderOps.filenameTemplate.patternLabel', {}, 'Filename pattern') }}
              </div>
              <div v-if="currentTemplate" class="break-words font-mono text-xs text-ink" data-testid="filename-template-pattern">
                {{ currentTemplate }}
              </div>
              <p v-else class="text-xs text-muted" data-testid="filename-template-pattern-empty">
                {{ t('webui.folderOps.filenameTemplate.emptyPatternHint', {}, 'No pattern set for LoRA — models revert to their recorded original filename where available.') }}
              </p>
            </div>
            <button
              type="button"
              class="h-8 flex-none rounded-lg border border-line-strong px-3 text-xs font-medium text-accent transition-colors hover:bg-hover"
              :disabled="running"
              data-testid="filename-template-open-settings"
              @click="openSettings"
            >
              {{ t('webui.folderOps.filenameTemplate.changeInSettings', {}, 'Change in Settings') }}
            </button>
          </div>

          <div
            v-if="errorMsg"
            class="rounded-lg border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
            role="alert"
            data-testid="filename-template-error"
          >
            {{ errorMsg }}
          </div>

          <div
            v-if="showCancelledBanner"
            class="rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-xs text-amber"
            role="status"
            data-testid="filename-template-cancelled-banner"
          >
            <div class="flex items-start gap-2 font-semibold">
              <TriangleAlert :size="15" class="mt-0.5 flex-none" aria-hidden="true" />
              <span>{{ t('webui.filename.cancelledNotice', {}, 'Rename/move task cancelled — partial results are shown below') }}</span>
            </div>
            <p v-if="applySummaryMessage" class="mb-0 mt-1 text-amber/90">{{ applySummaryMessage }}</p>
          </div>

          <div
            v-else-if="applyResult"
            class="rounded-xl border border-amber/35 bg-amber/10 px-4 py-3 text-xs text-amber"
            data-testid="filename-template-apply-warning"
          >
            <div class="flex items-start gap-2 font-semibold">
              <TriangleAlert :size="15" class="mt-0.5 flex-none" aria-hidden="true" />
              <span>
                {{
                  t(
                    'webui.folderOps.filenameTemplate.partialTitle',
                    { count: partialFailureCount },
                    'Partial rename: {count} file(s) failed. Review reasons and retry or close.',
                  )
                }}
              </span>
            </div>
            <p v-if="applySummaryMessage" class="mt-1 text-amber/90">{{ applySummaryMessage }}</p>
          </div>

          <section v-if="preview || applyResult" class="space-y-3.5" data-testid="filename-template-preview-section">
            <div class="grid grid-cols-4 gap-2" data-testid="filename-template-summary">
              <div class="rounded-xl border border-line bg-surface px-3 py-2.5">
                <div class="font-mono text-lg font-semibold text-accent" data-testid="filename-template-stat-success">
                  {{ summaryCounts.success }}
                </div>
                <div class="mt-0.5 text-[11.5px] text-muted">
                  {{ applyResult ? t('webui.folderOps.filenameTemplate.statRenamed', {}, 'Renamed') : t('webui.folderOps.filenameTemplate.statWillRename', {}, 'Will rename') }}
                </div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-3 py-2.5">
                <div class="font-mono text-lg font-semibold text-ink" data-testid="filename-template-stat-skipped">
                  {{ summaryCounts.skipped }}
                </div>
                <div class="mt-0.5 text-[11.5px] text-muted">
                  {{ t('webui.folderOps.filenameTemplate.statSkipped', {}, 'Skipped') }}
                </div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-3 py-2.5">
                <div
                  class="font-mono text-lg font-semibold"
                  :class="applyResult ? 'text-danger' : summaryCounts.failures > 0 ? 'text-amber' : 'text-muted'"
                  data-testid="filename-template-stat-failures"
                >
                  {{ summaryCounts.failures }}
                </div>
                <div class="mt-0.5 text-[11.5px] text-muted">
                  {{ t('webui.folderOps.filenameTemplate.statFailed', {}, 'Failed / Conflict') }}
                </div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-3 py-2.5">
                <div class="font-mono text-lg font-semibold text-muted" data-testid="filename-template-stat-total">
                  {{ summaryCounts.total }}
                </div>
                <div class="mt-0.5 text-[11.5px] text-muted">
                  {{ t('webui.folderOps.filenameTemplate.statTotal', {}, 'Total') }}
                </div>
              </div>
            </div>

            <p v-if="runningMode === 'preview'" class="text-xs text-muted">
              {{ t('webui.folderOps.filenameTemplate.refreshing', {}, 'Refreshing rename preview…') }}
            </p>

            <p
              v-if="plannedMoves.length === 0 && issues.length === 0"
              class="rounded-xl border border-line px-3 py-5 text-center text-xs text-muted"
              data-testid="filename-template-empty"
            >
              {{ emptyResultText }}
            </p>

            <ul
              v-else
              class="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface"
              data-testid="filename-template-list"
            >
              <li
                v-for="(m, idx) in plannedMoves.slice(0, 300)"
                :key="'move-' + idx"
                class="space-y-1 px-3.5 py-2.5"
                data-testid="filename-template-row"
              >
                <div v-if="m.model" class="text-xs font-medium text-ink">{{ m.model }}</div>
                <div v-if="m.from || m.to" class="space-y-0.5 break-words font-mono text-xs leading-relaxed text-muted">
                  <div data-testid="filename-template-from">{{ m.from || m.model }}</div>
                  <div v-if="m.to" class="text-ink-soft">
                    <span class="mr-1 text-muted" aria-hidden="true">→</span>{{ m.to }}
                  </div>
                </div>
                <div v-else class="break-words font-mono text-xs text-ink-soft">{{ m.model || '—' }}</div>
              </li>

              <li
                v-for="issue in issues.slice(0, 300)"
                :key="'issue-' + issue.key"
                class="space-y-1 border-l-2 border-l-amber bg-amber/10 px-3.5 py-2.5"
                data-testid="filename-template-issue-row"
              >
                <div class="break-words text-xs font-medium text-ink">{{ issue.model }}</div>
                <p class="break-words text-xs text-amber">{{ issue.message }}</p>
              </li>
            </ul>

            <p v-if="showTruncatedNote" class="text-xs text-muted" data-testid="filename-template-truncated">
              {{
                t(
                  'webui.folderOps.filenameTemplate.truncatedNote',
                  { count: summaryCounts.total || plannedMoves.length + issues.length },
                  'Detailed per-file results are capped; counts above reflect all {count} files in scope.',
                )
              }}
            </p>
          </section>

          <div
            v-else-if="runningMode === 'preview'"
            class="space-y-2 py-6"
            data-testid="filename-template-loading"
          >
            <div class="h-4 w-1/3 animate-pulse rounded bg-surface-2" />
            <div class="h-12 animate-pulse rounded bg-surface-2" />
          </div>

          <div v-if="runningMode === 'apply'" class="space-y-1.5">
            <p class="text-xs text-muted" data-testid="filename-template-progress-label">
              {{ cancelRequested ? t('webui.filename.canceling', {}, 'Canceling…') : t('webui.folderOps.filenameTemplate.applying', {}, 'Renaming files on disk…') }}
            </p>
            <div class="h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div
                class="h-full bg-accent transition-all"
                :style="{ width: `${applyProgress ?? 20}%` }"
              />
            </div>
          </div>
        </div>

        <div class="flex flex-none flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3.5">
          <p class="text-xs text-muted" data-testid="filename-template-footer-note">
            {{ t('webui.folderOps.filenameTemplate.metaNote', {}, 'Files keep metadata in place') }} · {{ scopeText }}
          </p>

          <div class="flex items-center gap-2">
            <button
              ref="cancelButtonRef"
              type="button"
              class="h-9 rounded-lg border border-line-strong px-3.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
              data-testid="filename-template-cancel"
              @click="requestCancelOrClose"
            >
              {{ running && cancelRequested ? t('webui.filename.canceling', {}, 'Canceling…') : t('common.actions.cancel', {}, 'Cancel') }}
            </button>

            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3.5 text-xs font-medium text-ink transition-colors hover:bg-hover disabled:opacity-45"
              :disabled="running"
              data-testid="filename-template-refresh"
              @click="runPreview"
            >
              <LoaderCircle v-if="runningMode === 'preview'" :size="13" class="animate-spin" aria-hidden="true" />
              {{ t('webui.folderOps.autoOrganize.refreshPreview', {}, 'Refresh preview') }}
            </button>

            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-45"
              :disabled="applyDisabled"
              data-testid="filename-template-apply"
              @click="runApply"
            >
              <LoaderCircle v-if="runningMode === 'apply'" :size="13" class="animate-spin" aria-hidden="true" />
              {{
                runningMode === 'apply'
                  ? t('webui.folderOps.filenameTemplate.applyingShort', {}, 'Renaming…')
                  : t('webui.folderOps.filenameTemplate.renameAction', { count: renameCount }, 'Rename {count} files')
              }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
