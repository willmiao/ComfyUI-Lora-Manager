<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RefreshCw, TriangleAlert, X } from '@lucide/vue'
import { t } from '@/i18n'
import { checkAppUpdates, performAppUpdate, switchAppChannel, type AppUpdateCheckResult } from '@/api/updater'
import { formatChangelogItemMarkdown } from '@/lib/changelogMarkdown'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()
const ui = useUiStore()

const dialogEl = ref<HTMLElement | null>(null)
const channel = ref<'release' | 'nightly'>('release')
const savedChannel = ref<'release' | 'nightly'>('release')
const result = ref<AppUpdateCheckResult | null>(null)
const busy = ref(false)
const checking = ref(false)
const errorText = ref('')
const statusText = ref('')
const updateDone = ref(false)
const selfUpdateBlocked = ref(false)
const confirmMode = ref<'update' | 'channel' | null>(null)
const cancelConfirmEl = ref<HTMLButtonElement | null>(null)

const channelChanged = computed(() => channel.value !== savedChannel.value)

const installTypeText = computed(() => {
  const r = result.value
  if (!r || r.success === false) return ''
  if (r.has_git) {
    const branch = r.git_info?.branch || 'detached'
    const hash = r.git_info?.short_hash || ''
    return `Git · ${branch}${hash ? ' · ' + hash : ''}`
  }
  return t('webui.settings.zipInstallLabel', {})
})

interface ReleaseNoteGroup {
  version: string
  isLatest: boolean
  dateText: string
  items: string[]
}

interface RawReleaseEntry {
  version?: string
  changelog?: unknown
  published_at?: string
  is_latest?: boolean
}

const releaseNoteGroups = computed<ReleaseNoteGroup[]>(() => {
  const r = result.value
  if (!r || r.success === false) return []
  const toItems = (list: unknown): string[] => {
    const arr = Array.isArray(list) ? list : list ? [list] : []
    return arr.map((it) => formatChangelogItemMarkdown(it)).filter((html) => html.length > 0)
  }
  const rawReleases = (r as AppUpdateCheckResult & { releases?: RawReleaseEntry[] }).releases
  if (Array.isArray(rawReleases) && rawReleases.length) {
    return rawReleases.slice(0, 5).map((rel) => {
      const dateRaw = String(rel.published_at || '')
      return {
        version: String(rel.version || ''),
        isLatest: Boolean(rel.is_latest),
        dateText: /^\d{4}-\d{2}-\d{2}/.test(dateRaw) ? dateRaw.slice(0, 10) : '',
        items: toItems(rel.changelog),
      }
    })
  }
  const items = toItems(r.changelog)
  if (!items.length) return []
  return [{
    version: String(r.latest_version || ''),
    isLatest: false,
    dateText: '',
    items,
  }]
})

function close(): void {
  if (busy.value) return
  emit('close')
}

