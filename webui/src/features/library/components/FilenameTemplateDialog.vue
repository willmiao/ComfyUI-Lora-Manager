<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { LoaderCircle, RefreshCw, TriangleAlert, X } from '@lucide/vue'
import { useQueryClient } from '@tanstack/vue-query'
import { type FilenameTemplateRunDto } from '@/api/lora'
import { createModelApi } from '@/api/modelApi'
import { modelListRootKey } from '@/api/queryKeys'
import { getModelLibraryProfile } from '../modelLibraryProfile'
import { t } from '@/i18n'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { runtime } from '@/runtime/adapter'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'

interface RenameIssue {
  key: string
  model: string
  message: string
}

type TemplateTab = 'moves' | 'skipped' | 'issues'

function tFt(key: string, params: Record<string, unknown> = {}, fallback?: string): string {
  return fallback === undefined ? t(`webui.folderOps.filenameTemplate.${key}`, params) : t(`webui.folderOps.filenameTemplate.${key}`, params, fallback)
}

const props = withDefaults(
  defineProps<{
    open: boolean
    filePaths?: string[]
    folderPaths?: string[]
    apiPrefix?: string
  }>(),
  { filePaths: () => [], folderPaths: () => [], apiPrefix: 'loras' },
)

const emit = defineEmits<{
  close: []
  applied: []
  'open-settings': []
}>()

const queryClient = useQueryClient()
const modelApi = createModelApi(props.apiPrefix)
const listRoot = modelListRootKey(props.apiPrefix)
const uiStore = useUiStore()
const toast = useToastStore()
const instance = getCurrentInstance()

const dialogRef = ref<HTMLElement | null>(null)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)
const preview = ref<FilenameTemplateRunDto | null>(null)
const applyResult = ref<FilenameTemplateRunDto | null>(null)
const activeTab = ref<TemplateTab>('moves')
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
  const modelType = getModelLibraryProfile(props.apiPrefix).modelType
  const value = map[modelType] ?? map[props.apiPrefix] ?? map.lora
  return typeof value === 'string' ? value : ''
})

const scopeText = computed(() => {
  if (props.filePaths.length > 0) {
    return t('webui.folderOps.filenameTemplate.scopeFiles', { count: props.filePaths.length })
  }
  if (props.folderPaths.length > 0) {
    return t('webui.folderOps.filenameTemplate.scopeFolders', { count: props.folderPaths.length })
  }
  const total = preview.value?.summary?.total
  if (typeof total === 'number') {
    return t('webui.folderOps.filenameTemplate.scopeAllCount', { count: total })
  }
  return t('webui.library.autoOrganize.scopeAll', {})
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
  if (isSkippedEntry(entry)) return false
  if (entry.success === false) return true
  const status = readStr(entry, 'status')
  return status === 'error' || status === 'failed' || status === 'failure'
}

function isSkippedEntry(entry: Record<string, unknown>): boolean {
  return readStr(entry, 'status') === 'skipped' || entry.skipped === true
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
    .filter((entry) => !isFailureEntry(entry) && !isSkippedEntry(entry))
    .map((entry) => ({
      model: readStr(entry, 'model') || readStr(entry, 'file_path') || readStr(entry, 'from'),
      from: readStr(entry, 'from') || readStr(entry, 'file_path'),
      to: readStr(entry, 'to'),
    }))
})

const skippedRows = computed(() =>
  collectResultEntries(activeResult.value)
    .filter(isSkippedEntry)
    .map((entry, idx) => ({
      key: `${readStr(entry, 'file_path') || idx}-${readStr(entry, 'model')}`,
      model:
        readStr(entry, 'model') ||
        readStr(entry, 'file_path') ||
        tFt('unknownFile', {}),
      from: readStr(entry, 'from') || readStr(entry, 'file_path') || readStr(entry, 'path'),
      message: readStr(entry, 'message') || readStr(entry, 'reason'),
    })),
)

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
          t('webui.folderOps.filenameTemplate.unknownFile', {}),
        message:
          readStr(entry, 'message') ||
          readStr(entry, 'error') ||
          readStr(entry, 'reason') ||
          t('webui.folderOps.filenameTemplate.unknownIssue', {}),
      }
    })
}

