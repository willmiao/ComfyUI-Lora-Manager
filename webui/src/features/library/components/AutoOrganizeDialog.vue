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
import { LoaderCircle, Search, TriangleAlert, X } from '@lucide/vue'
import { useQueryClient } from '@tanstack/vue-query'
import { autoOrganizeLoras } from '@/api/lora'
import { t } from '@/i18n'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { runtime } from '@/runtime/adapter'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'

interface IssueRow {
  key: string
  model: string
  from: string
  to: string
  reason: string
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

const queryClient = useQueryClient()
const taskStore = useTaskStore()
const toast = useToastStore()

const dialogRef = ref<HTMLElement | null>(null)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)
const exclusionsText = ref('')
const searchQuery = ref('')
const filterTab = ref<'all' | 'moves' | 'conflicts'>('all')
const preview = ref<AutoOrganizeResultDto | null>(null)
const applyResult = ref<AutoOrganizeResultDto | null>(null)
const running = ref(false)
const runningMode = ref<'' | 'preview' | 'apply'>('')
const errorMsg = ref('')
const previewedExclusions = ref<string | null>(null)
const applySummaryMessage = ref('')

let previewTimer: ReturnType<typeof setTimeout> | null = null
let previewSeq = 0
let returnFocus: HTMLElement | null = null
let returnFocusVisible = false

const moves = computed(() => preview.value?.planned_moves ?? [])
const counts = computed(() => summaryCounts(preview.value))
const applyCount = computed(() => counts.value.moved)
const exclusionsDirty = computed(
  () => previewedExclusions.value !== null && exclusionsText.value !== previewedExclusions.value,
)

const scopeLabel = computed(() =>
  props.filePaths.length === 0
    ? t('webui.library.autoOrganize.scopeAll', {}, 'All library models')
    : t('webui.library.autoOrganize.scopeSelected', { count: props.filePaths.length }, '{count} selected model(s)'),
)

const parsedExclusions = computed(() =>
  exclusionsText.value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0),
)

const previewSummaryText = computed(() => {
  if (!preview.value) return ''
  const c = counts.value
  const base = t(
    'webui.library.autoOrganize.summary',
    { moved: c.moved, total: c.total, skipped: c.skipped },
    '{moved} of {total} would move · {skipped} skipped',
  )
  if (c.failures > 0) {
    return `${base}${t('webui.folderOps.autoOrganize.summaryConflicts', { count: c.failures }, ' · {count} conflict(s)')}`
  }
  return base
})

function readStr(entry: Record<string, unknown>, key: string): string {
  const value = entry[key]
  return typeof value === 'string' ? value : ''
}

function isFailureEntry(entry: Record<string, unknown>): boolean {
  if (entry.status === 'skipped') return false
  return (
    entry.success === false ||
    entry.status === 'issue' ||
    entry.status === 'error' ||
    entry.status === 'failed'
  )
}

function extractIssues(source: AutoOrganizeResultDto | null): IssueRow[] {
  if (!source) return []
  const rawList = Array.isArray(source.results) ? source.results : []
  const sample = (source as Record<string, unknown>).sample_results
  const entries = rawList.length
    ? rawList
    : Array.isArray(sample)
      ? (sample as Array<Record<string, unknown>>)
      : []
  const failedOnly = entries.filter(isFailureEntry)
  const pool = failedOnly.length
    ? failedOnly
    : source.results_truncated || (source.summary?.failures ?? source.failure_count ?? 0) === 0
      ? []
      : entries.filter((entry) => entry.success === false)
  return pool.map((entry, idx) => {
    const from = readStr(entry, 'from')
    const to = readStr(entry, 'to')
    const model = readStr(entry, 'model') || readStr(entry, 'model_name') || from || `Item ${idx + 1}`
    const reason =
      readStr(entry, 'message') ||
      readStr(entry, 'error') ||
      readStr(entry, 'reason') ||
      t('webui.folderOps.autoOrganize.unknownConflict', {}, 'Could not move this file')
    return { key: `${idx}-${model}`, model, from, to, reason }
  })
}

