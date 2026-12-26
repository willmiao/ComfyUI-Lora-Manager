import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  CACHE_HEALTH_BANNER_ID,
  VERSION_MISMATCH_BANNER_ID,
  selectBannerCandidates,
} from '@/lib/bannerRules'

const saveAppSettingsMock = vi.fn()
const scanLorasMock = vi.fn()
const fetchEnvMock = vi.fn()

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  saveAppSettings: (...args: unknown[]) => saveAppSettingsMock(...args),
  scanLoras: (...args: unknown[]) => scanLorasMock(...args),
}))

vi.mock('@/api/doctor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/doctor')>()),
  fetchEnvironmentInfo: (...args: unknown[]) => fetchEnvMock(...args),
  getClientAppVersion: () => '1.2.3',
}))

import { bannerNavigation, useBannersStore } from '@/stores/banners'
import { useUiStore } from '@/stores/ui'

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    settingsLoaded: true,
    dismissedIds: [],
    sessionDismissedIds: [],
    cacheHealth: null,
    versionMismatch: null,
    ...overrides,
  } as Parameters<typeof selectBannerCandidates>[0]
}

describe('bannerRules.selectBannerCandidates (operational alerts)', () => {
  const cacheAlert = {
    status: 'corrupted',
    pageType: 'checkpoints',
    invalid: 2,
    total: 100,
    rate: '2.0%',
  }
  const mismatch = { clientVersion: '1.2.3', serverVersion: '1.2.4' }

  it('returns nothing before settings load and stays empty in quiet launch (no push banners)', () => {
    expect(selectBannerCandidates(baseInput({ settingsLoaded: false }))).toEqual([])
    expect(selectBannerCandidates(baseInput())).toEqual([])
  })

  it('prioritizes cache health over version mismatch and ignores persistent dismissals for ops alerts', () => {
    const list = selectBannerCandidates(
      baseInput({
        cacheHealth: cacheAlert,
        versionMismatch: mismatch,
        // Persisted dismissed_banners from backend must NOT silence operational alerts:
        // ops alerts use persistDismissal=false and only hide per-session.
        dismissedIds: [CACHE_HEALTH_BANNER_ID, VERSION_MISMATCH_BANNER_ID],
      }),
    )
    expect(list.map((c) => c.id)).toEqual([
      CACHE_HEALTH_BANNER_ID,
      VERSION_MISMATCH_BANNER_ID,
    ])
    expect(list[0].tone).toBe('critical')
    expect(list[0].persistDismissal).toBe(false)
    expect(list[1].tone).toBe('warning')
    expect(list[1].persistDismissal).toBe(false)
  })

  it('filters session-dismissed alerts and supports degraded warning tone', () => {
    const list = selectBannerCandidates(
      baseInput({
        cacheHealth: { ...cacheAlert, status: 'degraded' },
        sessionDismissedIds: [VERSION_MISMATCH_BANNER_ID],
        versionMismatch: mismatch,
      }),
    )
    expect(list.map((c) => c.id)).toEqual([CACHE_HEALTH_BANNER_ID])
    expect(list[0].tone).toBe('warning')
  })
})

