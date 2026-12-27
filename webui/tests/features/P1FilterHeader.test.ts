import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import FilterInspector from '@/features/library/components/FilterInspector.vue'
import AppHeader from '@/app/AppHeader.vue'
import { supportsModelTypeFilters } from '@/features/library/filterState'
import { setI18nMessagesForTests } from '@/i18n'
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

// Preallocated keys (added to locales/en.json by the lead) and W1A plural nouns.
const TEST_CATALOG_OVERRIDES = {
  header: {
    filter: {
      titleNoun: 'Filter {type}',
    },
  },
  webui: {
    search: {
      placeholderNoun: 'Search {type}, tags',
    },
    library: {
      nouns: {
        plural: {
          lora: 'LoRAs',
          model: 'models',
          checkpoint: 'checkpoints',
          embedding: 'embeddings',
          other: 'other models',
          workflow: 'workflows',
          wildcard: 'wildcards',
          recipe: 'recipes',
        },
      },
    },
  },
}

function mergedCatalog(): Record<string, unknown> {
  const base = structuredClone(enCatalog) as Record<string, unknown>
  const baseHeader = (base.header || {}) as Record<string, unknown>
  base.header = {
    ...baseHeader,
    filter: {
      ...(baseHeader.filter as Record<string, unknown>),
      ...structuredClone(TEST_CATALOG_OVERRIDES.header.filter),
    },
  }
  const baseWebui = (base.webui || {}) as Record<string, unknown>
  const baseLibrary = (baseWebui.library || {}) as Record<string, unknown>
  base.webui = {
    ...baseWebui,
    search: {
      ...(baseWebui.search as Record<string, unknown>),
      ...structuredClone(TEST_CATALOG_OVERRIDES.webui.search),
    },
    library: {
      ...baseLibrary,
      nouns: structuredClone(TEST_CATALOG_OVERRIDES.webui.library.nouns),
    },
  }
  return base
}

const Dummy = defineComponent({ template: '<div />' })

let wrapper: VueWrapper | null = null
let router: Router | null = null

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function mountInspectorFor(apiPrefix: string): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: `/${apiPrefix}`, component: Dummy, meta: { apiPrefix, pageType: apiPrefix } }],
  })
  await router.push(`/${apiPrefix}`)
  await router.isReady()

  const Harness = defineComponent({
    setup() {
      return () => h(FilterInspector, { apiPrefix })
    },
  })
  wrapper = mount(Harness, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  await settle()
  return wrapper
}

async function mountHeaderFor(path: string, apiPrefix: string): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path, component: Dummy, meta: { apiPrefix, pageType: apiPrefix } }],
  })
  await router.push(path)
  await router.isReady()

  wrapper = mount(AppHeader, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  await settle()
  return wrapper
}

function hasTestId(testId: string): boolean {
  return document.body.querySelector(`[data-testid="${testId}"]`) !== null
}

beforeEach(() => {
  setI18nMessagesForTests('en', mergedCatalog())
  localStorage.clear()
  apiMocks.fetchBaseModels.mockReset().mockResolvedValue([{ name: 'FLUX.1 D', count: 3 }, { name: '__unknown__', count: 1 }])
  apiMocks.fetchLoraTopTags.mockReset().mockResolvedValue([{ tag: 'anime', count: 5 }])
  apiMocks.searchLoraTags.mockReset().mockResolvedValue([])
  apiMocks.fetchLoraModelTypes.mockReset().mockResolvedValue([{ type: 'lora', count: 4 }])
  apiMocks.saveAppSettings.mockReset().mockResolvedValue({ success: true })
})