const previewConflicts = computed(() => extractIssues(preview.value))
const conflicts = computed(() =>
  applyResult.value ? extractIssues(applyResult.value) : previewConflicts.value,
)
const applyFailureIssues = computed(() => (applyResult.value ? extractIssues(applyResult.value) : []))
const applyFailureCount = computed(() =>
  applyResult.value ? summaryCounts(applyResult.value).failures : 0,
)

function matchesSearch(fields: string[]): boolean {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return true
  return fields.some((field) => field.toLowerCase().includes(q))
}

const visibleMoves = computed(() => {
  if (filterTab.value === 'conflicts') return []
  return moves.value.filter((m) => matchesSearch([m.model || '', m.from || '', m.to || '']))
})

const visibleConflicts = computed(() => {
  if (filterTab.value === 'moves') return []
  return conflicts.value.filter((c) => matchesSearch([c.model, c.from, c.to, c.reason]))
})

const filteredRowCount = computed(() => visibleMoves.value.length + visibleConflicts.value.length)
const applyDisabled = computed(
  () => running.value || !preview.value || applyCount.value <= 0 || exclusionsDirty.value,
)

function requestPayload(dryRun: boolean) {
  return {
    dryRun,
    filePaths: props.filePaths.length ? [...props.filePaths] : undefined,
    exclusionPatterns: parsedExclusions.value.length ? [...parsedExclusions.value] : undefined,
  }
}

function clearPreviewTimer(): void {
  if (previewTimer !== null) {
    clearTimeout(previewTimer)
    previewTimer = null
  }
}

function schedulePreview(): void {
  clearPreviewTimer()
  previewTimer = setTimeout(() => {
    previewTimer = null
    if (!props.open) return
    if (running.value) {
      schedulePreview()
      return
    }
    void runPreview()
  }, 300)
}

watch(exclusionsText, () => {
  if (!props.open) return
  applyResult.value = null
  schedulePreview()
})

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      clearPreviewTimer()
      preview.value = null
      applyResult.value = null
      errorMsg.value = ''
      applySummaryMessage.value = ''
      searchQuery.value = ''
      filterTab.value = 'all'
      previewedExclusions.value = null
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      if (!wasOpen) {
        void nextTick(focusInitialTarget)
      }
      void runPreview()
    } else if (wasOpen) {
      clearPreviewTimer()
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
  clearPreviewTimer()
  window.removeEventListener('keydown', onKeydown, true)
  previewSeq += 1
  restoreFocus()
})

