<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RefreshCw, TriangleAlert, X } from '@lucide/vue'
import { t } from '@/i18n'
import { performAppUpdate, switchAppChannel, type AppUpdateCheckResult } from '@/api/updater'
import { saveAppSettings } from '@/api/lora'
import { formatChangelogItemMarkdown } from '@/lib/changelogMarkdown'
import { buildReleaseNoteGroups, type ReleaseNoteGroup } from '@/lib/updateReleaseNotes'
import { filterReleaseGroupsAfter, saveUpdateRecap } from '@/lib/updateRecap'
import { useUiStore } from '@/stores/ui'
import { useAppUpdateStore, type UpdateChannel } from '@/stores/appUpdate'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()
const ui = useUiStore()
const appUpdate = useAppUpdateStore()

const dialogEl = ref<HTMLElement | null>(null)
const channel = ref<UpdateChannel>('release')
const busy = ref(false)
const statusText = ref('')
const errorText = ref('')
const updateDone = ref(false)
const selfUpdateBlocked = ref(false)
const confirmMode = ref<'update' | 'channel' | null>(null)
const cancelConfirmEl = ref<HTMLButtonElement | null>(null)
let previouslyFocused: HTMLElement | null = null

const result = computed<AppUpdateCheckResult | null>(() => appUpdate.results[channel.value] || null)
const checking = computed(() => appUpdate.checking[channel.value])
const anyChecking = computed(() => appUpdate.checking.release || appUpdate.checking.nightly)
const checkError = computed(() => appUpdate.errors[channel.value] || '')
const displayError = computed(() => errorText.value || checkError.value)
const savedChannel = computed<UpdateChannel>(() => appUpdate.savedChannel)
const channelChanged = computed(() => channel.value !== savedChannel.value)
const isNightly = computed(() => channel.value === 'nightly' || Boolean(result.value?.nightly))
const latestLabel = computed(() =>
  isNightly.value ? t('update.latestMain', {}) : t('webui.settings.latestVersionLabel', {}),
)

const installTypeText = computed(() => {
  const r = result.value
  if (!r || r.success === false) return ''
  return r.has_git ? 'Git' : t('webui.settings.zipInstallLabel', {})
})

const commitText = computed(() => {
  const r = result.value
  if (!r || r.success === false || !r.has_git) return ''
  const info = r.git_info || {}
  const hash = String(info.short_hash || '')
  if (!hash || hash === 'unknown' || hash === 'stable') return ''
  const date = String(info.commit_date || '')
  return date && date !== 'unknown' ? `${hash} · ${date}` : hash
})

const latestDetailText = computed(() => {
  const r = result.value
  if (!r || r.success === false || !isNightly.value) return ''
  const remote = String(r.latest_version || '')
  if (!remote) return ''
  const remoteHash = remote.startsWith('main-') ? remote.slice('main-'.length) : remote
  return r.commit_date ? `${remoteHash} · ${r.commit_date}` : remoteHash
})

const latestStatusText = computed(() => {
  const r = result.value
  if (!r || r.success === false) return '—'
  if (!isNightly.value) return r.latest_version || '—'
  const remote = String(r.latest_version || '')
  if (!remote) return '—'
  const remoteHash = remote.startsWith('main-') ? remote.slice('main-'.length) : remote
  const rawLocal = String(r.git_info?.short_hash || '')
  const localHash = rawLocal && rawLocal !== 'unknown' && rawLocal !== 'stable' ? rawLocal : ''
  const behind = Number(r.behind_by || 0)
  if (behind > 0) {
    return behind === 1
      ? t('webui.settings.nightlyBehindOne', {})
      : t('webui.settings.nightlyBehindMany', { count: behind })
  }
  if (r.update_available === false) {
    return t('webui.settings.upToDate', {})
  }
  if (localHash && remoteHash && localHash !== remoteHash) {
    return t('webui.settings.nightlyBehindMain', {})
  }
  return t('webui.settings.upToDate', {})
})

