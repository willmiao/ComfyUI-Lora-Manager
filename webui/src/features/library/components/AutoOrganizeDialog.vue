<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import { useQueryClient } from '@tanstack/vue-query'
import { autoOrganizeLoras, type AutoOrganizeResultDto } from '@/api/lora'
import { t } from '@/i18n'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { runtime } from '@/runtime/adapter'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'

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

const exclusionsText = ref('')
const preview = ref<AutoOrganizeResultDto | null>(null)
const running = ref(false)
const runningMode = ref<'' | 'preview' | 'apply'>('')
const confirmingApply = ref(false)
const errorMsg = ref('')

const moves = computed(() => preview.value?.planned_moves || [])

const scopeLabel = computed(() =>
  props.filePaths.length === 0
    ? t('webui.library.autoOrganize.scopeAll', {}, 'All library models')
    : t('webui.library.autoOrganize.scopeSelected', { count: props.filePaths.length }, '{count} selected model(s)'),
)

const summaryText = computed(() => {
  if (!preview.value) return ''
  const p = preview.value
  const base = t(
    'webui.library.autoOrganize.summary',
    { moved: p.success_count ?? 0, total: p.total ?? 0, skipped: p.skipped_count ?? 0 },
    '{moved} of {total} would move · {skipped} skipped',
  )
  if ((p.failure_count || 0) > 0) {
    return `${base}${t('webui.library.autoOrganize.summaryConflicts', { count: p.failure_count }, ' · {count} conflict(s)')}`
  }
  return base
})

const parsedExclusions = computed(() =>
  exclusionsText.value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0),
)

function requestPayload(dryRun: boolean) {
  return {
    dryRun,
    filePaths: props.filePaths.length ? [...props.filePaths] : undefined,
    exclusionPatterns: parsedExclusions.value.length ? [...parsedExclusions.value] : undefined,
  }
}

watch(exclusionsText, () => {
  preview.value = null
  confirmingApply.value = false
})

function closeDialog(): void {
  if (running.value) return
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
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})

async function runPreview(): Promise<void> {
  if (running.value) return
  running.value = true
  runningMode.value = 'preview'
  errorMsg.value = ''
  confirmingApply.value = false
  try {
    preview.value = await autoOrganizeLoras(requestPayload(true))
  } catch (error) {
    preview.value = null
    errorMsg.value = error instanceof Error ? error.message : String(error)
  } finally {
    running.value = false
    runningMode.value = ''
  }
}

