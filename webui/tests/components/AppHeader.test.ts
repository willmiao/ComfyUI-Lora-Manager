import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import AppHeader from '@/app/AppHeader.vue'
import { setI18nMessagesForTests } from '@/i18n'

let wrapper: VueWrapper | null = null

async function mountHeader(query = '') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'library', path: '/loras', component: { template: '<div />' } }],
  })
  await router.push(`/loras${query}`)
  await router.isReady()
  wrapper = mount(AppHeader, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  return wrapper
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, {})
  document.body.innerHTML = ''
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('AppHeader i18n and focus rings', () => {
  it('uses existing translated header.filter.title and settings.search.clear keys', async () => {
    setI18nMessagesForTests('zh-CN', {
      header: { filter: { title: '筛选模型-ZH' } },
      settings: { search: { clear: '清除搜索-ZH' } },
    })
    const w = await mountHeader('?q=anime')

    const filterToggle = w.find('[data-testid="header-filter-toggle"]')
    expect(filterToggle.attributes('aria-label')).toBe('筛选模型-ZH')
    expect(filterToggle.attributes('title')).toBe('筛选模型-ZH')

    const clearBtn = w.find('button[aria-label="清除搜索-ZH"]')
    expect(clearBtn.exists()).toBe(true)
  })

  it('opens Settings dialog from the header settings button without switching UI', async () => {
    const w = await mountHeader()
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    expect(ui.settingsDialogOpen).toBe(false)
    await w.find('[data-testid="header-settings-trigger"]').trigger('click')
    expect(ui.settingsDialogOpen).toBe(true)
  })

  it('hides ordinary library search in Excluded and Duplicates modes so views keep one source of truth', async () => {
    const w = await mountHeader()
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    expect(w.find('[data-testid="header-search-input"], input[type="search"], .header-search input').exists()).toBe(true)
    ui.excludedModeActive = true
    await w.vm.$nextTick()
    expect(w.find('.header-search input').exists()).toBe(false)
    ui.excludedModeActive = false
    ui.duplicatesModeActive = true
    await w.vm.$nextTick()
    expect(w.find('.header-search input').exists()).toBe(false)
  })

  it('keeps tasks fallback label and applies outline-none + keyboard-only focus ring on popover triggers', async () => {
    const w = await mountHeader()

    const tasksBtn = w.find('[data-testid="header-task-center-trigger"]')
    expect(tasksBtn.attributes('aria-label')).toBe('Tasks and downloads')

    const popoverTriggers = w.findAll('button[aria-haspopup="dialog"], button[aria-haspopup="menu"]')
    expect(popoverTriggers.length).toBeGreaterThanOrEqual(2)
    for (const btn of popoverTriggers) {
      expect(btn.classes()).toContain('outline-none')
      expect(btn.classes()).toContain('focus-visible:ring-2')
      expect(btn.classes()).toContain('focus-visible:ring-accent')
    }
  })
})
