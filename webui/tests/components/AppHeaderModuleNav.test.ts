import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { readFileSync } from 'node:fs'
import AppHeader from '@/app/AppHeader.vue'
import { SHOW_CLASSIC_MODULE_NAV } from '@/app/moduleNavVisibility'
import { useUiStore } from '@/stores/ui'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

let wrapper: VueWrapper | null = null

async function mountHeader(enableAllModules = true) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  ui.setSettings({
    enable_other_models: enableAllModules,
    enable_workflows: enableAllModules,
    enable_wildcards: enableAllModules,
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'library', path: '/loras', component: { template: '<div />' } }],
  })
  await router.push('/loras')
  await router.isReady()
  wrapper = mount(AppHeader, { attachTo: document.body, global: { plugins: [pinia, router] } })
  return wrapper
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  document.body.innerHTML = ''
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('top-bar module links (transitional classic entries temporarily restored)', () => {
  it('SHOW_CLASSIC_MODULE_NAV is true while transitional links are restored', () => {
    expect(SHOW_CLASSIC_MODULE_NAV).toBe(true)
  })

  it('shows LoRAs plus the 7 classic module links in desktop header nav when module settings are enabled', async () => {
    const w = await mountHeader(true)
    const nav = w.find('nav.header-nav')
    expect(nav.exists()).toBe(true)
    const anchors = nav.findAll('a[href]')
    expect(anchors.length).toBe(8)
    expect(anchors[0].attributes('href')).toContain('/loras')
    expect(anchors[0].attributes('href')).not.toContain('ui=legacy')
    const hrefs = anchors.map((a) => a.attributes('href') ?? '')
    for (const path of ['/recipes', '/checkpoints', '/embeddings', '/other', '/workflows', '/wildcards', '/statistics']) {
      expect(hrefs.some((href) => href.includes(path))).toBe(true)
    }
  })

  it('renders Stats as a native SPA router link rather than a legacy transition link', async () => {
    const w = await mountHeader(true)
    const statsAnchor = w.find('nav.header-nav a[href*="/statistics"]')
    expect(statsAnchor.exists()).toBe(true)
    expect(statsAnchor.attributes('href')).not.toContain('ui=legacy')
    expect(statsAnchor.attributes('href')).toBe('/statistics')
  })

  it('still hides links for modules explicitly disabled in settings', async () => {
    const w = await mountHeader(false)
    const hrefs = w.findAll('nav.header-nav a[href]').map((a) => a.attributes('href') ?? '')
    expect(hrefs.length).toBe(5)
    expect(hrefs.some((href) => href.includes('/other'))).toBe(false)
    expect(hrefs.some((href) => href.includes('/workflows'))).toBe(false)
    expect(hrefs.some((href) => href.includes('/wildcards'))).toBe(false)
    expect(hrefs.some((href) => href.includes('/recipes'))).toBe(true)
  })

  it('renders the vector L brand mark driven by theme accent tokens', async () => {
    const w = await mountHeader(true)
    const mark = w.find('svg.brand-mark')
    expect(mark.exists()).toBe(true)
    expect(mark.find('rect.brand-mark-bg').exists()).toBe(true)
    expect(mark.find('path.brand-mark-glyph').exists()).toBe(true)
    expect(mark.html()).not.toMatch(/#[0-9a-fA-F]{3,8}/)
  })

  it('both desktop and mobile navigation loops consume the single filtered navItems source', () => {
    const src = readFileSync('src/app/AppHeader.vue', 'utf8')
    const matches = src.match(/v-for="item in navItems"/g) || []
    expect(matches.length).toBe(2)
  })
})
