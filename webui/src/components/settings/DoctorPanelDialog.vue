<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { CircleCheck, RefreshCw, TriangleAlert, X, CircleX } from '@lucide/vue'
import { t } from '@/i18n'
import {
  exportDoctorBundleZip,
  fetchDoctorDiagnostics,
  fetchEnvironmentInfo,
  repairDoctorCache,
  resolveDoctorFilenameConflicts,
  type DoctorDetail,
  type DoctorDiagnosticItem,
  type DoctorDiagnosticsResponse,
  type EnvironmentInfo,
} from '@/api/doctor'
import { assignLocation } from '@/lib/navigation'

type ConfirmKind = 'cache' | 'conflicts'
type DoctorStatus = 'ok' | 'warning' | 'error'

interface DiagnosticView {
  item: DoctorDiagnosticItem
  title: string
  statusLabel: string
  lines: string[]
  actions: { id: string; label: string }[]
}

const KNOWN_ACTIONS = new Set([
  'open-settings',
  'open-settings-syntax-format',
  'repair-cache',
  'resolve-filename-conflicts',
  'reload-page',
])

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  close: []
  openSettings: [section: string, fieldId?: string]
}>()

const dialogEl = ref<HTMLElement | null>(null)
const closeBtnEl = ref<HTMLButtonElement | null>(null)
const loading = ref(false)
const actionBusy = ref(false)
const data = ref<DoctorDiagnosticsResponse | null>(null)
const envInfo = ref<EnvironmentInfo | null>(null)
const statusMsg = ref('')
const errorText = ref('')
const confirmTarget = ref<{ kind: ConfirmKind; itemId: string } | null>(null)
const copiedEnv = ref(false)

let previouslyFocused: HTMLElement | null = null
let skipFocusRestore = false

const summary = computed(() => data.value?.summary)

const summaryStatus = computed<DoctorStatus>(() => normalizeStatus(summary.value?.status))

const summaryText = computed(() =>
  t(`doctor.summary.${summaryStatus.value}`, { count: Number(summary.value?.issue_count || 0) }),
)

const diagnosticViews = computed<DiagnosticView[]>(() =>
  (data.value?.diagnostics || []).map((item) => ({
    item,
    title: localizedOr(`doctor.issues.${item.id}.title`, item.title || item.id),
    statusLabel: statusLabelFor(item.status),
    lines: formatDetailLines(item.details),
    actions: (item.actions || [])
      .filter((action) => KNOWN_ACTIONS.has(action.id))
      .map((action) => ({
        id: action.id,
        label: localizedOr(`doctor.actions.${action.id}`, action.label || action.id),
      })),
  })),
)

function localizedOr(key: string, fallback: string, params?: Record<string, unknown>): string {
  const value = t(key, params)
  return value === key ? fallback : value
}

function normalizeStatus(value?: string): DoctorStatus {
  return value === 'error' || value === 'warning' ? value : 'ok'
}

function statusLabelFor(value?: string): string {
  if (value === 'error' || value === 'warning' || value === 'ok') return t(`doctor.status.${value}`, {})
  return value || t('doctor.status.ok', {})
}

function formatDetailLines(details?: DoctorDetail[]): string[] {
  const lines: string[] = []
  for (const raw of (Array.isArray(details) ? details : []).slice(0, 12)) {
    if (typeof raw === 'string') {
      if (raw.trim()) lines.push(raw)
      continue
    }
    if (!raw || typeof raw !== 'object') continue

    if ('conflict_groups' in raw || 'total_conflict_files' in raw) {
      lines.push(
        `${t('doctor.labels.conflicts', {})}: ${String(raw.conflict_groups ?? 0)} · ${t('webui.settings.doctorConflictFilesLabel', {})}: ${String(raw.total_conflict_files ?? 0)}`,
      )
      continue
    }

    if ('client_version' in raw || 'server_version' in raw) {
      lines.push(`${t('webui.settings.doctorClientLabel', {})}: ${String(raw.client_version || '—')}`)
      lines.push(`${t('webui.settings.doctorServerLabel', {})}: ${String(raw.server_version || '—')}`)
      continue
    }

    const label = raw.label ? String(raw.label) : raw.model_type ? String(raw.model_type) : ''
    const parts: string[] = []
    if (raw.message) parts.push(String(raw.message))
    if (raw.corruption_rate && raw.status !== 'ok') {
      parts.push(`${String(raw.corruption_rate)} ${t('webui.settings.doctorInvalidSuffix', {})}`)
    }
    if (label && parts.length) lines.push(`${label}: ${parts.join(' · ')}`)
    else if (label) lines.push(label)
    else if (parts.length) lines.push(parts.join(' · '))
    else {
      lines.push(
        Object.entries(raw)
          .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
          .join(' · '),
      )
    }
  }
  return lines
}