async function runApply(): Promise<void> {
  if (running.value || !preview.value) return
  running.value = true
  runningMode.value = 'apply'
  confirmingApply.value = false
  errorMsg.value = ''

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
    const failed = res.failure_count ?? 0
    taskStore.patch(taskId, {
      status: failed ? 'error' : 'completed',
      progress: 100,
      detail: res.message || t('webui.library.autoOrganize.taskDone', {}, 'Done'),
    })
    await queryClient.invalidateQueries({ queryKey: ['loras'] })
    emit('applied', res)
    if (!failed) {
      toast.success(res.message || t('loras.bulkOperations.autoOrganizeProgress.complete', {}, 'Auto-organize complete'))
      emit('close')
    } else {
      const detail = res.message || `${failed} failed`
      toast.warning(detail)
      errorMsg.value = res.message || t('webui.library.autoOrganize.applyFailed', { count: failed }, '{count} moves failed')
      preview.value = null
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
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[115] grid place-items-center bg-black/55 p-4"
      data-testid="auto-organize-overlay"
      @click.self="closeDialog"
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="auto-organize-dialog"
        class="flex max-h-[88vh] w-[720px] max-w-full flex-col rounded-2xl border border-line-strong bg-surface text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <div class="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 class="lm-t-h2 font-semibold text-ink-strong">
              {{ t('settings.sections.autoOrganize', {}, 'Auto-organize') }}
            </h2>
            <p class="mt-0.5 text-xs text-muted" data-testid="auto-organize-scope">{{ scopeLabel }}</p>
          </div>
          <button
            type="button"
            class="grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
            :aria-label="t('common.actions.close', {}, 'Close')"
            :disabled="running"
            data-testid="auto-organize-close"
            @click="closeDialog"
          >
            <X :size="16" aria-hidden="true" />
          </button>
        </div>

        <div class="flex-1 space-y-4 overflow-y-auto p-5">
          <p class="lm-t-sm text-muted">
            {{
              t(
                'webui.library.autoOrganize.explainer',
                {},
                'Dry run previews moves computed from base_model and folder rules without touching files on disk.',
              )
            }}
          </p>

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
          </div>

          <div
            v-if="errorMsg"
            class="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
            data-testid="auto-organize-error"
          >
            {{ errorMsg }}
          </div>

          <section
            v-if="preview"
            class="space-y-2"
            data-testid="auto-organize-preview-section"
          >
            <div class="rounded-lg bg-surface-2 px-3 py-2 text-xs font-medium text-ink" data-testid="auto-organize-summary">
              <div>{{ summaryText }}</div>
              <div v-if="preview.message" class="mt-0.5 lm-t-xs font-normal text-muted">{{ preview.message }}</div>
            </div>

            <p
              v-if="moves.length === 0"
              class="rounded-xl border border-line px-3 py-4 text-center text-xs text-muted"
              data-testid="auto-organize-empty-plan"
            >
              {{ t('webui.library.autoOrganize.emptyPlan', {}, 'Everything matching scope is already organized.') }}
            </p>

            <template v-else>
              <ul
                class="max-h-72 overflow-y-auto divide-y divide-line rounded-xl border border-line"
                data-testid="auto-organize-preview-list"
              >
                <li
                  v-for="(m, idx) in moves.slice(0, 200)"
                  :key="idx"
                  data-testid="auto-organize-move-row"
                  class="px-3 py-2"
                >
                  <div class="font-medium text-xs">{{ m.model }}</div>
                  <div class="flex flex-col gap-0.5 break-words font-mono lm-t-xs leading-relaxed text-muted">
                    <div>{{ m.from }}</div>
                    <div>{{ m.to }}</div>
                  </div>
                </li>
              </ul>
              <p v-if="moves.length > 200" class="lm-t-xs text-muted">
                {{ t('webui.library.autoOrganize.truncated', { total: moves.length }, 'Showing first 200 of {total} moves') }}
              </p>
            </template>
          </section>

          <div
            v-if="confirmingApply"
            class="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 lm-t-base text-ink"
            data-testid="auto-organize-confirm-banner"
          >
            <p>
              {{
                t(
                  'webui.library.autoOrganize.confirmWarning',
                  { count: moves.length },
                  'This will move {count} files on disk and update metadata paths. Confirm to apply.',
                )
              }}
            </p>
            <div class="mt-2 flex justify-end">
              <button
                type="button"
                class="rounded-md px-2.5 py-1.5 lm-t-xs text-muted hover:bg-hover hover:text-ink"
                :disabled="running"
                data-testid="auto-organize-confirm-cancel"
                @click="confirmingApply = false"
              >
                {{ t('common.actions.cancel', {}, 'Cancel') }}
              </button>
            </div>
          </div>
        </div>

        <div class="flex items-center justify-between gap-2 border-t border-line p-4">
          <button
            type="button"
            class="h-9 rounded-lg border border-line-strong px-3.5 lm-t-sm font-medium text-ink-soft hover:bg-hover disabled:opacity-45"
            :disabled="running"
            data-testid="auto-organize-cancel"
            @click="closeDialog"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="h-9 rounded-lg border border-line-strong px-3.5 lm-t-sm font-medium text-ink hover:bg-hover disabled:opacity-45"
              :disabled="running"
              data-testid="auto-organize-preview"
              @click="runPreview"
            >
              {{
                runningMode === 'preview'
                  ? t('webui.library.autoOrganize.previewing', {}, 'Computing preview…')
                  : t('webui.library.autoOrganize.previewAction', {}, 'Preview (dry run)')
              }}
            </button>

            <button
              v-if="!confirmingApply"
              type="button"
              class="h-9 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-45"
              :disabled="running || !preview || moves.length === 0"
              data-testid="auto-organize-apply"
              @click="confirmingApply = true"
            >
              {{ t('webui.library.autoOrganize.applyAction', {}, 'Apply moves') }}
            </button>

            <button
              v-else
              type="button"
              class="h-9 rounded-lg bg-danger px-3.5 lm-t-sm font-semibold text-white hover:opacity-90 disabled:opacity-45"
              :disabled="running"
              data-testid="auto-organize-confirm-apply"
              @click="runApply"
            >
              {{ runningMode === 'apply' ? t('webui.library.autoOrganize.applying', {}, 'Moving…') : t('webui.library.autoOrganize.confirmApply', {}, 'Confirm move') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
