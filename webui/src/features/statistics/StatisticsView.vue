<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  Boxes,
  CheckCircle2,
  Cpu,
  Database,
  HardDrive,
  Info,
  Layers,
  RefreshCw,
  Sparkles,
  Tags,
  TriangleAlert,
  Zap,
} from '@lucide/vue'
import { t } from '@/i18n'
import {
  fetchBaseModelDistribution,
  fetchCollectionOverview,
  fetchInsights,
  fetchModelUsageList,
  fetchStorageAnalytics,
  fetchTagAnalytics,
  fetchUsageAnalytics,
  type BaseModelDistribution,
  type CollectionOverview,
  type InsightsData,
  type StatInsight,
  type StorageAnalytics,
  type TagAnalytics,
  type UsageAnalytics,
  type UsageModelItem,
  type UsageModelType,
} from '@/api/stats'
import SvgDonutChart from './components/SvgDonutChart.vue'
import SvgStackedBarChart from './components/SvgStackedBarChart.vue'
import SvgLineChart from './components/SvgLineChart.vue'
import SvgScatterChart from './components/SvgScatterChart.vue'
import SvgHorizontalBarChart from './components/SvgHorizontalBarChart.vue'
import UsageItemRow from './components/UsageItemRow.vue'
import SectionError from './components/SectionError.vue'
import type { ChartSeries, DonutSegmentInput, HorizontalBarItem, ScatterInput } from './chartMath'
import {
  EXTRA_PALETTE,
  SERIES_COLORS,
  computeUnusedTotal,
  computeUsageRatePercent,
  formatAvgUses,
  formatBytes,
  formatCount,
  formatPercent,
} from './utils'

type TabKey = 'overview' | 'usage' | 'collection' | 'storage' | 'insights'
type SectionKey = 'overview' | 'usage' | 'baseModels' | 'tags' | 'storage' | 'insights' | 'modelUsage'

const PAGE_LIMIT = 50
const KNOWN_MODEL_TYPE_KEYS = new Set(['lora', 'locon', 'dora', 'checkpoint', 'diffusion_model', 'embedding'])

const activeTab = ref<TabKey>('overview')
const overview = ref<CollectionOverview | null>(null)
const usage = ref<UsageAnalytics | null>(null)
const baseModels = ref<BaseModelDistribution | null>(null)
const tagsData = ref<TagAnalytics | null>(null)
const storage = ref<StorageAnalytics | null>(null)
const insightsData = ref<InsightsData | null>(null)
const errors = reactive<Partial<Record<SectionKey, string>>>({})
const loadingCount = ref(0)
const isLoading = computed(() => loadingCount.value > 0)

const tabs = computed(() => [
  { key: 'overview' as const, label: t('statistics.tabs.overview', {}) },
  { key: 'usage' as const, label: t('statistics.tabs.usage', {}) },
  { key: 'collection' as const, label: t('statistics.tabs.collection', {}) },
  { key: 'storage' as const, label: t('statistics.tabs.storage', {}) },
  { key: 'insights' as const, label: t('statistics.tabs.insights', {}) },
])

const loraColor = SERIES_COLORS.lora
const checkpointColor = SERIES_COLORS.checkpoint
const embeddingColor = SERIES_COLORS.embedding

const kpiCards = computed(() => {
  const o = overview.value
  return [
    { key: 'total-models', label: t('statistics.metrics.totalModels', {}), value: o ? formatCount(o.total_models) : '—', color: SERIES_COLORS.lora, icon: Boxes },
    { key: 'total-storage', label: t('statistics.metrics.totalStorage', {}), value: o ? formatBytes(o.total_size) : '—', color: SERIES_COLORS.checkpoint, icon: HardDrive },
    { key: 'total-generations', label: t('statistics.metrics.totalGenerations', {}), value: o ? formatCount(o.total_generations) : '—', color: SERIES_COLORS.embedding, icon: Zap },
    { key: 'usage-rate', label: t('statistics.metrics.usageRate', {}), value: o ? formatPercent(computeUsageRatePercent(o)) : '—', color: '#c084fc', icon: Sparkles },
    { key: 'loras', label: t('statistics.metrics.loras', {}), value: o ? formatCount(o.lora_count) : '—', color: SERIES_COLORS.lora, icon: Layers },
    { key: 'checkpoints', label: t('statistics.metrics.checkpoints', {}), value: o ? formatCount(o.checkpoint_count) : '—', color: SERIES_COLORS.checkpoint, icon: Cpu },
    { key: 'embeddings', label: t('statistics.metrics.embeddings', {}), value: o ? formatCount(o.embedding_count ?? 0) : '—', color: SERIES_COLORS.embedding, icon: Database },
  ]
})

