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
import { autoOrganizeLoras } from '@/api/lora'
import { buildMoveViewRows, dirOf, fileNameOf, filenameTokens, normalizeSlashes, type MoveViewRow } from '../autoOrganizePreview'
import { t } from '@/i18n'
import { copyText } from '@/lib/clipboard'
import { useUiStore } from '@/stores/ui'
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
  /** Resolved `.safetensors` filename when the failure row only carried a model title. */
  file?: string
  /** Full/relative path for tooltip when resolved unambiguously. */
  filePath?: string
  /** Ambiguous candidate paths when a label matched more than one input file. */
  candidatePaths?: string[]
}

function filePathBasename(path: string): string {
  return fileNameOf(path)
}

function fileStemOf(fileName: string): string {
  const idx = fileName.lastIndexOf('.')
  return idx > 0 ? fileName.slice(0, idx) : fileName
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
    /** When supplied, opens directly into post-apply result review without running a dry-run preview. */
    initialResult?: AutoOrganizeResultDto | null
  }>(),
  {
    filePaths: () => [],
    initialResult: null,
  },
)

const emit = defineEmits<{
  close: []
  apply: [payload: { dryRun: false; filePaths?: string[]; exclusionPatterns?: string[] }]
}>()

const ui = useUiStore()
const toast = useToastStore()

const dialogRef = ref<HTMLElement | null>(null)
const closeButtonRef = ref<HTMLButtonElement | null>(null)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)
const searchQuery = ref('')
const filterTab = ref<PreviewTab>('moves')
const preview = ref<AutoOrganizeResultDto | null>(null)
const applyResult = ref<AutoOrganizeResultDto | null>(null)
const running = ref(false)
const runningMode = ref<'' | 'preview'>('')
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

const moves = computed(() => preview.value?.planned_moves ?? applyResult.value?.planned_moves ?? [])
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

/**
 * Lookup index from model title / stem / filename to known `.safetensors` paths from
 * input context (`filePaths`), planned moves, and skipped/result rows carrying `from`.
 */
const fileLookupMaps = computed(() => {
  const exact = new Map<string, Set<string>>()
  const lower = new Map<string, Set<string>>()
  const add = (key: string, path: string) => {
    const cleanKey = key.trim()
    const cleanPath = normalizeSlashes(path).trim()
    if (!cleanKey || !cleanPath) return
    let set = exact.get(cleanKey)
    if (!set) {
      set = new Set()
      exact.set(cleanKey, set)
    }
    set.add(cleanPath)
    const lowKey = cleanKey.toLowerCase()
    let lowSet = lower.get(lowKey)
    if (!lowSet) {
      lowSet = new Set()
      lower.set(lowKey, lowSet)
    }
    lowSet.add(cleanPath)
  }
  const addPath = (path: string) => {
    const base = filePathBasename(path)
    if (!base) return
    add(base, path)
    add(fileStemOf(base), path)
  }

  for (const p of props.filePaths) addPath(p)
  for (const m of moves.value) {
    const from = typeof m?.from === 'string' ? m.from : ''
    if (!from) continue
    addPath(from)
    if (typeof m?.model === 'string' && m.model) add(m.model, from)
  }
  for (const entry of resultEntries.value) {
    const from = readStr(entry, 'from') || readStr(entry, 'file_path') || readStr(entry, 'path')
    if (from) addPath(from)
    const modelLabel = readStr(entry, 'model') || readStr(entry, 'model_name')
    if (from && modelLabel) add(modelLabel, from)
  }
  return { exact, lower }
})

