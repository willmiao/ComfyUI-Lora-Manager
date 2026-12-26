import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { t } from '@/i18n'
import { readStorage, writeStorage } from '@/runtime/theme'
import { assignLocation } from '@/lib/navigation'
import {
  CACHE_HEALTH_BANNER_ID,
  DISMISSED_BANNERS_STORAGE_KEY,
  selectBannerCandidates,
  normalizeCachePagePrefix,
  type BannerActionKind,
  type BannerActionStyle,
  type BannerCandidate,
  type BannerIconKind,
  type BannerTier,
  type BannerTone,
  type CacheHealthWarning,
  type VersionMismatchInfo,
} from '@/lib/bannerRules'
import { saveAppSettings, scanLoras } from '@/api/lora'
import { fetchEnvironmentInfo, getClientAppVersion } from '@/api/doctor'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'

export interface BannerViewAction {
  id: string
  kind: BannerActionKind
  style: BannerActionStyle
  label: string
  run: () => void
}

export interface BannerViewModel {
  id: string
  tier: BannerTier
  tone: BannerTone
  icon: BannerIconKind
  title: string
  description: string
  dismissible: boolean
  persistDismissal: boolean
  actions: BannerViewAction[]
}

/** Indirection point so unit tests can stub full-page navigation/reload. */
export const bannerNavigation = {
  assign(url: string): void {
    assignLocation(url)
  },
  reload(): void {
    window.location.reload()
  },
}

