import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type LocationQueryRaw, type Router } from 'vue-router'
import FilterInspector from '@/features/library/components/FilterInspector.vue'
import { readLibraryFilters, type LibraryFilters } from '@/features/library/libraryQuery'
import { licenseListQueryParams } from '@/features/library/filterState'
import { setI18nMessagesForTests } from '@/i18n'
import { readStorage } from '@/runtime/theme'
import { useUiStore } from '@/stores/ui'

const apiMocks = vi.hoisted(() => ({
  fetchBaseModels: vi.fn(),
  fetchLoraTopTags: vi.fn(),
  searchLoraTags: vi.fn(),
  fetchLoraModelTypes: vi.fn(),
  saveAppSettings: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...apiMocks,
}))

const Dummy = { template: '<div />' }

let wrapper: VueWrapper | null = null
let pinia: Pinia
let router: Router
let closeSpy: Mock<() => void>

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function mountInspector(initialQuery: LocationQueryRaw = {}): Promise<VueWrapper> {
  pinia = createPinia()
  setActivePinia(pinia)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/loras', component: Dummy }],
  })
  await router.push({ path: '/loras', query: initialQuery })
  await router.isReady()

  closeSpy = vi.fn<() => void>()
  const Harness = defineComponent({
    setup() {
      return () => h(FilterInspector, { onClose: closeSpy })
    },
  })
  wrapper = mount(Harness, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  await settle()
  return wrapper
}

function currentFilters(): LibraryFilters {
  return readLibraryFilters(router.currentRoute.value.query)
}

function allByTestId(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function byTestId<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function findByData(testId: string, dataKey: string, value: string): HTMLElement {
  const el = allByTestId(testId).find((node) => node.getAttribute(`data-${dataKey}`) === value)
  if (!el) throw new Error(`Missing [data-testid="${testId}"][data-${dataKey}="${value}"]`)
  return el
}

async function click(el: HTMLElement): Promise<void> {
  el.click()
  await settle()
}

async function setInput(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  apiMocks.fetchBaseModels.mockReset().mockResolvedValue([
    { name: 'FLUX.1 D', count: 10 },
    { name: 'Flux.1 Schnell', count: 5 },
    { name: 'Pony', count: 4 },
  ])
  apiMocks.fetchLoraTopTags.mockReset().mockResolvedValue([
    { tag: 'anime', count: 20 },
    { tag: 'style', count: 15 },
  ])
  apiMocks.searchLoraTags.mockReset().mockImplementation(async (query: string) => [
    { tag: `${query}-tag`, count: 3 },
  ])
  apiMocks.fetchLoraModelTypes.mockReset().mockResolvedValue([
    { type: 'lora', count: 30 },
    { type: 'dora', count: 2 },
  ])
  apiMocks.saveAppSettings.mockReset().mockResolvedValue({ success: true })
})

