import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { readFileSync } from 'node:fs'
import AppHeader from '@/app/AppHeader.vue'
import { NATIVE_MODULE_ROUTES, SHOW_CLASSIC_MODULE_NAV } from '@/app/moduleNavVisibility'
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
  it('SHOW_CLASSIC_MODULE_NAV is false and LoRA is registered as native route', () => {
    expect(SHOW_CLASSIC_MODULE_NAV).toBe(false)
    expect(NATIVE_MODULE_ROUTES.loras).toBe('library')
  })

  it('renders native RouterLinks for registered modules and hides unregistered classic module links', async () => {
    const w = await mountHeader(true)
    const nav = w.find('nav.header-nav')
    expect(nav.exists()).toBe(true)
    const expectedPathToKey: Record<string, string> = {
      '/loras': 'loras',
      '/loras/recipes': 'recipes',
      '/checkpoints': 'checkpoints',
      '/embeddings': 'embeddings',
      '/other': 'other',
      '/workflows': 'workflows',
      '/wildcards': 'wildcards',
      '/statistics': 'statistics',
    }
    const anchors = nav.findAll('a[href]')
    expect(anchors.length).toBe(Object.keys(NATIVE_MODULE_ROUTES).length)
    for (const a of anchors) {
      const href = (a.attributes('href') || '').split('?')[0]
      const key = expectedPathToKey[href]
      expect(key, `unexpected classic nav href: ${href}`).toBeTruthy()
      expect(NATIVE_MODULE_ROUTES[key]).toBeTruthy()
      expect(a.attributes('href')).not.toContain('ui=legacy')
    }
    expect(nav.text()).toContain('LoRAs')
  })

  it('both desktop and mobile navigation loops consume the single filtered navItems source', () => {
    const src = readFileSync('src/app/AppHeader.vue', 'utf8')
    const matches = src.match(/v-for="item in navItems"/g) || []
    expect(matches.length).toBe(2)
  })
})
