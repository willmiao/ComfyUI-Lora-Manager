<script lang="ts">
import type { AutoOrganizeResultDto } from '@/api/lora'

export interface AutoOrganizeSummaryCounts {
  total: number
  moved: number
  skipped: number
  failures: number
}

/** Canonical counters live in `summary.*`; fall back to legacy top-level keys for mocks. */
export function summaryCounts(p: AutoOrganizeResultDto | null | undefined): AutoOrganizeSummaryCounts {
  if (!p) return { total: 0, moved: 0, skipped: 0, failures: 0 }
  const planned = Array.isArray(p.planned_moves) ? p.planned_moves.length : 0
  return {
    total: p.summary?.total ?? p.total ?? 0,
    moved: p.summary?.success ?? p.success_count ?? planned,
    skipped: p.summary?.skipped ?? p.skipped_count ?? 0,
    failures: p.summary?.failures ?? p.failure_count ?? 0,
  }
}
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CheckCircle2, FolderOpen, Info, LoaderCircle, Search, TriangleAlert, X } from '@lucide/vue'
import { useQueryClient } from '@tanstack/vue-query'
import { autoOrganizeLoras } from '@/api/lora'
import { buildMoveViewRows, dirOf, filenameTokens, type MoveViewRow } from '../autoOrganizePreview'
import { t } from '@/i18n'
import { copyText } from '@/lib/clipboard'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { runtime } from '@/runtime/adapter'
import { useUiStore } from '@/stores/ui'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'

type ResultEntry = Record<string, unknown>
type PreviewTab = 'moves' | 'skipped' | 'issues'

interface RowItem {
  key: string
  model: string
  from: string
  to: string
  reason: string
  reasonLabel: string
  message: string
}

const REASON_FALLBACKS: Record<string, string> = {
  already_organized: 'Already organized',
  no_file_path: 'No file path',
  outside_roots: 'Outside library roots',
  missing_metadata: 'Missing metadata',
  path_too_long: 'Target path too long',
  category_root_changed: 'Cross-category move',
  target_exists: 'Target already exists',
  planned_collision: 'Planned move collision',
  move_failed: 'Move failed',
  error: 'Error',
}

function tAo(key: string, params: Record<string, unknown>, fallback: string): string {
  return t(`modals.autoOrganizePreview.${key}`, params, fallback)
}

function reasonLabel(reason: unknown): string {
  const r = typeof reason === 'string' ? reason : ''
  const normalized = r in REASON_FALLBACKS ? r : 'error'
  return tAo(`reasons.${normalized}`, {}, REASON_FALLBACKS[normalized] || 'Error')
}

function isSkippedResult(result: ResultEntry): boolean {
  return result.status === 'skipped' || (
    !result.status && ['already_organized', 'missing_metadata', 'path_too_long'].includes(String(result.reason || ''))
  )
}

function readStr(entry: ResultEntry, key: string): string {
  const value = entry[key]
  return typeof value === 'string' ? value : ''
}

function toRow(entry: ResultEntry, idx: number): RowItem {
  const reason = readStr(entry, 'reason')
  const message = readStr(entry, 'message') || readStr(entry, 'error')
  const from = readStr(entry, 'from') || readStr(entry, 'file_path') || readStr(entry, 'path')
  const to = readStr(entry, 'to')
  const model = readStr(entry, 'model') || readStr(entry, 'model_name') || readStr(entry, 'file_name') || from || `Item ${idx + 1}`
  return {
    key: `${idx}-${model}`,
    model,
    from,
    to,
    reason,
    reasonLabel: reasonLabel(reason),
    message: message || (reason && reason !== 'already_organized' ? '' : message),
  }
}

const props = withDefaults(
  defineProps<{
    open: boolean
    filePaths?: string[]
  }>(),
  {
    filePaths: () => [],
  },
)

const emit = defineEmits<{
  close: []
  applied: [summary: AutoOrganizeResultDto]
}>()

const ui = useUiStore()
const queryClient = useQueryClient()
const taskStore = useTaskStore()
const toast = useToastStore()