function close(): void {
  if (actionBusy.value) return
  emit('close')
}

function onKeydown(e: KeyboardEvent): void {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    e.stopImmediatePropagation?.()
    if (confirmTarget.value) confirmTarget.value = null
    else close()
    return
  }
  if (e.key === 'Tab' && dialogEl.value) {
    const focusables = Array.from(
      dialogEl.value.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
    ).filter((el) => !el.hasAttribute('disabled'))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement as HTMLElement | null
    if (e.shiftKey && (active === first || !dialogEl.value.contains(active))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (active === last || !dialogEl.value.contains(active))) {
      e.preventDefault()
      first.focus()
    }
  }
}

async function loadAll(options: { silent?: boolean } = {}): Promise<void> {
  if (loading.value) return
  loading.value = true
  errorText.value = ''
  if (!options.silent) statusMsg.value = ''
  try {
    const [diag, env] = await Promise.all([
      fetchDoctorDiagnostics(),
      fetchEnvironmentInfo().catch(() => null),
    ])
    data.value = diag
    if (env) envInfo.value = env
  } catch (e) {
    errorText.value = (e as Error)?.message || String(e)
  } finally {
    loading.value = false
  }
}

function actionTestId(item: DoctorDiagnosticItem, actionId: string): string {
  if (actionId === 'repair-cache') return 'doctor-rebuild-cache'
  if (actionId === 'resolve-filename-conflicts') return 'doctor-fix-conflicts'
  if (actionId === 'open-settings') return `doctor-open-settings-${item.id}`
  if (actionId === 'open-settings-syntax-format') return `doctor-open-syntax-${item.id}`
  if (actionId === 'reload-page') return `doctor-reload-${item.id}`
  return `doctor-action-${item.id}-${actionId}`
}

function askConfirm(kind: ConfirmKind, itemId: string): void {
  errorText.value = ''
  statusMsg.value = ''
  confirmTarget.value = { kind, itemId }
  void nextTick(() => {
    dialogEl.value?.querySelector<HTMLElement>('[data-testid="doctor-confirm-cancel"]')?.focus()
  })
}

function openSettingsTarget(item: DoctorDiagnosticItem): void {
  skipFocusRestore = true
  if (item.id === 'civitai_api_key') {
    emit('openSettings', 'general', 'civitai_api_key')
  } else if (item.id === 'sidecar_mirror_orphans') {
    emit('openSettings', 'library', 'sidecar_storage_mode')
  } else {
    emit('openSettings', 'general', '')
  }
}

function buildReloadUrl(): string {
  const url = new URL(window.location.href)
  url.searchParams.set('_lm_reload', String(Date.now()))
  return url.toString()
}

function onItemAction(item: DoctorDiagnosticItem, actionId: string): void {
  if (actionBusy.value || loading.value) return
  if (actionId === 'open-settings') {
    openSettingsTarget(item)
  } else if (actionId === 'open-settings-syntax-format') {
    skipFocusRestore = true
    emit('openSettings', 'interface', 'lora_syntax_format')
  } else if (actionId === 'reload-page') {
    assignLocation(buildReloadUrl())
  } else if (actionId === 'repair-cache') {
    askConfirm('cache', item.id)
  } else if (actionId === 'resolve-filename-conflicts') {
    askConfirm('conflicts', item.id)
  }
}

async function runConfirmedAction(): Promise<void> {
  const target = confirmTarget.value
  if (!target || actionBusy.value) return
  confirmTarget.value = null
  actionBusy.value = true
  errorText.value = ''
  statusMsg.value = ''
  try {
    if (target.kind === 'cache') {
      await repairDoctorCache()
      statusMsg.value = t('doctor.toast.repairSuccess', {})
    } else {
      const res = await resolveDoctorFilenameConflicts()
      statusMsg.value = `${res?.count ?? 0} ${t('webui.settings.renamedFilesLabel', {})}`
    }
    await loadAll({ silent: true })
  } catch (e) {
    const message = (e as Error)?.message || String(e)
    errorText.value = t(
      target.kind === 'cache' ? 'doctor.toast.repairFailed' : 'doctor.toast.conflictsResolveFailed',
      { message },
    )
  } finally {
    actionBusy.value = false
  }
}

