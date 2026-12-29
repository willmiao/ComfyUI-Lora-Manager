import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick } from 'vue'
import AppHeader from '@/app/AppHeader.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { UI_MODE_COOKIE, uiModeNavigation } from '@/lib/uiModeSwitch'
import { useUiStore } from '@/stores/ui'
import { useAppUpdateStore } from '@/stores/appUpdate'
import enCatalog from '../../../locales/en.json'

let wrapper: VueWrapper | null = null

function settle(ms = 20): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function mountHeader() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  const appUpdate = useAppUpdateStore()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'library', path: '/loras', component: { template: '<div />' } }],
  })
  await router.push('/loras')
  await router.isReady()
  wrapper = mount(AppHeader, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  return { wrapper: wrapper!, ui, router, appUpdate }
}

function q<T extends HTMLElement = HTMLElement>(testid: string): T {
  const el = document.body.querySelector(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`Missing element ${testid}`)
  return el as T
}

async function openMenu(): Promise<void> {
  q('brand-menu-trigger').click()
  await settle(30)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  window.history.replaceState({}, '', '/checkpoints')
  document.body.innerHTML = ''
  document.cookie = `${UI_MODE_COOKIE}=; path=/; max-age=0`
  vi.spyOn(uiModeNavigation, 'assign').mockImplementation(() => {})
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  window.history.replaceState({}, '', '/')
  document.body.innerHTML = ''
  document.cookie = `${UI_MODE_COOKIE}=; path=/; max-age=0`
})

describe('AppHeader brand menu (quiet Beta switcher)', () => {
  it('opens menu from the brand name as one non-link trigger without navigating away', async () => {
    const { router } = await mountHeader()
    const beforePath = router.currentRoute.value.fullPath

    const trigger = q('brand-menu-trigger')
    expect(trigger.tagName).toBe('BUTTON')
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-label')).toBe('LoRA Manager')
    expect(document.querySelector('a.brand-link')).toBeNull()

    trigger.querySelector<HTMLElement>('.brand-name')!.click()
    await settle(30)

    expect(q('brand-menu-trigger').getAttribute('data-state')).toBe('open')
    expect(q('brand-menu-trigger').getAttribute('aria-expanded')).toBe('true')
    expect(q('brand-menu-panel')).toBeTruthy()
    expect(router.currentRoute.value.fullPath).toBe(beforePath)
  })

  it('renders the new UI switch checked on the SPA shell and opts out via cookie', async () => {
    await mountHeader()
    await openMenu()

    const switchEl = q('brand-menu-new-ui-switch')
    expect(switchEl.getAttribute('role')).toBe('menuitemcheckbox')
    expect(switchEl.getAttribute('aria-checked')).toBe('true')
    expect(switchEl.textContent).toContain('New UI')
    expect(switchEl.textContent).toContain('Beta')

    switchEl.click()
    await vi.waitFor(() => expect(uiModeNavigation.assign).toHaveBeenCalledWith(window.location.href))
    expect(document.cookie).toContain(`${UI_MODE_COOKIE}=legacy`)
  })

  it('opens Settings directly from brand menu without touching UI mode', async () => {
    const { ui } = await mountHeader()
    await openMenu()
    q('brand-menu-settings').click()
    await settle(20)

    expect(ui.settingsDialogOpen).toBe(true)
    expect(ui.settingsNavRequest.section).toBe('general')
    expect(document.cookie).not.toContain(`${UI_MODE_COOKIE}=legacy`)
  })

  it('opens Help directly from the brand menu without opening Settings', async () => {
    const { ui } = await mountHeader()
    await openMenu()
    const item = q('brand-menu-help')
    expect(item.textContent).toContain('Help')
    item.click()
    await settle(20)

    expect(ui.helpDialogOpen).toBe(true)
    expect(ui.settingsDialogOpen).toBe(false)
    expect(ui.doctorDialogOpen).toBe(false)
  })

  it('opens Doctor directly from the brand menu without opening Settings', async () => {
    const { ui } = await mountHeader()
    await openMenu()
    const item = q('brand-menu-doctor')
    expect(item.textContent).toContain('Doctor')
    item.click()
    await settle(20)

    expect(ui.doctorDialogOpen).toBe(true)
    expect(ui.settingsDialogOpen).toBe(false)
    expect(ui.helpDialogOpen).toBe(false)
  })

  it('opens Logs from the brand menu without opening Doctor or Settings', async () => {
    const { ui } = await mountHeader()
    await openMenu()
    const item = q('brand-menu-logs')
    expect(item.textContent).toContain('Logs')
    item.click()
    await settle(20)

    expect(ui.logsDialogOpen).toBe(true)
    expect(ui.doctorDialogOpen).toBe(false)
    expect(ui.settingsDialogOpen).toBe(false)
    expect(ui.helpDialogOpen).toBe(false)
  })

  it('surfaces update status with a dot in the brand menu and opens the update dialog', async () => {
    const { appUpdate } = await mountHeader()
    appUpdate.results.release = {
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.4.0',
      update_available: true,
      nightly: false,
    }
    await nextTick()

    expect(q('brand-menu-update-dot')).toBeTruthy()
    await openMenu()
    const item = q('brand-menu-check-updates')
    expect(item.textContent).toContain('Check for Updates')
    expect(item.textContent).not.toContain('v1.4.0')
    expect(q('brand-menu-check-updates-dot')).toBeTruthy()

    item.click()
    await settle(20)
    expect(appUpdate.dialogOpen).toBe(true)
  })

  it('shows the current version in the brand menu when no update is available', async () => {
    const { appUpdate } = await mountHeader()
    appUpdate.results.release = {
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.3.4',
      update_available: false,
      nightly: false,
    }
    await nextTick()

    expect(document.body.querySelector('[data-testid="brand-menu-update-dot"]')).toBeNull()
    await openMenu()
    const item = q('brand-menu-check-updates')
    expect(item.textContent).toContain('Check for Updates')
    expect(document.body.querySelector('[data-testid="brand-menu-check-updates-dot"]')).toBeNull()
  })

  it('hides the nightly reminder dot while the three-day throttle is active', async () => {
    const now = new Date()
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    localStorage.setItem('lora_manager_nightly_notify_date', JSON.stringify(todayKey))
    const { ui, appUpdate } = await mountHeader()
    ui.setSettings({ update_channel: 'nightly' })
    appUpdate.results.nightly = {
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'main-abc1234',
      update_available: true,
      nightly: true,
    }
    await nextTick()

    expect(document.body.querySelector('[data-testid="brand-menu-update-dot"]')).toBeNull()
    await openMenu()
    const item = q('brand-menu-check-updates')
    expect(item.textContent).toContain('Check for Updates')
    expect(document.body.querySelector('[data-testid="brand-menu-check-updates-dot"]')).toBeNull()
  })

  it('hides update reminders when notifications are disabled in storage', async () => {
    localStorage.setItem('lora_manager_show_update_notifications', 'false')
    const { appUpdate } = await mountHeader()
    appUpdate.results.release = {
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.4.0',
      update_available: true,
      nightly: false,
    }
    await nextTick()

    expect(document.body.querySelector('[data-testid="brand-menu-update-dot"]')).toBeNull()
  })
})