const dialogRef = ref<HTMLElement | null>(null)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)
const searchQuery = ref('')
const filterTab = ref<PreviewTab>('moves')
const preview = ref<AutoOrganizeResultDto | null>(null)
const applyResult = ref<AutoOrganizeResultDto | null>(null)
const running = ref(false)
const runningMode = ref<'' | 'preview' | 'apply'>('')
const errorMsg = ref('')
const applySummaryMessage = ref('')

let previewSeq = 0
let returnFocus: HTMLElement | null = null
let returnFocusVisible = false

/** Global Auto-organize exclusion patterns configured in Settings → Organization (classic source of truth). */
const globalExclusions = computed<string[]>(() => {
  const raw = ui.settings?.auto_organize_exclusions
  if (!Array.isArray(raw)) return []
  return raw.map((item) => String(item || '').trim()).filter(Boolean)
})

const moves = computed(() => preview.value?.planned_moves ?? [])
const counts = computed(() => summaryCounts(applyResult.value || preview.value))
const applyCount = computed(() => counts.value.moved)

/** Results rows: after a partial apply prefer the apply response's results. */
const resultEntries = computed<ResultEntry[]>(() => {
  const src = applyResult.value || preview.value
  const rawList = Array.isArray(src?.results) ? src.results : []
  const sample = (src as Record<string, unknown> | null)?.sample_results
  if (rawList.length) return rawList as ResultEntry[]
  return Array.isArray(sample) ? (sample as ResultEntry[]) : []
})

const skippedRows = computed(() =>
  resultEntries.value.filter(isSkippedResult).map((e, i) => toRow(e, i)),
)
const issueRows = computed(() =>
  resultEntries.value.filter((e) => !isSkippedResult(e)).map((e, i) => toRow(e, i)),
)
const applyFailureCountValue = computed(() => {
  if (!applyResult.value) return 0
  const c = summaryCounts(applyResult.value).failures
  return c > 0 ? c : Math.max(issueRows.value.length, 1)
})
const firstIssueRow = computed(() => issueRows.value[0] || null)


const scopeLabel = computed(() =>
  props.filePaths.length === 0
    ? tAo('scopeAll', {}, 'All models')
    : tAo('scopeSelected', {}, 'Selected models'),
)
const scopeText = computed(() =>
  tAo('scope', { scope: scopeLabel.value, count: counts.value.total }, `Scope: ${scopeLabel.value} · ${counts.value.total} models`),
)

const isAllAlreadyOrganized = computed(() => {
  if (!preview.value) return false
  if (counts.value.moved !== 0 || counts.value.failures !== 0) return false
  if (counts.value.total === 0) return false
  return skippedRows.value.every((r) => r.reason === 'already_organized')
})

const noticeKind = computed<'neutral' | 'info' | 'warning' | 'success'>(() => {
  if (!preview.value) return 'info'
  if (counts.value.total === 0) return 'neutral'
  if (isAllAlreadyOrganized.value) return 'success'
  if (counts.value.failures > 0) return 'warning'
  return 'info'
})

const noticeText = computed(() => {
  if (!preview.value) return ''
  if (counts.value.total === 0) return tAo('emptyPreview', {}, 'No models are available for this preview.')
  if (isAllAlreadyOrganized.value) return tAo('alreadyOrganized', {}, 'All models are already in the correct location.')
  return tAo('previewNotice', {}, 'Preview only. No files have been moved and no directories have been cleaned.')
})

function matchesSearch(fields: string[]): boolean {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return true
  return fields.some((field) => field.toLowerCase().includes(q))
}

const moveTable = computed(() => buildMoveViewRows(moves.value))
const baseDirLabel = computed(() => moveTable.value.baseDir || '/')
const rawTemplateLabel = computed(() => {
  const summary = preview.value?.summary as Record<string, unknown> | undefined
  const tpl = typeof summary?.path_template === 'string' ? summary.path_template : ''
  return tpl || tAo('flatStructureRule', {}, 'Flat structure (library root)')
})