const issues = computed(() => extractIssues(activeResult.value))
const partialFailureCount = computed(() => applyResult.value?.summary?.failures ?? issues.value.length)
const issuesTabCount = computed(() =>
  applyResult.value ? Math.max(summaryCounts.value.failures, issues.value.length) : issues.value.length,
)
const skippedTabCount = computed(() => Math.max(summaryCounts.value.skipped, skippedRows.value.length))

/** Split localized "Issues ({count})" so only the numeric count is tinted amber. */
const issuesTabParts = computed(() => {
  const countStr = String(issuesTabCount.value)
  const label = t('modals.autoOrganizePreview.issuesTab', { count: issuesTabCount.value })
  const idx = label.indexOf(countStr)
  if (idx < 0) return { before: label, count: '', after: '' }
  return { before: label.slice(0, idx), count: countStr, after: label.slice(idx + countStr.length) }
})

const isCancelledApply = computed(() => applyResult.value?.status === 'cancelled')
const showCancelledBanner = computed(() => cancelledNotice.value || isCancelledApply.value)
const activeTabEmpty = computed(() => {
  if (activeTab.value === 'moves') return plannedMoves.value.length === 0
  if (activeTab.value === 'skipped') return skippedRows.value.length === 0
  return issues.value.length === 0
})
const emptyTabText = computed(() => {
  if (activeTab.value === 'skipped') {
    return summaryCounts.value.skipped > 0
      ? tFt('skippedSummary', { count: summaryCounts.value.skipped })
      : tFt('emptySkipped', {})
  }
  if (activeTab.value === 'issues') {
    return t('modals.autoOrganizePreview.emptyIssues', {})
  }
  return t('webui.folderOps.filenameTemplate.emptyPlan', {})
})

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
  void modelApi.cancelTask().catch(() => {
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
    const res = await modelApi.runFilenameTemplate(requestPayload(true))
    if (seq !== requestSeq || !props.open) return
    if (res.status === 'cancelled') {
      preview.value = res
      cancelledNotice.value = true
      activeTab.value = issues.value.length > 0 ? 'issues' : 'moves'
      toast.warning(t('webui.filename.cancelledNotice', {}))
      return
    }
    if (res.success === false && !res.summary && !res.planned_moves?.length) {
      preview.value = null
      errorMsg.value = res.error || res.message || t('webui.folderOps.filenameTemplate.previewError', {})
      return
    }
    preview.value = res
    activeTab.value = 'moves'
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

    const res = await modelApi.runFilenameTemplate(requestPayload(false))

    if (res.status === 'cancelled') {
      applyResult.value = res
      cancelledNotice.value = true
      applySummaryMessage.value = res.message || ''
      activeTab.value = issues.value.length > 0 ? 'issues' : 'moves'
      toast.warning(t('webui.filename.cancelledNotice', {}))
      await queryClient.invalidateQueries({ queryKey: [listRoot] })
      return
    }

    const failures = res.summary?.failures ?? 0
    const hardFailure = res.success === false && !res.summary
    const partialFailure = !hardFailure && (failures > 0 || res.success === false)

    if (hardFailure) {
      const msg = res.error || res.message || t('webui.folderOps.filenameTemplate.applyError', {})
      errorMsg.value = msg
      toast.error(msg)
      return
    }

    await queryClient.invalidateQueries({ queryKey: [listRoot] })

    if (partialFailure) {
      applyResult.value = res
      applySummaryMessage.value =
        res.message ||
        t('webui.folderOps.filenameTemplate.partialSummary', { count: failures })
      activeTab.value = issues.value.length > 0 ? 'issues' : 'moves'
      return
    }

    toast.success(
      t('webui.folderOps.filenameTemplate.appliedToast', { count: res.summary?.success ?? renameCount.value }),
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
    uiStore.openSettings('general')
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
                {{ t('webui.folderOps.filenameTemplate.title', {}) }}
              </h2>
            </div>
            <p class="text-xs text-muted" data-testid="filename-template-scope">{{ scopeText }}</p>
          </div>
          <button
            type="button"
            class="grid size-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            :aria-label="t('common.actions.close', {})"
            :disabled="running"
            data-testid="filename-template-close"
            @click="closeDialog"
          >
            <X :size="16" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5">
            <div class="min-w-0 space-y-0.5">
              <div class="text-xs font-medium text-ink-soft">
                {{ t('webui.folderOps.filenameTemplate.patternLabel', {}) }}
              </div>
              <div v-if="currentTemplate" class="break-words font-mono text-xs text-ink" data-testid="filename-template-pattern">
                {{ currentTemplate }}
              </div>
              <p v-else class="text-xs text-muted" data-testid="filename-template-pattern-empty">
                {{ t('webui.folderOps.filenameTemplate.emptyPatternHint', {}) }}
              </p>
            </div>
            <button
              type="button"
              class="h-8 flex-none rounded-lg border border-line-strong px-3 text-xs font-medium text-accent transition-colors hover:bg-hover"
              :disabled="running"
              data-testid="filename-template-open-settings"
              @click="openSettings"
            >
              {{ t('webui.folderOps.filenameTemplate.changeInSettings', {}) }}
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
              <TriangleAlert :size="14" :stroke-width="1.8" class="mt-0.5 flex-none" aria-hidden="true" />
              <span>{{ t('webui.filename.cancelledNotice', {}) }}</span>
            </div>
            <p v-if="applySummaryMessage" class="mb-0 mt-1 text-amber/90">{{ applySummaryMessage }}</p>
          </div>

          <div
            v-else-if="applyResult"
            class="flex items-center gap-2 overflow-hidden rounded-lg border border-amber/35 bg-amber/10 px-3.5 py-2 text-xs text-amber"
            :title="applySummaryMessage || undefined"
            data-testid="filename-template-apply-warning"
          >
            <TriangleAlert :size="14" :stroke-width="1.8" class="flex-none" aria-hidden="true" />
            <p class="m-0 min-w-0 flex-1 truncate font-medium">
              {{ tFt('partialShort', { count: partialFailureCount }) }}
            </p>
          </div>

          <section v-if="preview || applyResult" class="space-y-3.5" data-testid="filename-template-preview-section">
            <p v-if="runningMode === 'preview'" class="text-xs text-muted">
              {{ t('webui.folderOps.filenameTemplate.refreshing', {}) }}
            </p>

            <!-- Tabs + refresh toolbar -->
            <div class="flex flex-wrap items-center justify-between gap-2.5">
              <div class="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface-2 p-1" role="tablist" :aria-label="t('modals.autoOrganizePreview.detailsLabel', {})">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="activeTab === 'moves'"
                  class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                  :class="activeTab === 'moves' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                  data-testid="filename-template-tab-moves"
                  @click="activeTab = 'moves'"
                >
                  {{ t('modals.autoOrganizePreview.movesTab', { count: plannedMoves.length }) }}
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="activeTab === 'skipped'"
                  class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                  :class="activeTab === 'skipped' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                  data-testid="filename-template-tab-skipped"
                  @click="activeTab = 'skipped'"
                >
                  {{ t('modals.autoOrganizePreview.skippedTab', { count: skippedTabCount }) }}
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="activeTab === 'issues'"
                  class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                  :class="activeTab === 'issues' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                  data-testid="filename-template-tab-issues"
                  @click="activeTab = 'issues'"
                >
                  {{ issuesTabParts.before }}<span :class="issuesTabCount > 0 ? 'text-amber' : ''">{{ issuesTabParts.count }}</span>{{ issuesTabParts.after }}
                </button>
              </div>

              <button
                type="button"
                class="grid size-8 flex-none place-items-center rounded-lg border border-line bg-surface-2 text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
                :disabled="running"
                :aria-label="t('modals.autoOrganizePreview.refresh', {})"
                :title="t('modals.autoOrganizePreview.refresh', {})"
                data-testid="filename-template-refresh"
                @click="runPreview"
              >
                <RefreshCw :size="14" :stroke-width="1.8" :class="runningMode === 'preview' ? 'animate-spin' : ''" aria-hidden="true" />
              </button>
            </div>

            <p
              v-if="activeTabEmpty"
              class="rounded-xl border border-line px-3 py-5 text-center text-xs text-muted"
              data-testid="filename-template-empty"
            >
              {{ emptyTabText }}
            </p>

            <!-- 3-column before/after comparison table -->
            <div v-else-if="activeTab === 'moves'" class="overflow-hidden rounded-xl border border-line bg-surface" data-testid="filename-template-list">
              <div class="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 border-b border-line bg-surface-2/60 px-3.5 py-2 text-xs font-medium text-muted">
                <span>{{ t('modals.model.metadata.fileName', {}) }}</span>
                <span>{{ t('modals.autoOrganizePreview.from', {}) }}</span>
                <span>{{ t('modals.autoOrganizePreview.to', {}) }}</span>
              </div>
              <ul class="m-0 divide-y divide-line p-0">
                <li
                  v-for="(m, idx) in plannedMoves.slice(0, 300)"
                  :key="'move-' + idx"
                  class="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] items-start gap-3 px-3.5 py-2.5"
                  data-testid="filename-template-row"
                >
                  <div class="min-w-0 break-words text-xs font-medium text-ink">{{ m.model || m.from || '—' }}</div>
                  <div class="min-w-0 break-words font-mono text-xs leading-relaxed text-subtle" :title="m.from || undefined" data-testid="filename-template-from">{{ m.from || '—' }}</div>
                  <div class="min-w-0 break-words font-mono text-xs leading-relaxed text-ink-soft" :title="m.to || undefined">{{ m.to || '—' }}</div>
                </li>
              </ul>
            </div>

            <!-- Skipped list -->
            <ul v-else-if="activeTab === 'skipped'" class="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface" data-testid="filename-template-skipped-list">
              <li
                v-for="row in skippedRows.slice(0, 300)"
                :key="'skip-' + row.key"
                class="space-y-1 px-3.5 py-2.5"
                data-testid="filename-template-skipped-row"
              >
                <div class="break-words text-xs font-medium text-ink">{{ row.model }}</div>
                <div v-if="row.from" class="break-words font-mono lm-t-micro text-muted">{{ row.from }}</div>
                <p v-if="row.message" class="m-0 break-words text-xs text-muted">{{ row.message }}</p>
              </li>
            </ul>

            <!-- Issues list (never mixed into move rows) -->
            <ul v-else class="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface" data-testid="filename-template-issues-list">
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
                tFt(
                  'truncatedNote',
                  { count: summaryCounts.total || plannedMoves.length + issues.length },
                  'Detailed per-file results are capped ({count} files in scope).',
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
              {{ cancelRequested ? t('common.status.cancelling', {}) : t('webui.folderOps.filenameTemplate.applying', {}) }}
            </p>
            <div class="h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div
                class="h-full bg-accent transition-[width] duration-200"
                :style="{ width: `${applyProgress ?? 20}%` }"
              />
            </div>
          </div>
        </div>

        <div class="flex flex-none items-center justify-end gap-2 border-t border-line px-5 py-3.5">
          <button
            ref="cancelButtonRef"
            type="button"
            class="h-9 rounded-lg border border-line-strong px-3.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            data-testid="filename-template-cancel"
            @click="requestCancelOrClose"
          >
            {{ running && cancelRequested ? t('common.status.cancelling', {}) : t('common.actions.cancel', {}) }}
          </button>

          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-45"
            :disabled="applyDisabled"
            data-testid="filename-template-apply"
            @click="runApply"
          >
            <LoaderCircle v-if="runningMode === 'apply'" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
            {{
              runningMode === 'apply'
                ? t('webui.folderOps.filenameTemplate.applyingShort', {})
                : t('webui.folderOps.filenameTemplate.renameCount', { count: renameCount })
            }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