function resolveFailureFile(
  entry: ResultEntry,
  modelLabel: string,
  from: string,
): { file: string; filePath: string; candidatePaths: string[] } {
  const empty = { file: '', filePath: '', candidatePaths: [] as string[] }
  // 1. Row already carries a real path or explicit .safetensors filename.
  if (from && (from.includes('/') || from.includes('\\') || /\.safetensors$/i.test(from))) {
    return { file: filePathBasename(from), filePath: from, candidatePaths: [] }
  }
  const explicitName = readStr(entry, 'filename') || readStr(entry, 'file_name')
  const { exact, lower } = fileLookupMaps.value

  const uniqueLookup = (map: Map<string, Set<string>>, key: string): string[] => {
    const set = map.get(key)
    return set ? Array.from(set) : []
  }

  if (explicitName && /\.safetensors$/i.test(explicitName)) {
    const matches = uniqueLookup(lower, explicitName.toLowerCase()).filter(
      (p) => filePathBasename(p).toLowerCase() === explicitName.toLowerCase(),
    )
    if (matches.length === 1) return { file: filePathBasename(matches[0]), filePath: matches[0], candidatePaths: [] }
    return { file: explicitName, filePath: matches[0] || explicitName, candidatePaths: matches.length > 1 ? matches : [] }
  }

  // 2. Match label (model title) against known paths; only resolve when unambiguous.
  const labels = [modelLabel, readStr(entry, 'model'), readStr(entry, 'model_name'), explicitName].filter(Boolean)
  for (const label of labels) {
    const candidates = exact.has(label) ? uniqueLookup(exact, label) : uniqueLookup(lower, label.toLowerCase())
    if (candidates.length === 1) {
      return { file: filePathBasename(candidates[0]), filePath: candidates[0], candidatePaths: [] }
    }
    if (candidates.length > 1) {
      return { file: '', filePath: '', candidatePaths: candidates }
    }
  }
  return empty
}

function toEnrichedRow(entry: ResultEntry, idx: number): RowItem {
  const row = toRow(entry, idx)
  const resolved = resolveFailureFile(entry, row.model, row.from)
  return { ...row, ...resolved }
}

