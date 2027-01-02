import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import StatsView from '@/features/statistics/StatsView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { useSelectionStore } from '@/stores/selection'
import type { DashboardData, DashboardModelsPage, DownloadAnalyticsData, StatsModelItem } from '@/api/stats'
import { fetchDownloadAnalytics, fetchStatsModels } from '@/api/stats'
import enCatalog from '../../../locales/en.json'

const runBatchMock = vi.fn(async (_jobs: unknown[]) => null)
const deleteHistoryMock = vi.fn(async (_id: number) => ({ success: true }))

const modelA: StatsModelItem = {
  file_path: '/lib/loras/a.safetensors',
  sha256: 'a',
  model_type: 'lora',
  name: 'Alpha LoRA',
  file_name: 'alpha',
  version_name: 'v1',
  size: 2_000_000_000,
  base_model: 'Krea 2',
  tags: ['portrait'],
  folder: 'loras',
  preview_url: '',
  preview_nsfw_level: 0,
  version_id: 11,
  model_id: 101,
  modified: 1_760_000_000,
  runs: 42,
  active_days: 10,
  last_used: '2026-12-26',
  superseded: false,
  versions_count: 1,
}

const modelB: StatsModelItem = {
  ...modelA,
  file_path: '/lib/loras/b.safetensors',
  sha256: 'b',
  name: 'Never Used Beta',
  runs: 0,
  active_days: 0,
  last_used: null,
  size: 1_000_000_000,
}

const dashboardData: DashboardData = {
  days: 30,
  type: 'all',
  summary: {
    total_models: 2,
    lora_count: 2,
    checkpoint_count: 0,
    embedding_count: 0,
    total_size: 3_000_000_000,
    lora_size: 3_000_000_000,
    checkpoint_size: 0,
    embedding_size: 0,
    total_generations: 42,
    period_runs: 12,
    prev_period_runs: 10,
    never_used_count: 1,
    never_used_bytes: 1_000_000_000,
    superseded_count: 1,
    superseded_bytes: 800_000_000,
  },
  usage_timeline: Array.from({ length: 30 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, current: 1, previous: 1, lora: 1, checkpoint: 0, embedding: 0 })),
  run_count_distribution: [
    { bucket: '0', count: 1 },
    { bucket: '1-4', count: 0 },
    { bucket: '5-19', count: 0 },
    { bucket: '20-99', count: 1 },
    { bucket: '100+', count: 0 },
  ],
  base_models: [{ base_model: 'Krea 2', models: 2, size: 3_000_000_000, runs: 42 }],
  tags_by_runs: [{ tag: 'portrait', runs: 42, models: 1 }],
  quiet_models: [],
  consistent_models: [modelA],
  storage: {
    by_root: [{ root: '/lib/loras', size: 3_000_000_000, models: 2 }],
    top_folders: [{ folder: '/lib/loras', label: 'lib / loras', size: 3_000_000_000, models: 2 }],
    by_base_model: [{ base_model: 'Krea 2', models: 2, size: 3_000_000_000, runs: 42 }],
  },
}

let downloadsPayload: DownloadAnalyticsData

function makeDownloads(attentionCount = 2): DownloadAnalyticsData {
  const failed = attentionCount === 0 ? 0 : 1
  const canceled = attentionCount === 0 ? 0 : 1
  const attention = attentionCount === 0 ? [] : [
    {
      id: 1, download_id: 'd1', model_id: 101, model_version_id: 11, name: 'Broken One', version_name: 'v1',
      file_name: 'broken.safetensors', status: 'failed' as const, error_kind: 'payment_required',
      error: 'This model requires payment.', bytes_downloaded: 0, total_bytes: 10, completed_at: 1_796_000_000,
      file_params: { id: 9 }, source_url: 'https://civitai.com/models/101?modelVersionId=11',
    },
    {
      id: 2, download_id: 'd2', model_id: 102, model_version_id: 12, name: 'Cancelled One', version_name: '',
      file_name: 'cancel.safetensors', status: 'canceled' as const, error_kind: 'canceled',
      error: '', bytes_downloaded: 0, total_bytes: null, completed_at: 1_796_100_000,
      file_params: null, source_url: null,
    },
  ]
  return {
    days: 30,
    summary: {
      files: 2, lora: 2, checkpoint: 0, embedding: 0, active_days: 2, used: 1, never_used: 1, unmatched: 0, matched: 2,
      never_used_bytes: 1_000_000_000,
    },
    daily: dashboardData.usage_timeline.map((p) => ({ date: p.date, total: 0, lora: 0, checkpoint: 0, embedding: 0 })),
    after_download: { total: 2, used: 1, never_used: 1, unmatched: 0, never_used_bytes: 1_000_000_000 },
    table: { items: [], total: 0, limit: 8, offset: 0, filter: 'all' },
    task_log: {
      completed: 1, failed, canceled, bytes_completed: 1000,
      attention, attention_total: failed + canceled,
    },
  }
}

vi.mock('@/api/stats', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/stats')>()
  return {
    ...actual,
    fetchStatsDashboard: vi.fn(async () => dashboardData),
    fetchStatsModels: vi.fn(async (params: { filter?: string }) => ({
      items: params.filter === 'never_used' ? [modelB] : [modelA, modelB],
      total: params.filter === 'never_used' ? 1 : 2,
      bytes: params.filter === 'never_used' ? modelB.size : 3_000_000_000,
      limit: 8,
      offset: 0,
      filter: params.filter || 'all',
    })),
    fetchDownloadAnalytics: vi.fn(async () => downloadsPayload),
    deleteDownloadHistoryItem: (id: number) => deleteHistoryMock(id),
    clearCompletedDownloadLog: vi.fn(async () => ({ success: true, cleared: 1 })),
  }
})