const visibleMoveRows = computed<MoveViewRow[]>(() =>
  moveTable.value.rows.filter((r) =>
    matchesSearch([r.fileName, r.modelSubtitle, r.currentDir, r.targetDir, r.fullFrom, r.fullTo]),
  ),
)
const visibleSkipped = computed(() =>
  skippedRows.value.filter((r) => matchesSearch([r.model, r.from, r.reasonLabel, r.message])),
)
const visibleIssues = computed(() =>
  issueRows.value.filter((r) => matchesSearch([r.model, r.from, r.to, r.reasonLabel, r.message])),
)

const applyDisabled = computed(
  () => (applyResult.value ? running.value : running.value || !preview.value || applyCount.value <= 0),
)

const applyButtonLabel = computed(() => {
  if (applyResult.value) return t('common.actions.close', {}, 'Close')
  if (runningMode.value === 'apply') {
    return tAo('apply', { count: applyCount.value }, 'Organize ({count})')
  }
  if (runningMode.value === 'preview' && !preview.value) {
    return tAo('loadingTitle', {}, 'Calculating preview...')
  }
  if (preview.value && applyCount.value <= 0) {
    return tAo('noMoves', {}, 'No Moves to Apply')
  }
  return tAo('apply', { count: applyCount.value }, 'Organize ({count})')
})

/** Tooltip on disabled primary button explaining exactly why it cannot be clicked. */
const applyDisabledReason = computed(() => {
  if (runningMode.value === 'apply') return t('webui.library.autoOrganize.taskMoving', {}, 'Moving files on disk…')
  if (running.value) return tAo('loadingMessage', {}, 'No files are being changed.')
  if (errorMsg.value && !preview.value) return errorMsg.value
  if (!preview.value) return tAo('previewNotice', {}, 'Preview only. No files have been moved and no directories have been cleaned.')
  if (applyCount.value <= 0) return isAllAlreadyOrganized.value ? noticeText.value : tAo('emptyMoves', {}, 'No models need to be moved.')
  return ''
})

function requestPayload(dryRun: boolean) {
  return {
    dryRun,
    filePaths: props.filePaths.length ? [...props.filePaths] : undefined,
    // Omit when empty so the backend falls back to its configured global exclusions.
    exclusionPatterns: globalExclusions.value.length ? [...globalExclusions.value] : undefined,
  }
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      preview.value = null
      applyResult.value = null
      errorMsg.value = ''
      applySummaryMessage.value = ''
      searchQuery.value = ''
      filterTab.value = 'moves'
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      if (!wasOpen) void nextTick(focusInitialTarget)
      void runPreview()
    } else if (wasOpen) {
      previewSeq += 1
      restoreFocus()
    }
  },
  { immediate: true },
)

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

function onKeydown(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Escape') return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (running.value) return
  closeDialog()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  focusInitialTarget()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  previewSeq += 1
  restoreFocus()
})