const skippedRows = computed(() =>
  resultEntries.value.filter(isSkippedResult).map((e, i) => toEnrichedRow(e, i)),
)
const issueRows = computed(() =>
  resultEntries.value.filter((e) => !isSkippedResult(e)).map((e, i) => toEnrichedRow(e, i)),
)
const applyFailureCountValue = computed(() => {
  if (!applyResult.value) return 0
  return Math.max(summaryCounts(applyResult.value).failures, issueRows.value.length)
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
  skippedRows.value.filter((r) =>
    matchesSearch([r.model, r.from, r.reasonLabel, r.message, r.file || '', r.filePath || '']),
  ),
)
const visibleIssues = computed(() =>
  issueRows.value.filter((r) =>
    matchesSearch([r.model, r.from, r.to, r.reasonLabel, r.message, r.file || '', r.filePath || '', ...(r.candidatePaths || [])]),
  ),
)

/** Truncation notice for the active tab (Issues / Skipped / Moves), not only the failure banner. */
const showActiveTabTruncatedNote = computed(() => {
  const src = (applyResult.value || preview.value) as
    | (AutoOrganizeResultDto & Record<string, unknown>)
    | null
  if (!src) return false
  const resultsTruncated = Boolean(src.results_truncated)
  if (filterTab.value === 'skipped') {
    return (
      resultsTruncated ||
      Boolean(src.skipped_truncated) ||
      skippedRows.value.length < counts.value.skipped ||
      visibleSkipped.value.length > 300
    )
  }
  if (filterTab.value === 'issues') {
    return resultsTruncated || issueRows.value.length < counts.value.failures || visibleIssues.value.length > 300
  }
  return visibleMoveRows.value.length > 300
})

const emptyPlanText = computed<string>(() => {
  if (searchQuery.value.trim()) return tAo('emptySearch', {}, 'No results match your search.')
  if (filterTab.value === 'moves') return tAo('emptyMoves', {}, 'No models need to be moved.')
  if (filterTab.value === 'skipped') {
    if (applyResult.value && skippedRows.value.length === 0 && counts.value.skipped > 0) {
      return tAo('resultSkippedSummaryOnly', { count: counts.value.skipped }, `Skipped ${counts.value.skipped} item(s) in this run (per-item skip details are recorded in the preview only).`)
    }
    return tAo('emptySkipped', {}, 'No models will be skipped.')
  }
  return tAo('emptyIssues', {}, 'No issues to review.')
})

const applyDisabled = computed(
  () => (applyResult.value ? false : running.value || !preview.value || applyCount.value <= 0),
)

const applyButtonLabel = computed(() => {
  if (applyResult.value) return t('common.actions.close', {}, 'Close')
  if (running.value) return tAo('loadingTitle', {}, 'Calculating preview...')
  if (preview.value && applyCount.value <= 0) {
    return tAo('noMoves', {}, 'No Moves to Apply')
  }
  return tAo('apply', { count: applyCount.value }, 'Organize ({count})')
})

/** Tooltip on disabled primary button explaining exactly why it cannot be clicked. */
const applyDisabledReason = computed(() => {
  if (running.value) return tAo('loadingMessage', {}, 'No files are being changed.')
  if (errorMsg.value && !preview.value) return errorMsg.value
  if (!preview.value) return tAo('previewNotice', {}, 'Preview only. No files have been moved and no directories have been cleaned.')
  if (applyCount.value <= 0) return isAllAlreadyOrganized.value ? noticeText.value : tAo('emptyMoves', {}, 'No models need to be moved.')
  return ''
})

function requestPreviewClose(): void {
  if (applyDisabled.value) return
  emit('apply', requestPayload(false) as { dryRun: false; filePaths?: string[]; exclusionPatterns?: string[] })
  emit('close')
}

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
      applyResult.value = props.initialResult
      errorMsg.value = ''
      applySummaryMessage.value = props.initialResult?.message || ''
      searchQuery.value = ''
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      if (!wasOpen) void nextTick(focusInitialTarget)
      if (props.initialResult) {
        filterTab.value = defaultResultTab(props.initialResult)
      } else {
        filterTab.value = 'moves'
        void runPreview()
      }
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

function defaultResultTab(dto: AutoOrganizeResultDto): PreviewTab {
  const summary = summaryCounts(dto)
  const failureCount = Math.max(summary.failures, issueRows.value.length)
  if (failureCount > 0) return 'issues'
  const skippedCount = Math.max(skippedRows.value.length, summary.skipped)
  const moveCount = moves.value.length
  // Clean run: open a tab that actually has content instead of an empty Issues list.
  if (skippedCount > 0 || moveCount > 0) {
    return skippedCount >= moveCount ? 'skipped' : 'moves'
  }
  return 'issues'
}

function focusInitialTarget(): void {
  if (!props.open) return
  const cancel = cancelButtonRef.value
  if (cancel && !cancel.disabled) cancel.focus()
  else if (closeButtonRef.value && !closeButtonRef.value.disabled) closeButtonRef.value.focus()
  else dialogRef.value?.focus()
}

function trapTab(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Tab' || !dialogRef.value) return
  const focusables = Array.from(
    dialogRef.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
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

function closeDialog(): void {
  // Apply runs outside the dialog now; only dry-run preview uses `running`, so closing is always safe.
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Escape') return
  event.preventDefault()
  event.stopImmediatePropagation()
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
  const isResult = Boolean(applyResult.value)
  const lines = [
    isResult ? '=== Auto-Organize Result Report ===' : '=== Auto-Organize Preview Report ===',
    `Scope: ${scopeLabel.value}`,
    isResult
      ? `Total: ${c.total} · Moved: ${c.moved} · Skipped: ${c.skipped} · Issues: ${c.failures}`
      : `Total: ${c.total} · Will move: ${c.moved} · Skipped: ${c.skipped} · Issues: ${c.failures}`,
    '',
  ]
  if (!isResult) for (const m of moves.value) lines.push(`MOVE  ${m.from} -> ${m.to}`)
  for (const r of skippedRows.value) lines.push(`SKIP  ${r.model} (${r.reasonLabel})`)
  for (const r of issueRows.value) lines.push(`ISSUE ${r.model}: ${r.message || r.reasonLabel}`)
  return lines.join('\n')
}

async function onCopyReport(): Promise<void> {
  if (!preview.value && !applyResult.value) return
  try {
    await copyText(buildReport())
    toast.success(t('toast.api.copiedToClipboard', {}, 'Copied to clipboard'))
  } catch (error) {
    toast.error((error as Error)?.message || String(error))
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
      @keydown="trapTab"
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
              {{ applyResult ? tAo('resultTitle', {}, 'Auto-organize results') : tAo('title', {}, 'Preview Auto-Organize') }}
            </h2>
            <p v-if="preview || applyResult" class="mt-1 text-xs text-muted" data-testid="auto-organize-scope">
              {{ scopeText }}<template v-if="noticeKind === 'info' && !applyResult"> · {{ tAo('previewNotice', {}, 'Preview only. No files have been moved and no directories have been cleaned.') }}</template>
            </p>
          </div>
          <button
            ref="closeButtonRef"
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
            v-if="applyResult && applyFailureCountValue > 0"
            role="alert"
            class="rounded-xl border border-amber/40 bg-amber/10 px-3.5 py-3 text-xs text-ink"
            data-testid="auto-organize-apply-warning"
          >
            <div class="flex items-start gap-2 font-semibold text-amber">
              <TriangleAlert :size="14" class="mt-0.5 flex-none" aria-hidden="true" />
              <span>{{ tAo('issuesTab', { count: applyFailureCountValue }, `Issues (${applyFailureCountValue})`) }}</span>
            </div>
            <p v-if="firstIssueRow" class="mb-0 mt-1 text-ink-soft">
              <span class="font-medium" :title="firstIssueRow.filePath || undefined">{{ firstIssueRow.file || firstIssueRow.model }}:</span> {{ firstIssueRow.message || firstIssueRow.reasonLabel }}
            </p>
            <p v-if="applySummaryMessage" class="mb-0 mt-1 text-muted">{{ applySummaryMessage }}</p>
            <p v-if="applyResult.results_truncated" class="mb-0 mt-1 text-muted">
              {{ tAo('resultsTruncatedNote', {}, 'Result list is truncated; showing the first reported rows above.') }}
            </p>
          </div>

          <!-- Clean run result summary (no amber alert when 0 failures) -->
          <div
            v-else-if="applyResult"
            class="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-3.5 py-2.5 text-xs font-medium text-success"
            data-testid="auto-organize-result-summary"
          >
            <CheckCircle2 :size="15" class="flex-none" aria-hidden="true" />
            <span>{{ tAo('resultCleanBanner', { moved: counts.moved, skipped: counts.skipped }, `Completed: ${counts.moved} moved · ${counts.skipped} skipped`) }}</span>
          </div>

          <!-- Loading state -->
          <div
            v-if="!applyResult && runningMode === 'preview' && !preview"
            class="flex flex-col items-center gap-2 rounded-xl border border-line bg-surface px-4 py-10 text-center"
            data-testid="auto-organize-loading"
          >
            <LoaderCircle :size="22" class="animate-spin text-accent" aria-hidden="true" />
            <p class="m-0 text-sm font-medium text-ink">{{ tAo('loadingTitle', {}, 'Calculating preview...') }}</p>
            <p class="m-0 text-xs text-muted">{{ tAo('loadingMessage', {}, 'No files are being changed.') }}</p>
          </div>

          <!-- Preview failed (no preview data): clear retry action -->
          <div
            v-else-if="!applyResult && !preview && errorMsg"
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

          <template v-if="preview || applyResult">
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
                    v-if="!applyResult || moves.length > 0"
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
{{ emptyPlanText }}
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
                  <div
                    v-if="r.file"
                    class="break-words font-mono text-xs font-medium text-ink"
                    :title="r.filePath || r.file"
                    data-testid="auto-organize-issue-file"
                  >{{ r.file }}</div>
                  <p v-if="r.message && r.reason !== 'already_organized'" class="m-0 break-words text-xs text-ink-soft">{{ r.message }}</p>
                  <div v-if="r.from && r.from !== r.filePath" class="break-words font-mono text-[11px] text-muted" :title="r.from">{{ r.from }}</div>
                  <p
                    v-if="r.candidatePaths?.length"
                    class="m-0 break-words font-mono text-[11px] text-muted"
                    data-testid="auto-organize-issue-candidates"
                  >{{ r.candidatePaths.join(' · ') }}</p>
                </li>
              </ul>

              <p v-if="showActiveTabTruncatedNote" class="text-xs text-muted" data-testid="auto-organize-truncated-note">
                {{ tAo('resultsTruncatedNote', {}, 'Result list is truncated; showing the first reported rows above.') }}
              </p>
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
              :disabled="running || (!preview && !applyResult)"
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
              data-testid="auto-organize-cancel"
              @click="closeDialog"
            >
              {{ t('common.actions.cancel', {}, 'Cancel') }}
            </button>

            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="applyDisabled"
              :title="!applyResult && applyDisabled ? applyDisabledReason : undefined"
              data-testid="auto-organize-apply"
              @click="applyResult ? closeDialog() : requestPreviewClose()"
            >
              <LoaderCircle v-if="running" :size="13" class="animate-spin" aria-hidden="true" />
              {{ applyButtonLabel }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
