import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { checkAppUpdates } from '@/api/updater'
import { useAppUpdateStore } from '@/stores/appUpdate'
import { useUiStore } from '@/stores/ui'

vi.mock('@/api/updater', () => ({
  checkAppUpdates: vi.fn(),
}))

type CheckResult = Awaited<ReturnType<typeof checkAppUpdates>>

describe('appUpdate store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(checkAppUpdates).mockReset()
  })

  it('caches each channel result within the TTL and bypasses the cache on force', async () => {
    const ui = useUiStore()
    ui.setSettings({ update_channel: 'nightly' })
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'main-abc1234',
      update_available: true,
      nightly: true,
    })
    const store = useAppUpdateStore()

    expect(store.savedChannel).toBe('nightly')
    await store.check('nightly')
    await store.check('nightly')
    expect(checkAppUpdates).toHaveBeenCalledTimes(1)
    expect(checkAppUpdates).toHaveBeenCalledWith(true)
    expect(store.updateAvailable).toBe(true)
    expect(store.committedResult?.latest_version).toBe('main-abc1234')

    await store.check('nightly', { force: true })
    expect(checkAppUpdates).toHaveBeenCalledTimes(2)
  })

  it('dedupes concurrent checks and clears stale results when a check fails', async () => {
    let resolvePending!: (value: CheckResult) => void
    const pending = new Promise<CheckResult>((resolve) => {
      resolvePending = resolve
    })
    vi.mocked(checkAppUpdates).mockReturnValueOnce(pending)
    const store = useAppUpdateStore()

    const first = store.check('release')
    const second = store.check('release')
    expect(store.checking.release).toBe(true)
    expect(checkAppUpdates).toHaveBeenCalledTimes(1)

    resolvePending({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.3.4',
      update_available: false,
    })
    await Promise.all([first, second])
    expect(store.checking.release).toBe(false)
    expect(store.updateAvailable).toBe(false)

    vi.mocked(checkAppUpdates).mockResolvedValueOnce({ success: false, error: 'offline' })
    await store.check('release', { force: true })
    expect(store.errors.release).toBe('offline')
    expect(store.results.release).toBeUndefined()

    // Reopening UI within the failure cooldown reuses the error instead of refetching.
    await store.check('release')
    expect(checkAppUpdates).toHaveBeenCalledTimes(2)

    // Explicit manual rechecks pass force through and are deduped by the backend.
    await store.check('release', { force: true })
    expect(checkAppUpdates).toHaveBeenCalledTimes(3)
    expect(checkAppUpdates).toHaveBeenLastCalledWith(false, { force: true })
  })

  it('opens and closes the shared dialog state', () => {
    const store = useAppUpdateStore()
    expect(store.dialogOpen).toBe(false)
    store.openDialog()
    expect(store.dialogOpen).toBe(true)
    store.closeDialog()
    expect(store.dialogOpen).toBe(false)
  })

  it('honors the notification preference, skips auto checks when disabled and persists changes', async () => {
    localStorage.setItem('lora_manager_show_update_notifications', 'false')
    const ui = useUiStore()
    ui.setSettings({ update_channel: 'nightly' })
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'main-abc1234',
      update_available: true,
      nightly: true,
    })
    const store = useAppUpdateStore()

    expect(store.notificationsEnabled).toBe(false)
    await store.autoCheck()
    expect(checkAppUpdates).not.toHaveBeenCalled()

    await store.check('nightly')
    await nextTick()
    expect(store.updateAvailable).toBe(true)
    expect(store.shouldShowUpdateDot).toBe(false)

    store.setNotificationsEnabled(true)
    await nextTick()
    expect(JSON.parse(localStorage.getItem('lora_manager_show_update_notifications') || 'null')).toBe(true)
    expect(store.shouldShowUpdateDot).toBe(true)

    await store.autoCheck()
    expect(checkAppUpdates).toHaveBeenCalledWith(true)
  })

  it('throttles the nightly reminder dot to once every three calendar days', async () => {
    const ui = useUiStore()
    ui.setSettings({ update_channel: 'nightly' })
    const result = {
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'main-abc1234',
      update_available: true,
      nightly: true,
    }
    vi.mocked(checkAppUpdates).mockResolvedValue(result)
    const store = useAppUpdateStore()
    await store.check('nightly')
    await nextTick()
    expect(store.shouldShowUpdateDot).toBe(true)
    const today = new Date()
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    expect(JSON.parse(localStorage.getItem('lora_manager_nightly_notify_date') || '""')).toBe(todayKey)

    // A fresh store simulates reloading the page later the same day.
    setActivePinia(createPinia())
    useUiStore().setSettings({ update_channel: 'nightly' })
    const reloaded = useAppUpdateStore()
    await reloaded.check('nightly')
    await nextTick()
    expect(reloaded.updateAvailable).toBe(true)
    expect(reloaded.shouldShowUpdateDot).toBe(false)

    const dateKey = (offsetDays: number) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offsetDays)
      return JSON.stringify(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
    }
    localStorage.setItem('lora_manager_nightly_notify_date', dateKey(2))
    setActivePinia(createPinia())
    useUiStore().setSettings({ update_channel: 'nightly' })
    const twoDaysLater = useAppUpdateStore()
    await twoDaysLater.check('nightly')
    await nextTick()
    expect(twoDaysLater.shouldShowUpdateDot).toBe(false)

    localStorage.setItem('lora_manager_nightly_notify_date', dateKey(3))
    setActivePinia(createPinia())
    useUiStore().setSettings({ update_channel: 'nightly' })
    const threeDaysLater = useAppUpdateStore()
    await threeDaysLater.check('nightly')
    await nextTick()
    expect(threeDaysLater.shouldShowUpdateDot).toBe(true)

    // Stable releases are not affected by the nightly throttle.
    setActivePinia(createPinia())
    useUiStore().setSettings({ update_channel: 'release' })
    const stable = useAppUpdateStore()
    await stable.check('release')
    await nextTick()
    expect(stable.shouldShowUpdateDot).toBe(true)
  })
})
