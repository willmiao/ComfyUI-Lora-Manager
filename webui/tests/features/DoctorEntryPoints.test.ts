import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import enCatalog from '../../../locales/en.json'

const flags = vi.hoisted(() => ({ failList: false }))

vi.mock('@/api/http', () => ({
  http: {
    get: vi.fn(async (url: string) => {
      if (flags.failList && url === '/api/lm/loras/list') throw new Error('Sandbox model API offline')
      if (url === '/api/lm/loras/list') return { items: [], total: 0, page: 1, page_size: 60, total_pages: 1 }
      if (url.includes('folder')) return { success: true, folders: [], tree: {}, counts: {} }
      if (url.includes('roots')) return { roots: [] }
      return { success: true, data: {} }
    }),
    post: vi.fn(async () => ({ success: true })),
  },
}))

let wrapper: VueWrapper | null = null
let queryClient: QueryClient | null = null

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function mountView(): Promise<ReturnType<typeof useUiStore>> {
  const pinia: Pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  ui.setSettings({ language: 'en' })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/loras', component: LibraryView, meta: { apiPrefix: 'loras', pageType: 'loras' } }],
  })
  await router.push('/loras')
  await router.isReady()
  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
      stubs: { FilterInspector: true, DuplicatesWorkspace: true, ModelDetailSheet: true },
    },
  })
  await settle(30)
  return ui
}

beforeEach(() => {
  flags.failList = false
  setI18nMessagesForTests('en', enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  queryClient = null
  document.body.innerHTML = ''
})

describe('Native Doctor entry points', () => {
  it('keeps Diagnostics (Doctor) out of the global library menu', async () => {
    const ui = await mountView()
    const moreBtn = document.querySelector<HTMLElement>('[aria-label="More actions"]')!
    moreBtn.click()
    await settle(15)

    expect(document.querySelector('[data-testid="global-context-menu"]')).not.toBeNull()
    const item = document.querySelector<HTMLElement>('[data-testid="more-doctor"]')
    expect(item).toBeNull()
    expect(document.querySelector('[data-testid="global-context-menu"]')!.textContent).not.toContain('Diagnostics (Doctor)')
    expect(ui.doctorDialogOpen).toBe(false)
    expect(ui.settingsDialogOpen).toBe(false)
  })

  it('shows a secondary Doctor action on the hard library error state alongside Retry', async () => {
    flags.failList = true
    const ui = await mountView()

    const errorBox = document.querySelector<HTMLElement>('[data-testid="library-load-error"]')
    expect(errorBox).not.toBeNull()
    expect(errorBox!.textContent).toContain('Sandbox model API offline')
    const doctorBtn = document.querySelector<HTMLElement>('[data-testid="library-error-doctor"]')
    expect(doctorBtn).not.toBeNull()
    expect(doctorBtn!.textContent).toContain('Diagnostics (Doctor)')

    doctorBtn!.click()
    await flushPromises()
    expect(ui.doctorDialogOpen).toBe(true)
  })
})