afterEach(() => {
  if (wrapper) wrapper.unmount()
  wrapper = null
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('FilterInspector', () => {
  it('loads facets on mount and updates active count badge on chip click', async () => {
    await mountInspector()

    expect(allByTestId('filter-base-chip')).toHaveLength(3)
    expect(allByTestId('filter-type-chip').map((el) => el.getAttribute('data-type'))).toEqual(['lora', 'dora'])
    const tagNames = allByTestId('filter-tag-chip').map((el) => el.getAttribute('data-tag'))
    expect(tagNames).toEqual(expect.arrayContaining(['anime', 'style']))
    expect(byTestId('filter-inspector-count').textContent?.trim()).toBe('0')

    await click(findByData('filter-base-chip', 'base', 'Pony'))
    expect(currentFilters().baseModels).toEqual(['Pony'])
    expect(byTestId('filter-inspector-count').textContent?.trim()).toBe('1')
    expect(readStorage('loras_filters')).toContain('Pony')
  })

  it('cycles tri-state tag data-state off -> include -> exclude -> off and updates URL arrays', async () => {
    await mountInspector()

    expect(findByData('filter-tag-chip', 'tag', 'anime').getAttribute('data-state')).toBe('off')

    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    expect(findByData('filter-tag-chip', 'tag', 'anime').getAttribute('data-state')).toBe('include')
    expect(currentFilters().tagInclude).toEqual(['anime'])
    expect(router.currentRoute.value.query.tag_include).toBe('anime')
    expect(currentFilters().tagExclude).toEqual([])

    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    expect(findByData('filter-tag-chip', 'tag', 'anime').getAttribute('data-state')).toBe('exclude')
    expect(currentFilters().tagExclude).toEqual(['anime'])
    expect(currentFilters().tagInclude).toEqual([])
    expect(router.currentRoute.value.query.tag_exclude).toBe('anime')

    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    expect(findByData('filter-tag-chip', 'tag', 'anime').getAttribute('data-state')).toBe('off')
    expect(currentFilters().tagInclude).toEqual([])
    expect(currentFilters().tagExclude).toEqual([])
  })

  it('shows no-tags chip only when tag search is empty and debounces searchLoraTags', async () => {
    await mountInspector()

    const noTagsChip = byTestId('filter-tag-no-tags')
    expect(noTagsChip.textContent).toContain('No tags')
    await click(noTagsChip)
    expect(currentFilters().tagInclude).toEqual(['__no_tags__'])
    expect(byTestId('filter-tag-no-tags').getAttribute('data-state')).toBe('include')

    apiMocks.searchLoraTags.mockClear()
    await setInput(byTestId<HTMLInputElement>('filter-tag-search'), 'cyber')
    expect(document.querySelector('[data-testid="filter-tag-no-tags"]')).toBeNull()
    expect(apiMocks.searchLoraTags).not.toHaveBeenCalled()

    await new Promise((resolve) => setTimeout(resolve, 190))
    await settle()

    expect(apiMocks.searchLoraTags).toHaveBeenCalledTimes(1)
    expect(apiMocks.searchLoraTags).toHaveBeenCalledWith(
      'cyber',
      20,
      undefined,
      expect.any(AbortSignal),
    )
    expect(allByTestId('filter-tag-chip').some((el) => el.getAttribute('data-tag') === 'cyber-tag')).toBe(true)
    // Selected tag stays appended even when not in search results.
    expect(allByTestId('filter-tag-chip').some((el) => el.getAttribute('data-tag') === '__no_tags__')).toBe(false)

    await setInput(byTestId<HTMLInputElement>('filter-tag-search'), '')
    expect(document.querySelector('[data-testid="filter-tag-no-tags"]')).not.toBeNull()
  })

  it('updates tagLogic via Any / All segmented buttons', async () => {
    await mountInspector()
    const anyBtn = byTestId('filter-tag-logic-any')
    const allBtn = byTestId('filter-tag-logic-all')

    expect(anyBtn.getAttribute('aria-pressed')).toBe('true')
    expect(allBtn.getAttribute('aria-pressed')).toBe('false')

    await click(allBtn)
    expect(currentFilters().tagLogic).toBe('all')
    expect(router.currentRoute.value.query.tag_logic).toBe('all')
    expect(byTestId('filter-tag-logic-all').getAttribute('aria-pressed')).toBe('true')

    await click(byTestId('filter-tag-logic-any'))
    expect(currentFilters().tagLogic).toBe('any')
    expect(router.currentRoute.value.query.tag_logic).toBeUndefined()
  })

  it('toggles base model membership in route query', async () => {
    await mountInspector()

    await click(findByData('filter-base-chip', 'base', 'FLUX.1 D'))
    expect(currentFilters().baseModels).toEqual(['FLUX.1 D'])
    expect(findByData('filter-base-chip', 'base', 'FLUX.1 D').getAttribute('aria-pressed')).toBe('true')

    await click(findByData('filter-base-chip', 'base', 'FLUX.1 D'))
    expect(currentFilters().baseModels).toEqual([])
    expect(findByData('filter-base-chip', 'base', 'FLUX.1 D').getAttribute('aria-pressed')).toBe('false')
  })

  it('toggles auto tags in auto_tag_include/auto_tag_exclude rather than regular tags', async () => {
    await mountInspector()

    await click(findByData('filter-auto-chip', 'auto', 'Turbo'))
    expect(currentFilters().autoTagInclude).toEqual(['Turbo'])
    expect(currentFilters().tagInclude).toEqual([])
    expect(findByData('filter-auto-chip', 'auto', 'Turbo').getAttribute('data-state')).toBe('include')

    await click(findByData('filter-auto-chip', 'auto', 'Turbo'))
    expect(currentFilters().autoTagInclude).toEqual([])
    expect(currentFilters().autoTagExclude).toEqual(['Turbo'])
    expect(currentFilters().tagExclude).toEqual([])
    expect(router.currentRoute.value.query.auto_tag_exclude).toBe('Turbo')
  })

  it('sets primary and advanced license states into lic route params and query params', async () => {
    await mountInspector()

    expect(document.querySelector('[data-testid="filter-license-chip"][data-license="merges"]')).toBeNull()
    await click(byTestId('filter-license-more'))
    expect(byTestId('filter-license-more').getAttribute('aria-expanded')).toBe('true')
    expect(readStorage('license_advanced_expanded')).toBe('true')

    await click(findByData('filter-license-chip', 'license', 'noCredit'))
    await click(findByData('filter-license-chip', 'license', 'merges'))
    await click(findByData('filter-license-chip', 'license', 'merges'))

    expect(findByData('filter-license-chip', 'license', 'noCredit').getAttribute('data-state')).toBe('include')
    expect(findByData('filter-license-chip', 'license', 'merges').getAttribute('data-state')).toBe('exclude')
    const lic = router.currentRoute.value.query.lic
    const licList = Array.isArray(lic) ? lic : [lic]
    expect(licList).toEqual(expect.arrayContaining(['noCredit:include', 'merges:exclude']))

    const mapped = licenseListQueryParams(currentFilters().license)
    expect(mapped.credit_required).toBe(false)
    expect(mapped.license_permission).toContain('merges:exclude')
  })

  it('saves a preset via saveAppSettings and renders the new preset chip', async () => {
    await mountInspector()
    expect(byTestId<HTMLButtonElement>('filter-preset-save-open').disabled).toBe(true)

    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    const openBtn = byTestId<HTMLButtonElement>('filter-preset-save-open')
    expect(openBtn.disabled).toBe(false)
    await click(openBtn)

    await setInput(byTestId<HTMLInputElement>('filter-preset-name-input'), '  Anime Flux  ')
    await click(byTestId('filter-preset-save-confirm'))

    expect(apiMocks.saveAppSettings).toHaveBeenCalledTimes(1)
    const payload = apiMocks.saveAppSettings.mock.calls[0][0] as {
      filter_presets: { loras: Array<{ name: string; filters: { tags: Record<string, string> } }> }
    }
    expect(payload.filter_presets.loras).toHaveLength(1)
    expect(payload.filter_presets.loras[0].name).toBe('Anime Flux')
    expect(payload.filter_presets.loras[0].filters.tags).toEqual({ anime: 'include' })

    expect(document.querySelector('[data-testid="filter-preset-name-input"]')).toBeNull()
    const chip = findByData('filter-preset-chip', 'name', 'Anime Flux')
    expect(chip.getAttribute('data-active')).toBe('true')
    expect(readStorage('loras_active_preset')).toBe('Anime Flux')
  })

  it('requires a second Save click to overwrite an existing preset name', async () => {
    await mountInspector()
    const ui = useUiStore()
    ui.settings.filter_presets = {
      loras: [
        {
          name: 'Dup',
          filters: {
            baseModel: [],
            tags: { old: 'include' },
            autoTags: {},
            modelTypes: [],
            license: {},
            tagLogic: 'any',
          },
          createdAt: 1,
        },
      ],
    }
    await settle()

    await click(findByData('filter-tag-chip', 'tag', 'style'))
    await click(byTestId('filter-preset-save-open'))
    await setInput(byTestId<HTMLInputElement>('filter-preset-name-input'), 'Dup')
    await click(byTestId('filter-preset-save-confirm'))

    expect(apiMocks.saveAppSettings).not.toHaveBeenCalled()
    expect(byTestId('filter-preset-name-error').textContent).toContain('click Save again')

    await click(byTestId('filter-preset-save-confirm'))
    expect(apiMocks.saveAppSettings).toHaveBeenCalledTimes(1)
    const setting = ui.settings.filter_presets as { loras: Array<{ name: string; filters: { tags: Record<string, string> } }> }
    expect(setting.loras).toHaveLength(1)
    expect(setting.loras[0].filters.tags).toEqual({ style: 'include' })
    expect(allByTestId('filter-preset-chip').filter((el) => el.getAttribute('data-name') === 'Dup')).toHaveLength(1)
    expect(document.querySelector('[data-testid="filter-preset-name-error"]')).toBeNull()
  })

  it('applies preset with wildcard base models, expands via facet names, and deactivates on manual edit', async () => {
    await mountInspector()
    const ui = useUiStore()
    ui.settings.filter_presets = {
      loras: [
        {
          name: 'FluxOnly',
          filters: {
            baseModel: ['Flux*'],
            tags: { anime: 'include' },
            autoTags: {},
            modelTypes: [],
            license: {},
            tagLogic: 'any',
          },
          createdAt: 1,
        },
      ],
    }
    await settle()

    await click(findByData('filter-preset-chip', 'name', 'FluxOnly'))
    expect(currentFilters().baseModels).toEqual(['FLUX.1 D', 'Flux.1 Schnell'])
    expect(currentFilters().tagInclude).toEqual(['anime'])
    expect(findByData('filter-preset-chip', 'name', 'FluxOnly').getAttribute('data-active')).toBe('true')
    expect(readStorage('loras_active_preset')).toBe('FluxOnly')

    // Clicking active preset again clears filters.
    await click(findByData('filter-preset-chip', 'name', 'FluxOnly'))
    expect(currentFilters().baseModels).toEqual([])
    expect(currentFilters().tagInclude).toEqual([])
    expect(findByData('filter-preset-chip', 'name', 'FluxOnly').getAttribute('data-active')).toBe('false')

    // Re-apply then manual filter edit deactivates preset.
    await click(findByData('filter-preset-chip', 'name', 'FluxOnly'))
    expect(findByData('filter-preset-chip', 'name', 'FluxOnly').getAttribute('data-active')).toBe('true')
    await click(findByData('filter-base-chip', 'base', 'Pony'))
    expect(findByData('filter-preset-chip', 'name', 'FluxOnly').getAttribute('data-active')).toBe('false')
    expect(readStorage('loras_active_preset')).toBe('')
    expect(currentFilters().baseModels).toEqual(expect.arrayContaining(['FLUX.1 D', 'Flux.1 Schnell', 'Pony']))
  })

  it('deletes a preset only after a second click within the confirm window', async () => {
    await mountInspector()
    const ui = useUiStore()
    ui.settings.filter_presets = {
      loras: [
        {
          name: 'DelMe',
          filters: {
            baseModel: [],
            tags: {},
            autoTags: {},
            modelTypes: [],
            license: {},
            tagLogic: 'any',
          },
          createdAt: 1,
        },
      ],
    }
    await settle()
    expect(allByTestId('filter-preset-chip')).toHaveLength(1)

    await click(findByData('filter-preset-delete', 'name', 'DelMe'))
    expect(apiMocks.saveAppSettings).not.toHaveBeenCalled()
    expect(allByTestId('filter-preset-chip')).toHaveLength(1)

    await click(findByData('filter-preset-delete', 'name', 'DelMe'))
    expect(apiMocks.saveAppSettings).toHaveBeenCalledTimes(1)
    const setting = ui.settings.filter_presets as { loras: Array<{ name: string }> }
    expect(setting.loras).toEqual([])
    expect(allByTestId('filter-preset-chip')).toHaveLength(0)
  })

  it('emits close on Done, close X, and Escape (unless a modal dialog or preset input is open)', async () => {
    await mountInspector()
    await click(byTestId('filter-done'))
    expect(closeSpy).toHaveBeenCalledTimes(1)

    await click(byTestId('filter-inspector-close'))
    expect(closeSpy).toHaveBeenCalledTimes(2)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closeSpy).toHaveBeenCalledTimes(3)

    const modal = document.createElement('div')
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')
    // Simulate a laid-out, visible modal (jsdom returns empty rects by default).
    modal.getClientRects = () => [new DOMRect(0, 0, 100, 100)] as unknown as DOMRectList
    document.body.appendChild(modal)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closeSpy).toHaveBeenCalledTimes(3)

    // A hidden modal (no client rects) must not permanently block Escape.
    modal.getClientRects = () => [] as unknown as DOMRectList
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closeSpy).toHaveBeenCalledTimes(4)
    modal.getClientRects = () => [new DOMRect(0, 0, 100, 100)] as unknown as DOMRectList
    modal.remove()

    // Open preset input: Escape closes only the inline input row first.
    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    await click(byTestId('filter-preset-save-open'))
    expect(document.querySelector('[data-testid="filter-preset-name-input"]')).not.toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(document.querySelector('[data-testid="filter-preset-name-input"]')).toBeNull()
    expect(closeSpy).toHaveBeenCalledTimes(4)
  })

  it('Escape prevents default and stops window bubble listeners from also handling the same event', async () => {
    await mountInspector()
    const bubbleSpy = vi.fn()
    window.addEventListener('keydown', bubbleSpy)
    try {
      // Preset input branch consumes Escape before any outer window listener.
      await click(findByData('filter-tag-chip', 'tag', 'anime'))
      await click(byTestId('filter-preset-save-open'))
      const presetEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      window.dispatchEvent(presetEsc)
      await settle()
      expect(presetEsc.defaultPrevented).toBe(true)
      expect(bubbleSpy).not.toHaveBeenCalled()
      expect(closeSpy).not.toHaveBeenCalled()
      expect(document.querySelector('[data-testid="filter-preset-name-input"]')).toBeNull()

      // Closing the panel itself also consumes Escape once.
      const panelEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      window.dispatchEvent(panelEsc)
      expect(panelEsc.defaultPrevented).toBe(true)
      expect(bubbleSpy).not.toHaveBeenCalled()
      expect(closeSpy).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('keydown', bubbleSpy)
    }
  })

  it('renders labels from translated header.filter.* and common.actions.* keys', async () => {
    setI18nMessagesForTests('zh-CN', {
      header: {
        filter: {
          title: '筛选模型-ZH',
          modelTags: '标签-ZH',
          baseModel: '基础模型-ZH',
          baseModelSearchPlaceholder: '搜索基础模型-ZH',
          tagSearchPlaceholder: '搜索标签-ZH',
          any: '任一-ZH',
          all: '全部-ZH',
          modelTypes: '模型类型-ZH',
          autoTags: '自动标签-ZH',
          license: '许可证-ZH',
          morePermissions: '更多权限-ZH',
          presets: '预设-ZH',
          presetNamePlaceholder: '预设名称-ZH',
          presetDeleteTooltip: '删除预设-ZH',
          noCreditRequired: '无需署名-ZH',
          allowSellingGeneratedContent: '允许销售-ZH',
        },
      },
      common: {
        actions: {
          close: '关闭-ZH',
          save: '保存-ZH',
          reset: '重置-ZH',
          done: '完成-ZH',
        },
      },
    })
    await mountInspector()

    expect(document.body.querySelector('h2')?.textContent?.trim()).toBe('筛选模型-ZH')
    expect(byTestId('filter-reset').textContent?.trim()).toBe('重置-ZH')
    expect(byTestId('filter-inspector-close').getAttribute('aria-label')).toBe('关闭-ZH')
    expect(byTestId('filter-done').textContent?.trim()).toBe('完成-ZH')
    expect(byTestId('filter-presets-section').textContent).toContain('预设-ZH')
    expect(byTestId('filter-preset-save-open').textContent?.trim()).toBe('+ Save current')

    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    await click(byTestId('filter-preset-save-open'))
    expect(byTestId<HTMLInputElement>('filter-preset-name-input').placeholder).toBe('预设名称-ZH')
    expect(byTestId('filter-preset-save-confirm').textContent?.trim()).toBe('保存-ZH')

    expect(byTestId<HTMLInputElement>('filter-base-search').placeholder).toBe('搜索基础模型-ZH')
    expect(byTestId<HTMLInputElement>('filter-tag-search').placeholder).toBe('搜索标签-ZH')
    expect(byTestId('filter-tag-logic-any').textContent?.trim()).toBe('任一-ZH')
    expect(byTestId('filter-tag-logic-all').textContent?.trim()).toBe('全部-ZH')

    const text = byTestId('filter-inspector').textContent || ''
    for (const expected of ['标签-ZH', '基础模型-ZH', '模型类型-ZH', '自动标签-ZH', '许可证-ZH', '更多权限-ZH', '无需署名-ZH', '允许销售-ZH']) {
      expect(text).toContain(expected)
    }
  })
})