async function loadAll(): Promise<void> {
  const tasks: Array<[SectionKey, () => Promise<void>]> = [
    ['overview', async () => { overview.value = await fetchCollectionOverview() }],
    ['usage', async () => { usage.value = await fetchUsageAnalytics() }],
    ['baseModels', async () => { baseModels.value = await fetchBaseModelDistribution() }],
    ['tags', async () => { tagsData.value = await fetchTagAnalytics() }],
    ['storage', async () => { storage.value = await fetchStorageAnalytics() }],
    ['insights', async () => { insightsData.value = await fetchInsights() }],
  ]
  for (const key of ['overview', 'usage', 'baseModels', 'tags', 'storage', 'insights'] as SectionKey[]) {
    delete errors[key]
  }
  loadingCount.value = tasks.length
  await Promise.allSettled(
    tasks.map(async ([key, run]) => {
      try {
        await run()
      } catch (e) {
        errors[key] = (e as Error)?.message || String(e)
      } finally {
        loadingCount.value -= 1
      }
    }),
  )
  if (activeTab.value === 'usage' && usagePageInitialized.value) {
    void loadModelUsage(true)
  }
}

function retrySection(key: SectionKey): void {
  if (key === 'modelUsage') {
    void loadModelUsage(true)
    return
  }
  void loadAll()
}

function errMessage(key: SectionKey): string {
  return errors[key] || ''
}

// --- Overview charts ---

const collectionSegments = computed<DonutSegmentInput[]>(() => {
  const o = overview.value
  if (!o) return []
  return [
    { key: 'lora', label: t('statistics.metrics.loras', {}), value: o.lora_count || 0, color: SERIES_COLORS.lora },
    { key: 'checkpoint', label: t('statistics.metrics.checkpoints', {}), value: o.checkpoint_count || 0, color: SERIES_COLORS.checkpoint },
    { key: 'embedding', label: t('statistics.metrics.embeddings', {}), value: o.embedding_count || 0, color: SERIES_COLORS.embedding },
  ]
})

const baseModelChart = computed(() => {
  const d = baseModels.value
  const keys = new Set([
    ...Object.keys(d?.loras || {}),
    ...Object.keys(d?.checkpoints || {}),
    ...Object.keys(d?.embeddings || {}),
  ])
  const rows: Array<{ key: string; lora: number; checkpoint: number; embedding: number; total: number }> = []
  for (const key of keys) {
    const lora = Number(d?.loras?.[key] || 0)
    const checkpoint = Number(d?.checkpoints?.[key] || 0)
    const embedding = Number(d?.embeddings?.[key] || 0)
    rows.push({ key, lora, checkpoint, embedding, total: lora + checkpoint + embedding })
  }
  rows.sort((a, b) => b.total - a.total || a.key.localeCompare(b.key))
  const top = rows.slice(0, 12)
  const series: ChartSeries[] = [
    { key: 'lora', name: t('statistics.metrics.loras', {}), color: SERIES_COLORS.lora, values: top.map((r) => r.lora) },
    { key: 'checkpoint', name: t('statistics.metrics.checkpoints', {}), color: SERIES_COLORS.checkpoint, values: top.map((r) => r.checkpoint) },
    { key: 'embedding', name: t('statistics.metrics.embeddings', {}), color: SERIES_COLORS.embedding, values: top.map((r) => r.embedding) },
  ]
  return { labels: top.map((r) => r.key), series }
})

const timelineLabels = computed(() => (usage.value?.usage_timeline || []).map((p) => p.date))
const timelineSeries = computed<ChartSeries[]>(() => {
  const pts = usage.value?.usage_timeline || []
  return [
    { key: 'lora', name: t('statistics.charts.loraUsage', {}), color: SERIES_COLORS.lora, values: pts.map((p) => p.lora_usage || 0) },
    { key: 'checkpoint', name: t('statistics.charts.checkpointUsage', {}), color: SERIES_COLORS.checkpoint, values: pts.map((p) => p.checkpoint_usage || 0) },
    { key: 'embedding', name: t('statistics.charts.embeddingUsage', {}), color: SERIES_COLORS.embedding, values: pts.map((p) => p.embedding_usage || 0) },
  ]
})

// --- Usage tab ---

