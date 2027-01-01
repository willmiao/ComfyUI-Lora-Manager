<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { CircleCheck, RefreshCw, TriangleAlert, X } from '@lucide/vue'
import { t } from '@/i18n'
import {
  performAppUpdate,
  switchAppChannel,
  type AppUpdateCheckResult,
  type AppUpdateRequestError,
  type SelfUpdateBlockInfo,
} from '@/api/updater'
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
const appliedVersion = ref('')
const actionBlock = ref<SelfUpdateBlockInfo | null>(null)
const confirmMode = ref<'channel' | null>(null)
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

const localInfo = computed<AppUpdateCheckResult | null>(() => {
  const candidates = [result.value, appUpdate.results.release, appUpdate.results.nightly]
  return candidates.find((r) => Boolean(r && typeof r.has_git === 'boolean')) || null
})

const currentVersionText = computed(() =>
  appliedVersion.value
  || result.value?.current_version
  || localInfo.value?.current_version
  || '—',
)

const selfUpdateBlock = computed<SelfUpdateBlockInfo | null>(() =>
  actionBlock.value
  || appUpdate.selfUpdateBlocks[channel.value]
  || result.value?.self_update_block
  || null,
)

const selfUpdateBlockMessage = computed(() => {
  const block = selfUpdateBlock.value
  if (!block) return ''
  if (block.code === 'env') return t('webui.settings.selfUpdateBlockEnv', {})
  if (block.code === 'branch') {
    return t('webui.settings.selfUpdateBlockBranch', { branch: block.branch || '' })
  }
  if (block.code === 'dirty') return t('webui.settings.selfUpdateBlockDirty', {})
  return block.message || t('webui.settings.selfUpdateBlockGeneric', {})
})

const installTypeText = computed(() => {
  const r = localInfo.value
  if (!r) return ''
  return r.has_git ? 'Git' : t('webui.settings.zipInstallLabel', {})
})

