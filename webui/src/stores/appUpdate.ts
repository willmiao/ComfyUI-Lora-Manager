import { computed, reactive, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  checkAppUpdates,
  type AppUpdateCheckResult,
  type SelfUpdateBlockInfo,
} from '@/api/updater'
import { useUiStore } from '@/stores/ui'
import { STORAGE_KEYS } from '@/lib/storageKeys'
import { readStorage, writeStorage } from '@/runtime/theme'

export type UpdateChannel = 'release' | 'nightly'

/** Background/menu checks reuse a result for this long before refetching. */
export const APP_UPDATE_CHECK_TTL_MS = 60 * 60 * 1000

/** Failed checks also cool down briefly so reopening UI does not hammer the updater. */
export const APP_UPDATE_CHECK_FAILURE_TTL_MS = 5 * 60 * 1000

/** Nightly moves every day, so its reminder shows at most once per this many calendar days. */
export const NIGHTLY_REMINDER_INTERVAL_DAYS = 3

export function normalizeUpdateChannel(value: unknown): UpdateChannel {
  return value === 'nightly' ? 'nightly' : 'release'
}

function parseStoredBoolean(raw: string | null, fallback: boolean): boolean {
  if (raw === null) return fallback
  try {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed === 'boolean') return parsed
  } catch {
    /* Legacy/plain values are accepted below. */
  }
  return raw === 'true'
}

function readStoredNightlyNotifyDate(): string {
  const raw = readStorage(STORAGE_KEYS.nightlyUpdateNotifyDate)
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw) as unknown
    return typeof parsed === 'string' ? parsed : ''
  } catch {
    return raw
  }
}

function todayKey(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function dayNumberFromKey(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const utc = new Date(Date.UTC(year, month - 1, day))
  if (
    utc.getUTCFullYear() !== year
    || utc.getUTCMonth() !== month - 1
    || utc.getUTCDate() !== day
  ) {
    return null
  }
  return Math.floor(utc.getTime() / 86_400_000)
}

function currentDayNumber(date = new Date()): number {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000)
}

function isNightlyReminderDue(lastShownDate: string, now = new Date()): boolean {
  const last = dayNumberFromKey(lastShownDate)
  if (last === null) return true
  return currentDayNumber(now) - last >= NIGHTLY_REMINDER_INTERVAL_DAYS
}

export const useAppUpdateStore = defineStore('appUpdate', () => {
  const ui = useUiStore()
  const results = ref<Partial<Record<UpdateChannel, AppUpdateCheckResult>>>({})
  const errors = ref<Partial<Record<UpdateChannel, string>>>({})
  const selfUpdateBlocks = ref<Partial<Record<UpdateChannel, SelfUpdateBlockInfo | null>>>({})
  const checkedAt = ref<Partial<Record<UpdateChannel, number>>>({})
  const checking = reactive<Record<UpdateChannel, boolean>>({ release: false, nightly: false })
  const dialogOpen = ref(false)
  const inflight = new Map<UpdateChannel, Promise<void>>()
  // Shared with the legacy UI so a preference saved there survives the switch.
  const notificationsEnabled = ref(
    parseStoredBoolean(readStorage(STORAGE_KEYS.showUpdateNotifications), true),
  )
  const nightlyNotifyDate = ref(readStoredNightlyNotifyDate())
  const nightlyBadgeShown = ref(false)

  const savedChannel = computed<UpdateChannel>(() => normalizeUpdateChannel(ui.settings.update_channel))
  const committedResult = computed<AppUpdateCheckResult | null>(() => results.value[savedChannel.value] || null)
  const committedError = computed(() => errors.value[savedChannel.value] || '')
  const updateAvailable = computed(() => Boolean(committedResult.value?.update_available))
  const checkingCommitted = computed(() => checking[savedChannel.value])
  const shouldShowUpdateDot = computed(() => {
    if (!notificationsEnabled.value) return false
    if (!updateAvailable.value) return false
    if (savedChannel.value !== 'nightly') return true
    return nightlyBadgeShown.value || isNightlyReminderDue(nightlyNotifyDate.value)
  })

  // Nightly moves every day: surface its reminder once per 3 calendar days
  // instead of on every check. The date key stays shared with the legacy UI.
  watch(shouldShowUpdateDot, (visible) => {
    if (!visible || savedChannel.value !== 'nightly' || nightlyBadgeShown.value) return
    nightlyBadgeShown.value = true
    markNightlyReminderShown()
  }, { immediate: true })

  function markNightlyReminderShown(): void {
    const today = todayKey()
    nightlyNotifyDate.value = today
    writeStorage(STORAGE_KEYS.nightlyUpdateNotifyDate, JSON.stringify(today))
  }

  function isFresh(channel: UpdateChannel): boolean {
    const result = results.value[channel]
    const error = errors.value[channel]
    const at = checkedAt.value[channel]
    if (typeof at !== 'number' || (!result && !error)) return false
    const ttl = error ? APP_UPDATE_CHECK_FAILURE_TTL_MS : APP_UPDATE_CHECK_TTL_MS
    return Date.now() - at < ttl
  }

  async function check(channel: UpdateChannel, options: { force?: boolean } = {}): Promise<void> {
    if (!options.force && isFresh(channel)) return
    const pending = inflight.get(channel)
    if (pending) return pending
    const task = (async () => {
      checking[channel] = true
      delete errors.value[channel]
      try {
        const res = options.force
          ? await checkAppUpdates(channel === 'nightly', { force: true })
          : await checkAppUpdates(channel === 'nightly')
        if (res && res.success === false) {
          errors.value[channel] = res.error || 'Update check failed'
          delete results.value[channel]
          checkedAt.value[channel] = Date.now()
        } else {
          results.value[channel] = res
          checkedAt.value[channel] = Date.now()
        }
        selfUpdateBlocks.value[channel] = res?.self_update_block || null
      } catch (error) {
        errors.value[channel] = (error as Error)?.message || 'Could not reach update server'
        delete results.value[channel]
        checkedAt.value[channel] = Date.now()
      } finally {
        checking[channel] = false
        inflight.delete(channel)
      }
    })()
    inflight.set(channel, task)
    return task
  }

  function openDialog(): void {
    dialogOpen.value = true
  }

  function closeDialog(): void {
    dialogOpen.value = false
  }

  function setNotificationsEnabled(enabled: boolean): void {
    notificationsEnabled.value = Boolean(enabled)
    writeStorage(STORAGE_KEYS.showUpdateNotifications, JSON.stringify(notificationsEnabled.value))
  }

  function autoCheck(): Promise<void> {
    if (!notificationsEnabled.value) return Promise.resolve()
    return check(savedChannel.value)
  }

  return {
    results,
    errors,
    selfUpdateBlocks,
    checkedAt,
    checking,
    dialogOpen,
    savedChannel,
    committedResult,
    committedError,
    updateAvailable,
    checkingCommitted,
    shouldShowUpdateDot,
    notificationsEnabled,
    check,
    autoCheck,
    setNotificationsEnabled,
    openDialog,
    closeDialog,
  }
})