const distFilter = ref<'all' | UsageModelType>('all')
const distFilterOptions = computed(() => [
  { key: 'all' as const, label: t('modulePages.statsAllTypes', {}) },
  { key: 'lora' as const, label: t('statistics.metrics.loras', {}) },
  { key: 'checkpoint' as const, label: t('statistics.metrics.checkpoints', {}) },
  { key: 'embedding' as const, label: t('statistics.metrics.embeddings', {}) },
])

const distBarItems = computed<HorizontalBarItem[]>(() => {
  const u = usage.value
  if (!u) return []
  const merged: Array<HorizontalBarItem & { type: UsageModelType }> = [
    ...(u.top_loras || []).map((m) => ({ key: `lora-${m.name}`, name: m.name, value: m.usage_count, color: loraColor, type: 'lora' as const })),
    ...(u.top_checkpoints || []).map((m) => ({ key: `cp-${m.name}`, name: m.name, value: m.usage_count, color: checkpointColor, type: 'checkpoint' as const })),
    ...(u.top_embeddings || []).map((m) => ({ key: `emb-${m.name}`, name: m.name, value: m.usage_count, color: embeddingColor, type: 'embedding' as const })),
  ]
  return merged
    .filter((m) => distFilter.value === 'all' || m.type === distFilter.value)
    .sort((a, b) => b.value - a.value)
    .slice(0, 10)
    .map(({ key, name, value, color }) => ({ key, name, value, color }))
})

const pagedType = ref<UsageModelType>('lora')
const pagedItems = ref<UsageModelItem[]>([])
const pagedTotal = ref(0)
const pagedLoading = ref(false)
const usagePageInitialized = ref(false)
const hasMorePaged = computed(() => pagedItems.value.length < pagedTotal.value)

const typeTabs = computed(() => [
  { key: 'lora' as const, label: t('statistics.metrics.loras', {}) },
  { key: 'checkpoint' as const, label: t('statistics.metrics.checkpoints', {}) },
  { key: 'embedding' as const, label: t('statistics.metrics.embeddings', {}) },
])

function pagedTypeLabel(type: UsageModelType): string {
  if (type === 'checkpoint') return t('statistics.metrics.checkpoints', {})
  if (type === 'embedding') return t('statistics.metrics.embeddings', {})
  return t('statistics.metrics.loras', {})
}

async function loadModelUsage(reset = false): Promise<void> {
  if (pagedLoading.value) return
  if (reset) {
    pagedItems.value = []
    pagedTotal.value = 0
    delete errors.modelUsage
  }
  const offset = pagedItems.value.length
  pagedLoading.value = true
  try {
    const res = await fetchModelUsageList({
      type: pagedType.value,
      sort: 'desc',
      limit: PAGE_LIMIT,
      offset,
    })
    pagedItems.value = reset ? res.items : [...pagedItems.value, ...res.items]
    pagedTotal.value = res.total
  } catch (e) {
    errors.modelUsage = (e as Error)?.message || String(e)
  } finally {
    pagedLoading.value = false
  }
}

function selectPagedType(type: UsageModelType): void {
  if (pagedType.value === type) return
  pagedType.value = type
  usagePageInitialized.value = true
  void loadModelUsage(true)
}

watch(activeTab, (tab) => {
  if (tab === 'usage' && !usagePageInitialized.value) {
    usagePageInitialized.value = true
    void loadModelUsage(true)
  }
})

function showingText(shown: number, total: number): string {
  const params = { shown, total }
  return t('modulePages.statsShowingCount', params)
}

// --- Collection tab ---

const cloudTags = computed(() => (tagsData.value?.top_tags || []).slice(0, 30))
const maxTagCount = computed(() => cloudTags.value.reduce((m, item) => Math.max(m, item.count), 1))
const selectedTag = ref('')

function tagFontSize(count: number): string {
  const ratio = maxTagCount.value > 0 ? count / maxTagCount.value : 0
  return `${(12 + ratio * 12).toFixed(1)}px`
}

function tagTooltip(tag: string, count: number): string {
  const params = { tag, count }
  return t('statistics.tooltips.tagCount', params)
}

function modelTypeLabel(key: string): string {
  if (KNOWN_MODEL_TYPE_KEYS.has(key)) return t(`statistics.modelTypes.${key}`, {})
  return key
}