vi.mock('@/features/download/useDownloadController', () => ({
  runBatchDownloadJobs: (jobs: unknown[], opts?: { onJobStart?: (info: { index: number }) => void }) => {
    jobs.forEach((_, index) => opts?.onJobStart?.({ index }))
    return runBatchMock(jobs)
  },
}))

let wrapper: VueWrapper | null = null
let router: Router
let pinia: ReturnType<typeof createPinia>

async function mountStats(initial = '/statistics') {
  pinia = createPinia()
  setActivePinia(pinia)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/loras', name: 'library', component: { template: '<div data-testid="lib-stub">library</div>' } },
      { path: '/statistics', name: 'statistics', component: StatsView, meta: { title: 'Statistics' } },
    ],
  })
  await router.push(initial)
  await router.isReady()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  wrapper = mount(StatsView, {
    attachTo: document.body,
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  document.body.innerHTML = ''
  downloadsPayload = makeDownloads(2)
  runBatchMock.mockClear()
  deleteHistoryMock.mockClear()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('StatsView integration', () => {
  it('renders 4 tabs, summary band and conditional dismissible insights', async () => {
    const w = await mountStats()
    expect(w.find('[data-testid="stats-summary-band"]').exists()).toBe(true)
    expect(w.findAll('[data-testid^="stats-tab-"]').length).toBe(4)
    const rows = w.findAll('[data-testid="stats-insight-row"]')
    expect(rows.length).toBe(2)
    expect(w.text()).toContain('Overview')
    expect(w.text()).toContain('Never used')
    expect(document.title).toBe('Statistics · LoRA Manager')
    expect(w.find('[data-testid="stats-scope-select"] option').text()).toBe('LoRAs, checkpoints & embeddings')
    expect(w.find('[data-testid="stats-scope-note"]').text()).toContain('Other models, workflows, and wildcards are not included')
  })

  it('navigates Overview insight to Storage filter and Review in library preselects native bulk mode', async () => {
    const w = await mountStats()
    await w.find('[data-testid="insight-action-superseded"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.tab).toBe('storage')
    expect(router.currentRoute.value.query.sf).toBe('superseded')
    expect(w.find('[data-testid="stats-storage-panel"]').exists()).toBe(true)

    await w.find('[data-testid="review-in-library-cta"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/loras')
    const selection = useSelectionStore(pinia)
    expect(selection.bulkMode).toBe(true)
    expect(selection.selected.sort()).toEqual([modelA.file_path, modelB.file_path].sort())
  })

  it('shows Usage and Downloads tabs and wires retry to shared download runner', async () => {
    const w = await mountStats()
    await w.find('[data-testid="stats-tab-usage"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="most-used-card"]').exists()).toBe(true)
    expect(w.text()).toContain('Alpha LoRA')

    await w.find('[data-testid="stats-tab-downloads"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="task-recovery-card"]').exists()).toBe(true)
    expect(w.text()).toContain('Payment required')

    await w.find('[data-testid="retry-attention-cta"]').trigger('click')
    await flushPromises()
    expect(deleteHistoryMock).toHaveBeenCalledTimes(2)
    expect(runBatchMock).toHaveBeenCalledTimes(1)
  })

  it('hides failure recovery UI when failed/canceled count is zero (conditional appearance)', async () => {
    downloadsPayload = makeDownloads(0)
    const w = await mountStats('/statistics?tab=downloads')
    expect(w.find('[data-testid="task-recovery-card"]').exists()).toBe(false)
    expect(w.text()).toContain('After downloading')
  })

  it('passes global model type scope to Downloads queries and reflects it in URL', async () => {
    const fetchDl = vi.mocked(fetchDownloadAnalytics)
    const w = await mountStats('/statistics?tab=downloads')
    fetchDl.mockClear()
    await w.find('[data-testid="stats-scope-select"]').setValue('checkpoint')
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    expect(router.currentRoute.value.query.type).toBe('checkpoint')
    expect(fetchDl).toHaveBeenCalledWith(expect.objectContaining({ type: 'checkpoint' }))
  })
  it('distinguishes empty Usage data from a search that matches nothing', async () => {
    const emptyPage = { items: [], total: 0, bytes: 0, limit: 8, offset: 0, filter: 'all' }
    vi.mocked(fetchStatsModels).mockResolvedValueOnce(emptyPage).mockResolvedValueOnce(emptyPage)
    const w = await mountStats('/statistics?tab=usage')
    await flushPromises()
    expect(w.get('[data-testid="usage-empty-title"]').text()).toBe('No data yet')

    const input = w.get('[data-testid="most-used-card"] input')
    await input.setValue('zzz')
    await new Promise((r) => setTimeout(r, 300))
    await flushPromises()
    expect(w.get('[data-testid="usage-empty-title"]').text()).toBe('No models match this filter')
  })

  it('shows filter-specific copy when the Recent downloads table filter has no matches', async () => {
    downloadsPayload = { ...makeDownloads(0), table: { items: [], total: 0, limit: 8, offset: 0, filter: 'used' } }
    const w = await mountStats('/statistics?tab=downloads')
    await flushPromises()
    expect(w.get('[data-testid="recent-downloads-empty"]').text()).toBe('No downloads recorded in this window')
    await w.get('[data-testid="recent-downloads-card"] [data-value="used"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="recent-downloads-empty"]').text()).toBe('No downloads match this filter')
  })
})