async function runPreview(): Promise<void> {
  if (running.value || !props.open) return
  clearPreviewTimer()
  const seq = ++previewSeq
  running.value = true
  runningMode.value = 'preview'
  errorMsg.value = ''
  applyResult.value = null
  applySummaryMessage.value = ''
  previewedExclusions.value = exclusionsText.value
  try {
    const res = await autoOrganizeLoras(requestPayload(true))
    if (seq !== previewSeq || !props.open) return
    preview.value = res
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

async function runApply(): Promise<void> {
  if (applyDisabled.value) return
  clearPreviewTimer()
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
      // Partial failure: keep dialog open and show persistent warning + reasons.
      applyResult.value = res
      applySummaryMessage.value =
        res.message || t('webui.library.autoOrganize.applyFailed', { count: failed || 1 }, '{count} moves failed')
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    taskStore.patch(taskId, { status: 'error', detail: msg, errorText: msg })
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
  }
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
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[150] grid place-items-center p-4 backdrop-blur-[3px]"
      style="background: var(--lm-overlay)"
      data-testid="auto-organize-overlay"
      @click.self="closeDialog"
      @keydown="trapTab"
    >
      <div
        ref="dialogRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auto-organize-dialog-title"
        tabindex="-1"
        data-testid="auto-organize-dialog"
        class="flex max-h-[90vh] w-[min(920px,calc(100vw-32px))] flex-col overflow-hidden rounded-[14px] border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <div class="flex flex-none items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div class="min-w-0 space-y-1.5">
            <div class="flex flex-wrap items-center gap-2.5">
              <h2 id="auto-organize-dialog-title" class="lm-t-h2 font-semibold text-ink">
                {{
                  preview
                    ? t('webui.folderOps.autoOrganize.titlePreview', {}, 'Auto-organize · Preview')
                    : t('settings.sections.autoOrganize', {}, 'Auto-organize')
                }}
              </h2>
              <span
                v-if="!applyResult"
                class="inline-flex items-center rounded-full border border-accent/25 bg-accent/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-accent"
                data-testid="auto-organize-dry-run-badge"
              >
                {{ t('webui.folderOps.autoOrganize.dryRunBadge', {}, 'DRY RUN · 0 MOVED') }}
              </span>
            </div>
            <p class="text-xs text-muted" data-testid="auto-organize-scope">{{ scopeLabel }}</p>
          </div>
          <button
            type="button"
            class="grid size-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            :aria-label="t('common.actions.close', {}, 'Close')"
            :disabled="running"
            data-testid="auto-organize-close"
            @click="closeDialog"
          >
            <X :size="16" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div
            v-if="errorMsg"
            class="rounded-lg border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
            role="alert"
            data-testid="auto-organize-error"
          >
            {{ errorMsg }}
          </div>

          <div
            v-if="applyResult"
            class="rounded-xl border border-amber/35 bg-amber/10 px-4 py-3 text-xs text-amber"
            role="status"
            data-testid="auto-organize-apply-warning"
          >
            <div class="flex items-start gap-2 font-semibold">
              <TriangleAlert :size="15" class="mt-0.5 flex-none" aria-hidden="true" />
              <span>
                {{
                  t(
                    'webui.folderOps.autoOrganize.partialFailureTitle',
                    { count: applyFailureCount || applyFailureIssues.length },
                    'Applied with {count} failed move(s). Review the failures below and retry or close.',
                  )
                }}
              </span>
            </div>
            <p v-if="applySummaryMessage" class="mt-1 text-amber/90">{{ applySummaryMessage }}</p>
            <ul v-if="applyFailureIssues.length" class="mt-2 list-disc space-y-1 pl-5">
              <li v-for="item in applyFailureIssues.slice(0, 50)" :key="item.key" class="break-words">
                <span class="font-medium">{{ item.model }}:</span> {{ item.reason }}
              </li>
            </ul>
          </div>

          <div>
            <label class="mb-1.5 block text-xs font-medium text-ink-soft" for="auto-organize-exclusions-input">
              {{ t('webui.library.autoOrganize.exclusionsLabel', {}, 'Exclusions') }}
            </label>
            <input
              id="auto-organize-exclusions-input"
              v-model="exclusionsText"
              type="text"
              class="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink placeholder:text-muted focus:border-accent-border focus:outline-none disabled:opacity-60"
              :placeholder="t('webui.library.autoOrganize.exclusionsPlaceholder', {}, 'Optional exclusion patterns, comma-separated')"
              :disabled="running"
              data-testid="auto-organize-exclusions"
            >
            <p v-if="exclusionsDirty" class="mt-1 text-[11.5px] text-muted" data-testid="auto-organize-exclusions-dirty">
              {{ t('webui.folderOps.autoOrganize.refreshingExclusions', {}, 'Updating preview for new exclusions…') }}
            </p>
          </div>

          <section v-if="preview" class="space-y-3.5" data-testid="auto-organize-preview-section">
            <div class="grid grid-cols-4 gap-2" data-testid="auto-organize-stats">
              <div class="rounded-xl border border-line bg-surface px-3 py-2.5">
                <div class="font-mono text-lg font-semibold text-accent" data-testid="auto-organize-stat-move">
                  {{ counts.moved }}
                </div>
                <div class="mt-0.5 text-[11.5px] text-muted">
                  {{ t('webui.folderOps.autoOrganize.statToMove', {}, 'To move') }}
                </div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-3 py-2.5">
                <div class="font-mono text-lg font-semibold text-ink" data-testid="auto-organize-stat-skip">
                  {{ counts.skipped }}
                </div>
                <div class="mt-0.5 text-[11.5px] text-muted">
                  {{ t('webui.folderOps.autoOrganize.statSkipped', {}, 'Skipped') }}
                </div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-3 py-2.5">
                <div
                  class="font-mono text-lg font-semibold"
                  :class="applyResult ? 'text-danger' : counts.failures > 0 ? 'text-amber' : 'text-muted'"
                  data-testid="auto-organize-stat-fail"
                >
                  {{ counts.failures }}
                </div>
                <div class="mt-0.5 text-[11.5px] text-muted">
                  {{ t('webui.folderOps.autoOrganize.statConflict', {}, 'Conflict / Failed') }}
                </div>
              </div>
              <div class="rounded-xl border border-line bg-surface px-3 py-2.5">
                <div class="font-mono text-lg font-semibold text-muted" data-testid="auto-organize-stat-total">
                  {{ counts.total }}
                </div>
                <div class="mt-0.5 text-[11.5px] text-muted">
                  {{ t('webui.folderOps.autoOrganize.statTotal', {}, 'Total') }}
                </div>
              </div>
            </div>

            <div class="rounded-lg bg-surface-2 px-3 py-2 text-xs font-medium text-ink-soft" data-testid="auto-organize-summary">
              <div>{{ previewSummaryText }}</div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2.5">
              <div class="flex items-center gap-1 rounded-lg bg-surface-2 p-1" role="tablist" :aria-label="t('webui.folderOps.autoOrganize.filterLabel', {}, 'Filter preview')">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="filterTab === 'all'"
                  class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                  :class="filterTab === 'all' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                  data-testid="auto-organize-tab-all"
                  @click="filterTab = 'all'"
                >
                  {{ t('webui.folderOps.autoOrganize.tabAll', { count: moves.length + conflicts.length }, 'All ({count})') }}
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="filterTab === 'moves'"
                  class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                  :class="filterTab === 'moves' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                  data-testid="auto-organize-tab-moves"
                  @click="filterTab = 'moves'"
                >
                  {{ t('webui.folderOps.autoOrganize.tabMoves', { count: moves.length }, 'Moves ({count})') }}
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="filterTab === 'conflicts'"
                  class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                  :class="filterTab === 'conflicts' ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
                  data-testid="auto-organize-tab-conflicts"
                  @click="filterTab = 'conflicts'"
                >
                  {{ t('webui.folderOps.autoOrganize.tabConflicts', { count: conflicts.length }, 'Conflicts ({count})') }}
                </button>
              </div>

              <div class="relative min-w-[200px] flex-1 sm:max-w-xs">
                <Search :size="14" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input
                  v-model="searchQuery"
                  type="search"
                  class="w-full rounded-lg border border-line bg-surface-2 py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent-border focus:outline-none"
                  :placeholder="t('webui.folderOps.autoOrganize.searchPlaceholder', {}, 'Filter by model or path…')"
                  data-testid="auto-organize-search"
                >
              </div>
            </div>

            <p v-if="runningMode === 'preview'" class="text-xs text-muted">
              {{ t('webui.library.autoOrganize.previewing', {}, 'Computing preview…') }}
            </p>

            <p
              v-if="moves.length === 0 && conflicts.length === 0"
              class="rounded-xl border border-line px-3 py-5 text-center text-xs text-muted"
              data-testid="auto-organize-empty-plan"
            >
              {{ t('webui.library.autoOrganize.emptyPlan', {}, 'Everything matching scope is already organized.') }}
            </p>

            <p
              v-else-if="filteredRowCount === 0"
              class="rounded-xl border border-line px-3 py-4 text-center text-xs text-muted"
              data-testid="auto-organize-no-match"
            >
              {{ t('webui.folderOps.autoOrganize.noFilterMatch', {}, 'No rows match the current filter.') }}
            </p>

            <ul
              v-else
              class="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface"
              data-testid="auto-organize-preview-list"
            >
              <li
                v-for="(m, idx) in visibleMoves.slice(0, 300)"
                :key="'m-' + idx"
                data-testid="auto-organize-move-row"
                class="space-y-1 px-3.5 py-2.5"
              >
                <div class="flex items-center justify-between gap-2 text-xs font-medium text-ink">
                  <span class="truncate">{{ m.model }}</span>
                  <span class="flex-none rounded-full bg-success/10 px-2 py-0.5 text-[11px] text-success">
                    {{ t('webui.folderOps.autoOrganize.statusMove', {}, 'Move') }}
                  </span>
                </div>
                <div class="space-y-0.5 break-words font-mono text-xs leading-relaxed text-muted">
                  <div data-testid="auto-organize-move-from">{{ m.from }}</div>
                  <div class="text-ink-soft" data-testid="auto-organize-move-to">
                    <span class="mr-1 text-muted" aria-hidden="true">→</span>{{ m.to }}
                  </div>
                </div>
              </li>

              <li
                v-for="c in visibleConflicts.slice(0, 300)"
                :key="'c-' + c.key"
                data-testid="auto-organize-conflict-row"
                class="space-y-1 border-l-2 border-l-amber bg-amber/10 px-3.5 py-2.5"
              >
                <div class="flex items-center justify-between gap-2 text-xs font-medium text-ink">
                  <span class="break-words">{{ c.model }}</span>
                  <span class="flex-none rounded-full bg-amber/10 px-2 py-0.5 text-[11px] font-medium text-amber">
                    {{ t('webui.folderOps.autoOrganize.statusConflict', {}, 'Conflict') }}
                  </span>
                </div>
                <p class="break-words text-xs text-amber">{{ c.reason }}</p>
                <div v-if="c.from || c.to" class="space-y-0.5 break-words font-mono text-xs text-muted">
                  <div v-if="c.from">{{ c.from }}</div>
                  <div v-if="c.to">{{ c.to }}</div>
                </div>
              </li>
            </ul>

            <p v-if="moves.length > 300 || conflicts.length > 300 || preview.results_truncated" class="text-xs text-muted">
              {{
                t(
                  'webui.folderOps.autoOrganize.truncatedList',
                  { total: moves.length + conflicts.length },
                  'Showing first 300 matching rows of {total}. Refine the search or exclusion filters to narrow the list.',
                )
              }}
            </p>
          </section>

          <p v-else-if="runningMode === 'preview'" class="py-8 text-center text-xs text-muted" data-testid="auto-organize-loading">
            {{ t('webui.library.autoOrganize.previewing', {}, 'Computing preview…') }}
          </p>
        </div>

        <div class="flex flex-none flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3.5">
          <p class="text-xs text-muted" data-testid="auto-organize-footer-note">
            {{
              runningMode === 'apply'
                ? t('webui.library.autoOrganize.applying', {}, 'Moving…')
                : t('webui.folderOps.autoOrganize.dryRunNote', {}, 'Dry run — no files moved yet')
            }}
          </p>

          <div class="flex items-center gap-2">
            <button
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
              class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3.5 text-xs font-medium text-ink transition-colors hover:bg-hover disabled:opacity-45"
              :disabled="running"
              data-testid="auto-organize-preview"
              @click="runPreview"
            >
              <LoaderCircle v-if="runningMode === 'preview'" :size="13" class="animate-spin" aria-hidden="true" />
              <span>
                {{
                  runningMode === 'preview'
                    ? t('webui.library.autoOrganize.previewing', {}, 'Computing preview…')
                    : t('webui.folderOps.autoOrganize.refreshPreview', {}, 'Refresh preview')
                }}
              </span>
            </button>

            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-45"
              :disabled="applyDisabled"
              data-testid="auto-organize-apply"
              @click="runApply"
            >
              <LoaderCircle v-if="runningMode === 'apply'" :size="13" class="animate-spin" aria-hidden="true" />
              {{
                runningMode === 'apply'
                  ? t('webui.library.autoOrganize.applying', {}, 'Moving…')
                  : t('webui.folderOps.autoOrganize.applyCountAction', { count: applyCount }, 'Apply {count} moves')
              }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
