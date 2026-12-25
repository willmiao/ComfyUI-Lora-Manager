import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import StatisticsView from '@/features/statistics/StatisticsView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import {
  fetchBaseModelDistribution,
  fetchCollectionOverview,
  fetchInsights,
  fetchModelUsageList,
  fetchStorageAnalytics,
  fetchTagAnalytics,
  fetchUsageAnalytics,
} from '@/api/stats'
import enCatalog from '../../../../locales/en.json'

vi.mock('@/api/stats', () => ({
  fetchCollectionOverview: vi.fn(),
  fetchUsageAnalytics: vi.fn(),
  fetchModelUsageList: vi.fn(),
  fetchBaseModelDistribution: vi.fn(),
  fetchTagAnalytics: vi.fn(),
  fetchStorageAnalytics: vi.fn(),
  fetchInsights: vi.fn(),
}))

const mockedOverview = vi.mocked(fetchCollectionOverview)
const mockedUsage = vi.mocked(fetchUsageAnalytics)
const mockedModelUsage = vi.mocked(fetchModelUsageList)
const mockedBaseModels = vi.mocked(fetchBaseModelDistribution)
const mockedTags = vi.mocked(fetchTagAnalytics)
const mockedStorage = vi.mocked(fetchStorageAnalytics)
const mockedInsights = vi.mocked(fetchInsights)

const GiB = 1024 ** 3
const MiB = 1024 ** 2

const overviewFixture = {
  total_models: 100,
  lora_count: 60,
  checkpoint_count: 25,
  embedding_count: 15,
  lora_size: 50 * GiB,
  checkpoint_size: 30 * GiB,
  embedding_size: 2 * GiB,
  total_size: 82 * GiB,
  total_generations: 1234,
  unused_loras: 20,
  unused_checkpoints: 10,
  unused_embeddings: 10,
  model_types_distribution: { lora: 40, locon: 20, dora: 0, checkpoint: 25, embedding: 15, custom_sub: 5 },
}

const usageFixture = {
  top_loras: [
    { name: 'Alpha LoRA', usage_count: 90, base_model: 'Illustrious', preview_url: '/preview/alpha.png', folder: 'anime' },
    { name: 'Beta LoRA', usage_count: 45, base_model: 'SDXL', preview_url: '', folder: 'real' },
  ],
  top_checkpoints: [
    { name: 'Checkpoint X', usage_count: 70, base_model: 'SDXL', preview_url: '', folder: 'ckpt' },
  ],
  top_embeddings: [
    { name: 'Embed E', usage_count: 12, base_model: 'SD1.5', preview_url: '', folder: 'emb' },
  ],
  usage_timeline: Array.from({ length: 30 }, (_, i) => ({
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
    lora_usage: i * 2,
    checkpoint_usage: i,
    embedding_usage: i % 4,
    total_usage: i * 3 + (i % 4),
  })),
  total_executions: 1234,
}

function setupCatalog(): void {
  setI18nMessagesForTests('en', enCatalog as Record<string, unknown>, enCatalog as Record<string, unknown>)
}

let wrapper: VueWrapper | null = null