function onKeydown(e: KeyboardEvent): void {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.stopPropagation()
    e.preventDefault()
    if (confirmMode.value) {
      confirmMode.value = null
      return
    }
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

async function runCheck(): Promise<void> {
  if (checking.value) return
  checking.value = true
  errorText.value = ''
  try {
    const res = await checkAppUpdates(channel.value === 'nightly')
    if (res && res.success === false) {
      errorText.value = res.error || 'Update check failed'
      result.value = null
    } else {
      result.value = res
    }
  } catch (e) {
    errorText.value = (e as Error)?.message || 'Could not reach update server'
  } finally {
    checking.value = false
  }
}

function selectChannel(ch: 'release' | 'nightly'): void {
  if (busy.value || checking.value || channel.value === ch) return
  channel.value = ch
  confirmMode.value = null
  statusText.value = ''
  updateDone.value = false
  void runCheck()
}

function askUpdate(): void {
  statusText.value = ''
  errorText.value = ''
  confirmMode.value = 'update'
  void Promise.resolve().then(() => cancelConfirmEl.value?.focus())
}

function askChannelSwitch(): void {
  statusText.value = ''
  errorText.value = ''
  confirmMode.value = 'channel'
  void Promise.resolve().then(() => cancelConfirmEl.value?.focus())
}

async function confirmUpdate(): Promise<void> {
  if (busy.value) return
  confirmMode.value = null
  busy.value = true
  errorText.value = ''
  statusText.value = ''
  try {
    const res = await performAppUpdate(channel.value === 'nightly')
    statusText.value = res.message || t('webui.settings.updateSuccessReload', {})
    updateDone.value = true
  } catch (e) {
    const msg = (e as Error)?.message || 'Update failed'
    errorText.value = msg
    if (msg.includes('Self-update is disabled')) selfUpdateBlocked.value = true
  } finally {
    busy.value = false
  }
}

async function confirmChannelSwitch(): Promise<void> {
  if (busy.value) return
  confirmMode.value = null
  busy.value = true
  errorText.value = ''
  try {
    await switchAppChannel(channel.value)
    savedChannel.value = channel.value
    ui.setSettings({ ...ui.settings, update_channel: channel.value })
    statusText.value = t('webui.settings.updateSuccessReload', {})
    updateDone.value = true
    await runCheck()
  } catch (e) {
    const msg = (e as Error)?.message || 'Channel switch failed'
    errorText.value = msg
    if (msg.includes('Self-update is disabled')) selfUpdateBlocked.value = true
  } finally {
    busy.value = false
  }
}

function reloadPage(): void {
  window.location.reload()
}

watch(() => props.open, (open) => {
  if (open) {
    const raw = String(ui.settings.update_channel || 'release')
    savedChannel.value = raw === 'nightly' ? 'nightly' : 'release'
    channel.value = savedChannel.value
    result.value = null
    errorText.value = ''
    statusText.value = ''
    confirmMode.value = null
    updateDone.value = false
    selfUpdateBlocked.value = false
    window.addEventListener('keydown', onKeydown, true)
    void runCheck()
  } else {
    window.removeEventListener('keydown', onKeydown, true)
  }
}, { immediate: true })

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-[260] grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="app-update-backdrop" @pointerdown.self="close">
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('webui.settings.updatesTitle', {})"
        data-testid="app-update-dialog"
        class="flex max-h-[min(760px,calc(100vh-48px))] w-[min(640px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-menu-bg)] shadow-[var(--lm-menu-shadow)]"
        @keydown.stop
      >
        <div class="flex items-center justify-between border-b border-[var(--lm-menu-sep)] px-5 py-3.5">
          <h3 class="text-[16px] font-semibold text-ink-strong">{{ t('webui.settings.updatesTitle', {}) }}</h3>
          <button type="button" class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-50" :disabled="busy" :aria-label="t('common.actions.close', {})" data-testid="app-update-close" @click="close">
            <X :size="16" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <!-- Channel selector -->
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="text-[13px] font-medium text-ink">{{ t('webui.settings.channelLabel', {}) }}</span>
            <div class="flex items-center gap-2" role="group" :aria-label="t('webui.settings.channelLabel', {})">
              <button type="button" class="h-8 rounded-lg border px-3 text-[12.5px] font-medium transition-colors disabled:opacity-50" :disabled="busy || checking" :class="channel === 'release' ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-muted hover:bg-hover'" :aria-pressed="channel === 'release' ? 'true' : 'false'" data-testid="app-update-channel-release" @click="selectChannel('release')">{{ t('webui.settings.channelRelease', {}) }}</button>
              <button type="button" class="h-8 rounded-lg border px-3 text-[12.5px] font-medium transition-colors disabled:opacity-50" :disabled="busy || checking" :class="channel === 'nightly' ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-muted hover:bg-hover'" :aria-pressed="channel === 'nightly' ? 'true' : 'false'" data-testid="app-update-channel-nightly" @click="selectChannel('nightly')">{{ t('webui.settings.channelNightly', {}) }}</button>
            </div>
          </div>

          <!-- Version summary -->
          <div class="rounded-[12px] border border-line bg-surface px-4 py-3">
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <div class="text-[12px] text-muted">{{ t('webui.settings.currentVersionLabel', {}) }}</div>
                <div class="mt-0.5 font-mono text-[14px] font-semibold text-ink" data-testid="app-update-current-version">{{ result?.current_version || '—' }}</div>
              </div>
              <div>
                <div class="text-[12px] text-muted">{{ t('webui.settings.latestVersionLabel', {}) }}</div>
                <div class="mt-0.5 font-mono text-[14px] font-semibold text-ink" data-testid="app-update-latest-version">{{ result?.latest_version || '—' }}</div>
              </div>
            </div>
            <div v-if="installTypeText" class="mt-3 flex items-center justify-between gap-3 border-t border-line pt-2.5 text-[12px] text-muted" data-testid="app-update-install-type">
              <span>{{ t('webui.settings.installModeLabel', {}) }}</span>
              <span class="truncate font-mono text-[11.5px] text-ink-soft" :title="installTypeText">{{ installTypeText }}</span>
            </div>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <span v-if="checking" class="text-[12.5px] text-muted" data-testid="app-update-checking">{{ t('webui.settings.checkingUpdates', {}) }}</span>
              <span v-else-if="result && result.update_available" class="inline-flex items-center rounded-full bg-accent-soft px-2.5 py-1 text-[12px] font-semibold text-accent" data-testid="app-update-available-badge">{{ t('webui.settings.updateAvailableLabel', {}) }}</span>
              <span v-else-if="result && !errorText" class="inline-flex items-center rounded-full bg-success/12 px-2.5 py-1 text-[12px] font-medium text-success" data-testid="app-update-uptodate-badge">{{ t('webui.settings.upToDate', {}) }}</span>
              <button type="button" class="ml-auto inline-flex h-7 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12px] text-muted hover:bg-hover hover:text-ink disabled:opacity-50" :disabled="checking || busy" data-testid="app-update-recheck" @click="runCheck">
                <RefreshCw :size="12" :class="checking ? 'animate-spin' : ''" />
                <span>{{ t('webui.settings.checkAgain', {}) }}</span>
              </button>
            </div>
          </div>

          <!-- Release notes: sanitized inline markdown grouped by release version -->
          <div v-if="result && (releaseNoteGroups.length || !checking)" class="rounded-[12px] border border-line bg-surface px-4 py-3" data-testid="app-update-changelog">
            <div v-if="!releaseNoteGroups.length" class="text-[12px] text-muted">{{ t('update.noChangelogAvailable', {}) }}</div>
            <div v-else class="max-h-[260px] space-y-3 overflow-y-auto pr-1">
              <section v-for="(group, gi) in releaseNoteGroups" :key="group.version + '-' + gi" class="space-y-1.5" :data-testid="`app-update-release-${gi}`">
                <div class="flex flex-wrap items-center gap-2">
                  <span v-if="group.isLatest" class="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">{{ t('update.latestBadge', {}) }}</span>
                  <span class="font-mono text-[12.5px] font-semibold text-ink-strong">{{ t('common.status.version', {}) }} {{ group.version }}</span>
                  <span v-if="group.dateText" class="text-[11.5px] text-subtle">{{ group.dateText }}</span>
                </div>
                <ul class="list-disc space-y-1.5 pl-4 text-[12.5px] leading-relaxed text-ink-soft [&_strong]:font-semibold [&_strong]:text-ink [&_em]:italic [&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[11.5px] [&_code]:text-ink [&_a]:text-accent [&_a]:underline">
                  <li v-for="(html, ii) in group.items" :key="ii" v-html="html" />
                </ul>
              </section>
            </div>
          </div>

          <!-- Channel switch warning when selected channel differs from installed channel -->
          <div v-if="channelChanged" class="flex items-start gap-2.5 rounded-[12px] border border-amber/30 bg-amber/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber" data-testid="app-update-channel-notice">
            <TriangleAlert :size="15" class="mt-0.5 shrink-0" />
            <div class="flex-1">
              <p>{{ t('webui.settings.channelSwitchWarning', {}) }}</p>
              <button type="button" class="mt-2 h-8 rounded-lg border border-amber/40 bg-surface px-3 text-[12px] font-semibold text-amber hover:bg-hover disabled:opacity-50" :disabled="busy || selfUpdateBlocked" data-testid="app-update-switch-channel" @click="askChannelSwitch">{{ t('webui.settings.switchChannelBtn', {}) }}</button>
            </div>
          </div>

          <!-- Confirm step (Cancel left of Confirm) -->
          <div v-if="confirmMode" class="rounded-[12px] border border-line-strong bg-surface px-4 py-3" :data-testid="`app-update-confirm-${confirmMode}`">
            <p class="text-[13px] font-medium text-ink">{{ t('webui.settings.updateConfirmPrompt', {}) }}</p>
            <div class="mt-3 flex items-center justify-end gap-2.5">
              <button ref="cancelConfirmEl" type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover" data-testid="app-update-confirm-cancel" @click="confirmMode = null">{{ t('common.actions.cancel', {}) }}</button>
              <button v-if="confirmMode === 'update'" type="button" class="h-9 rounded-[9px] bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink hover:opacity-90" data-testid="app-update-confirm-accept" @click="confirmUpdate">{{ t('webui.settings.confirmUpdateBtn', {}) }}</button>
              <button v-else type="button" class="h-9 rounded-[9px] bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink hover:opacity-90" data-testid="app-update-channel-confirm-accept" @click="confirmChannelSwitch">{{ t('webui.settings.switchChannelBtn', {}) }}</button>
            </div>
          </div>

          <p v-if="busy && !statusText" role="status" class="text-[12.5px] font-medium text-accent" data-testid="app-update-progress">{{ t('webui.settings.downloadingUpdate', {}) }}</p>
          <p v-if="statusText" role="status" class="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-[12.5px] text-success" data-testid="app-update-status">{{ statusText }}</p>
          <p v-if="errorText" role="alert" class="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12.5px] text-danger" data-testid="app-update-error">{{ errorText }}</p>
        </div>

        <div class="flex items-center justify-between gap-3 border-t border-[var(--lm-menu-sep)] px-5 py-3">
          <span class="text-[12px] text-subtle">LoRA Manager</span>
          <div class="flex items-center gap-2.5">
            <button v-if="!updateDone" type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-3.5 text-[13px] font-medium text-ink hover:bg-hover" data-testid="app-update-cancel" @click="close">{{ t('common.actions.cancel', {}) }}</button>
            <button v-if="updateDone" type="button" class="h-9 rounded-[9px] bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-90" data-testid="app-update-reload" @click="reloadPage">{{ t('webui.settings.reloadPageBtn', {}) }}</button>
            <button v-else type="button" class="h-9 rounded-[9px] bg-accent px-4 text-[13px] font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50" :disabled="busy || checking || selfUpdateBlocked" data-testid="app-update-now" @click="askUpdate">{{ busy ? t('webui.settings.downloadingUpdate', {}) : t('webui.settings.updateNowBtn', {}) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