const releaseNoteGroups = computed<ReleaseNoteGroup[]>(() => {
  return buildReleaseNoteGroups(result.value, isNightly.value).map((group) => ({
    ...group,
    items: group.items
      .map((item) => formatChangelogItemMarkdown(item))
      .filter((html) => html.length > 0),
  }))
})

const recentMainCommits = computed(() => {
  const r = result.value
  if (!r || r.success === false || !isNightly.value) return []
  if (r.update_available !== false) return []
  const commits = Array.isArray(r.recent_commits) ? r.recent_commits : []
  return commits
    .filter((commit) => commit && typeof commit.hash === 'string' && typeof commit.subject === 'string')
    .map((commit) => ({
      hash: commit.hash,
      subject: commit.subject,
      date: typeof commit.date === 'string' ? commit.date : '',
    }))
})

const recentMainVersion = computed(() => {
  const remote = String(result.value?.latest_version || '')
  return remote.startsWith('main-') ? remote.slice('main-'.length) : remote
})

const changelogHeading = computed(() =>
  recentMainCommits.value.length > 0 && releaseNoteGroups.value.length === 0
    ? t('update.recentChangesOnMain', {})
    : t('update.changelog', {}),
)

const showChangelogCard = computed(() => {
  const r = result.value
  if (!r || r.success === false) return false
  // Nightly shows the card when there are pending/fallback notes or, for an
  // up-to-date checkout, recent main commits to browse.
  if (isNightly.value) return releaseNoteGroups.value.length > 0 || recentMainCommits.value.length > 0
  return releaseNoteGroups.value.length > 0 || !checking.value
})

const changelogGithubUrl = computed(() => {
  const r = result.value
  if (!r || r.success === false) return ''
  const repo = 'https://github.com/willmiao/ComfyUI-Lora-Manager'
  const latest = String(r.latest_version || '')
  if (isNightly.value) {
    const remote = latest.startsWith('main-') ? latest.slice('main-'.length) : latest
    const rawLocal = String(r.git_info?.short_hash || '')
    const local = rawLocal && rawLocal !== 'unknown' && rawLocal !== 'stable' ? rawLocal : ''
    if (r.update_available && local && remote && Number(r.behind_by || 0) > 0) {
      return `${repo}/compare/${local}...${remote}`
    }
    return `${repo}/commits/main`
  }
  if (!latest) return ''
  return `${repo}/releases/tag/${latest.startsWith('v') ? latest : `v${latest}`}`
})

interface RecapPreview {
  groups: ReleaseNoteGroup[]
  githubUrl: string
}

function captureRecapPreview(): RecapPreview {
  return {
    groups: buildReleaseNoteGroups(result.value, isNightly.value)
      .map((group) => ({ ...group, items: [...group.items] })),
    githubUrl: changelogGithubUrl.value,
  }
}

function persistRecap(
  targetChannel: UpdateChannel,
  fromVersion: string,
  toVersion: string,
  preview: RecapPreview,
): void {
  if (!toVersion) return
  saveUpdateRecap({
    channel: targetChannel,
    fromVersion,
    toVersion,
    githubUrl: preview.githubUrl,
    groups: targetChannel === 'release'
      ? filterReleaseGroupsAfter(preview.groups, fromVersion)
      : preview.groups,
    createdAt: Date.now(),
  })
}

function close(): void {
  if (busy.value) return
  emit('close')
}

function restoreFocus(): void {
  const target = previouslyFocused
  previouslyFocused = null
  if (target && target.isConnected) {
    target.focus()
    return
  }
  // The trigger may live in a closing menu (brand dropdown); fall back to it.
  document.querySelector<HTMLElement>('[data-testid="brand-menu-trigger"]')?.focus()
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
    const focusables = Array.from(dialogEl.value.querySelectorAll<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled'))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement as HTMLElement | null
    const inside = Boolean(active && dialogEl.value.contains(active))
    if (!inside || active === dialogEl.value) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
    } else if (e.shiftKey && active === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }
}