async function onExportBundle(): Promise<void> {
  if (actionBusy.value) return
  actionBusy.value = true
  errorText.value = ''
  statusMsg.value = ''
  try {
    await exportDoctorBundleZip(data.value)
    statusMsg.value = t('doctor.toast.exportSuccess', {})
  } catch (e) {
    errorText.value = t('doctor.toast.exportFailed', { message: (e as Error)?.message || String(e) })
  } finally {
    actionBusy.value = false
  }
}

async function copyEnvironment(): Promise<void> {
  if (!envInfo.value || typeof navigator === 'undefined' || !navigator.clipboard) return
  try {
    await navigator.clipboard.writeText(JSON.stringify(envInfo.value, null, 2))
    copiedEnv.value = true
    window.setTimeout(() => { copiedEnv.value = false }, 1500)
  } catch { /* clipboard denied */ }
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      previouslyFocused = (document.activeElement as HTMLElement | null) ?? null
      skipFocusRestore = false
      data.value = null
      statusMsg.value = ''
      errorText.value = ''
      confirmTarget.value = null
      copiedEnv.value = false
      window.addEventListener('keydown', onKeydown, true)
      void nextTick(() => closeBtnEl.value?.focus())
      void loadAll()
    } else if (wasOpen) {
      window.removeEventListener('keydown', onKeydown, true)
      if (!skipFocusRestore && previouslyFocused?.isConnected) {
        const target = previouslyFocused
        void nextTick(() => target.focus())
      }
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-[260] grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="doctor-backdrop" @pointerdown.self="close">
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('webui.settings.doctorTitle', {})"
        data-testid="doctor-dialog"
        class="flex max-h-[min(780px,calc(100vh-40px))] w-[min(780px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-menu-bg)] shadow-[var(--lm-menu-shadow)]"
        @keydown.stop
      >
        <div class="flex shrink-0 items-center justify-between border-b border-[var(--lm-menu-sep)] px-5 py-3.5">
          <h3 class="lm-t-dialog font-semibold text-ink-strong">{{ t('webui.settings.doctorTitle', {}) }}</h3>
          <button
            ref="closeBtnEl"
            type="button"
            class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="doctor-close"
            @click="close"
          >
            <X :size="16" :stroke-width="1.8" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
          <div
            v-if="summary"
            class="flex items-start justify-between gap-3 rounded-[12px] border border-line bg-surface px-4 py-3"
            :data-status="summaryStatus"
            data-testid="doctor-summary"
          >
            <div class="flex min-w-0 items-start gap-2.5">
              <CircleCheck v-if="summaryStatus === 'ok'" :size="16" :stroke-width="1.8" class="mt-0.5 shrink-0 text-success" />
              <TriangleAlert v-else-if="summaryStatus === 'warning'" :size="16" :stroke-width="1.8" class="mt-0.5 shrink-0 text-amber" />
              <CircleX v-else :size="16" :stroke-width="1.8" class="mt-0.5 shrink-0 text-danger" />
              <p class="lm-t-label leading-relaxed text-ink-soft">{{ summaryText }}</p>
            </div>
            <span
              class="shrink-0 rounded-full px-2 py-0.5 lm-t-label font-medium"
              :class="summaryStatus === 'ok' ? 'bg-success/12 text-success' : summaryStatus === 'warning' ? 'bg-amber/12 text-amber' : 'bg-danger/12 text-danger'"
            >{{ statusLabelFor(summaryStatus) }}</span>
          </div>

          <div v-if="loading && !data" class="py-6 text-center lm-t-base text-muted" data-testid="doctor-loading">
            {{ t('webui.settings.runningChecks', {}) }}
          </div>

          <template v-else>
            <div v-for="view in diagnosticViews" :key="view.item.id" class="rounded-[12px] border border-line bg-surface px-4 py-3" :data-testid="`doctor-item-${view.item.id}`">
              <div class="flex items-start gap-2.5">
                <CircleCheck v-if="view.item.status === 'ok'" :size="16" :stroke-width="1.8" class="mt-0.5 shrink-0 text-success" />
                <TriangleAlert v-else-if="view.item.status === 'warning'" :size="16" :stroke-width="1.8" class="mt-0.5 shrink-0 text-amber" />
                <CircleX v-else :size="16" :stroke-width="1.8" class="mt-0.5 shrink-0 text-danger" />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="lm-t-base font-semibold text-ink">{{ view.title }}</span>
                    <span class="lm-t-label font-medium text-subtle">{{ view.statusLabel }}</span>
                  </div>
                  <p class="mt-0.5 break-words lm-t-label leading-relaxed text-ink-soft">{{ view.item.summary }}</p>
                  <ul v-if="view.lines.length" class="mt-2 space-y-1 border-l-2 border-line pl-3 lm-t-label text-muted">
                    <li v-for="(line, li) in view.lines" :key="li" class="break-words leading-snug">{{ line }}</li>
                  </ul>

                  <div v-if="view.actions.length" class="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      v-for="action in view.actions"
                      :key="action.id"
                      type="button"
                      :data-testid="actionTestId(view.item, action.id)"
                      :data-doctor-action="action.id"
                      :disabled="loading || actionBusy"
                      class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
                      @click="onItemAction(view.item, action.id)"
                    >{{ action.label }}</button>
                  </div>

                  <div
                    v-if="confirmTarget && confirmTarget.itemId === view.item.id"
                    class="mt-3 rounded-[10px] border border-amber/30 bg-amber/10 px-3 py-2.5"
                    :data-testid="`doctor-confirm-${confirmTarget.kind}`"
                  >
                    <p class="lm-t-label font-medium text-ink">
                      {{ confirmTarget.kind === 'cache' ? t('webui.settings.rebuildConfirmPrompt', {}) : t('webui.settings.fixConflictsPrompt', {}) }}
                    </p>
                    <div class="mt-2.5 flex items-center justify-end gap-2.5">
                      <button type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink hover:bg-hover" data-testid="doctor-confirm-cancel" @click="confirmTarget = null">{{ t('common.actions.cancel', {}) }}</button>
                      <button type="button" class="h-8 rounded-lg bg-accent px-3 lm-t-label font-semibold text-accent-ink hover:opacity-90" :disabled="actionBusy" data-testid="doctor-confirm-accept" @click="runConfirmedAction">{{ t('common.actions.confirm', {}) }}</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </template>

          <div v-if="envInfo" class="mt-3 rounded-[12px] border border-line bg-surface px-4 py-3" data-testid="doctor-environment">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="lm-t-label font-semibold text-ink-soft">{{ t('settings.about.environmentTitle', {}) }}</span>
              <button type="button" class="h-7 rounded-lg border border-line px-2.5 lm-t-label text-muted hover:bg-hover hover:text-ink" data-testid="doctor-copy-env" @click="copyEnvironment">{{ copiedEnv ? t('webui.settings.copiedLabel', {}) : t('webui.settings.copyEnvBtn', {}) }}</button>
            </div>
            <div class="mt-2 grid grid-cols-1 gap-1 font-mono lm-t-label text-muted sm:grid-cols-2">
              <div>Python: {{ envInfo.python_version }}</div>
              <div v-if="envInfo.app_version">{{ t('doctor.labels.version', {}) }}: {{ envInfo.app_version }}</div>
              <div v-if="envInfo.comfyui_version">ComfyUI: {{ envInfo.comfyui_version }}</div>
              <div v-if="envInfo.frontend_version">Frontend: {{ envInfo.frontend_version }}</div>
              <div class="truncate sm:col-span-2" :title="envInfo.platform">{{ envInfo.platform }}</div>
            </div>
          </div>

        </div>

        <div class="shrink-0 border-t border-line bg-surface px-5 pt-2.5">
          <p v-if="statusMsg" role="status" class="pb-2.5 lm-t-label text-success" data-testid="doctor-status">{{ statusMsg }}</p>
          <p v-if="errorText" role="alert" class="mb-2.5 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 lm-t-label text-danger" data-testid="doctor-error">{{ errorText }}</p>
          <div class="flex flex-wrap items-center justify-end gap-2" :class="statusMsg || errorText ? 'pb-3' : 'py-3'" data-testid="doctor-footer">
            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-line-strong bg-surface px-3 lm-t-label font-medium text-ink hover:bg-hover disabled:opacity-50"
              :disabled="loading || actionBusy"
              data-testid="doctor-refresh"
              @click="loadAll()"
            >
              <RefreshCw :size="14" :stroke-width="1.8" :class="loading ? 'animate-spin' : ''" aria-hidden="true" />
              <span>{{ t('doctor.actions.runAgain', {}) }}</span>
            </button>
            <button
              type="button"
              class="h-9 rounded-[9px] bg-accent px-3.5 lm-t-label font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              :disabled="loading || actionBusy"
              data-testid="doctor-export-bundle"
              @click="onExportBundle"
            >{{ t('webui.settings.exportBundleBtn', {}) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