const modelTypeSegments = computed<DonutSegmentInput[]>(() => {
  const dist = overview.value?.model_types_distribution || {}
  return Object.entries(dist)
    .filter(([, value]) => Number(value) > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key, value], idx) => ({
      key,
      label: modelTypeLabel(key),
      value: Number(value),
      color: EXTRA_PALETTE[idx % EXTRA_PALETTE.length]!,
    }))
})

const collectionAnalysisCards = computed(() => {
  const o = overview.value
  return [
    { key: 'usage-rate', label: t('statistics.metrics.usageRate', {}), value: o ? formatPercent(computeUsageRatePercent(o)) : '—' },
    { key: 'unique-tags', label: t('statistics.metrics.uniqueTags', {}), value: tagsData.value ? formatCount(tagsData.value.total_unique_tags) : '—' },
    { key: 'unused-models', label: t('statistics.metrics.unusedModels', {}), value: o ? formatCount(computeUnusedTotal(o)) : '—' },
    {
      key: 'avg-uses',
      label: t('statistics.metrics.avgUsesPerModel', {}),
      value: o ? formatAvgUses(o.total_generations || 0, o.total_models || 0) : '—',
    },
  ]
})

// --- Storage tab ---

const storageSegments = computed<DonutSegmentInput[]>(() => {
  const o = overview.value
  if (!o) return []
  return [
    { key: 'lora', label: t('statistics.metrics.loras', {}), value: o.lora_size || 0, displayValue: formatBytes(o.lora_size || 0), color: SERIES_COLORS.lora },
    { key: 'checkpoint', label: t('statistics.metrics.checkpoints', {}), value: o.checkpoint_size || 0, displayValue: formatBytes(o.checkpoint_size || 0), color: SERIES_COLORS.checkpoint },
    { key: 'embedding', label: t('statistics.metrics.embeddings', {}), value: o.embedding_size || 0, displayValue: formatBytes(o.embedding_size || 0), color: SERIES_COLORS.embedding },
  ]
})

const largestModels = computed(() => {
  const s = storage.value
  if (!s) return []
  const merged: Array<{ name: string; size: number; usage_count: number; type: UsageModelType; color: string; typeLabel: string }> = []
  for (const m of s.loras || []) merged.push({ ...m, type: 'lora', color: loraColor, typeLabel: t('statistics.metrics.loras', {}) })
  for (const m of s.checkpoints || []) merged.push({ ...m, type: 'checkpoint', color: checkpointColor, typeLabel: t('statistics.metrics.checkpoints', {}) })
  for (const m of s.embeddings || []) merged.push({ ...m, type: 'embedding', color: embeddingColor, typeLabel: t('statistics.metrics.embeddings', {}) })
  return merged.sort((a, b) => b.size - a.size).slice(0, 12).map((item) => ({
    ...item,
    sizeLabel: formatBytes(item.size),
    typeLabelShort: pagedTypeLabel(item.type),
  }))
})

const scatterPoints = computed<ScatterInput[]>(() => {
  const s = storage.value
  if (!s) return []
  const pts: ScatterInput[] = []
  for (const m of s.loras || []) pts.push({ id: `lora-${m.name}`, name: m.name, size: m.size, usageCount: m.usage_count, color: loraColor })
  for (const m of s.checkpoints || []) pts.push({ id: `cp-${m.name}`, name: m.name, size: m.size, usageCount: m.usage_count, color: checkpointColor })
  for (const m of s.embeddings || []) pts.push({ id: `emb-${m.name}`, name: m.name, size: m.size, usageCount: m.usage_count, color: embeddingColor })
  return pts
})

// --- Insights tab ---

const insightList = computed<StatInsight[]>(() => insightsData.value?.insights || [])

function insightParams(ins: StatInsight): Record<string, string | number> {
  return (ins.params || {}) as Record<string, string | number>
}
function insightTitle(ins: StatInsight): string {
  return t(`statistics.${ins.key}.title`, insightParams(ins))
}
function insightDescription(ins: StatInsight): string {
  return t(`statistics.${ins.key}.description`, insightParams(ins))
}
function insightSuggestion(ins: StatInsight): string {
  return t(`statistics.${ins.key}.suggestion`, insightParams(ins))
}
function insightCardClass(type: string): string {
  if (type === 'warning') return 'border-amber/40 bg-amber/5'
  if (type === 'success') return 'border-success/40 bg-success/5'
  return 'border-accent-border bg-accent-soft/40'
}

onMounted(() => {
  void loadAll()
})
</script>