async function runPreview(): Promise<void> {
  if (running.value || !props.open) return
  const seq = ++previewSeq
  running.value = true
  runningMode.value = 'preview'
  errorMsg.value = ''
  applyResult.value = null
  applySummaryMessage.value = ''
  try {
    const res = await autoOrganizeLoras(requestPayload(true))
    if (seq !== previewSeq || !props.open) return
    preview.value = res
    filterTab.value = 'moves'
  } catch (error) {
    if (seq !== previewSeq) return
    preview.value = null
    errorMsg.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (seq === previewSeq) {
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

function buildReport(): string {
  const c = counts.value
  const lines = [
    '=== Auto-Organize Preview Report ===',
    `Scope: ${scopeLabel.value}`,
    `Total: ${c.total} · Will move: ${c.moved} · Skipped: ${c.skipped} · Issues: ${c.failures}`,
    '',
  ]
  for (const m of moves.value) lines.push(`MOVE  ${m.from} -> ${m.to}`)
  for (const r of skippedRows.value) lines.push(`SKIP  ${r.model} (${r.reasonLabel})`)
  for (const r of issueRows.value) lines.push(`ISSUE ${r.model}: ${r.message || r.reasonLabel}`)
  return lines.join('\n')
}

async function onCopyReport(): Promise<void> {
  if (!preview.value) return
  try {
    await copyText(buildReport())
    toast.success(t('toast.api.copiedToClipboard', {}, 'Copied to clipboard'))
  } catch (error) {
    toast.error((error as Error)?.message || String(error))
  }
}

async function runApply(): Promise<void> {
  if (applyDisabled.value) return
  running.value = true
  runningMode.value = 'apply'
  applyResult.value = null
  errorMsg.value = ''
  applySummaryMessage.value = ''

  const taskId = 'auto-organize-apply'
  taskStore.upsert({
    id: taskId,
    kind: 'bulk',
    title: t('webui.library.autoOrganize.taskTitle', {}, 'Auto-organize library'),
    status: 'running',
    progress: 0,
    detail: t('webui.library.autoOrganize.taskMoving', {}, 'Moving files on disk…'),
    createdAt: Date.now(),
  })

  let socket: { close: () => void } = { close: () => {} }
  try {
    try {
      socket = openDownloadProgressSocket(runtime.wsUrl('/ws/fetch-progress'), (msg: Record<string, unknown>) => {
        const frame = msg as {
          type?: unknown
          progress?: unknown
          processed?: unknown
          total?: unknown
          current_model?: unknown
          model_name?: unknown
          file_name?: unknown
        }
        if (!frame || frame.type !== 'auto_organize_progress') return
        const patchValue: { progress?: number; detail?: string; currentLabel?: string } = {}
        const rawProgress = Number(frame.progress)
        if (Number.isFinite(rawProgress)) {
          patchValue.progress = Math.min(100, Math.max(0, rawProgress))
        } else {
          const processed = Number(frame.processed)
          const total = Number(frame.total)
          if (Number.isFinite(processed) && Number.isFinite(total) && total > 0) {
            patchValue.progress = Math.min(100, Math.max(0, Math.round((processed / total) * 100)))
          }
        }
        const label = [frame.current_model, frame.model_name, frame.file_name].find(
          (item): item is string => typeof item === 'string' && item.length > 0,
        )
        if (label) {
          patchValue.currentLabel = label
          patchValue.detail = label
        }
        taskStore.patch(taskId, patchValue)
      })
    } catch {
      socket = { close: () => {} }
    }

    const res = await autoOrganizeLoras(requestPayload(false))
    const failed = res.summary?.failures ?? res.failure_count ?? (res.success === false ? 1 : 0)
    const partiallyFailed = failed > 0 || res.success === false
    taskStore.patch(taskId, {
      status: partiallyFailed ? 'error' : 'completed',
      progress: 100,
      detail:
        res.message ||
        (partiallyFailed
          ? t('webui.library.autoOrganize.applyFailed', { count: failed }, '{count} moves failed')
          : t('webui.library.autoOrganize.taskDone', {}, 'Done')),
    })
    await queryClient.invalidateQueries({ queryKey: ['loras'] })

    if (!partiallyFailed) {
      emit('applied', res)
      toast.success(res.message || t('loras.bulkOperations.autoOrganizeProgress.complete', {}, 'Auto-organize complete'))
      emit('close')
    } else {
      // Partial failure: keep dialog open, jump to Issues tab and show persistent reasons.
      applyResult.value = res
      filterTab.value = 'issues'
      searchQuery.value = ''
      applySummaryMessage.value = res.message || ''
      toast.error(t('webui.library.autoOrganize.applyFailed', { count: failed || 1 }, '{count} moves failed'))
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    taskStore.patch(taskId, { status: 'error', detail: msg, errorText: msg })
    errorMsg.value = msg
    toast.error(msg)
  } finally {
    socket.close()
    running.value = false
    runningMode.value = ''
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[140] flex items-center justify-center p-4"
      style="background: var(--lm-overlay); backdrop-filter: blur(4px);"
      data-testid="auto-organize-overlay"
      @mousedown.self="closeDialog"
    >
      <div
        ref="dialogRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auto-organize-title"
        tabindex="-1"
        class="flex max-h-[90vh] w-[min(920px,calc(100vw-32px))] flex-col overflow-hidden rounded-[14px] border border-line-strong bg-sheet text-ink shadow-[var(--lm-shadow)] outline-none"
        data-testid="auto-organize-dialog"
      >
        <!-- Header -->
        <header class="flex flex-none items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div class="min-w-0">
            <h2 id="auto-organize-title" class="m-0 lm-t-h2 font-semibold text-ink">
              {{ tAo('title', {}, 'Preview Auto-Organize') }}
            </h2>
            <p v-if="preview" class="mt-1 text-xs text-muted" data-testid="auto-organize-scope">
              {{ scopeText }}<template v-if="noticeKind === 'info' && !applyResult"> · {{ tAo('previewNotice', {}, 'Preview only. No files have been moved and no directories have been cleaned.') }}</template>
            </p>
          </div>
          <button
            type="button"
            class="grid size-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            :disabled="running"
            :aria-label="t('common.actions.close', {}, 'Close')"
            data-testid="auto-organize-close"
            @click="closeDialog"
          >
            <X :size="16" aria-hidden="true" />
          </button>
        </header>

        <!-- Body -->
        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <!-- Apply or general error banner (always unique testid auto-organize-error) -->
          <div
            v-if="errorMsg"
            role="alert"
            class="rounded-xl border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
            data-testid="auto-organize-error"
          >
            <p class="font-semibold">{{ tAo('previewFailed', {}, 'Preview failed') }}</p>
            <p class="mt-0.5 break-words">{{ errorMsg }}</p>
          </div>

          <!-- Partial apply failure persistent review -->
          <div
            v-if="applyResult"
            role="alert"
            class="rounded-xl border border-amber/40 bg-amber/10 px-3.5 py-3 text-xs text-ink"
            data-testid="auto-organize-apply-warning"
          >
            <div class="flex items-start gap-2 font-semibold text-amber">
              <TriangleAlert :size="14" class="mt-0.5 flex-none" aria-hidden="true" />
              <span>{{ tAo('issuesTab', { count: applyFailureCountValue }, `Issues (${applyFailureCountValue})`) }}</span>
            </div>
            <p v-if="firstIssueRow" class="mb-0 mt-1 text-ink-soft">
              <span class="font-medium">{{ firstIssueRow.model }}:</span> {{ firstIssueRow.message || firstIssueRow.reasonLabel }}
            </p>
            <p v-if="applySummaryMessage" class="mb-0 mt-1 text-muted">{{ applySummaryMessage }}</p>
            <p v-if="applyResult.results_truncated" class="mb-0 mt-1 text-muted">
              {{ tAo('resultsTruncatedNote', {}, 'Result list is truncated; showing the first reported rows above.') }}
            </p>
          </div>

          <!-- Loading state -->
          <div
            v-if="runningMode === 'preview' && !preview"
            class="flex flex-col items-center gap-2 rounded-xl border border-line bg-surface px-4 py-10 text-center"
            data-testid="auto-organize-loading"
          >
            <LoaderCircle :size="22" class="animate-spin text-accent" aria-hidden="true" />
            <p class="m-0 text-sm font-medium text-ink">{{ tAo('loadingTitle', {}, 'Calculating preview...') }}</p>
            <p class="m-0 text-xs text-muted">{{ tAo('loadingMessage', {}, 'No files are being changed.') }}</p>
          </div>

          <!-- Preview failed (no preview data): clear retry action -->
          <div
            v-else-if="!preview && errorMsg"
            class="flex flex-col items-center gap-3 rounded-xl border border-line bg-surface px-4 py-10 text-center"
            data-testid="auto-organize-preview-failed"
          >
            <p class="m-0 text-sm font-semibold text-ink">{{ tAo('previewFailed', {}, 'Preview failed') }}</p>
            <p class="m-0 max-w-md break-words text-xs text-muted">{{ errorMsg }}</p>
            <button
              type="button"
              class="h-8 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink hover:bg-hover"
              data-testid="auto-organize-preview-retry"
              @click="runPreview"
            >{{ tAo('retry', {}, 'Retry') }}</button>
          </div>

          <template v-if="preview">
            <!-- Status notice explaining current preview state -->
            <div
              v-if="!applyResult && noticeKind !== 'info'"
              class="flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed"
              :class="{
                'border-line bg-surface text-muted': noticeKind === 'neutral',
                'border-amber/35 bg-amber/10 text-ink': noticeKind === 'warning',
                'border-success/30 bg-success/10 text-success': noticeKind === 'success',
              }"
              data-testid="auto-organize-notice"
            >
              <CheckCircle2 v-if="noticeKind === 'success'" :size="15" class="mt-0.5 flex-none" aria-hidden="true" />
              <TriangleAlert v-else-if="noticeKind === 'warning'" :size="15" class="mt-0.5 flex-none text-amber" aria-hidden="true" />
              <Info v-else :size="15" class="mt-0.5 flex-none" aria-hidden="true" />
              <div class="min-w-0 space-y-1">
                <p class="m-0">{{ noticeText }}</p>
                <p v-if="counts.failures > 0 && counts.moved > 0" class="m-0 text-amber">
                  {{ tAo('issuesWarning', { count: counts.failures }, '{count} model(s) are expected to fail; the remaining models will still be processed.') }}
                </p>
              </div>
            </div>

            <!-- Compact global exclusions note (no extra step inside dialog) -->
          <div
            v-if="globalExclusions.length"
            class="flex items-center gap-2 overflow-hidden rounded-lg border border-line bg-surface-2/60 px-3 py-1.5 text-xs"
            :title="globalExclusions.join(', ') + ' — ' + t('settings.autoOrganizeExclusions.help', {}, 'Skip moving files that match these wildcard patterns. Separate multiple patterns with commas or semicolons.')"
            data-testid="auto-organize-global-exclusions"
          >
            <span class="flex-none font-medium text-muted">{{ t('settings.autoOrganizeExclusions.label', {}, 'Auto-organize exclusions') }}:</span>
            <span class="truncate font-mono text-[11.5px] text-ink-soft">{{ globalExclusions.join(', ') }}</span>
          </div>

            <section class="space-y-3" data-testid="auto-organize-preview-section">
              <!-- Tabs + search -->
              <div class="flex flex-wrap items-center justify-between gap-2.5">
                <div class="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface-2 p-1" role="tablist" :aria-label="tAo('detailsLabel', {}, 'Preview details')">
                  <button
                    v-if="!applyResult"
                    type="button"
                    role="tab"
                    :aria-selected="filterTab === 'moves'"
                    class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                    :class="filterTab === 'moves' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                    data-testid="auto-organize-tab-moves"
                    @click="filterTab = 'moves'"
                  >
                    {{ tAo('movesTab', { count: moves.length }, `Moves (${moves.length})`) }}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    :aria-selected="filterTab === 'skipped'"
                    class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                    :class="filterTab === 'skipped' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                    data-testid="auto-organize-tab-skipped"
                    @click="filterTab = 'skipped'"
                  >
                    {{ tAo('skippedTab', { count: applyResult ? Math.max(counts.skipped, skippedRows.length) : skippedRows.length }, `Skipped (${skippedRows.length})`) }}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    :aria-selected="filterTab === 'issues'"
                    class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                    :class="filterTab === 'issues' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                    data-testid="auto-organize-tab-issues"
                    @click="filterTab = 'issues'"
                  >
                    {{ tAo('issuesTab', { count: applyResult ? Math.max(counts.failures, issueRows.length) : issueRows.length }, `Issues (${issueRows.length})`) }}
                  </button>
                </div>

                <div class="relative min-w-[200px] flex-1 sm:max-w-xs">
                  <Search :size="14" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <input
                    v-model="searchQuery"
                    type="search"
                    class="w-full rounded-lg border border-line bg-surface-2 py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent-border focus:outline-none"
                    :placeholder="tAo('searchPlaceholder', {}, 'Search model or path...')"
                    data-testid="auto-organize-search"
                  >
                </div>
              </div>

              <div v-if="filterTab === 'moves'" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs text-muted">
                <div class="flex min-w-0 flex-wrap items-center gap-1.5" data-testid="auto-organize-rule">
                  <span>{{ tAo('organizingWith', {}, 'Organizing with:') }}</span>
                  <code class="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[11.5px] text-ink">{{ rawTemplateLabel }}</code>
                </div>
                <div class="flex min-w-0 max-w-full items-center gap-1.5 text-[11.5px]" :title="baseDirLabel" data-testid="auto-organize-base-dir">
                  <FolderOpen :size="13" class="flex-none text-muted" aria-hidden="true" />
                  <span class="truncate font-mono">{{ baseDirLabel }}</span>
                </div>
              </div>

              <!-- Empty states -->
              <p
                v-if="(filterTab === 'moves' ? visibleMoveRows.length : filterTab === 'skipped' ? visibleSkipped.length : visibleIssues.length) === 0"
                class="rounded-xl border border-line px-3 py-6 text-center text-xs text-muted"
                data-testid="auto-organize-empty-plan"
              >
                {{
                  searchQuery.trim()
                    ? tAo('emptySearch', {}, 'No results match your search.')
                    : filterTab === 'moves'
                      ? tAo('emptyMoves', {}, 'No models need to be moved.')
                      : filterTab === 'skipped'
                        ? tAo('emptySkipped', {}, 'No models will be skipped.')
                        : tAo('emptyIssues', {}, 'No issues to review.')
                }}
              </p>

              <!-- 3-column comparison table: Filename · From dir → To dir (root prefix deduplicated) -->
              <div v-else-if="filterTab === 'moves'" class="overflow-hidden rounded-xl border border-line bg-surface" data-testid="auto-organize-preview-list">
                <div class="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 border-b border-line bg-surface-2/60 px-3.5 py-2 text-xs font-medium text-muted">
                  <span>{{ t('modals.model.metadata.fileName', {}, 'File name') }}</span>
                  <span>{{ tAo('from', {}, 'From') }}</span>
                  <span>{{ tAo('to', {}, 'To') }}</span>
                </div>
                <ul class="m-0 divide-y divide-line p-0">
                  <li
                    v-for="r in visibleMoveRows.slice(0, 300)"
                    :key="r.key"
                    data-testid="auto-organize-move-row"
                    class="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)] items-start gap-3 px-3.5 py-2.5 transition-colors hover:bg-hover/50"
                  >
                    <div class="min-w-0">
                      <div class="break-words text-xs font-semibold leading-snug text-ink" :title="r.fullFrom">
                        <template v-for="(tok, ti) in filenameTokens(r.fileName)" :key="ti"><span>{{ tok }}</span><wbr v-if="ti < filenameTokens(r.fileName).length - 1"></template>
                      </div>
                      <p v-if="r.modelSubtitle" class="mb-0 mt-0.5 truncate text-[11.5px] leading-snug text-muted" :title="r.modelSubtitle">{{ r.modelSubtitle }}</p>
                    </div>
                    <div class="min-w-0 text-xs leading-relaxed" :title="dirOf(r.fullFrom)" data-testid="auto-organize-move-from">
                      <span class="inline-flex flex-wrap items-center">
                        <template v-for="(seg, si) in r.currentSegs" :key="si"><span :class="r.currentHighlight[si] ? 'font-semibold text-amber' : 'text-muted'" data-testid="auto-organize-from-seg" :data-hl="r.currentHighlight[si] ? 'true' : 'false'">{{ seg }}</span><span v-if="si < r.currentSegs.length - 1" class="mx-1 text-faint" aria-hidden="true">/</span></template>
                      </span>
                    </div>
                    <div class="min-w-0 text-xs leading-relaxed" :title="dirOf(r.fullTo)" data-testid="auto-organize-move-to">
                      <span class="inline-flex flex-wrap items-center">
                        <template v-for="(seg, si) in r.targetSegs" :key="si"><span :class="r.targetHighlight[si] ? 'font-semibold text-accent' : 'text-muted'" data-testid="auto-organize-to-seg" :data-hl="r.targetHighlight[si] ? 'true' : 'false'">{{ seg }}</span><span v-if="si < r.targetSegs.length - 1" class="mx-1 text-faint" aria-hidden="true">/</span></template>
                      </span>
                    </div>
                  </li>
                </ul>
              </div>

              <!-- Skipped list -->
              <ul v-else-if="filterTab === 'skipped'" class="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface" data-testid="auto-organize-skipped-list">
                <li v-for="r in visibleSkipped.slice(0, 300)" :key="'s-' + r.key" data-testid="auto-organize-skipped-row" class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                  <div class="min-w-0">
                    <div class="font-medium text-ink">{{ r.model }}</div>
                    <div v-if="r.from" class="mt-0.5 break-words font-mono text-[11px] text-muted">{{ r.from }}</div>
                  </div>
                  <span class="flex-none rounded-md bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">{{ r.reasonLabel }}</span>
                </li>
              </ul>

              <!-- Issues list -->
              <ul v-else class="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface" data-testid="auto-organize-issues-list">
                <li
                  v-for="r in visibleIssues.slice(0, 300)"
                  :key="'i-' + r.key"
                  data-testid="auto-organize-conflict-row"
                  class="space-y-1.5 border-l-2 border-l-amber bg-amber/5 px-3.5 py-2.5"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-ink">
                    <span class="break-words">{{ r.model }}</span>
                    <span class="rounded-full bg-amber/15 px-2 py-0.5 text-[11px] font-medium text-amber">{{ r.reasonLabel }}</span>
                  </div>
                  <p v-if="r.message && r.reason !== 'already_organized'" class="m-0 break-words text-xs text-ink-soft">{{ r.message }}</p>
                  <div v-if="r.from" class="break-words font-mono text-[11px] text-muted">{{ r.from }}</div>
                </li>
              </ul>
            </section>
          </template>
        </div>

        <!-- Footer -->
        <footer class="flex flex-none flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3.5">
          <p class="m-0 max-w-[360px] text-xs leading-relaxed text-muted" data-testid="auto-organize-footer-note">
            {{ applyResult ? tAo('resultStateNote', {}, 'Results above reflect this execution run. Use Refresh Preview to re-plan remaining items.') : tAo('replanNote', {}, 'Execution recalculates from the latest library state, so actual results may differ from this preview.') }}
          </p>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
              :disabled="running || !preview"
              data-testid="auto-organize-copy-report"
              @click="onCopyReport"
            >
              {{ tAo('copyReport', {}, 'Copy Report') }}
            </button>

            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink transition-colors hover:bg-hover disabled:opacity-45"
              :disabled="running"
              data-testid="auto-organize-preview"
              @click="runPreview"
            >
              <LoaderCircle v-if="runningMode === 'preview'" :size="13" class="animate-spin" aria-hidden="true" />
              <span>{{ tAo('refresh', {}, 'Refresh Preview') }}</span>
            </button>

            <button
              v-if="!applyResult"
              ref="cancelButtonRef"
              type="button"
              class="h-9 rounded-lg border border-line-strong px-3.5 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
              :disabled="running"
              data-testid="auto-organize-cancel"
              @click="closeDialog"
            >
              {{ t('common.actions.cancel', {}, 'Cancel') }}
            </button>

            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="applyResult ? running : applyDisabled"
              :title="!applyResult && applyDisabled ? applyDisabledReason : undefined"
              data-testid="auto-organize-apply"
              @click="applyResult ? closeDialog() : runApply()"
            >
              <LoaderCircle v-if="runningMode === 'apply'" :size="13" class="animate-spin" aria-hidden="true" />
              {{ applyButtonLabel }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
