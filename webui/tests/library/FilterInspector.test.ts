import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type LocationQueryRaw, type Router } from 'vue-router'
import FilterInspector from '@/features/library/components/FilterInspector.vue'
import { readLibraryFilters, type LibraryFilters } from '@/features/library/libraryQuery'
import { EMPTY_WILDCARD_MARKER, licenseListQueryParams } from '@/features/library/filterState'
import { setI18nMessagesForTests } from '@/i18n'
import { readStorage, writeStorage } from '@/runtime/theme'
import { useUiStore } from '@/stores/ui'
import enCatalog from '../../../locales/en.json'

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

async function mountInspector(
  initialQuery: LocationQueryRaw = {},
  inspectorProps: { total?: number; delegateEscape?: boolean; apiPrefix?: string } = {},
): Promise<VueWrapper> {
  const apiPrefix = inspectorProps.apiPrefix || 'loras'
  pinia = createPinia()
  setActivePinia(pinia)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/loras', component: Dummy },
      { path: '/checkpoints', component: Dummy },
      { path: '/embeddings', component: Dummy },
    ],
  })
  await router.push({ path: `/${apiPrefix}`, query: initialQuery })
  await router.isReady()

  closeSpy = vi.fn<() => void>()
  const Harness = defineComponent({
    setup() {
      return () => h(FilterInspector, { ...inspectorProps, apiPrefix, onClose: closeSpy })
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
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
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
  it('loads facets on mount, omits ACTIVE badge, and shows plain base count only when >0', async () => {
    await mountInspector()

    expect(allByTestId('filter-base-chip')).toHaveLength(3)
    expect(allByTestId('filter-type-chip').map((el) => el.getAttribute('data-type'))).toEqual(['lora', 'dora'])
    const tagNames = allByTestId('filter-tag-chip').map((el) => el.getAttribute('data-tag'))
    expect(tagNames).toEqual(expect.arrayContaining(['anime', 'style']))
    expect(document.querySelector('[data-testid="filter-inspector-count"]')).toBeNull()
    expect(byTestId('filter-inspector').textContent).not.toContain('ACTIVE')
    expect(document.querySelector('[data-testid="filter-base-selected-count"]')).toBeNull()

    await click(findByData('filter-base-chip', 'base', 'Pony'))
    expect(currentFilters().baseModels).toEqual(['Pony'])
    expect(byTestId('filter-base-selected-count').textContent?.trim()).toBe('1')
    expect(byTestId('filter-base-selected-count').textContent).not.toContain('SELECTED')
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

  it('scopes preset list, active state, and saving to the current library page', async () => {
    const makePreset = (name: string, tag: string, createdAt: number) => ({
      name,
      filters: {
        baseModel: [],
        tags: { [tag]: 'include' as const },
        autoTags: {},
        modelTypes: [],
        license: {},
        tagLogic: 'any' as const,
      },
      createdAt,
    })
    const loraPreset = makePreset('LoraOnly', 'style', 1)
    const checkpointPreset = makePreset('CheckpointOnly', 'anime', 2)
    const embeddingPreset = makePreset('EmbeddingOnly', 'style', 3)

    await mountInspector({}, { apiPrefix: 'checkpoints' })
    const ui = useUiStore()
    ui.settings.filter_presets = {
      loras: [loraPreset],
      checkpoints: [checkpointPreset],
      embeddings: [embeddingPreset],
    }
    await settle()

    expect(allByTestId('filter-preset-chip').map((el) => el.getAttribute('data-name'))).toEqual([
      'CheckpointOnly',
    ])
    expect(
      document.querySelector('[data-testid="filter-preset-chip"][data-name="LoraOnly"]'),
    ).toBeNull()

    await click(findByData('filter-preset-chip', 'name', 'CheckpointOnly'))
    expect(currentFilters().tagInclude).toEqual(['anime'])
    expect(readStorage('checkpoints_active_preset')).toBe('CheckpointOnly')
    expect(readStorage('loras_active_preset')).toBeNull()

    await click(findByData('filter-tag-chip', 'tag', 'style'))
    await click(byTestId('filter-preset-save-open'))
    await setInput(byTestId<HTMLInputElement>('filter-preset-name-input'), 'CheckpointStyle')
    await click(byTestId('filter-preset-save-confirm'))

    expect(apiMocks.saveAppSettings).toHaveBeenCalledTimes(1)
    const payload = apiMocks.saveAppSettings.mock.calls[0][0] as {
      filter_presets: Record<
        string,
        Array<{ name: string; filters: { tags: Record<string, string> } }>
      >
    }
    expect(payload.filter_presets.loras).toEqual([loraPreset])
    expect(payload.filter_presets.embeddings).toEqual([embeddingPreset])
    expect(payload.filter_presets.checkpoints.map((p) => p.name)).toEqual([
      'CheckpointOnly',
      'CheckpointStyle',
    ])
    expect(payload.filter_presets.checkpoints[1]?.filters.tags).toEqual({
      anime: 'include',
      style: 'include',
    })
    expect(readStorage('checkpoints_active_preset')).toBe('CheckpointStyle')
    expect(readStorage('loras_active_preset')).toBeNull()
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
    const warnEl = byTestId('filter-preset-name-error')
    expect(warnEl.textContent).toContain('Preset "Dup" already exists. Overwrite?')
    expect(warnEl.className).toContain('text-amber')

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

    const deleteBtn = findByData('filter-preset-delete', 'name', 'DelMe')
    expect(deleteBtn.querySelector('svg.lucide-x')).not.toBeNull()
    expect(deleteBtn.getAttribute('aria-label')).toBe('Delete preset')

    await click(deleteBtn)
    expect(apiMocks.saveAppSettings).not.toHaveBeenCalled()
    expect(allByTestId('filter-preset-chip')).toHaveLength(1)
    const confirmBtn = findByData('filter-preset-delete', 'name', 'DelMe')
    expect(confirmBtn.textContent?.trim()).toBe('Confirm')
    expect(confirmBtn.getAttribute('data-confirm')).toBe('true')
    expect(confirmBtn.getAttribute('aria-label')).toBe('Click again to confirm')
    expect(confirmBtn.className).toContain('bg-danger/20')
    expect(confirmBtn.className).toContain('text-danger')

    await click(confirmBtn)
    expect(apiMocks.saveAppSettings).toHaveBeenCalledTimes(1)
    const setting = ui.settings.filter_presets as { loras: Array<{ name: string }> }
    expect(setting.loras).toEqual([])
    expect(allByTestId('filter-preset-chip')).toHaveLength(0)
  })

  it('emits close on footer CTA, close X, and Escape (unless a modal dialog or preset input is open)', async () => {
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

  it('shows only first 3 preset chips with truncated names and manages overflow in More dropdown', async () => {
    await mountInspector()
    const ui = useUiStore()
    const makePreset = (name: string, tag: string) => ({
      name,
      filters: {
        baseModel: [],
        tags: { [tag]: 'include' },
        autoTags: {},
        modelTypes: [],
        license: {},
        tagLogic: 'any',
      },
      createdAt: 1,
    })
    const longName = 'Very long preset name that needs ellipsis truncation'
    ui.settings.filter_presets = {
      loras: [
        makePreset(longName, 't1'),
        makePreset('P2', 't2'),
        makePreset('P3', 't3'),
        makePreset('P4', 't4'),
        makePreset('P5', 't5'),
        makePreset('P6', 't6'),
      ],
    }
    await settle()

    const inlineChips = allByTestId('filter-preset-chip')
    expect(inlineChips.map((el) => el.getAttribute('data-name'))).toEqual([longName, 'P2', 'P3'])
    const nameSpan = inlineChips[0]!.querySelector('span.max-w-\\[96px\\].truncate') as HTMLElement
    expect(nameSpan).not.toBeNull()
    expect(nameSpan.textContent).toBe(longName)
    expect(nameSpan.getAttribute('title')).toBe(longName)

    const moreBtn = byTestId<HTMLButtonElement>('filter-preset-more')
    expect(moreBtn.textContent).toContain('More')
    expect(moreBtn.getAttribute('aria-haspopup')).toBe('menu')
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-testid="filter-preset-more-item"]')).toBeNull()

    await click(moreBtn)
    expect(byTestId('filter-preset-more').getAttribute('aria-expanded')).toBe('true')
    const overflowItems = allByTestId('filter-preset-more-item')
    expect(overflowItems.map((el) => el.getAttribute('data-name'))).toEqual(['P4', 'P5', 'P6'])

    // Applying an overflow preset closes the dropdown and activates that preset.
    await click(findByData('filter-preset-more-item', 'name', 'P5'))
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(readStorage('loras_active_preset')).toBe('P5')
    expect(currentFilters().tagInclude).toEqual(['t5'])

    // Active overflow preset is promoted to the last inline slot so it stays visible.
    const inlineNames = allByTestId('filter-preset-chip').map((el) => el.getAttribute('data-name'))
    expect(inlineNames).toEqual([longName, 'P2', 'P5'])
    expect(findByData('filter-preset-chip', 'name', 'P5').getAttribute('data-active')).toBe('true')

    // Displaced P3 moves into the dropdown; unclicked overflow items keep saved order.
    await click(byTestId('filter-preset-more'))
    const overflowNames = allByTestId('filter-preset-more-item').map((el) => el.getAttribute('data-name'))
    expect(overflowNames).toEqual(['P3', 'P4', 'P6'])
    expect(overflowNames).not.toContain('P5')
    const menuFocusTarget = findByData('filter-preset-more-item', 'name', 'P3')

    // Escape closes only the dropdown, not the panel, even when focus is on a menu item.
    menuFocusTarget.focus()
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    menuFocusTarget.dispatchEvent(esc)
    await settle()
    expect(esc.defaultPrevented).toBe(true)
    expect(byTestId('filter-preset-more').getAttribute('aria-expanded')).toBe('false')
    expect(closeSpy).not.toHaveBeenCalled()

    // Outside click closes the dropdown.
    await click(byTestId('filter-preset-more'))
    expect(byTestId('filter-preset-more').getAttribute('aria-expanded')).toBe('true')
    document.body.click()
    await settle()
    expect(byTestId('filter-preset-more').getAttribute('aria-expanded')).toBe('false')

    // Overflow delete uses Confirm text state and can delete via second click.
    await click(byTestId('filter-preset-more'))
    const delBtn = findByData('filter-preset-delete', 'name', 'P6')
    await click(delBtn)
    expect(findByData('filter-preset-delete', 'name', 'P6').textContent?.trim()).toBe('Confirm')
    await click(findByData('filter-preset-delete', 'name', 'P6'))
    expect(ui.settings.filter_presets).toMatchObject({ loras: expect.not.arrayContaining([expect.objectContaining({ name: 'P6' })]) })
  })

  it('keeps inline chips stable, sorts dropdown by last used, and persists timestamps', async () => {
    await mountInspector()
    const ui = useUiStore()
    const makePreset = (name: string, tag: string) => ({
      name,
      filters: { baseModel: [], tags: { [tag]: 'include' }, autoTags: {}, modelTypes: [], license: {}, tagLogic: 'any' },
      createdAt: 1,
    })
    ui.settings.filter_presets = {
      loras: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map((name) => makePreset(name, `tag-${name}`)),
    }
    await settle()

    const inlineNames = () => allByTestId('filter-preset-chip').map((el) => el.getAttribute('data-name'))
    const overflowNames = () => allByTestId('filter-preset-more-item').map((el) => el.getAttribute('data-name'))
    const lastUsedMap = () => JSON.parse(readStorage('loras_preset_last_used') || '{}') as Record<string, number>

    // A/B switching between inline chips never reshuffles them.
    await click(findByData('filter-preset-chip', 'name', 'P2'))
    await click(findByData('filter-preset-chip', 'name', 'P1'))
    expect(inlineNames()).toEqual(['P1', 'P2', 'P3'])
    await click(byTestId('filter-preset-more'))
    expect(overflowNames()).toEqual(['P4', 'P5', 'P6'])

    // Clicking overflow presets promotes the active one and orders the rest by recency.
    await click(findByData('filter-preset-more-item', 'name', 'P5'))
    expect(inlineNames()).toEqual(['P1', 'P2', 'P5'])
    await click(byTestId('filter-preset-more'))
    await click(findByData('filter-preset-more-item', 'name', 'P4'))
    expect(inlineNames()).toEqual(['P1', 'P2', 'P4'])
    await click(byTestId('filter-preset-more'))
    expect(overflowNames()).toEqual(['P5', 'P3', 'P6'])
    expect(lastUsedMap().P5).toBeGreaterThan(lastUsedMap().P1)
    expect(lastUsedMap().P4).toBeGreaterThan(lastUsedMap().P5)

    // Timestamps survive a remount (dropdown keeps MRU order for non-active items).
    wrapper!.unmount()
    await mountInspector()
    useUiStore().settings.filter_presets = {
      loras: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].map((name) => makePreset(name, `tag-${name}`)),
    }
    await settle()
    await click(byTestId('filter-preset-more'))
    expect(overflowNames()).toEqual(['P5', 'P3', 'P6'])

    // Manual filter edit clears active preset; saving a new one records its timestamp.
    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    await click(byTestId('filter-preset-save-open'))
    await setInput(byTestId<HTMLInputElement>('filter-preset-name-input'), 'Fresh')
    await click(byTestId('filter-preset-save-confirm'))
    expect(lastUsedMap().Fresh).toBeTypeOf('number')
    expect(inlineNames()).toEqual(['P1', 'P2', 'Fresh'])

    // Deleting a preset removes its stored timestamp.
    await click(byTestId('filter-preset-more'))
    await click(findByData('filter-preset-delete', 'name', 'P5'))
    await click(findByData('filter-preset-delete', 'name', 'P5'))
    expect(lastUsedMap()).not.toHaveProperty('P5')
  })

  it('omits preset input Enter · max 30 suffix and SELECTED label', async () => {
    await mountInspector({ base_model: 'Pony' })
    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    await click(byTestId('filter-preset-save-open'))
    expect(byTestId('filter-presets-section').textContent).not.toContain('Enter')
    expect(byTestId('filter-presets-section').textContent).not.toContain('max 30')
    expect(byTestId('filter-inspector').textContent).not.toContain('SELECTED')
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

  it('delegates Escape to outer handlers while still consuming sub-layer Escape', async () => {
    await mountInspector({}, { delegateEscape: true })
    const bubbleSpy = vi.fn()
    window.addEventListener('keydown', bubbleSpy)
    try {
      const panelEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      window.dispatchEvent(panelEsc)
      expect(panelEsc.defaultPrevented).toBe(false)
      expect(bubbleSpy).toHaveBeenCalledTimes(1)
      expect(closeSpy).not.toHaveBeenCalled()

      // The preset input row still owns Escape before delegation.
      await click(findByData('filter-tag-chip', 'tag', 'anime'))
      await click(byTestId('filter-preset-save-open'))
      const presetEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      window.dispatchEvent(presetEsc)
      await settle()
      expect(presetEsc.defaultPrevented).toBe(true)
      expect(bubbleSpy).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[data-testid="filter-preset-name-input"]')).toBeNull()
      expect(closeSpy).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', bubbleSpy)
    }
  })

  it('clears search text on Escape inside search inputs without closing the panel', async () => {
    await mountInspector()

    const tagInput = byTestId<HTMLInputElement>('filter-tag-search')
    await setInput(tagInput, 'cyber')
    const tagEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    tagInput.dispatchEvent(tagEsc)
    await settle()
    expect(tagEsc.defaultPrevented).toBe(true)
    expect(tagInput.value).toBe('')
    expect(closeSpy).not.toHaveBeenCalled()

    const baseInput = byTestId<HTMLInputElement>('filter-base-search')
    await setInput(baseInput, 'Pony')
    baseInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(baseInput.value).toBe('')
    expect(closeSpy).not.toHaveBeenCalled()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('clears base and tag search boxes when top Reset is clicked', async () => {
    await mountInspector()
    const baseInput = byTestId<HTMLInputElement>('filter-base-search')
    const tagInput = byTestId<HTMLInputElement>('filter-tag-search')
    await setInput(baseInput, 'Pony')
    await setInput(tagInput, 'cyber')

    await click(byTestId('filter-reset'))

    expect(baseInput.value).toBe('')
    expect(tagInput.value).toBe('')
    expect(closeSpy).not.toHaveBeenCalled()
  })

  it('does not close the panel on Escape while a context menu or outside role=menu is open', async () => {
    await mountInspector()

    const backdrop = document.createElement('div')
    backdrop.setAttribute('data-testid', 'context-menu-backdrop')
    document.body.appendChild(backdrop)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closeSpy).not.toHaveBeenCalled()
    backdrop.remove()

    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    menu.getClientRects = () => [new DOMRect(0, 0, 120, 80)] as unknown as DOMRectList
    document.body.appendChild(menu)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closeSpy).not.toHaveBeenCalled()

    menu.getClientRects = () => [] as unknown as DOMRectList
    menu.setAttribute('data-state', 'closed')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closeSpy).toHaveBeenCalledTimes(1)
    menu.remove()
  })

  it('renders labels from translated header.filter.*, webui.filter.* and common.actions.* keys', async () => {
    setI18nMessagesForTests('zh-CN', {
      header: {
        filter: {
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
          presetNamePlaceholder: '预设名称-ZH',
          presetDeleteTooltip: '删除预设-ZH',
          noCreditRequired: '无需署名-ZH',
          allowSellingGeneratedContent: '允许销售-ZH',
          presets: '已保存预设-ZH',
          saveCurrentPreset: '保存当前-ZH',
        },
      },
      webui: {
        filter: {
          title: '筛选-ZH',
          showResults: '显示结果-ZH',
        },
      },
      common: {
        actions: {
          close: '关闭-ZH',
          save: '保存-ZH',
          reset: '重置-ZH',
        },
      },
    })
    await mountInspector()

    expect(document.body.querySelector('h2')?.textContent?.trim()).toBe('筛选-ZH')
    expect(byTestId('filter-reset').textContent?.trim()).toBe('重置-ZH')
    expect(byTestId('filter-inspector-close').getAttribute('aria-label')).toBe('关闭-ZH')
    expect(byTestId('filter-done').textContent?.trim()).toBe('显示结果-ZH')
    expect(byTestId('filter-done').textContent).not.toContain('→')
    expect(byTestId('filter-presets-section').textContent).toContain('已保存预设-ZH')
    expect(byTestId('filter-preset-save-open').textContent?.trim()).toBe('保存当前-ZH')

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

  it('F06 renders sentence-case Inter headings, hairline dividers and clean header hit targets', async () => {
    await mountInspector()
    const panel = byTestId('filter-inspector')
    expect(panel.className).toContain('w-[352px]')
    expect(panel.className).toContain('max-w-[88vw]')

    const headings = Array.from(panel.querySelectorAll('h3'))
    expect(headings.length).toBeGreaterThanOrEqual(5)
    for (const h of headings) {
      expect(h.className).not.toContain('uppercase')
      expect(h.className).not.toContain('tracking-wide')
      expect(h.className).not.toContain('font-mono')
    }

    const borderedSections = Array.from(panel.querySelectorAll('section')).filter((s) =>
      s.className.includes('border-t'),
    )
    expect(borderedSections.length).toBe(4)

    expect(byTestId('filter-reset').className).toContain('h-7')
    expect(byTestId('filter-inspector-close').className).toContain('size-7')
    expect(byTestId('filter-inspector-close').parentElement?.parentElement?.className).not.toContain('border-b')
  })

  it('F11-B renders tri-state markers, aria-pressed/labels, cycle tooltips and non-zero +N / −M tag summary', async () => {
    await mountInspector()
    expect(document.querySelector('[data-testid="filter-tag-summary"]')).toBeNull()
    const animeOff = findByData('filter-tag-chip', 'tag', 'anime')
    expect(animeOff.getAttribute('data-state')).toBe('off')
    expect(animeOff.getAttribute('aria-pressed')).toBe('false')
    expect(animeOff.querySelector('svg.lucide-check')).toBeNull()
    expect(animeOff.getAttribute('title')).toContain('Include (✓) → Exclude (−) → Off')
    expect(byTestId('filter-tag-no-tags').className).toContain('border-dashed')

    await click(animeOff)
    const animeInc = findByData('filter-tag-chip', 'tag', 'anime')
    expect(animeInc.getAttribute('aria-pressed')).toBe('true')
    expect(animeInc.querySelector('svg.lucide-check')).not.toBeNull()
    expect(animeInc.className).toContain('text-ink-strong')
    expect(animeInc.className).toContain('bg-accent-soft')
    expect(animeInc.querySelector('.font-mono')?.textContent?.trim()).toBe('20')

    const styleChip = findByData('filter-tag-chip', 'tag', 'style')
    await click(styleChip)
    await click(findByData('filter-tag-chip', 'tag', 'style'))
    const styleExc = findByData('filter-tag-chip', 'tag', 'style')
    expect(styleExc.getAttribute('data-state')).toBe('exclude')
    expect(styleExc.querySelector('svg.lucide-minus')).not.toBeNull()
    expect(styleExc.className).toContain('text-danger')
    expect(styleExc.getAttribute('aria-label')).toContain('Exclude')

    const summaryEl = byTestId('filter-tag-summary')
    expect(summaryEl.textContent?.replace(/\s+/g, ' ').trim()).toBe('+1 / −1')
    expect(summaryEl.textContent).not.toContain('0+')
    expect(summaryEl.getAttribute('title')).toBe('Included: 1 · Excluded: 1')
    expect(summaryEl.getAttribute('aria-label')).toBe('Included: 1 · Excluded: 1')

    // Include-only summary renders +N without −0.
    await click(styleExc)
    expect(byTestId('filter-tag-summary').textContent?.trim()).toBe('+1')

    const anyBtn = byTestId('filter-tag-logic-any')
    expect(anyBtn.getAttribute('title')).toBe('Match any tag (OR)')
    expect(byTestId('filter-tag-logic-all').getAttribute('title')).toBe('Match all tags (AND)')
    expect(anyBtn.className).toContain('bg-surface-3')
    expect(anyBtn.className).not.toContain('bg-accent-soft')

    const autoChip = findByData('filter-auto-chip', 'auto', 'Turbo')
    await click(autoChip)
    await click(findByData('filter-auto-chip', 'auto', 'Turbo'))
    const autoExc = findByData('filter-auto-chip', 'auto', 'Turbo')
    expect(autoExc.querySelector('svg.lucide-minus')).not.toBeNull()
    expect(autoExc.getAttribute('data-state')).toBe('exclude')
  })

  it('F06 renders magnifier search boxes and translated empty states for base models and tags', async () => {
    await mountInspector()
    for (const id of ['filter-base-search', 'filter-tag-search']) {
      const input = byTestId<HTMLInputElement>(id)
      expect(input.type).toBe('text')
      const box = input.parentElement
      expect(box?.className).toContain('h-8')
      expect(box?.querySelector('svg')).not.toBeNull()
    }

    await setInput(byTestId<HTMLInputElement>('filter-base-search'), 'no-such-base-xyz')
    expect(byTestId('filter-base-empty').textContent?.trim()).toBe('No base models match the current search.')

    apiMocks.searchLoraTags.mockResolvedValueOnce([])
    await setInput(byTestId<HTMLInputElement>('filter-tag-search'), 'no-such-tag-xyz')
    await new Promise((resolve) => setTimeout(resolve, 190))
    await settle()
    expect(byTestId('filter-tag-empty').textContent?.trim()).toBe('No tags match the current search.')
  })

  it('distinguishes an empty base-model facet from a search miss', async () => {
    apiMocks.fetchBaseModels.mockResolvedValueOnce([])
    await mountInspector()
    expect(byTestId('filter-base-empty').textContent?.trim()).toBe('No base models available.')

    await setInput(byTestId<HTMLInputElement>('filter-base-search'), 'no-such-base-xyz')
    expect(byTestId('filter-base-empty').textContent?.trim()).toBe('No base models match the current search.')
  })

  it('F06 wires license tooltips, header More permissions chevron and active count badge', async () => {
    await mountInspector()
    const moreBtn = byTestId('filter-license-more')
    expect(moreBtn.parentElement?.querySelector('h3')).not.toBeNull()
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false')
    expect(moreBtn.querySelector('svg')).not.toBeNull()

    const noCredit = findByData('filter-license-chip', 'license', 'noCredit')
    expect(noCredit.getAttribute('title')).toBe('Use the model without crediting the creator')
    expect(findByData('filter-license-chip', 'license', 'allowSelling').getAttribute('title')).toBe(
      'Allow selling generated images',
    )

    await click(moreBtn)
    expect(moreBtn.getAttribute('aria-expanded')).toBe('true')
    expect(findByData('filter-license-chip', 'license', 'sellModel').getAttribute('title')).toBe(
      'Allow selling the model itself or merged versions of it',
    )
    expect(findByData('filter-license-chip', 'license', 'merges').getAttribute('title')).toBe(
      'Allow sharing models created by merging this model with others',
    )

    const merges = findByData('filter-license-chip', 'license', 'merges')
    await click(merges)
    expect(byTestId('filter-license-more-count').textContent?.trim()).toBe('1')
    // Collapse while advanced permission active: badge stays visible and chip keeps exclude state when reopened.
    await click(byTestId('filter-license-more'))
    expect(byTestId('filter-license-more-count').textContent?.trim()).toBe('1')
  })

  it('F06 places + Save current in preset header with tooltip reasons and ✓ on active preset', async () => {
    setI18nMessagesForTests('en', {
      header: {
        filter: {
          savePresetDisabledNoFilters: 'Select filters first-ZH',
          savePresetDisabledActive: 'Preset active reason',
          presetDeleteConfirmClick: 'Confirm delete again',
        },
      },
    })
    await mountInspector()
    const saveOpen = byTestId<HTMLButtonElement>('filter-preset-save-open')
    const headingRow = saveOpen.parentElement?.parentElement
    expect(headingRow?.querySelector('h3')).not.toBeNull()
    expect(headingRow?.className).toContain('justify-between')
    expect(saveOpen.disabled).toBe(true)
    expect(saveOpen.parentElement?.getAttribute('title')).toBe('Select filters first-ZH')

    // Seed a preset and apply it so Save current is disabled due to active preset.
    const ui = useUiStore()
    ui.settings.filter_presets = {
      loras: [
        {
          name: 'P1',
          filters: {
            baseModel: [],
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
    await click(findByData('filter-preset-chip', 'name', 'P1'))
    const presetChip = findByData('filter-preset-chip', 'name', 'P1')
    expect(presetChip.getAttribute('data-active')).toBe('true')
    expect(presetChip.querySelector('svg.lucide-check')).not.toBeNull()
    expect(presetChip.className).toContain('text-ink-strong')
    expect(byTestId<HTMLButtonElement>('filter-preset-save-open').disabled).toBe(true)
    expect(byTestId('filter-preset-save-open').parentElement?.getAttribute('title')).toBe('Preset active reason')

    const delBtn = findByData('filter-preset-delete', 'name', 'P1')
    await click(delBtn)
    expect(findByData('filter-preset-delete', 'name', 'P1').getAttribute('aria-label')).toBe('Confirm delete again')
  })

  it('F06 renders validation errors in danger and localizes preset name validation via toast keys', async () => {
    setI18nMessagesForTests('en', {
      toast: { error: { presetNameEmpty: 'Please enter a preset name' } },
    })
    await mountInspector()
    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    await click(byTestId('filter-preset-save-open'))
    await click(byTestId('filter-preset-save-confirm'))

    const errEl = byTestId('filter-preset-name-error')
    expect(errEl.textContent?.trim()).toBe('Please enter a preset name')
    expect(errEl.className).toContain('text-danger')
  })

  it('footer CTA renders Show {total} results when total is provided, falls back cleanly, and emits close', async () => {
    await mountInspector({}, { total: 128 })
    const doneBtn = byTestId('filter-done')
    expect(doneBtn.textContent?.trim()).toBe('Show 128 results')
    expect(doneBtn.className).toContain('h-9')
    expect(doneBtn.className).toContain('bg-accent')
    expect(doneBtn.className).toContain('text-accent-ink')
    expect(doneBtn.className).toContain('w-full')

    // Clicking only closes the panel; facet changes already applied immediately.
    const beforeBase = currentFilters().baseModels
    await click(findByData('filter-tag-chip', 'tag', 'anime'))
    expect(currentFilters().tagInclude).toEqual(['anime'])
    expect(currentFilters().baseModels).toEqual(beforeBase)
    await click(doneBtn)
    expect(closeSpy).toHaveBeenCalledTimes(1)

    wrapper?.unmount()
    document.body.innerHTML = ''
    await mountInspector()
    expect(byTestId('filter-done').textContent?.trim()).toBe('Show results')
    expect(byTestId('filter-done').textContent).not.toContain('undefined')
  })

  it('top Reset clears preset storage and local search strings without touching top search or favorites', async () => {
    await mountInspector(
      { q: 'my top search', fav: '1', base_model: 'Pony', tag_include: 'anime' },
    )
    writeStorage('loras_active_preset', 'Stale Preset')
    await settle()

    const baseInput = byTestId<HTMLInputElement>('filter-base-search')
    const tagInput = byTestId<HTMLInputElement>('filter-tag-search')
    await setInput(baseInput, 'Flux')
    await setInput(tagInput, 'cyber')
    expect(baseInput.value).toBe('Flux')
    expect(tagInput.value).toBe('cyber')

    await click(byTestId('filter-reset'))

    expect(readStorage('loras_active_preset')).toBe('')
    expect(localStorage.getItem('loras_active_preset')).toBeNull()
    expect(byTestId<HTMLInputElement>('filter-base-search').value).toBe('')
    expect(byTestId<HTMLInputElement>('filter-tag-search').value).toBe('')
    expect(currentFilters().baseModels).toEqual([])
    expect(currentFilters().tagInclude).toEqual([])
    // Top search and favorites-only state belong to the library toolbar, not inspector facets.
    expect(router.currentRoute.value.query.q).toBe('my top search')
    expect(router.currentRoute.value.query.fav).toBe('1')
    expect(currentFilters().search).toBe('my top search')
    expect(currentFilters().favoritesOnly).toBe(true)
  })

  it('preset delete button is hidden until hover/focus on its group row and stays visible when confirming', async () => {
    await mountInspector()
    const ui = useUiStore()
    ui.settings.filter_presets = {
      loras: [
        {
          name: 'HoverDel',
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

    const delBtn = findByData('filter-preset-delete', 'name', 'HoverDel')
    const row = delBtn.parentElement
    expect(row?.className.split(/\s+/)).toContain('group')
    for (const cls of ['opacity-0', 'transition-opacity', 'group-hover:opacity-100', 'focus-visible:opacity-100', 'focus:opacity-100']) {
      expect(delBtn.className).toContain(cls)
    }

    await click(delBtn)
    const confirmBtn = findByData('filter-preset-delete', 'name', 'HoverDel')
    expect(confirmBtn.getAttribute('data-confirm')).toBe('true')
    expect(confirmBtn.className).not.toContain('opacity-0')
    expect(apiMocks.saveAppSettings).not.toHaveBeenCalled()
  })

  it('uses h-7 height and rounded-[7px] radius on facet and tag chips', async () => {
    await mountInspector()
    for (const testId of ['filter-base-chip', 'filter-tag-chip', 'filter-type-chip', 'filter-auto-chip', 'filter-license-chip', 'filter-tag-no-tags']) {
      for (const chip of allByTestId(testId)) {
        expect(chip.className).toContain('h-7')
        expect(chip.className).toContain('rounded-[7px]')
        expect(chip.className).not.toContain('rounded-md')
      }
    }
  })

  it('never renders EMPTY_WILDCARD_MARKER as base model chip text', async () => {
    await mountInspector({ base_model: [EMPTY_WILDCARD_MARKER, 'Pony'] })
    const baseChips = allByTestId('filter-base-chip')
    expect(baseChips.map((el) => el.getAttribute('data-base'))).toContain('Pony')
    expect(baseChips.map((el) => el.getAttribute('data-base'))).not.toContain(EMPTY_WILDCARD_MARKER)
    expect(byTestId('filter-inspector').textContent).not.toContain(EMPTY_WILDCARD_MARKER)
  })

  it('refreshes activePreset on preset section pointerenter/focusin and window focus after external clear', async () => {
    await mountInspector()
    const ui = useUiStore()
    ui.settings.filter_presets = {
      loras: [
        {
          name: 'FreshP',
          filters: {
            baseModel: [],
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

    await click(findByData('filter-preset-chip', 'name', 'FreshP'))
    expect(findByData('filter-preset-chip', 'name', 'FreshP').getAttribute('data-active')).toBe('true')
    expect(byTestId<HTMLButtonElement>('filter-preset-save-open').disabled).toBe(true)

    // Simulate external chip removal in LibraryView clearing the storage key.
    writeStorage('loras_active_preset', '')
    byTestId('filter-presets-section').dispatchEvent(new Event('pointerenter', { bubbles: true }))
    await settle()
    expect(findByData('filter-preset-chip', 'name', 'FreshP').getAttribute('data-active')).toBe('false')
    expect(byTestId<HTMLButtonElement>('filter-preset-save-open').disabled).toBe(false)

    // Re-activate and clear externally again, then verify focusin and window focus refresh it.
    await click(findByData('filter-preset-chip', 'name', 'FreshP'))
    expect(findByData('filter-preset-chip', 'name', 'FreshP').getAttribute('data-active')).toBe('true')

    writeStorage('loras_active_preset', '')
    byTestId('filter-presets-section').dispatchEvent(new Event('focusin', { bubbles: true }))
    await settle()
    expect(findByData('filter-preset-chip', 'name', 'FreshP').getAttribute('data-active')).toBe('false')

    await click(findByData('filter-preset-chip', 'name', 'FreshP'))
    expect(findByData('filter-preset-chip', 'name', 'FreshP').getAttribute('data-active')).toBe('true')
    writeStorage('loras_active_preset', '')
    window.dispatchEvent(new Event('focus'))
    await settle()
    expect(findByData('filter-preset-chip', 'name', 'FreshP').getAttribute('data-active')).toBe('false')
  })
})