async function mountView(): Promise<VueWrapper> {
  setupCatalog()
  const pinia = createPinia()
  setActivePinia(pinia)
  wrapper = mount(StatisticsView, {
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await flushPromises()
  return wrapper
}

async function clickTestId(testId: string): Promise<void> {
  const el = wrapper?.find(`[data-testid="${testId}"]`)
  if (!el || !el.exists()) throw new Error(`Missing testid ${testId}`)
  await el.trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  setupCatalog()
  mockedOverview.mockResolvedValue(overviewFixture)
  mockedUsage.mockResolvedValue(usageFixture)
  mockedBaseModels.mockResolvedValue({
    loras: { Illustrious: 12, SDXL: 8 },
    checkpoints: { SDXL: 5, Pony: 3 },
    embeddings: { Illustrious: 2, 'SD 1.5': 1 },
  })
  mockedTags.mockResolvedValue({
    top_tags: Array.from({ length: 35 }, (_, i) => ({ tag: `tag${i}`, count: 100 - i * 2 })),
    total_unique_tags: 342,
  })
  mockedStorage.mockResolvedValue({
    loras: [
      { name: 'MidLora', size: 2 * MiB, usage_count: 4, folder: 'a', base_model: 'SDXL' },
      { name: 'BigLora', size: 200 * MiB, usage_count: 10, folder: 'b', base_model: 'SDXL' },
    ],
    checkpoints: [{ name: 'BigCp', size: 7 * GiB, usage_count: 30, folder: 'c', base_model: 'Pony' }],
    embeddings: [{ name: 'TinyEmb', size: 100 * 1024, usage_count: 2, folder: 'd', base_model: 'SD1.5' }],
  })
  mockedInsights.mockResolvedValue({
    insights: [
      { type: 'warning', key: 'insights.unusedLoras.high', params: { percent: '62.5', count: '50', total: '80' } },
      { type: 'info', key: 'insights.collection.large', params: { size: '150.0 GB' } },
      { type: 'success', key: 'insights.activity.active', params: { count: '1234' } },
    ],
  })
  mockedModelUsage.mockImplementation(async ({ type, limit = 50, offset = 0 }) => {
    const count = offset === 0 ? 50 : 10
    return {
      items: Array.from({ length: count }, (_, i) => ({
        name: `${type}-model-${offset + i}`,
        usage_count: 500 - offset - i,
        base_model: 'SDXL',
        preview_url: '',
        folder: `${type}s`,
      })),
      total: 60,
      type,
    }
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('StatisticsView', () => {
  it('default-exports a component that loads 6 endpoints in parallel and renders correct KPIs', async () => {
    expect(StatisticsView).toBeTruthy()
    const w = await mountView()

    expect(mockedOverview).toHaveBeenCalledTimes(1)
    expect(mockedUsage).toHaveBeenCalledTimes(1)
    expect(mockedBaseModels).toHaveBeenCalledTimes(1)
    expect(mockedTags).toHaveBeenCalledTimes(1)
    expect(mockedStorage).toHaveBeenCalledTimes(1)
    expect(mockedInsights).toHaveBeenCalledTimes(1)
    expect(mockedModelUsage).not.toHaveBeenCalled()

    expect(w.get('[data-testid="kpi-value-total-models"]').text()).toBe('100')
    expect(w.get('[data-testid="kpi-value-total-storage"]').text()).toBe('82.0 GB')
    expect(w.get('[data-testid="kpi-value-total-generations"]').text()).toBe('1,234')
    // (100 - (20 + 10 + 10)) / 100 = 60% — unused_embeddings must be counted
    expect(w.get('[data-testid="kpi-value-usage-rate"]').text()).toBe('60.0%')
    expect(w.get('[data-testid="kpi-value-loras"]').text()).toBe('60')
    expect(w.get('[data-testid="kpi-value-checkpoints"]').text()).toBe('25')
    expect(w.get('[data-testid="kpi-value-embeddings"]').text()).toBe('15')
  })

  it('switches 5 tabs and renders inline SVG paths, rects, circles and legends on Overview', async () => {
    const w = await mountView()
    expect(w.find('[data-testid="stats-panel-overview"]').exists()).toBe(true)
    expect(w.findAll('[data-testid="donut-segment"]').length).toBe(3)
    expect(w.findAll('[data-testid="donut-legend-item"]').length).toBe(3)
    expect(w.findAll('svg path').length).toBeGreaterThan(0)
    expect(w.findAll('[data-testid="stacked-bar-rect"]').length).toBeGreaterThan(0)
    expect(w.findAll('svg circle').length).toBeGreaterThan(0)
    expect(w.text()).toContain('LoRA Usage')
    expect(w.text()).toContain('Usage Trends (Last 30 Days)')
    expect(w.text()).toContain('Illustrious')

    for (const key of ['usage', 'collection', 'storage', 'insights'] as const) {
      await clickTestId(`stats-tab-${key}`)
      expect(w.find(`[data-testid="stats-panel-${key}"]`).exists()).toBe(true)
      expect(w.find(`[data-testid="stats-panel-${key}"]`).isVisible()).toBe(true)
    }
    await clickTestId('stats-tab-overview')
    expect(w.find('[data-testid="stats-panel-overview"]').exists()).toBe(true)
  })

  it('calls model-usage-list with type/limit/offset and appends Load more pages', async () => {
    const w = await mountView()
    await clickTestId('stats-tab-usage')

    expect(mockedModelUsage).toHaveBeenCalledWith({ type: 'lora', sort: 'desc', limit: 50, offset: 0 })
    await flushPromises()
    expect(w.findAll('[data-testid="usage-explorer-card"] [data-testid="usage-model-row"]').length).toBe(50)

    await clickTestId('usage-load-more')
    expect(mockedModelUsage).toHaveBeenLastCalledWith({ type: 'lora', sort: 'desc', limit: 50, offset: 50 })
    expect(w.findAll('[data-testid="usage-explorer-card"] [data-testid="usage-model-row"]').length).toBe(60)
    expect(w.find('[data-testid="usage-load-more"]').exists()).toBe(false)
    expect(w.get('[data-testid="usage-paged-count"]').text()).toBe('60 of 60 models')

    await clickTestId('paged-type-checkpoint')
    expect(mockedModelUsage).toHaveBeenLastCalledWith({ type: 'checkpoint', sort: 'desc', limit: 50, offset: 0 })
    const names = w.findAll('[data-testid="usage-explorer-card"] [data-testid="usage-model-row"]').map((n) => n.text())
    expect(names.some((txt) => txt.includes('checkpoint-model-0'))).toBe(true)
  })

  it('renders Popular Tags cloud, non-zero Model Types, and Collection Analysis metrics', async () => {
    const w = await mountView()
    await clickTestId('stats-tab-collection')

    const chips = w.findAll('[data-testid="tag-chip"]')
    expect(chips.length).toBe(30)
    expect(chips[0]!.text()).toBe('tag0')
    expect(chips[0]!.attributes('title')).toBe('tag0: 100 models')
    const sizes = new Set(chips.map((c) => c.attributes('style')))
    expect(sizes.size).toBeGreaterThan(1)

    const legendTexts = w.findAll('[data-testid="stats-panel-collection"] [data-testid="donut-legend-item"]').map((el) => el.text())
    expect(legendTexts.some((s) => s.includes('LyCORIS'))).toBe(true)
    expect(legendTexts.some((s) => s.includes('Embeddings'))).toBe(true)
    expect(legendTexts.some((s) => s.includes('DoRA'))).toBe(false)
    expect(legendTexts.some((s) => s.includes('custom_sub'))).toBe(true)

    expect(w.get('[data-testid="collection-metric-usage-rate"]').text()).toContain('60.0%')
    expect(w.get('[data-testid="collection-metric-unique-tags"]').text()).toContain('342')
    expect(w.get('[data-testid="collection-metric-unused-models"]').text()).toContain('40')
    expect(w.get('[data-testid="collection-metric-avg-uses"]').text()).toContain('12.3')
  })

  it('sorts Largest Models by size and maps scatter points with usage data', async () => {
    const w = await mountView()
    await clickTestId('stats-tab-storage')

    const rows = w.findAll('[data-testid="largest-model-row"]')
    expect(rows.length).toBe(4)
    const texts = rows.map((r) => r.text())
    expect(texts[0]).toContain('BigCp')
    expect(texts[1]).toContain('BigLora')
    expect(texts[2]).toContain('MidLora')
    expect(texts[3]).toContain('TinyEmb')

    const dots = w.findAll('[data-testid="scatter-dot"]')
    expect(dots.length).toBe(4)
    expect(w.get('[data-testid="stats-panel-storage"]').text()).toContain('Storage vs Usage Efficiency')
  })

  it('renders translated insights with params and an empty state when there are none', async () => {
    const w = await mountView()
    await clickTestId('stats-tab-insights')

    const cards = w.findAll('[data-testid="insight-card"]')
    expect(cards.length).toBe(3)
    expect(cards[0]!.text()).toContain('High Number of Unused LoRAs')
    expect(cards[0]!.text()).toContain('62.5% of your LoRAs (50/80) have never been used.')
    expect(cards[0]!.text()).toContain('Consider organizing or archiving unused models to free up storage space.')
    expect(cards[1]!.text()).toContain('150.0 GB')
    expect(cards[2]!.text()).toContain('1234')
    expect(cards[2]!.text()).toContain('You\'ve completed 1234 generations so far!')
  })

  it('shows "No insights available" when insights array is empty', async () => {
    mockedInsights.mockResolvedValue({ insights: [] })
    const w = await mountView()
    await clickTestId('stats-tab-insights')
    expect(w.find('[data-testid="insights-empty"]').exists()).toBe(true)
    expect(w.get('[data-testid="insights-empty"]').text()).toBe('No insights available')
  })

  it('shows local section errors on partial endpoint failure without white-screening', async () => {
    mockedUsage.mockRejectedValue(new Error('usage endpoint down'))
    mockedInsights.mockRejectedValue(new Error('insights endpoint down'))
    const w = await mountView()

    expect(w.find('[data-testid="statistics-view"]').exists()).toBe(true)
    expect(w.get('[data-testid="kpi-value-total-models"]').text()).toBe('100')
    expect(w.get('[data-testid="stats-panel-overview"]').text()).toContain('usage endpoint down')

    await clickTestId('stats-tab-insights')
    expect(w.get('[data-testid="stats-panel-insights"]').text()).toContain('insights endpoint down')

    await clickTestId('stats-tab-storage')
    expect(w.findAll('[data-testid="largest-model-row"]').length).toBe(4)
  })
})