const commitText = computed(() => {
  const r = localInfo.value
  if (!r || !r.has_git) return ''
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

const latestVersionText = computed(() => {
  const r = result.value
  if (!r || r.success === false) return '—'
  if (!isNightly.value) return r.latest_version || '—'
  return latestDetailText.value || '—'
})

const updateBadgeText = computed(() => {
  const behind = Number(result.value?.behind_by || 0)
  if (isNightly.value && behind > 0) {
    return behind === 1
      ? t('webui.settings.nightlyBehindOne', {})
      : t('webui.settings.nightlyBehindMany', { count: behind })
  }
  return t('webui.settings.updateAvailableLabel', {})
})

const showFooter = computed(() =>
  updateDone.value
  || confirmMode.value === 'channel'
  || channelChanged.value
  || Boolean(result.value?.update_available),
)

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
  actionBlock.value = null
  await appUpdate.check(channel.value, { force })
}

function selectChannel(ch: UpdateChannel): void {
  if (busy.value || updateDone.value || anyChecking.value || channel.value === ch) return
  channel.value = ch
  confirmMode.value = null
  statusText.value = ''
  updateDone.value = false
  appliedVersion.value = ''
  actionBlock.value = null
  errorText.value = ''
  void appUpdate.check(ch)
}

function askChannelSwitch(): void {
  if (!channelChanged.value || selfUpdateBlock.value || updateDone.value) return
  statusText.value = ''
  errorText.value = ''
  confirmMode.value = 'channel'
}

function applyActionBlock(error: unknown, fallbackMessage: string): void {
  const block = (error as AppUpdateRequestError)?.selfUpdateBlock || null
  if (block) {
    actionBlock.value = block
    errorText.value = ''
  } else {
    errorText.value = (error as Error)?.message || fallbackMessage
  }
}

async function runUpdate(): Promise<void> {
  if (busy.value || !result.value?.update_available || selfUpdateBlock.value) return
  busy.value = true
  errorText.value = ''
  statusText.value = ''
  actionBlock.value = null
  const targetChannel = channel.value
  const preview = captureRecapPreview()
  const shownCurrentVersion = String(result.value?.current_version || currentVersionText.value || '')
  try {
    const res = await performAppUpdate(targetChannel === 'nightly')
    persistRecap(
      targetChannel,
      res.previous_version || shownCurrentVersion,
      res.new_version || String(result.value?.latest_version || ''),
      preview,
    )
    appliedVersion.value = res.new_version || String(result.value?.latest_version || '')
    statusText.value = res.message || t('webui.settings.updateSuccessReload', {})
    updateDone.value = true
  } catch (e) {
    applyActionBlock(e, 'Update failed')
  } finally {
    busy.value = false
  }
}

async function confirmChannelSwitch(): Promise<void> {
  if (busy.value || selfUpdateBlock.value) return
  const target = channel.value
  confirmMode.value = null
  busy.value = true
  errorText.value = ''
  actionBlock.value = null
  const preview = captureRecapPreview()
  const shownCurrentVersion = String(result.value?.current_version || currentVersionText.value || '')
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
    appliedVersion.value = res.new_version || String(result.value?.latest_version || '')
    statusText.value = t('webui.settings.updateSuccessReload', {})
    updateDone.value = true
    await appUpdate.check(target, { force: true })
  } catch (e) {
    applyActionBlock(e, 'Channel switch failed')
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
    appliedVersion.value = ''
    actionBlock.value = null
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

        <div class="shrink-0 space-y-3 px-5 pt-4">
          <!-- Channel selector -->
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="lm-t-base font-medium text-ink">{{ t('webui.settings.channelLabel', {}) }}</span>
            <div class="inline-flex items-center rounded-[10px] border border-line bg-surface p-0.5" role="group" :aria-label="t('webui.settings.channelLabel', {})">
              <button type="button" class="lm-t-label h-8 rounded-lg border px-3 font-medium transition-colors disabled:opacity-50" :disabled="busy || updateDone || anyChecking" :class="channel === 'release' ? 'border-accent-border bg-accent-soft text-accent' : 'border-transparent text-muted hover:bg-hover hover:text-ink'" :aria-pressed="channel === 'release' ? 'true' : 'false'" data-testid="app-update-channel-release" @click="selectChannel('release')">{{ t('webui.settings.channelRelease', {}) }}</button>
              <button type="button" class="lm-t-label h-8 rounded-lg border px-3 font-medium transition-colors disabled:opacity-50" :disabled="busy || updateDone || anyChecking" :class="channel === 'nightly' ? 'border-accent-border bg-accent-soft text-accent' : 'border-transparent text-muted hover:bg-hover hover:text-ink'" :aria-pressed="channel === 'nightly' ? 'true' : 'false'" data-testid="app-update-channel-nightly" @click="selectChannel('nightly')">{{ t('webui.settings.channelNightly', {}) }}</button>
            </div>
          </div>

          <!-- Real pending / blocked / transient status stays outside the scroll area -->
          <div v-if="channelChanged && !updateDone" class="lm-t-label flex items-start gap-2.5 rounded-[12px] border border-amber/30 bg-amber/10 px-3.5 py-2.5 leading-relaxed text-amber" data-testid="app-update-channel-notice">
            <TriangleAlert :size="14" :stroke-width="1.8" class="mt-0.5 shrink-0" />
            <p class="flex-1">{{ t('webui.settings.channelSwitchWarning', {}) }}</p>
          </div>
          <div v-if="selfUpdateBlock && !updateDone" class="lm-t-label flex items-start gap-2.5 rounded-[12px] border border-amber/40 bg-amber/10 px-3.5 py-2.5 leading-relaxed text-ink" data-testid="app-update-self-update-block">
            <TriangleAlert :size="14" :stroke-width="1.8" class="mt-0.5 shrink-0 text-amber" />
            <p class="flex-1">{{ selfUpdateBlockMessage }}</p>
          </div>
          <div v-if="busy" class="lm-t-label flex items-center gap-2 rounded-lg border border-accent-border bg-accent-soft px-3 py-2 font-medium text-accent" role="status" data-testid="app-update-progress">
            <RefreshCw :size="14" :stroke-width="1.8" class="animate-spin shrink-0" />
            <span>{{ t('webui.settings.downloadingUpdate', {}) }}</span>
          </div>
          <div v-else-if="updateDone && statusText" role="status" class="lm-t-label space-y-1 rounded-lg border border-success/40 bg-success/10 px-3 py-2.5 leading-relaxed" data-testid="app-update-status">
            <p class="m-0 flex items-center gap-2 font-medium text-ink">
              <CircleCheck :size="14" :stroke-width="1.8" class="shrink-0 text-success" />
              <span>{{ statusText }}</span>
            </p>
            <p class="m-0 text-ink-soft">{{ t('update.completion.restartMessage', {}) }}</p>
            <p class="m-0 text-ink-soft">{{ t('update.completion.reloadMessage', {}) }}</p>
          </div>
          <div v-else-if="displayError" role="alert" class="lm-t-label flex items-start gap-2 rounded-lg border border-danger/45 bg-danger/10 px-3 py-2.5 leading-relaxed text-ink" data-testid="app-update-error">
            <TriangleAlert :size="14" :stroke-width="1.8" class="mt-0.5 shrink-0 text-danger" />
            <p class="m-0 flex-1">{{ displayError }}</p>
          </div>
        </div>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
          <!-- Version summary -->
          <div class="rounded-[12px] border border-line bg-surface px-4 py-3">
            <dl class="space-y-2">
              <div class="flex items-baseline justify-between gap-4">
                <dt class="lm-t-label shrink-0 text-muted">{{ t('webui.settings.currentVersionLabel', {}) }}</dt>
                <dd class="lm-t-base m-0 text-right font-mono font-medium text-ink" data-testid="app-update-current-version">{{ currentVersionText }}</dd>
              </div>
              <div class="flex items-baseline justify-between gap-4">
                <dt class="lm-t-label shrink-0 text-muted" data-testid="app-update-latest-label">{{ latestLabel }}</dt>
                <dd class="lm-t-base m-0 min-w-0 text-right font-mono font-medium text-ink" data-testid="app-update-latest-version">{{ latestVersionText }}</dd>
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
              <span v-if="updateDone" class="lm-t-label inline-flex items-center rounded-full bg-success/12 px-2.5 py-1 font-medium text-success" data-testid="app-update-updated-badge">{{ t('update.status.updated', {}) }}</span>
              <span v-else-if="checking" class="lm-t-label text-muted" data-testid="app-update-checking">{{ t('webui.settings.checkingUpdates', {}) }}</span>
              <span v-else-if="!busy && result && result.success !== false && !displayError && result.update_available" class="lm-t-label inline-flex items-center rounded-full bg-accent-soft px-2.5 py-1 font-semibold text-accent" data-testid="app-update-available-badge">{{ updateBadgeText }}</span>
              <span v-else-if="!busy && result && result.success !== false && !displayError" class="lm-t-label inline-flex items-center rounded-full bg-success/12 px-2.5 py-1 font-medium text-success" data-testid="app-update-uptodate-badge">{{ t('webui.settings.upToDate', {}) }}</span>
              <div class="ml-auto flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  :aria-checked="appUpdate.notificationsEnabled ? 'true' : 'false'"
                  :disabled="busy"
                  class="lm-t-label flex min-h-[28px] items-center gap-2 rounded-lg text-left text-muted transition-colors outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                  data-testid="app-update-notifications"
                  @click="appUpdate.setNotificationsEnabled(!appUpdate.notificationsEnabled)"
                >
                  <span
                    aria-hidden="true"
                    class="relative h-[20px] w-[34px] shrink-0 rounded-full border transition-colors"
                    :class="appUpdate.notificationsEnabled ? 'border-accent bg-accent' : 'border-line-strong bg-surface-2'"
                  >
                    <span
                      class="absolute left-[2px] top-[2px] size-3.5 rounded-full transition-transform duration-150"
                      :class="appUpdate.notificationsEnabled ? 'translate-x-[14px] bg-accent-ink' : 'translate-x-0 bg-muted'"
                    />
                  </span>
                  <span>{{ t('update.showNotifications', {}) }}</span>
                </button>
                <button type="button" class="lm-t-label inline-flex h-7 items-center gap-1.5 rounded-lg border border-line px-2.5 text-muted hover:bg-hover hover:text-ink disabled:opacity-50" :disabled="checking || busy || updateDone" data-testid="app-update-recheck" @click="runCheck(true)">
                  <RefreshCw :size="12" :stroke-width="2" :class="checking ? 'animate-spin' : ''" />
                  <span>{{ t('webui.settings.checkAgain', {}) }}</span>
                </button>
              </div>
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

        </div>

        <div v-if="showFooter" class="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--lm-menu-sep)] px-5 py-3" data-testid="app-update-footer">
          <button v-if="!updateDone" type="button" class="lm-t-base h-9 rounded-[9px] border border-line-strong bg-surface px-3.5 font-medium text-ink hover:bg-hover disabled:opacity-50" :disabled="busy" data-testid="app-update-cancel" @click="confirmMode ? (confirmMode = null) : close()">{{ t('common.actions.cancel', {}) }}</button>
          <button v-if="updateDone" type="button" class="lm-t-base h-9 rounded-[9px] bg-accent px-4 font-semibold text-accent-ink hover:opacity-90" data-testid="app-update-reload" @click="reloadPage">{{ t('webui.settings.reloadPageBtn', {}) }}</button>
          <button v-else-if="confirmMode === 'channel'" type="button" class="lm-t-base h-9 rounded-[9px] bg-accent px-4 font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50" :disabled="busy || anyChecking || Boolean(selfUpdateBlock)" data-testid="app-update-channel-confirm-accept" @click="confirmChannelSwitch">{{ t('webui.settings.confirmSwitchBtn', {}) }}</button>
          <button v-else-if="!busy && channelChanged" type="button" class="lm-t-base h-9 rounded-[9px] bg-accent px-4 font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50" :disabled="busy || anyChecking || Boolean(selfUpdateBlock)" :title="selfUpdateBlockMessage || undefined" data-testid="app-update-switch-channel" @click="askChannelSwitch">{{ t('webui.settings.switchChannelBtn', {}) }}</button>
          <button v-else-if="!busy && result?.update_available" type="button" class="lm-t-base h-9 rounded-[9px] bg-accent px-4 font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50" :disabled="busy || checking || Boolean(selfUpdateBlock)" :title="selfUpdateBlockMessage || undefined" data-testid="app-update-now" @click="runUpdate">{{ t('webui.settings.updateNowBtn', {}) }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
