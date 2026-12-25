<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { CheckCircle2, RefreshCw, TriangleAlert, X, XCircle } from '@lucide/vue'
import { t } from '@/i18n'
import {
  exportDoctorBundleZip,
  fetchDoctorDiagnostics,
  fetchEnvironmentInfo,
  repairDoctorCache,
  resolveDoctorFilenameConflicts,
  type DoctorDiagnosticsResponse,
  type EnvironmentInfo,
} from '@/api/doctor'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; openSettings: [section: string] }>()

const dialogEl = ref<HTMLElement | null>(null)
const loading = ref(false)
const actionBusy = ref(false)
const data = ref<DoctorDiagnosticsResponse | null>(null)
const envInfo = ref<EnvironmentInfo | null>(null)
const statusMsg = ref('')
const errorText = ref('')
const confirmAction = ref<'cache' | 'conflicts' | null>(null)
const copiedEnv = ref(false)
const confirmCancelEl = ref<HTMLButtonElement | null>(null)

const summary = computed(() => data.value?.summary)
const diagnostics = computed(() => data.value?.diagnostics || [])

function close(): void {
  if (actionBusy.value) return
  emit('close')
}

function onKeydown(e: KeyboardEvent): void {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.stopPropagation()
    e.preventDefault()
    if (confirmAction.value) { confirmAction.value = null; return }
    close()
    return
  }
  if (e.key === 'Tab' && dialogEl.value) {
    const focusables = Array.from(dialogEl.value.querySelectorAll<HTMLElement>('button, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled'))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement as HTMLElement | null
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
  }
}

async function loadAll(): Promise<void> {
  if (loading.value) return
  loading.value = true
  errorText.value = ''
  try {
    const [diag, env] = await Promise.all([fetchDoctorDiagnostics(), fetchEnvironmentInfo()])
    data.value = diag
    envInfo.value = env
  } catch (e) {
    errorText.value = (e as Error)?.message || 'Diagnostics failed'
  } finally {
    loading.value = false
  }
}

function formattedDetails(details: string[]): string[] {
  const lines: string[] = []
  for (const raw of details.slice(0, 8)) {
    const trimmed = (raw || '').trim()
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) {
          for (const entry of parsed.slice(0, 6)) {
            if (entry && typeof entry === 'object') {
              const rec = entry as Record<string, unknown>
              if (rec.label || rec.message) lines.push(`${rec.label ? String(rec.label) + ': ' : ''}${rec.message ? String(rec.message) : ''}`)
              else lines.push(JSON.stringify(entry))
            } else lines.push(String(entry))
          }
          continue
        }
        if (parsed && typeof parsed === 'object') {
          const rec = parsed as Record<string, unknown>
          lines.push(Object.entries(rec).map(([k, v]) => `${k}: ${String(v)}`).join(' · '))
          continue
        }
      } catch { /* keep raw line */ }
    }
    lines.push(raw)
  }
  return lines
}

function askConfirm(which: 'cache' | 'conflicts'): void {
  errorText.value = ''
  statusMsg.value = ''
  confirmAction.value = which
  void Promise.resolve().then(() => confirmCancelEl.value?.focus())
}

async function runConfirmedAction(): Promise<void> {
  const action = confirmAction.value
  if (!action || actionBusy.value) return
  confirmAction.value = null
  actionBusy.value = true
  errorText.value = ''
  statusMsg.value = ''
  try {
    if (action === 'cache') {
      await repairDoctorCache()
      statusMsg.value = t('webui.settings.repairedOkLabel', {})
    } else {
      const res = await resolveDoctorFilenameConflicts()
      statusMsg.value = `${res?.count ?? 0} ${t('webui.settings.renamedFilesLabel', {})}`
    }
    await loadAll()
  } catch (e) {
    errorText.value = (e as Error)?.message || 'Action failed'
  } finally {
    actionBusy.value = false
  }
}