afterEach(() => {
  if (wrapper) wrapper.unmount()
  wrapper = null
  router = null
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('P1b supportsModelTypeFilters capability', () => {
  it('matches legacy Model types page list (loras, checkpoints, other only)', () => {
    expect(supportsModelTypeFilters('loras')).toBe(true)
    expect(supportsModelTypeFilters('checkpoints')).toBe(true)
    expect(supportsModelTypeFilters('other')).toBe(true)
    for (const prefix of ['embeddings', 'workflows', 'wildcards', 'recipes', undefined]) {
      expect(supportsModelTypeFilters(prefix)).toBe(false)
    }
  })
})

describe('P1b FilterInspector per-page sections', () => {
  it.each([
    { prefix: 'loras', modelTypes: true, license: true, recipe: false },
    { prefix: 'checkpoints', modelTypes: true, license: true, recipe: false },
    { prefix: 'other', modelTypes: true, license: true, recipe: false },
    { prefix: 'embeddings', modelTypes: false, license: true, recipe: false },
    { prefix: 'workflows', modelTypes: false, license: true, recipe: false },
    { prefix: 'wildcards', modelTypes: false, license: true, recipe: false },
    { prefix: 'recipes', modelTypes: false, license: false, recipe: true },
  ])('$prefix renders legacy facet sections and fetches only visible modelTypes', async ({ prefix, modelTypes, license, recipe }) => {
    await mountInspectorFor(prefix)

    // Legacy header.html shows Base Model and Tags on every page.
    expect(hasTestId('filter-base-section')).toBe(true)
    expect(hasTestId('filter-tags-section')).toBe(true)
    expect(hasTestId('filter-model-types-section')).toBe(modelTypes)
    expect(hasTestId('filter-license-section')).toBe(license)
    expect(hasTestId('filter-recipe-avail-section')).toBe(recipe)
    expect(hasTestId('filter-presets-section')).toBe(!recipe)
    expect(document.body.querySelectorAll('[data-testid="filter-auto-chip"]').length).toBe(modelTypes ? 5 : 0)

    // Recipes routes facets through its own recipe API client (bindRecipeModelApi).
    if (prefix !== 'recipes') {
      expect(apiMocks.fetchBaseModels).toHaveBeenCalled()
      expect(apiMocks.fetchLoraTopTags).toHaveBeenCalled()
    }
    if (modelTypes) {
      expect(apiMocks.fetchLoraModelTypes).toHaveBeenCalledTimes(1)
    } else {
      expect(apiMocks.fetchLoraModelTypes).not.toHaveBeenCalled()
    }
  })

  it('localizes the __unknown__ base model label via common.status.unknown', async () => {
    const catalog = mergedCatalog() as Record<string, unknown>
    ;(catalog.common as Record<string, unknown>).status = {
      ...((catalog.common as Record<string, unknown>).status as Record<string, unknown>),
      unknown: '未知基准-ZH',
    }
    setI18nMessagesForTests('zh-CN', catalog)

    await mountInspectorFor('workflows')
    const unknownChip = Array.from(document.body.querySelectorAll('[data-testid="filter-base-chip"]')).find(
      (el) => el.getAttribute('data-base') === '__unknown__',
    )
    expect(unknownChip?.textContent).toContain('未知基准-ZH')
  })
})

describe('P1b AppHeader search placeholder and filter title', () => {
  it.each([
    {
      prefix: 'loras',
      placeholder: 'Search models, tags, triggers',
      filterTitle: 'Filter Models',
      hasTriggerScope: true,
    },
    {
      prefix: 'recipes',
      placeholder: 'Search recipes, tags, prompts',
      filterTitle: 'Filter Recipes',
      hasTriggerScope: false,
    },
    {
      prefix: 'workflows',
      placeholder: 'Search workflows, tags',
      filterTitle: 'Filter Workflows',
      hasTriggerScope: false,
    },
    {
      prefix: 'wildcards',
      placeholder: 'Search wildcards, tags',
      filterTitle: 'Filter Wildcards',
      hasTriggerScope: false,
    },
    {
      prefix: 'checkpoints',
      placeholder: 'Search checkpoints, tags',
      filterTitle: 'Filter checkpoints',
      hasTriggerScope: false,
    },
    {
      prefix: 'embeddings',
      placeholder: 'Search embeddings, tags',
      filterTitle: 'Filter embeddings',
      hasTriggerScope: false,
    },
    {
      prefix: 'other',
      placeholder: 'Search other models, tags',
      filterTitle: 'Filter other models',
      hasTriggerScope: false,
    },
  ])('$prefix shows page-appropriate search placeholder, filter title and scope options', async ({ prefix, placeholder, filterTitle, hasTriggerScope }) => {
    const path = `/${prefix}`
    const w = await mountHeaderFor(path, prefix)

    const input = w.find<HTMLInputElement>('[data-testid="header-search-input"]')
    expect(input.exists()).toBe(true)
    expect(input.attributes('placeholder')).toBe(placeholder)
    expect(input.attributes('aria-label')).toBe(placeholder)

    const filterBtn = w.find('[data-testid="header-filter-toggle"]')
    expect(filterBtn.attributes('aria-label')).toBe(filterTitle)
    expect(filterBtn.attributes('title')).toBe(filterTitle)

    // Open the search-options popover and inspect the rendered scope toggles.
    const optionsTrigger = w
      .findAll('button')
      .find((b) => b.attributes('aria-label') === 'Search options')
    expect(optionsTrigger).toBeTruthy()
    await optionsTrigger!.trigger('click')
    await settle()

    const popoverButtons = Array.from(document.body.querySelectorAll('button[aria-pressed]'))
    const scopeLabels = popoverButtons.map((b) => b.textContent?.trim())
    expect(scopeLabels).toContain('Filename')
    expect(scopeLabels).toContain('Model Name')
    expect(scopeLabels.includes('Trigger Words')).toBe(hasTriggerScope)
  })

  it('keeps excluded-mode search placeholder on non-lora pages', async () => {
    const w = await mountHeaderFor('/workflows', 'workflows')
    const { useUiStore } = await import('@/stores/ui')
    const ui = useUiStore()
    ui.excludedModeActive = true
    await w.vm.$nextTick()
    const input = w.find<HTMLInputElement>('[data-testid="excluded-search-input"]')
    expect(input.attributes('placeholder')).toBe('Search excluded models…')
  })
})