function readStoredDismissed(): string[] {
  try {
    const raw = readStorage(DISMISSED_BANNERS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function persistDismissedCache(ids: string[]): void {
  writeStorage(DISMISSED_BANNERS_STORAGE_KEY, JSON.stringify(ids))
}

function errorMessage(error: unknown): string {
  return (error as Error)?.message || String(error || '')
}

export const useBannersStore = defineStore('banners', () => {
  const ui = useUiStore()
  const toasts = useToastStore()

  const dismissedIds = ref<string[]>(readStoredDismissed())
  const sessionDismissedIds = ref<string[]>([])
  const cacheHealth = ref<CacheHealthWarning | null>(null)
  const versionMismatch = ref<VersionMismatchInfo | null>(null)
  const busyBannerId = ref<string | null>(null)
  const errorByBanner = ref<Record<string, string>>({})
  const currentIndex = ref(0)
  let versionCheckPromise: Promise<void> | null = null

  // Merge backend dismissals into the synchronous localStorage cache so there
  // is no flash of already-dismissed banners before fetchSettings resolves.
  // Union merge is monotonic and therefore safe against out-of-order responses.
  watch(
    () => ui.settings.dismissed_banners,
    (list) => {
      if (!Array.isArray(list)) return
      const strings = list.filter((x): x is string => typeof x === 'string')
      const merged = [...new Set([...dismissedIds.value, ...strings])]
      if (merged.length !== dismissedIds.value.length) {
        dismissedIds.value = merged
        persistDismissedCache(merged)
      }
    },
    { immediate: true },
  )

  function toViewModel(candidate: BannerCandidate): BannerViewModel {
    const isBusy = busyBannerId.value === candidate.id
    const hasError = Boolean(errorByBanner.value[candidate.id])
    return {
      id: candidate.id,
      tier: candidate.tier,
      tone: candidate.tone,
      icon: candidate.icon,
      title: t(candidate.titleKey, candidate.titleParams || {}),
      description: candidate.descKey ? t(candidate.descKey, candidate.descParams || {}) : '',
      dismissible: candidate.dismissible,
      persistDismissal: candidate.persistDismissal,
      actions: candidate.actions.map((action) => {
        let label = t(action.labelKey, {})
        if (isBusy) {
          label = t('banners.cacheHealth.rebuilding', {})
        } else if (hasError && action.kind === 'rebuild-cache') {
          label = t('banners.cacheHealth.retry', {})
        }
        return {
          id: action.id,
          kind: action.kind,
          style: action.style,
          label,
          run: () => {
            void runAction(candidate.id, action.kind)
          },
        }
      }),
    }
  }

  const activeBanners = computed<BannerViewModel[]>(() =>
    selectBannerCandidates({
      settingsLoaded: ui.settingsLoaded,
      dismissedIds: dismissedIds.value,
      sessionDismissedIds: sessionDismissedIds.value,
      cacheHealth: cacheHealth.value,
      versionMismatch: versionMismatch.value,
    }).map(toViewModel),
  )

  const clampedIndex = computed(() => {
    const len = activeBanners.value.length
    if (len <= 0) return 0
    return Math.min(Math.max(currentIndex.value, 0), len - 1)
  })

  const currentBanner = computed<BannerViewModel | null>(() => {
    if (!activeBanners.value.length) return null
    return activeBanners.value[clampedIndex.value] || null
  })

  const displayPosition = computed(() => (currentBanner.value ? clampedIndex.value + 1 : 0))

  function showAdjacent(offset: number): void {
    const len = activeBanners.value.length
    if (len < 2) return
    currentIndex.value = (((clampedIndex.value + offset) % len) + len) % len
  }

  async function dismiss(id: string): Promise<void> {
    const target = activeBanners.value.find((banner) => banner.id === id)
    if (!sessionDismissedIds.value.includes(id)) {
      sessionDismissedIds.value = [...sessionDismissedIds.value, id]
      currentIndex.value = 0
    }
    if (!target || !target.persistDismissal) return
    if (dismissedIds.value.includes(id)) return

    const previous = dismissedIds.value
    const next = [...previous, id]
    dismissedIds.value = next
    persistDismissedCache(next)
    ui.setSettings({ ...ui.settings, dismissed_banners: next })

    try {
      await saveAppSettings({ dismissed_banners: next })
    } catch (error) {
      dismissedIds.value = previous
      persistDismissedCache(previous)
      ui.setSettings({ ...ui.settings, dismissed_banners: previous })
      toasts.error(t('toast.settings.settingSaveFailed', { message: errorMessage(error) }))
    }
  }

  function dismissCurrent(): void {
    const id = currentBanner.value?.id
    if (id) void dismiss(id)
  }

  function handleWsMessage(msg: unknown): boolean {
    if (!msg || typeof msg !== 'object') return false
    const record = msg as Record<string, unknown>
    if (record.type !== 'cache_health_warning') return false

    const status = typeof record.status === 'string' ? record.status : ''
    if (status === 'healthy') {
      cacheHealth.value = null
      return true
    }
    if (status !== 'corrupted' && status !== 'degraded') return false

    const rawDetails = record.details
    const details =
      rawDetails && typeof rawDetails === 'object' ? (rawDetails as Record<string, unknown>) : {}
    cacheHealth.value = {
      status,
      pageType: normalizeCachePagePrefix(record.pageType),
      invalid: Number(details.invalid) || 0,
      total: Number(details.total) || 0,
      rate: typeof details.corruption_rate === 'string' ? details.corruption_rate : '',
    }
    delete errorByBanner.value[CACHE_HEALTH_BANNER_ID]
    return true
  }

  function checkVersionMismatch(): Promise<void> {
    if (versionCheckPromise) return versionCheckPromise
    versionCheckPromise = (async () => {
      try {
        const env = await fetchEnvironmentInfo()
        const serverVersion = String(env.app_version || '').trim()
        const clientVersion = getClientAppVersion().trim()
        if (clientVersion && serverVersion && clientVersion !== serverVersion) {
          versionMismatch.value = { clientVersion, serverVersion }
        } else {
          versionMismatch.value = null
        }
      } catch (error) {
        console.debug('[webui] Version check failed:', error)
      } finally {
        versionCheckPromise = null
      }
    })()
    return versionCheckPromise
  }

  async function runAction(bannerId: string, kind: BannerActionKind): Promise<void> {
    if (busyBannerId.value) return
    if (kind === 'reload-page') {
      const url = new URL(window.location.href)
      url.searchParams.set('_lm_reload', String(Date.now()))
      bannerNavigation.assign(url.toString())
      return
    }

    busyBannerId.value = bannerId
    const nextErrors = { ...errorByBanner.value }
    delete nextErrors[bannerId]
    errorByBanner.value = nextErrors

    try {
      if (kind === 'rebuild-cache') {
        const prefix = normalizeCachePagePrefix(cacheHealth.value?.pageType)
        await scanLoras({ fullRebuild: true }, undefined, undefined, prefix)
        // Remove without persisting dismissal so future issues still alert.
        cacheHealth.value = null
        bannerNavigation.reload()
      }
    } catch (error) {
      const rawMessage = errorMessage(error)
      errorByBanner.value = {
        ...errorByBanner.value,
        [bannerId]: t('banners.cacheHealth.rebuildFailed', { error: rawMessage }),
      }
    } finally {
      busyBannerId.value = null
    }
  }

  return {
    dismissedIds,
    sessionDismissedIds,
    cacheHealth,
    versionMismatch,
    busyBannerId,
    errorByBanner,
    currentIndex,
    activeBanners,
    currentBanner,
    displayPosition,
    showAdjacent,
    dismiss,
    dismissCurrent,
    handleWsMessage,
    checkVersionMismatch,
    runAction,
  }
})