async function onExportBundle(): Promise<void> {
  if (actionBusy.value) return
  actionBusy.value = true
  errorText.value = ''
  try {
    await exportDoctorBundleZip()
    statusMsg.value = 'Support bundle exported.'
  } catch (e) {
    errorText.value = (e as Error)?.message || 'Export failed'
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

function onItemAction(actionId: string): void {
  if (actionId === 'open-settings') {
    emit('openSettings', 'library')
  }
}

watch(() => props.open, (open) => {
  if (open) {
    data.value = null
    statusMsg.value = ''
    errorText.value = ''
    confirmAction.value = null
    copiedEnv.value = false
    window.addEventListener('keydown', onKeydown, true)
    void loadAll()
  } else {
    window.removeEventListener('keydown', onKeydown, true)
  }
}, { immediate: true })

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
        <div class="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div class="flex items-center gap-2.5">
            <h3 class="text-[16px] font-semibold text-ink-strong">{{ t('webui.settings.doctorTitle', {}) }}</h3>
            <span v-if="summary" class="font-mono text-[11.5px] text-subtle" data-testid="doctor-summary-counts">{{ summary.error_count || 0 }} {{ t('webui.settings.errorsWord', {}) }} · {{ summary.warning_count || 0 }} {{ t('webui.settings.warningsWord', {}) }}</span>
          </div>
          <button type="button" class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink" :aria-label="t('common.actions.close', {})" data-testid="doctor-close" @click="close">
            <X :size="16" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
          <div v-if="loading" class="py-6 text-center text-[13px] text-muted" data-testid="doctor-loading">{{ t('webui.settings.runningChecks', {}) }}</div>
          <template v-else>
            <div v-for="item in diagnostics" :key="item.id" class="rounded-[12px] border border-line bg-surface px-4 py-3" :data-testid="`doctor-item-${item.id}`">
              <div class="flex items-start gap-2.5">
                <CheckCircle2 v-if="item.status === 'ok'" :size="16" class="mt-0.5 shrink-0 text-success" />
                <TriangleAlert v-else-if="item.status === 'warning'" :size="16" class="mt-0.5 shrink-0 text-amber" />
                <XCircle v-else :size="16" class="mt-0.5 shrink-0 text-danger" />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="text-[13px] font-semibold text-ink">{{ item.title }}</span>
                    <button v-if="(item.actions || []).some((a) => a.id === 'open-settings')" type="button" class="text-[12px] font-medium text-accent hover:underline" :data-testid="`doctor-open-settings-${item.id}`" @click="onItemAction('open-settings')">{{ t('webui.settings.openAction', {}) }}</button>
                  </div>
                  <p class="mt-0.5 text-[12.5px] leading-relaxed text-ink-soft">{{ item.summary }}</p>
                  <ul v-if="item.details && item.details.length" class="mt-2 space-y-1 border-l-2 border-line pl-3 text-[12px] text-muted">
                    <li v-for="(line, li) in formattedDetails(item.details)" :key="li" class="leading-snug">{{ line }}</li>
                  </ul>
                </div>
              </div>
            </div>
          </template>

          <!-- Environment summary card -->
          <div v-if="envInfo" class="mt-3 rounded-[12px] border border-line bg-surface px-4 py-3" data-testid="doctor-environment">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[12.5px] font-semibold text-ink-soft">{{ t('settings.about.environmentTitle', {}) }}</span>
              <button type="button" class="h-7 rounded-lg border border-line px-2.5 text-[12px] text-muted hover:bg-hover hover:text-ink" data-testid="doctor-copy-env" @click="copyEnvironment">{{ copiedEnv ? t('webui.settings.copiedLabel', {}) : t('webui.settings.copyEnvBtn', {}) }}</button>
            </div>
            <div class="mt-2 grid grid-cols-1 gap-1 font-mono text-[11.5px] text-muted sm:grid-cols-2">
              <div>Python: {{ envInfo.python_version }}</div>
              <div v-if="envInfo.app_version">Version: {{ envInfo.app_version }}</div>
              <div v-if="envInfo.comfyui_version">ComfyUI: {{ envInfo.comfyui_version }}</div>
              <div v-if="envInfo.frontend_version">Frontend: {{ envInfo.frontend_version }}</div>
              <div class="sm:col-span-2 truncate" :title="envInfo.platform">{{ envInfo.platform }}</div>
            </div>
          </div>

          <!-- Inline confirm for potentially mutating actions -->
          <div v-if="confirmAction" class="rounded-[12px] border border-amber/30 bg-amber/10 px-4 py-3" :data-testid="`doctor-confirm-${confirmAction}`">
            <p class="text-[12.5px] font-medium text-ink">{{ confirmAction === 'cache' ? t('webui.settings.rebuildConfirmPrompt', {}) : t('webui.settings.fixConflictsPrompt', {}) }}</p>
            <div class="mt-3 flex items-center justify-end gap-2.5">
              <button ref="confirmCancelEl" type="button" class="h-8 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover" data-testid="doctor-confirm-cancel" @click="confirmAction = null">{{ t('common.actions.cancel', {}) }}</button>
              <button type="button" class="h-8 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-ink hover:opacity-90" data-testid="doctor-confirm-accept" @click="runConfirmedAction">{{ t('common.actions.confirm', {}) }}</button>
            </div>
          </div>

          <p v-if="statusMsg" role="status" class="text-[12.5px] text-success" data-testid="doctor-status">{{ statusMsg }}</p>
          <p v-if="errorText" role="alert" class="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="doctor-error">{{ errorText }}</p>
        </div>

        <div class="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
          <button type="button" class="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="loading || actionBusy" data-testid="doctor-refresh" @click="loadAll">
            <RefreshCw :size="13" :class="loading ? 'animate-spin' : ''" />
            <span>{{ t('webui.settings.runRefresh', {}) }}</span>
          </button>
          <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="actionBusy" data-testid="doctor-rebuild-cache" @click="askConfirm('cache')">{{ t('webui.settings.rebuildCacheBtn', {}) }}</button>
          <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="actionBusy" data-testid="doctor-fix-conflicts" @click="askConfirm('conflicts')">{{ t('webui.settings.fixConflictsBtn', {}) }}</button>
          <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="actionBusy" data-testid="doctor-export-bundle" @click="onExportBundle">{{ t('webui.settings.exportBundleBtn', {}) }}</button>
          <button type="button" class="ml-auto h-9 rounded-[9px] bg-accent px-4 text-[12.5px] font-semibold text-accent-ink hover:opacity-90" data-testid="doctor-done" @click="emit('close')">{{ t('common.actions.done', {}) }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