async function runCheck(force = false): Promise<void> {
  errorText.value = ''
  await appUpdate.check(channel.value, { force })
}

function selectChannel(ch: UpdateChannel): void {
  if (busy.value || anyChecking.value || channel.value === ch) return
  channel.value = ch
  confirmMode.value = null
  statusText.value = ''
  updateDone.value = false
  errorText.value = ''
  selfUpdateBlocked.value = false
  void appUpdate.check(ch)
}

function askUpdate(): void {
  if (!result.value?.update_available) return
  statusText.value = ''
  errorText.value = ''
  confirmMode.value = 'update'
  void Promise.resolve().then(() => cancelConfirmEl.value?.focus())
}

function askChannelSwitch(): void {
  if (!channelChanged.value) return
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
  const targetChannel = channel.value
  const preview = captureRecapPreview()
  const shownCurrentVersion = String(result.value?.current_version || '')
  try {
    const res = await performAppUpdate(targetChannel === 'nightly')
    persistRecap(
      targetChannel,
      res.previous_version || shownCurrentVersion,
      res.new_version || String(result.value?.latest_version || ''),
      preview,
    )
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
  const target = channel.value
  confirmMode.value = null
  busy.value = true
  errorText.value = ''
  const preview = captureRecapPreview()
  const shownCurrentVersion = String(result.value?.current_version || '')
  try {
    const res = await switchAppChannel(target)
    persistRecap(
      target,
      res.previous_version || shownCurrentVersion,
      res.new_version || '',
      preview,
    )
    ui.setSettings({ ...ui.settings, update_channel: target })
    try {
      await saveAppSettings({ update_channel: target })
    } catch (persistError) {
      console.warn('[webui] Failed to persist update channel', persistError)
    }
    statusText.value = t('webui.settings.updateSuccessReload', {})
    updateDone.value = true
    await appUpdate.check(target, { force: true })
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
    previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    channel.value = savedChannel.value
    statusText.value = ''
    errorText.value = ''
    confirmMode.value = null
    updateDone.value = false
    selfUpdateBlocked.value = false
    window.addEventListener('keydown', onKeydown, true)
    void appUpdate.check(channel.value)
    void nextTick(() => dialogEl.value?.focus())
  } else {
    window.removeEventListener('keydown', onKeydown, true)
    restoreFocus()
  }
}, { immediate: true })

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  restoreFocus()
})
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-[260] grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="app-update-backdrop" @pointerdown.self="close">
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-update-dialog-title"
        tabindex="-1"
        data-testid="app-update-dialog"
        class="flex max-h-[min(760px,calc(100vh-48px))] w-[min(640px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-menu-bg)] shadow-[var(--lm-menu-shadow)] outline-none"
        @keydown.stop
      >
        <div class="flex items-center justify-between border-b border-[var(--lm-menu-sep)] px-5 py-3.5">
          <h3 id="app-update-dialog-title" class="lm-t-dialog font-semibold text-ink-strong" data-testid="app-update-title">{{ t('update.tabs.updates', {}) }}</h3>
          <button type="button" class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink disabled:opacity-50" :disabled="busy" :aria-label="t('common.actions.close', {})" data-testid="app-update-close" @click="close">
            <X :size="16" :stroke-width="1.8" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
          <!-- Channel selector -->
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="lm-t-base font-medium text-ink">{{ t('webui.settings.channelLabel', {}) }}</span>
            <div class="inline-flex items-center rounded-[10px] border border-line bg-surface p-0.5" role="group" :aria-label="t('webui.settings.channelLabel', {})">
              <button type="button" class="lm-t-label h-8 rounded-lg border px-3 font-medium transition-colors disabled:opacity-50" :disabled="busy || anyChecking" :class="channel === 'release' ? 'border-accent-border bg-accent-soft text-accent' : 'border-transparent text-muted hover:bg-hover hover:text-ink'" :aria-pressed="channel === 'release' ? 'true' : 'false'" data-testid="app-update-channel-release" @click="selectChannel('release')">{{ t('webui.settings.channelRelease', {}) }}</button>
              <button type="button" class="lm-t-label h-8 rounded-lg border px-3 font-medium transition-colors disabled:opacity-50" :disabled="busy || anyChecking" :class="channel === 'nightly' ? 'border-accent-border bg-accent-soft text-accent' : 'border-transparent text-muted hover:bg-hover hover:text-ink'" :aria-pressed="channel === 'nightly' ? 'true' : 'false'" data-testid="app-update-channel-nightly" @click="selectChannel('nightly')">{{ t('webui.settings.channelNightly', {}) }}</button>
            </div>
          </div>

          <!-- Channel switch notice stays above the changelog so it is never below the fold -->
          <div v-if="channelChanged && confirmMode !== 'channel'" class="lm-t-label flex items-start gap-2.5 rounded-[12px] border border-amber/30 bg-amber/10 px-3.5 py-2.5 leading-relaxed text-amber" data-testid="app-update-channel-notice">
            <TriangleAlert :size="14" :stroke-width="1.8" class="mt-0.5 shrink-0" />
            <p class="flex-1">{{ t('webui.settings.channelSwitchWarning', {}) }}</p>
          </div>

          <!-- Version summary -->
          <div class="rounded-[12px] border border-line bg-surface px-4 py-3">
            <dl class="space-y-2">
              <div class="flex items-baseline justify-between gap-4">
                <dt class="lm-t-label shrink-0 text-muted">{{ t('webui.settings.currentVersionLabel', {}) }}</dt>
                <dd class="lm-t-base m-0 text-right font-mono font-medium text-ink" data-testid="app-update-current-version">{{ result?.current_version || '—' }}</dd>
              </div>
              <div class="flex items-baseline justify-between gap-4">
                <dt class="lm-t-label shrink-0 text-muted" data-testid="app-update-latest-label">{{ latestLabel }}</dt>
                <dd class="lm-t-base m-0 min-w-0 text-right font-medium text-ink" data-testid="app-update-latest-version">
                  <template v-if="isNightly && result && latestDetailText">{{ latestStatusText }} <span class="lm-t-label whitespace-nowrap font-mono font-normal text-subtle">({{ latestDetailText }})</span></template>
                  <span v-else :class="isNightly && result ? '' : 'font-mono'">{{ latestStatusText }}</span>
                </dd>
              </div>
            </dl>
            <div v-if="installTypeText" class="lm-t-label mt-3 space-y-1.5 border-t border-line pt-2.5">
              <div class="flex items-center justify-between gap-3" data-testid="app-update-install-type">
                <span class="text-muted">{{ t('webui.settings.installModeLabel', {}) }}</span>
                <span class="text-right text-ink-soft">{{ installTypeText }}</span>
              </div>
              <div v-if="commitText" class="flex items-center justify-between gap-3" data-testid="app-update-commit">
                <span class="text-muted">{{ t('update.commit', {}) }}</span>
                <span class="lm-t-label truncate text-right font-mono text-ink-soft">{{ commitText }}</span>
              </div>
            </div>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <span v-if="checking" class="lm-t-label text-muted" data-testid="app-update-checking">{{ t('webui.settings.checkingUpdates', {}) }}</span>
              <span v-else-if="result && result.update_available" class="lm-t-label inline-flex items-center rounded-full bg-accent-soft px-2.5 py-1 font-semibold text-accent" data-testid="app-update-available-badge">{{ t('webui.settings.updateAvailableLabel', {}) }}</span>
              <span v-else-if="result && !checkError" class="lm-t-label inline-flex items-center rounded-full bg-success/12 px-2.5 py-1 font-medium text-success" data-testid="app-update-uptodate-badge">{{ t('webui.settings.upToDate', {}) }}</span>
              <button type="button" class="lm-t-label ml-auto inline-flex h-7 items-center gap-1.5 rounded-lg border border-line px-2.5 text-muted hover:bg-hover hover:text-ink disabled:opacity-50" :disabled="checking || busy" data-testid="app-update-recheck" @click="runCheck(true)">
                <RefreshCw :size="12" :stroke-width="2" :class="checking ? 'animate-spin' : ''" />
                <span>{{ t('webui.settings.checkAgain', {}) }}</span>
              </button>
            </div>
          </div>

          <!-- Confirm step (Cancel left of Confirm) -->
          <div v-if="confirmMode" class="rounded-[12px] border border-line-strong bg-surface px-4 py-3" :data-testid="`app-update-confirm-${confirmMode}`">
            <p class="lm-t-base font-medium text-ink">{{ confirmMode === 'channel' ? t('webui.settings.channelSwitchWarning', {}) : t('webui.settings.updateConfirmPrompt', {}) }}</p>
            <div class="mt-3 flex items-center justify-end gap-2.5">
              <button ref="cancelConfirmEl" type="button" class="lm-t-label h-9 rounded-[9px] border border-line-strong bg-surface px-3.5 font-medium text-ink-soft hover:bg-hover" data-testid="app-update-confirm-cancel" @click="confirmMode = null">{{ t('common.actions.cancel', {}) }}</button>
              <button v-if="confirmMode === 'update'" type="button" class="lm-t-label h-9 rounded-[9px] bg-accent px-3.5 font-semibold text-accent-ink hover:opacity-90" data-testid="app-update-confirm-accept" @click="confirmUpdate">{{ t('webui.settings.confirmUpdateBtn', {}) }}</button>
              <button v-else type="button" class="lm-t-label h-9 rounded-[9px] bg-accent px-3.5 font-semibold text-accent-ink hover:opacity-90" data-testid="app-update-channel-confirm-accept" @click="confirmChannelSwitch">{{ t('webui.settings.switchChannelBtn', {}) }}</button>
            </div>
          </div>

          <!-- Release notes: sanitized inline markdown grouped by release version -->
          <div v-if="showChangelogCard" class="rounded-[12px] border border-line bg-surface px-4 py-3" data-testid="app-update-changelog">
            <div class="mb-3 flex items-center justify-between gap-3">
              <span class="lm-t-label font-medium text-muted" data-testid="app-update-changelog-heading">{{ changelogHeading }}</span>
              <a v-if="changelogGithubUrl" :href="changelogGithubUrl" target="_blank" rel="noopener noreferrer" class="lm-t-label text-accent hover:underline" data-testid="app-update-github-link">{{ t('update.viewOnGitHub', {}) }}</a>
            </div>
            <div v-if="!releaseNoteGroups.length && !recentMainCommits.length" class="lm-t-label text-muted">{{ t('update.noChangelogAvailable', {}) }}</div>
            <div v-else-if="recentMainCommits.length" class="space-y-2" data-testid="app-update-recent-commits">
              <div class="flex flex-wrap items-center gap-2">
                <span class="lm-t-base font-medium text-ink-soft">{{ t('update.latestMain', {}) }} · <span class="font-mono font-medium text-ink">{{ recentMainVersion }}</span></span>
                <span v-if="result?.commit_date" class="lm-t-label text-subtle">{{ result.commit_date }}</span>
              </div>
              <ul class="lm-prose list-disc space-y-2 pl-4 text-ink-soft marker:text-subtle">
                <li v-for="commit in recentMainCommits" :key="commit.hash" class="flex items-baseline justify-between gap-3" data-testid="app-update-recent-commit">
                  <span class="min-w-0">{{ commit.subject }}</span>
                  <span class="lm-t-label shrink-0 whitespace-nowrap font-mono text-subtle">{{ commit.hash }}<template v-if="commit.date"> · {{ commit.date }}</template></span>
                </li>
              </ul>
            </div>
            <div v-else class="space-y-5">
              <section v-for="(group, gi) in releaseNoteGroups" :key="group.version + '-' + gi" class="space-y-2" :data-testid="`app-update-release-${gi}`">
                <div class="flex flex-wrap items-center gap-2">
                  <span v-if="group.isLatest" class="lm-t-badge rounded-full bg-accent-soft px-2 py-0.5 font-semibold text-accent">{{ t('update.latestBadge', {}) }}</span>
                  <span v-if="group.nightly" class="lm-t-base font-medium text-ink-soft">{{ t('update.latestMain', {}) }} · <span class="font-mono font-medium text-ink">{{ group.version }}</span></span>
                  <span v-else class="lm-t-base font-medium text-ink-soft">{{ t('common.status.version') }} <span class="font-mono font-medium text-ink">{{ group.version }}</span></span>
                  <span v-if="group.dateText" class="lm-t-label text-subtle">{{ group.dateText }}</span>
                </div>
                <ul class="lm-prose list-disc space-y-2 pl-4 text-ink-soft marker:text-subtle [&_strong]:font-medium [&_strong]:text-ink [&_em]:italic [&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_code]:text-ink [&_a]:text-accent [&_a]:underline">
                  <li v-for="(html, ii) in group.items" :key="ii" v-html="html" />
                </ul>
              </section>
            </div>
          </div>

          <p v-if="busy && !statusText" role="status" class="lm-t-label font-medium text-accent" data-testid="app-update-progress">{{ t('webui.settings.downloadingUpdate', {}) }}</p>
          <p v-if="statusText" role="status" class="lm-t-label rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-success" data-testid="app-update-status">{{ statusText }}</p>
          <p v-if="displayError" role="alert" class="lm-t-label rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-danger" data-testid="app-update-error">{{ displayError }}</p>
        </div>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--lm-menu-sep)] px-5 py-3" data-testid="app-update-footer">
          <button
            type="button"
            role="switch"
            :aria-checked="appUpdate.notificationsEnabled ? 'true' : 'false'"
            class="flex min-h-[32px] items-center gap-2 rounded-lg text-left lm-t-label text-muted transition-colors outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
            data-testid="app-update-notifications"
            @click="appUpdate.setNotificationsEnabled(!appUpdate.notificationsEnabled)"
          >
            <span
              aria-hidden="true"
              class="relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors"
              :class="appUpdate.notificationsEnabled ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2'"
            >
              <span
                class="absolute left-[2px] top-[2px] size-4 rounded-full transition-transform duration-150"
                :class="appUpdate.notificationsEnabled ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-muted'"
              />
            </span>
            <span>{{ t('update.showNotifications', {}) }}</span>
          </button>
          <div class="ml-auto flex items-center gap-2.5">
            <button v-if="!updateDone" type="button" class="lm-t-base h-9 rounded-[9px] border border-line-strong bg-surface px-3.5 font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="busy" data-testid="app-update-cancel" @click="close">{{ t('common.actions.cancel', {}) }}</button>
            <button v-if="updateDone" type="button" class="lm-t-base h-9 rounded-[9px] bg-accent px-4 font-semibold text-accent-ink hover:opacity-90" data-testid="app-update-reload" @click="reloadPage">{{ t('webui.settings.reloadPageBtn', {}) }}</button>
            <button v-else-if="channelChanged" type="button" class="lm-t-base h-9 rounded-[9px] bg-accent px-4 font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50" :disabled="busy || anyChecking || selfUpdateBlocked" data-testid="app-update-switch-channel" @click="askChannelSwitch">{{ busy ? t('webui.settings.downloadingUpdate', {}) : t('webui.settings.switchChannelBtn', {}) }}</button>
            <button v-else type="button" class="lm-t-base h-9 rounded-[9px] bg-accent px-4 font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50" :disabled="busy || checking || selfUpdateBlocked || !result?.update_available" data-testid="app-update-now" @click="askUpdate">{{ busy ? t('webui.settings.downloadingUpdate', {}) : t('webui.settings.updateNowBtn', {}) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