<template>
  <section class="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-ground" data-testid="statistics-view">
    <!-- Thin top accent progress bar -->
    <div
      v-if="isLoading"
      class="pointer-events-none absolute left-0 right-0 top-0 z-20 h-[2px] overflow-hidden bg-accent/15"
      data-testid="statistics-progress"
    >
      <div class="h-full w-1/3 animate-pulse bg-accent" />
    </div>

    <header class="shrink-0 border-b border-line bg-surface px-6 pb-3.5 pt-4 max-md:px-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <h2 class="text-[18px] font-semibold leading-tight tracking-[-0.015em] text-ink-strong">{{ t('statistics.title', {}) }}</h2>
          <span v-if="overview" class="font-mono text-[12px] text-subtle">{{ formatCount(overview.total_models) }}</span>
        </div>
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-hover disabled:opacity-50"
          :disabled="isLoading"
          data-testid="statistics-refresh"
          @click="loadAll"
        >
          <RefreshCw :size="13" :class="isLoading ? 'animate-spin' : ''" />
          <span>{{ t('common.actions.refresh', {}) }}</span>
        </button>
      </div>

      <div class="mt-3 inline-flex flex-wrap gap-1 rounded-[11px] bg-surface-2 p-1" role="tablist" data-testid="statistics-tabs">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          role="tab"
          :aria-selected="activeTab === tab.key"
          :data-testid="`stats-tab-${tab.key}`"
          class="h-8 rounded-[8px] px-3.5 text-[12.5px] font-medium transition-colors"
          :class="activeTab === tab.key ? 'bg-accent text-accent-ink font-semibold shadow-sm' : 'text-muted hover:bg-hover hover:text-ink'"
          @click="activeTab = tab.key"
        >{{ tab.label }}</button>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto px-6 py-4 max-md:px-4" data-testid="statistics-scroll">
      <!-- KPI strip -->
      <div v-if="isLoading && !overview" class="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" data-testid="statistics-kpi-skeleton">
        <div v-for="i in 7" :key="i" class="h-[88px] animate-pulse rounded-[14px] border border-line bg-surface" />
      </div>
      <div v-else class="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" data-testid="statistics-kpis">
        <div
          v-for="kpi in kpiCards"
          :key="kpi.key"
          class="rounded-[14px] border border-line bg-surface p-3.5 transition-colors hover:border-line-strong"
          data-testid="kpi-card"
          :data-kpi="kpi.key"
        >
          <div class="flex items-center gap-1.5 text-[11.5px] font-medium text-muted">
            <component :is="kpi.icon" :size="13" :style="{ color: kpi.color }" class="shrink-0" />
            <span class="truncate">{{ kpi.label }}</span>
          </div>
          <p class="mt-2 truncate font-mono text-[20px] font-semibold tracking-tight text-ink-strong" :data-testid="`kpi-value-${kpi.key}`">{{ kpi.value }}</p>
        </div>
      </div>

      <!-- OVERVIEW -->
      <div v-if="activeTab === 'overview'" class="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2" data-testid="stats-panel-overview">
        <div class="rounded-[14px] border border-line bg-surface p-5">
          <h3 class="mb-4 text-[14px] font-semibold text-ink">{{ t('statistics.charts.collectionOverview', {}) }}</h3>
          <SectionError v-if="errMessage('overview') && !overview" :message="errMessage('overview')" @retry="retrySection('overview')" />
          <SvgDonutChart
            v-else
            :segments="collectionSegments"
            :center-value="overview ? formatCount(overview.total_models) : '0'"
            :center-label="t('statistics.metrics.totalModels', {})"
            :empty-text="t('statistics.placeholders.noModels', {})"
          />
        </div>

        <div class="rounded-[14px] border border-line bg-surface p-5">
          <h3 class="mb-4 text-[14px] font-semibold text-ink">{{ t('statistics.charts.usageTrends', {}) }}</h3>
          <SectionError v-if="errMessage('usage') && !usage" :message="errMessage('usage')" @retry="retrySection('usage')" />
          <SvgLineChart
            v-else
            :labels="timelineLabels"
            :series="timelineSeries"
            :empty-text="t('statistics.placeholders.noModels', {})"
          />
        </div>

        <div class="rounded-[14px] border border-line bg-surface p-5 xl:col-span-2">
          <h3 class="mb-4 text-[14px] font-semibold text-ink">{{ t('statistics.charts.baseModelDistribution', {}) }}</h3>
          <SectionError v-if="errMessage('baseModels')" :message="errMessage('baseModels')" @retry="retrySection('baseModels')" />
          <SvgStackedBarChart
            v-else
            :categories="baseModelChart.labels"
            :series="baseModelChart.series"
            :empty-text="t('statistics.placeholders.noModels', {})"
          />
        </div>
      </div>

      <!-- USAGE -->
      <div v-else-if="activeTab === 'usage'" class="mt-4 space-y-4" data-testid="stats-panel-usage">
        <div class="rounded-[14px] border border-line bg-surface p-5">
          <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h3 class="text-[14px] font-semibold text-ink">{{ t('statistics.charts.usageDistribution', {}) }}</h3>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="opt in distFilterOptions"
                :key="opt.key"
                type="button"
                class="h-7 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors"
                :class="distFilter === opt.key ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-muted hover:bg-hover hover:text-ink'"
                :data-testid="`dist-filter-${opt.key}`"
                @click="distFilter = opt.key"
              >{{ opt.label }}</button>
            </div>
          </div>
          <SectionError v-if="errMessage('usage') && !usage" :message="errMessage('usage')" @retry="retrySection('usage')" />
          <SvgHorizontalBarChart v-else :items="distBarItems" :empty-text="t('statistics.placeholders.noModels', {})" />
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div class="rounded-[14px] border border-line bg-surface p-4" data-testid="top-loras-card">
            <h3 class="mb-2 px-2 text-[13px] font-semibold text-ink">{{ t('statistics.usage.mostUsedLoras', {}) }}</h3>
            <ul class="space-y-0.5">
              <UsageItemRow
                v-for="m in (usage?.top_loras || []).slice(0, 5)"
                :key="`tl-${m.name}`"
                :name="m.name"
                :usage-count="m.usage_count"
                :base-model="m.base_model"
                :folder="m.folder"
                :preview-url="m.preview_url"
                :color="loraColor"
              />
            </ul>
          </div>
          <div class="rounded-[14px] border border-line bg-surface p-4" data-testid="top-checkpoints-card">
            <h3 class="mb-2 px-2 text-[13px] font-semibold text-ink">{{ t('statistics.usage.mostUsedCheckpoints', {}) }}</h3>
            <ul class="space-y-0.5">
              <UsageItemRow
                v-for="m in (usage?.top_checkpoints || []).slice(0, 5)"
                :key="`tc-${m.name}`"
                :name="m.name"
                :usage-count="m.usage_count"
                :base-model="m.base_model"
                :folder="m.folder"
                :preview-url="m.preview_url"
                :color="checkpointColor"
              />
            </ul>
          </div>
          <div class="rounded-[14px] border border-line bg-surface p-4" data-testid="top-embeddings-card">
            <h3 class="mb-2 px-2 text-[13px] font-semibold text-ink">{{ t('statistics.usage.mostUsedEmbeddings', {}) }}</h3>
            <ul class="space-y-0.5">
              <UsageItemRow
                v-for="m in (usage?.top_embeddings || []).slice(0, 5)"
                :key="`te-${m.name}`"
                :name="m.name"
                :usage-count="m.usage_count"
                :base-model="m.base_model"
                :folder="m.folder"
                :preview-url="m.preview_url"
                :color="embeddingColor"
              />
            </ul>
          </div>
        </div>

        <div class="rounded-[14px] border border-line bg-surface p-5" data-testid="usage-explorer-card">
          <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2.5">
              <h3 class="text-[14px] font-semibold text-ink">{{ t('modulePages.statsUsageExplorer', {}) }}</h3>
              <span class="font-mono text-[11.5px] text-subtle" data-testid="usage-paged-count">{{ showingText(pagedItems.length, pagedTotal) }}</span>
            </div>
            <div class="inline-flex rounded-[9px] bg-surface-2 p-1">
              <button
                v-for="opt in typeTabs"
                :key="opt.key"
                type="button"
                class="h-7 rounded-[7px] px-3 text-[12px] font-medium transition-colors"
                :class="pagedType === opt.key ? 'bg-accent text-accent-ink font-semibold' : 'text-muted hover:text-ink'"
                :data-testid="`paged-type-${opt.key}`"
                @click="selectPagedType(opt.key)"
              >{{ opt.label }}</button>
            </div>
          </div>

          <SectionError v-if="errMessage('modelUsage')" :message="errMessage('modelUsage')" @retry="retrySection('modelUsage')" />

          <ul class="divide-y divide-line">
            <UsageItemRow
              v-for="(m, idx) in pagedItems"
              :key="`pg-${pagedType}-${idx}-${m.name}`"
              :name="m.name"
              :usage-count="m.usage_count"
              :base-model="m.base_model"
              :folder="m.folder"
              :preview-url="m.preview_url"
              :color="SERIES_COLORS[pagedType]"
            />
          </ul>

          <p v-if="pagedLoading" class="py-4 text-center text-[12px] text-muted" data-testid="usage-paged-loading">{{ t('statistics.placeholders.loading', {}) }}</p>
          <p v-else-if="!pagedItems.length && !errMessage('modelUsage')" class="py-6 text-center text-[12.5px] text-muted">{{ t('statistics.placeholders.noModels', {}) }}</p>

          <div v-if="hasMorePaged && !pagedLoading" class="mt-3 flex justify-center">
            <button
              type="button"
              class="h-9 rounded-[9px] border border-line-strong bg-surface px-4 text-[12.5px] font-medium text-accent hover:bg-hover"
              data-testid="usage-load-more"
              @click="loadModelUsage(false)"
            >{{ t('modulePages.statsLoadMore', {}) }}</button>
          </div>
        </div>
      </div>

      <!-- COLLECTION -->
      <div v-else-if="activeTab === 'collection'" class="mt-4 space-y-4" data-testid="stats-panel-collection">
        <div>
          <h3 class="mb-3 text-[14px] font-semibold text-ink">{{ t('statistics.collection.collectionAnalysis', {}) }}</h3>
          <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div
              v-for="card in collectionAnalysisCards"
              :key="card.key"
              class="rounded-[14px] border border-line bg-surface p-4"
              :data-testid="`collection-metric-${card.key}`"
            >
              <p class="text-[11.5px] font-medium text-muted">{{ card.label }}</p>
              <p class="mt-1.5 font-mono text-[22px] font-semibold text-ink-strong">{{ card.value }}</p>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div class="rounded-[14px] border border-line bg-surface p-5">
            <div class="mb-4 flex items-center justify-between gap-2">
              <h3 class="flex items-center gap-2 text-[14px] font-semibold text-ink">
                <Tags :size="15" class="text-accent" />
                {{ t('statistics.collection.popularTags', {}) }}
              </h3>
              <span v-if="selectedTag" class="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11.5px] font-medium text-accent" data-testid="selected-tag-pill">{{ selectedTag }}</span>
            </div>
            <SectionError v-if="errMessage('tags')" :message="errMessage('tags')" @retry="retrySection('tags')" />
            <div v-else-if="cloudTags.length" class="flex flex-wrap items-center gap-2" data-testid="tag-cloud">
              <button
                v-for="item in cloudTags"
                :key="item.tag"
                type="button"
                class="rounded-full border px-3 py-1 font-medium transition-all hover:border-accent-border hover:bg-accent-soft"
                :class="selectedTag === item.tag ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-ink-soft'"
                :style="{ fontSize: tagFontSize(item.count) }"
                :title="tagTooltip(item.tag, item.count)"
                :data-count="item.count"
                data-testid="tag-chip"
                @click="selectedTag = selectedTag === item.tag ? '' : item.tag"
              >{{ item.tag }}</button>
            </div>
            <p v-else class="py-6 text-center text-[12.5px] text-muted">{{ t('statistics.placeholders.noModels', {}) }}</p>
          </div>

          <div class="rounded-[14px] border border-line bg-surface p-5">
            <h3 class="mb-4 text-[14px] font-semibold text-ink">{{ t('statistics.collection.modelTypes', {}) }}</h3>
            <SectionError v-if="errMessage('overview') && !overview" :message="errMessage('overview')" @retry="retrySection('overview')" />
            <SvgDonutChart
              v-else
              :segments="modelTypeSegments"
              :center-value="overview ? formatCount(overview.total_models) : '0'"
              :center-label="t('statistics.metrics.totalModels', {})"
              :empty-text="t('statistics.placeholders.noModels', {})"
            />
          </div>
        </div>
      </div>

      <!-- STORAGE -->
      <div v-else-if="activeTab === 'storage'" class="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2" data-testid="stats-panel-storage">
        <div class="rounded-[14px] border border-line bg-surface p-5">
          <h3 class="mb-4 text-[14px] font-semibold text-ink">{{ t('statistics.storage.storageUsage', {}) }}</h3>
          <SectionError v-if="errMessage('overview') && !overview" :message="errMessage('overview')" @retry="retrySection('overview')" />
          <SvgDonutChart
            v-else
            :segments="storageSegments"
            :center-value="overview ? formatBytes(overview.total_size) : '0 B'"
            :center-label="t('statistics.metrics.totalStorage', {})"
            :empty-text="t('statistics.placeholders.noStorageData', {})"
          />
        </div>

        <div class="rounded-[14px] border border-line bg-surface p-5">
          <h3 class="mb-3 text-[14px] font-semibold text-ink">{{ t('statistics.storage.largestModels', {}) }}</h3>
          <SectionError v-if="errMessage('storage') && !storage" :message="errMessage('storage')" @retry="retrySection('storage')" />
          <ul v-else class="space-y-1" data-testid="largest-models-list">
            <li
              v-for="(m, idx) in largestModels"
              :key="`${m.type}-${m.name}-${idx}`"
              class="flex items-center justify-between gap-3 rounded-[10px] px-2.5 py-2 hover:bg-hover"
              data-testid="largest-model-row"
            >
              <div class="flex min-w-0 items-center gap-2.5">
                <span class="w-5 shrink-0 font-mono text-[11.5px] text-subtle">{{ idx + 1 }}</span>
                <span class="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium" :style="{ backgroundColor: `${m.color}22`, color: m.color }">{{ m.typeLabelShort }}</span>
                <span class="truncate text-[12.5px] font-medium text-ink" :title="m.name">{{ m.name }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-3 font-mono text-[11.5px]">
                <span class="text-muted">{{ formatCount(m.usage_count) }}×</span>
                <span class="font-semibold text-ink" data-testid="largest-model-size">{{ m.sizeLabel }}</span>
              </div>
            </li>
          </ul>
        </div>

        <div class="rounded-[14px] border border-line bg-surface p-5 xl:col-span-2">
          <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-[14px] font-semibold text-ink">{{ t('statistics.storage.storageEfficiency', {}) }}</h3>
            <div class="flex items-center gap-3 text-[11.5px] text-muted">
              <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-full" :style="{ backgroundColor: loraColor }" />{{ t('statistics.metrics.loras', {}) }}</span>
              <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-full" :style="{ backgroundColor: checkpointColor }" />{{ t('statistics.metrics.checkpoints', {}) }}</span>
              <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-full" :style="{ backgroundColor: embeddingColor }" />{{ t('statistics.metrics.embeddings', {}) }}</span>
            </div>
          </div>
          <SectionError v-if="errMessage('storage') && !storage" :message="errMessage('storage')" @retry="retrySection('storage')" />
          <SvgScatterChart
            v-else
            :points="scatterPoints"
            :empty-text="t('statistics.placeholders.noStorageData', {})"
          />
        </div>
      </div>

      <!-- INSIGHTS -->
      <div v-else class="mt-4" data-testid="stats-panel-insights">
        <SectionError v-if="errMessage('insights') && !insightsData" :message="errMessage('insights')" @retry="retrySection('insights')" />
        <div v-else-if="insightList.length" class="grid grid-cols-1 gap-4 lg:grid-cols-2" data-testid="insights-list">
          <article
            v-for="(ins, idx) in insightList"
            :key="`${ins.key}-${idx}`"
            class="rounded-[14px] border p-5"
            :class="insightCardClass(ins.type)"
            :data-type="ins.type"
            data-testid="insight-card"
          >
            <div class="flex items-start gap-3">
              <div class="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface">
                <TriangleAlert v-if="ins.type === 'warning'" :size="18" class="text-amber" />
                <CheckCircle2 v-else-if="ins.type === 'success'" :size="18" class="text-success" />
                <Info v-else :size="18" class="text-accent" />
              </div>
              <div class="min-w-0 flex-1">
                <h4 class="text-[14px] font-semibold leading-snug text-ink">{{ insightTitle(ins) }}</h4>
                <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-soft">{{ insightDescription(ins) }}</p>
                <p class="mt-2.5 border-t border-line/60 pt-2.5 text-[12px] leading-relaxed text-muted">{{ insightSuggestion(ins) }}</p>
              </div>
            </div>
          </article>
        </div>
        <div
          v-else
          class="flex flex-col items-center justify-center rounded-[14px] border border-dashed border-line-strong bg-surface px-6 py-16 text-center"
          data-testid="insights-empty"
        >
          <div class="grid size-12 place-items-center rounded-full bg-accent-soft text-accent">
            <CheckCircle2 :size="24" />
          </div>
          <p class="mt-4 text-[14px] font-semibold text-ink">{{ t('statistics.insights.noInsights', {}) }}</p>
        </div>
      </div>
    </div>
  </section>
</template>
