import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import AppHeader from '@/app/AppHeader.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

let wrapper: VueWrapper | null = null
const originalPlatform = window.navigator.platform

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
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  document.body.innerHTML = ''
})

afterEach(() => {
  Object.defineProperty(window.navigator, 'platform', { configurable: true, value: originalPlatform })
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

  it('sizes the search shortcut kbd by content with horizontal padding and shows platform label', async () => {
    Object.defineProperty(window.navigator, 'platform', { configurable: true, value: 'Linux x86_64' })
    const w = await mountHeader()
    const kbd = w.find('[data-testid="header-search-kbd"]')
    expect(kbd.exists()).toBe(true)
    expect(kbd.text()).toBe('Ctrl+F')
    expect(kbd.classes()).toContain('px-1.5')
    expect(kbd.classes().some((c) => /^w-\[/.test(c))).toBe(false)

    wrapper?.unmount()
    Object.defineProperty(window.navigator, 'platform', { configurable: true, value: 'MacIntel' })
    const macW = await mountHeader()
    const macKbd = macW.find('[data-testid="header-search-kbd"]')
    expect(macKbd.text()).toBe('⌘F')
    expect(macKbd.classes().some((c) => /^w-\[/.test(c))).toBe(false)
  })

  it('rebinds header search to Excluded query in Excluded mode (no URL q change) and hides it in Duplicates mode', async () => {
    const w = await mountHeader('?q=alpha')
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    expect(w.find('.header-search input').exists()).toBe(true)
    ui.excludedModeActive = true
    await w.vm.$nextTick()
    const exInput = w.find<HTMLInputElement>('[data-testid="excluded-search-input"]')
    expect(exInput.exists()).toBe(true)
    expect(exInput.attributes('placeholder')).toContain('Search excluded')
    exInput.element.value = 'melkor'
    await exInput.trigger('input')
    expect(ui.excludedSearchDraft).toBe('melkor')
    // Route q must remain untouched while searching Excluded from header.
    expect((w.vm.$route as { query?: Record<string, unknown> })?.query?.q ?? 'alpha').toBe('alpha')
    // Escape clears excluded draft without closing Excluded.
    await exInput.trigger('keydown', { key: 'Escape' })
    expect(ui.excludedSearchDraft).toBe('')
    expect(ui.excludedModeActive).toBe(true)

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

describe('AppHeader Bell TaskCenter state and TaskDock mutual exclusion', () => {
  it('binds Bell to ui.taskCenterOpen, collapses TaskDock on open and closes on Escape/outside click', async () => {
    const w = await mountHeader()
    const { useUiStore } = await import('@/stores/ui')
    const { useTaskStore } = await import('@/stores/tasks')
    const ui = useUiStore()
    const tasks = useTaskStore()
    tasks.upsert({ id: 't1', kind: 'bulk', title: 'Job', status: 'running', progress: 20, createdAt: Date.now() })
    await w.vm.$nextTick()
    expect(tasks.collapsed).toBe(false)

    const trigger = w.find('[data-testid="header-task-center-trigger"]')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(trigger.attributes('aria-haspopup')).toBe('dialog')
    expect(trigger.attributes('aria-controls')).toBe('task-center-panel')
    expect(trigger.attributes('aria-label')).toBe('Tasks and downloads, Active: 1')
    expect(w.find('[role="status"]').text()).toBe('Tasks: 1 task')

    await trigger.trigger('click')
    expect(ui.taskCenterOpen).toBe(true)
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(document.body.querySelector('[data-testid="task-center"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="task-center"]')?.id).toBe('task-center-panel')
    expect(tasks.collapsed).toBe(true)

    // Escape closes via TaskCenterPanel emit('close') -> ui.taskCenterOpen = false.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await w.vm.$nextTick()
    expect(ui.taskCenterOpen).toBe(false)
    expect(trigger.attributes('aria-expanded')).toBe('false')
    // Closing the Bell restores the dock layout the user had before opening it.
    expect(tasks.collapsed).toBe(false)

    // Reopen, then pointerdown outside closes it.
    await trigger.trigger('click')
    expect(ui.taskCenterOpen).toBe(true)
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await w.vm.$nextTick()
    expect(ui.taskCenterOpen).toBe(false)
  })

  it('never leaves Bell TaskCenter and TaskDock expanded at the same time when dock capsule is clicked', async () => {
    const TaskDock = (await import('@/components/TaskDock.vue')).default
    const { nextTick } = await import('vue')
    const w = await mountHeader()
    const { useUiStore } = await import('@/stores/ui')
    const { useTaskStore } = await import('@/stores/tasks')
    const ui = useUiStore()
    const tasks = useTaskStore()
    tasks.upsert({ id: 't1', kind: 'bulk', title: 'Job', status: 'running', progress: 20, createdAt: Date.now() })

    const { getActivePinia } = await import('pinia')
    const dockWrapper = mount(TaskDock, { attachTo: document.body, global: { plugins: [getActivePinia()!] } })
    try {
      await w.find('[data-testid="header-task-center-trigger"]').trigger('click')
      await nextTick()
      expect(ui.taskCenterOpen).toBe(true)
      expect(tasks.collapsed).toBe(true)
      expect(document.body.querySelector('[data-testid="task-dock-collapsed"]')).not.toBeNull()

      ;(document.body.querySelector('[data-testid="task-dock-collapsed"]') as HTMLButtonElement).click()
      await nextTick()
      await nextTick()
      expect(tasks.collapsed).toBe(false)
      expect(ui.taskCenterOpen).toBe(false)
      expect(document.body.querySelector('[data-testid="task-dock"]')).not.toBeNull()
      expect(document.body.querySelector('[data-testid="task-center"]')).toBeNull()
    } finally {
      dockWrapper.unmount()
    }
  })

  it('keeps header stacking context above card badges so inline TaskCenter covers them', async () => {
    const w = await mountHeader()
    const header = w.find('header.app-header')
    // Card workflow badges use z-40 and touch menu uses z-45 in the root stacking context;
    // header must outrank them while staying below portaled header menus (z-[70]).
    expect(header.classes()).toContain('z-[60]')
    expect(header.classes()).not.toContain('z-40')
  })
})

describe('AppHeader measured nav label compaction', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  async function mountWithMeasuredWidths(headerWidth: number) {
    const state = { headerWidth }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const header = this.closest('header.app-header') as HTMLElement | null
      let width = 0
      if (this.classList.contains('app-header')) {
        width = state.headerWidth
      } else if (header?.classList.contains('app-header--measure-comfortable')) {
        width = this.classList.contains('header-left') ? 920 : this.classList.contains('header-right') ? 500 : 0
      } else if (header?.classList.contains('app-header--measure-dense')) {
        width = this.classList.contains('header-left') ? 888 : this.classList.contains('header-right') ? 436 : 0
      }
      return { left: 0, top: 0, right: width, bottom: 36, width, height: 36, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      return window.setTimeout(() => cb(0), 0)
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      window.clearTimeout(id)
    })
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    const w = await mountHeader()
    await w.vm.$nextTick()
    return { w, state }
  }

  it('steps through comfortable, dense and icon-only modes with hysteresis slack', async () => {
    const { w, state } = await mountWithMeasuredWidths(1400)
    const header = w.find('header.app-header')
    // Comfortable needs 1420, dense needs 1324: 1400 fits dense only.
    expect(header.attributes('data-nav-mode')).toBe('dense')

    state.headerWidth = 1300
    window.dispatchEvent(new Event('resize'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    await w.vm.$nextTick()
    expect(header.attributes('data-nav-mode')).toBe('compact')

    state.headerWidth = 1400
    window.dispatchEvent(new Event('resize'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    await w.vm.$nextTick()
    expect(header.attributes('data-nav-mode')).toBe('dense')

    // Comfort needs 1420; 1425 is inside the 8px hysteresis margin, 1428 clears it.
    state.headerWidth = 1425
    window.dispatchEvent(new Event('resize'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    await w.vm.$nextTick()
    expect(header.attributes('data-nav-mode')).toBe('dense')

    state.headerWidth = 1428
    window.dispatchEvent(new Event('resize'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    await w.vm.$nextTick()
    expect(header.attributes('data-nav-mode')).toBe('comfortable')
  })

  it('keeps labels expanded whenever measured content fits', async () => {
    const { w } = await mountWithMeasuredWidths(1500)
    expect(w.find('header.app-header').classes()).not.toContain('app-header--nav-compact')
  })
})

describe('AppHeader narrow viewport layout contract', () => {
  it('never lets the mobile search box overlap the brand and hamburger controls at 320px', () => {
    const src = readFileSync('src/app/AppHeader.vue', 'utf8')
    const mobile = src.slice(src.indexOf('@media (max-width: 640px)'))
    expect(mobile).toContain('.header-left {\n    flex: none;')
    expect(mobile).toMatch(/\.header-right \{[^}]*min-width: 0;/)
    expect(mobile).toMatch(/\.header-search \{[^}]*min-width: 0;/)
    expect(mobile).not.toMatch(/\.header-search \{[^}]*min-width: 120px;/)
  })

  it('keeps the mobile brand-to-menu gap compact and gives search room on ultra-narrow headers', () => {
    const src = readFileSync('src/app/AppHeader.vue', 'utf8')
    const mobile = src.slice(src.indexOf('@media (max-width: 640px)'))
    expect(mobile).toMatch(/\.header-left \{[^}]*gap: 6px;/)
    const ultraNarrow = src.slice(src.indexOf('@media (max-width: 380px)'))
    expect(ultraNarrow).toContain("header-settings-trigger")
    expect(ultraNarrow).toContain("header-support-trigger")
  })

  it('keeps the search shortcut hint visible across desktop nav density tiers', () => {
    const src = readFileSync('src/app/AppHeader.vue', 'utf8')
    const denseStart = src.indexOf('@media (min-width: 921px)')
    const measureStart = src.indexOf('.app-header--measure-comfortable')
    expect(denseStart).toBeGreaterThan(-1)
    expect(measureStart).toBeGreaterThan(denseStart)
    const denseDesktop = src.slice(denseStart, measureStart)
    expect(denseDesktop).not.toMatch(/\.search-kbd\s*\{[^}]*display:\s*none/)
  })
})