describe('useBannersStore (operational alerts)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    saveAppSettingsMock.mockReset().mockResolvedValue({ success: true })
    scanLorasMock.mockReset().mockResolvedValue({ success: true })
    fetchEnvMock.mockReset().mockResolvedValue({ app_version: '1.2.3' })
    vi.spyOn(bannerNavigation, 'assign').mockImplementation(() => {})
    vi.spyOn(bannerNavigation, 'reload').mockImplementation(() => {})
    useUiStore().setSettings({})
  })

  it('handles cache_health_warning WS frames and ignores unrelated or healthy frames', () => {
    const store = useBannersStore()
    expect(store.handleWsMessage({ type: 'agent_progress' })).toBe(false)
    expect(store.currentBanner).toBeNull()

    expect(
      store.handleWsMessage({
        type: 'cache_health_warning',
        status: 'degraded',
        pageType: 'embeddings',
        details: { invalid: 3, total: 40, corruption_rate: '7.5%' },
      }),
    ).toBe(true)
    expect(store.currentBanner?.id).toBe(CACHE_HEALTH_BANNER_ID)
    expect(store.currentBanner?.description).toContain('3 of 40')

    store.handleWsMessage({ type: 'cache_health_warning', status: 'healthy' })
    expect(store.currentBanner).toBeNull()
  })

  it('rebuilds the affected cache prefix and removes banner without persistent dismissal', async () => {
    const store = useBannersStore()
    store.handleWsMessage({
      type: 'cache_health_warning',
      status: 'corrupted',
      pageType: 'embeddings',
      details: { invalid: 3, total: 40, corruption_rate: '7.5%' },
    })

    await store.runAction(CACHE_HEALTH_BANNER_ID, 'rebuild-cache')
    expect(scanLorasMock).toHaveBeenCalledWith(
      { fullRebuild: true },
      undefined,
      undefined,
      'embeddings',
    )
    expect(store.currentBanner).toBeNull()
    expect(bannerNavigation.reload).toHaveBeenCalled()
    expect(saveAppSettingsMock).not.toHaveBeenCalled()
  })

  it('keeps cache banner with inline error and Retry label on rebuild failure', async () => {
    scanLorasMock.mockRejectedValueOnce(new Error('io error'))
    const store = useBannersStore()
    store.handleWsMessage({
      type: 'cache_health_warning',
      status: 'corrupted',
      pageType: 'loras',
      details: { invalid: 1, total: 10, corruption_rate: '10%' },
    })

    await store.runAction(CACHE_HEALTH_BANNER_ID, 'rebuild-cache')
    expect(store.currentBanner?.id).toBe(CACHE_HEALTH_BANNER_ID)
    expect(store.currentBanner?.actions[0].label).toBe('Retry')
    expect(store.errorByBanner[CACHE_HEALTH_BANNER_ID]).toContain('io error')
  })

  it('checks environment version against shell data-app-version and dismisses session-only', async () => {
    fetchEnvMock.mockResolvedValueOnce({ app_version: '9.9.9' })
    const store = useBannersStore()
    await store.checkVersionMismatch()
    expect(store.versionMismatch).toEqual({ clientVersion: '1.2.3', serverVersion: '9.9.9' })
    expect(store.currentBanner?.id).toBe(VERSION_MISMATCH_BANNER_ID)

    await store.dismiss(VERSION_MISMATCH_BANNER_ID)
    expect(saveAppSettingsMock).not.toHaveBeenCalled()
    expect(store.currentBanner).toBeNull()
    // Reloading the store (new session) would surface it again: localStorage was not written.
    expect(localStorage.getItem('lora_manager_dismissed_banners')).toBeNull()
  })

  it('merges backend dismissed_banners with localStorage cache for future persistent items', () => {
    localStorage.setItem('lora_manager_dismissed_banners', JSON.stringify(['local-one']))
    const ui = useUiStore()
    ui.setSettings({ dismissed_banners: ['backend-one'] })
    const store = useBannersStore()
    expect(store.dismissedIds).toEqual(expect.arrayContaining(['local-one', 'backend-one']))
  })

  it('cycles adjacent operational banners with the pager', () => {
    const store = useBannersStore()
    store.handleWsMessage({
      type: 'cache_health_warning',
      status: 'corrupted',
      pageType: 'loras',
      details: {},
    })
    store.versionMismatch = { clientVersion: '1.2.3', serverVersion: '1.2.4' }
    expect(store.activeBanners).toHaveLength(2)
    expect(store.displayPosition).toBe(1)
    store.showAdjacent(1)
    expect(store.displayPosition).toBe(2)
    store.showAdjacent(1)
    expect(store.displayPosition).toBe(1)
  })
})
