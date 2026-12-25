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

describe('A1 top-bar scope (only native LoRA module shown)', () => {
  it('SHOW_CLASSIC_MODULE_NAV is false per merge A1 decision', () => {
    expect(SHOW_CLASSIC_MODULE_NAV).toBe(false)
  })

  it('hides all 7 classic module links in desktop header nav even when their settings are enabled', async () => {
    const w = await mountHeader(true)
    const nav = w.find('nav.header-nav')
    expect(nav.exists()).toBe(true)
    const anchors = nav.findAll('a[href]')
    // Only the native LoRA RouterLink remains (renders a single <a href="/loras...">); all 7 classic module <a> links gone.
    expect(anchors.length).toBe(1)
    expect(anchors[0].attributes('href')).toContain('/loras')
    expect(anchors[0].attributes('href')).not.toContain('ui=legacy')
    expect(nav.text()).toContain('LoRAs')
    for (const label of ['Recipes', 'Checkpoints', 'Embeddings', 'Workflows', 'Wildcards']) {
      expect(nav.text()).not.toContain(label)
    }
  })

  it('both desktop and mobile navigation loops consume the single filtered navItems source', () => {
    const src = readFileSync('src/app/AppHeader.vue', 'utf8')
    const matches = src.match(/v-for="item in navItems"/g) || []
    expect(matches.length).toBe(2)
  })
})
