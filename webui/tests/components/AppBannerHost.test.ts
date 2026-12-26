import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import AppBannerHost from '@/components/AppBannerHost.vue'
import { bannerNavigation, useBannersStore } from '@/stores/banners'
import { useUiStore } from '@/stores/ui'

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  saveAppSettings: vi.fn().mockResolvedValue({ success: true }),
  scanLoras: vi.fn().mockResolvedValue({ success: true }),
}))

vi.mock('@/api/doctor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/doctor')>()),
  fetchEnvironmentInfo: vi.fn().mockResolvedValue({ app_version: '1.2.3' }),
  getClientAppVersion: () => '1.2.3',
}))

describe('AppBannerHost (operational alerts)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    useUiStore().setSettings({})
  })

  it('renders nothing when there are no active alerts', () => {
    const wrapper = mount(AppBannerHost)
    expect(wrapper.find('[data-testid="app-banner-host"]').exists()).toBe(false)
  })

  it('renders one banner at a time with role=alert, pager, and session-only dismiss', async () => {
    const store = useBannersStore()
    vi.spyOn(bannerNavigation, 'reload').mockImplementation(() => {})
    store.handleWsMessage({
      type: 'cache_health_warning',
      status: 'corrupted',
      pageType: 'loras',
      details: { invalid: 2, total: 50, corruption_rate: '4.0%' },
    })
    store.versionMismatch = { clientVersion: '1.2.3', serverVersion: '1.2.4' }

    const wrapper = mount(AppBannerHost)
    expect(wrapper.findAll('[data-testid="app-banner-host"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="app-banner-host"]').attributes('role')).toBe('alert')
    expect(wrapper.get('[data-testid="app-banner-host"]').attributes('data-banner-id'))
      .toBe('cache-health-warning')
    expect(wrapper.get('[data-testid="app-banner-title"]').text()).toBe('Cache Corruption Detected')
    expect(wrapper.find('[data-testid="app-banner-pager-next"]').exists()).toBe(true)

    await wrapper.get('[data-testid="app-banner-pager-next"]').trigger('click')
    expect(wrapper.get('[data-testid="app-banner-host"]').attributes('data-banner-id'))
      .toBe('version-mismatch')

    await wrapper.get('[data-testid="app-banner-dismiss"]').trigger('click')
    await wrapper.vm.$nextTick()
    // Version mismatch hidden for session; cache alert still shown alone (no pager).
    expect(wrapper.get('[data-testid="app-banner-host"]').attributes('data-banner-id'))
      .toBe('cache-health-warning')
    expect(wrapper.find('[data-testid="app-banner-pager-next"]').exists()).toBe(false)
  })
})
