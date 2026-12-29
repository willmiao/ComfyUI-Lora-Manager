<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { Database, Copy, X, ArrowRight } from '@lucide/vue'
import { fetchDownloadAnalytics, fetchStatsDashboard, type ModelScope } from '@/api/stats'
import { formatFileSize } from '@/lib/format'
import { t } from '@/i18n'
import { deltaPercent, formatInt } from './statsFormat'
import SectionCard from './components/SectionCard.vue'
import StatSummaryBand, { type SummaryCell } from './components/StatSummaryBand.vue'
import SegmentedControl from './components/SegmentedControl.vue'
import UsageLineChart from './components/UsageLineChart.vue'

const props = defineProps<{ days: number; scope: ModelScope }>()
const emit = defineEmits<{
  changeDays: [days: number]
  openStorage: [filter: 'never_used' | 'superseded']
  openDownloads: []
}>()

const dashboardQuery = useQuery({
  queryKey: computed(() => ['stats', 'dashboard', props.days, props.scope] as const),
  queryFn: () => fetchStatsDashboard({ days: props.days, type: props.scope }),
  placeholderData: (prev) => prev,
  staleTime: 15_000,
  retry: false,
})

const downloadsQuery = useQuery({
  queryKey: computed(() => ['stats', 'downloads', 30, props.scope, 'all', 0] as const),
  queryFn: () => fetchDownloadAnalytics({ days: 30, type: props.scope, filter: 'all', limit: 8, offset: 0 }),
  staleTime: 30_000,
  retry: false,
})

const data = computed(() => dashboardQuery.data.value)
const summary = computed(() => data.value?.summary)
const dl = computed(() => downloadsQuery.data.value)

const rangeOptions = computed(() => [
  { value: '7', label: t('webui.stats.daysShort', { days: 7 }) },
  { value: '30', label: t('webui.stats.daysShort', { days: 30 }) },
  { value: '90', label: t('webui.stats.daysShort', { days: 90 }) },
])

const summaryCells = computed<SummaryCell[]>(() => {
  const s = summary.value
  if (!s) return []
  return [
    {
      key: 'models',
      label: t('webui.stats.modelsLabel', {}),
      value: formatInt(s.total_models),
      sub: `${s.lora_count} ${t('webui.stats.loraShort', {})} · ${s.checkpoint_count} ${t('webui.stats.checkpointShort', {})} · ${s.embedding_count} ${t('webui.stats.embeddingShort', {})}`,
    },
    {
      key: 'disk',
      label: t('webui.stats.onDiskLabel', {}),
      value: formatFileSize(s.total_size),
      sub: t('webui.stats.diskSummaryHint', {}),
    },
    {
      key: 'runs',
      label: t('webui.stats.generationsLabel', {}),
      value: formatInt(s.total_generations),
      sub: `+${formatInt(s.period_runs)} ${t('webui.stats.runsUnit', {})} · ${t('webui.stats.lastNDays', { days: props.days })}`,
      subTone: s.period_runs > 0 ? 'success' : 'muted',
    },
    {
      key: 'unused',
      label: t('webui.stats.neverUsedLabel', {}),
      value: formatInt(s.never_used_count),
      sub: s.never_used_count > 0 ? `${formatFileSize(s.never_used_bytes)} ${t('webui.stats.onDiskShort', {})}` : t('webui.stats.allUsedHint', {}),
      subTone: s.never_used_count > 0 ? 'amber' : 'muted',
    },
  ]
})

const dismissed = ref<string[]>([])
function dismiss(key: string): void {
  if (!dismissed.value.includes(key)) dismissed.value = [...dismissed.value, key]
}

const insights = computed(() => {
  const s = summary.value
  if (!s) return []
  const out: Array<{ key: string; icon: typeof Database; text: string; action: string; go: 'never_used' | 'superseded' }> = []
  if (s.never_used_count > 0 && !dismissed.value.includes('never')) {
    const bytes = formatFileSize(s.never_used_bytes)
    const manyParams = { bytes, count: s.never_used_count }
    out.push({
      key: 'never',
      icon: Database,
      text: s.never_used_count === 1
        ? t('webui.stats.neverUsedEvidenceOne', { bytes })
        : t('webui.stats.neverUsedEvidenceMany', manyParams),
      action: t('webui.stats.reviewAction', {}),
      go: 'never_used',
    })
  }
  if (s.superseded_count > 0 && !dismissed.value.includes('sup')) {
    const bytes = formatFileSize(s.superseded_bytes)
    const manyParams = { bytes, count: s.superseded_count }
    out.push({
      key: 'sup',
      icon: Copy,
      text: s.superseded_count === 1
        ? t('webui.stats.supersededEvidenceOne', { bytes })
        : t('webui.stats.supersededEvidenceMany', manyParams),
      action: t('webui.stats.compareAction', {}),
      go: 'superseded',
    })
  }
  return out
})

const periodDelta = computed(() => {
  const s = summary.value
  return s ? deltaPercent(s.period_runs, s.prev_period_runs) : null
})

const mix = computed(() => {
  const s = summary.value
  if (!s) return null
  const totalCount = Math.max(1, s.lora_count + s.checkpoint_count + s.embedding_count)
  const totalSize = Math.max(1, s.lora_size + s.checkpoint_size + s.embedding_size)
  const rows = [
    { key: 'lora', label: t('webui.stats.lorasLabel', {}), count: s.lora_count, size: s.lora_size, color: 'var(--lm-accent)' },
    { key: 'ckpt', label: t('webui.stats.checkpointsLabel', {}), count: s.checkpoint_count, size: s.checkpoint_size, color: 'var(--lm-ink)', opacity: 0.32 },
    { key: 'emb', label: t('webui.stats.embeddingsLabel', {}), count: s.embedding_count, size: s.embedding_size, color: 'var(--lm-amber)' },
  ]
  return { totalCount, totalSize, rows }
})

const mixTakeaway = computed(() => {
  const m = mix.value
  if (!m || props.scope !== 'all') return ''
  const loraCountShare = (m.rows[0]!.count / m.totalCount) * 100
  const loraSizeShare = (m.rows[0]!.size / m.totalSize) * 100
  const ckptSizeShare = (m.rows[1]!.size / m.totalSize) * 100
  if (loraCountShare >= 50 && ckptSizeShare >= 40) {
    const params = { countShare: Math.round(loraCountShare), sizeShare: Math.round(ckptSizeShare) }
    return t('webui.stats.mixTakeaway', params)
  }
  return ''
})

const baseRows = computed(() => {
  const list = data.value?.base_models || []
  if (!list.length) return []
  const top = list.slice(0, 5).map((b) => ({ ...b }))
  const rest = list.slice(5)
  if (rest.length) {
    top.push({
      base_model: t('webui.stats.allOther', {}),
      models: rest.reduce((a, b) => a + b.models, 0),
      size: rest.reduce((a, b) => a + b.size, 0),
      runs: rest.reduce((a, b) => a + b.runs, 0),
    })
  }
  const totalModels = Math.max(1, list.reduce((a, b) => a + b.models, 0))
  const totalRuns = Math.max(1, list.reduce((a, b) => a + b.runs, 0))
  const rows = top.map((b) => ({
    label: b.base_model,
    modelPct: Math.round((b.models / totalModels) * 100),
    runPct: Math.round((b.runs / totalRuns) * 100),
  }))
  const scale = Math.max(20, ...rows.map((r) => Math.max(r.modelPct, r.runPct))) * 1.12
  return rows.map((r) => ({
    ...r,
    modelW: Math.min(100, (r.modelPct / scale) * 100),
    runW: Math.min(100, (r.runPct / scale) * 100),
  }))
})

const miniBars = computed(() => {
  const daily = dl.value?.daily || []
  const max = Math.max(1, ...daily.map((d) => d.total))
  return daily.map((d) => ({ date: d.date, total: d.total, h: d.total > 0 ? Math.max(14, Math.round((d.total / max) * 100)) : 4 }))
})
</script>

<template>
  <div data-testid="stats-overview-panel" class="flex flex-col gap-3.5">
    <div v-if="dashboardQuery.isError.value" class="rounded-xl border border-line bg-surface px-4 py-8 text-center">
      <p class="m-0 lm-t-base font-semibold text-ink">{{ t('webui.stats.loadFailedTitle', {}) }}</p>
      <button type="button" class="mt-3 h-8 rounded-lg border border-line bg-surface px-3 lm-t-label text-ink hover:bg-hover" @click="dashboardQuery.refetch()">{{ t('webui.stats.retry', {}) }}</button>
    </div>

    <template v-else>
      <StatSummaryBand v-if="summary" :items="summaryCells" />
      <div v-else class="h-[94px] animate-pulse rounded-xl border border-line bg-surface-2" />

      <div v-if="insights.length" class="overflow-hidden rounded-xl border border-line bg-surface">
        <div v-for="(row, idx) in insights" :key="row.key" class="flex items-center gap-3 px-4 py-2.5" :class="idx > 0 ? 'border-t border-line' : ''" data-testid="stats-insight-row">
          <span class="flex size-7 flex-none items-center justify-center rounded-lg bg-amber/10 text-amber">
            <component :is="row.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
          </span>
          <p class="m-0 min-w-0 flex-1 leading-snug lm-t-base text-ink-soft" :title="row.text">{{ row.text }}</p>
          <button type="button" class="inline-flex flex-none items-center gap-1 lm-t-label font-medium text-accent hover:underline" :data-testid="`insight-action-${row.go}`" @click="emit('openStorage', row.go)">
            {{ row.action }}<ArrowRight :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <button type="button" class="flex size-6 flex-none items-center justify-center rounded text-muted hover:bg-hover hover:text-ink" :aria-label="t('webui.stats.dismiss', {})" @click="dismiss(row.key)">
            <X :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
        <SectionCard :title="t('webui.stats.usageOverTime', {})" :info="t('webui.stats.usageTooltip', {})" class="xl:col-span-8">
          <template #actions>
            <SegmentedControl
              :model-value="String(days)"
              :options="rangeOptions"
              :aria-label="t('webui.stats.rangeAria', {})"
              @update:model-value="(v) => emit('changeDays', Number(v))"
            />
          </template>
          <div v-if="summary" class="mb-1.5 flex flex-wrap items-baseline gap-2.5">
            <span class="lm-t-stat font-semibold text-ink tabular-nums">{{ formatInt(summary.period_runs) }}</span>
            <span class="lm-t-label text-muted">{{ t('webui.stats.runsUnit', {}) }}</span>
            <span v-if="periodDelta !== null" class="lm-t-label font-medium tabular-nums" :class="periodDelta >= 0 ? 'text-success' : 'text-muted'">
              {{ periodDelta >= 0 ? `+${periodDelta}%` : `${periodDelta}%` }} {{ t('webui.stats.vsPrevious', { days }) }}
            </span>
          </div>
          <UsageLineChart v-if="data?.usage_timeline.length" :points="data.usage_timeline" />
        </SectionCard>

        <SectionCard :title="t('webui.stats.libraryMix', {})" class="xl:col-span-4" data-testid="library-mix-card">
          <template #actions>
            <span class="lm-t-label text-muted">{{ t('webui.stats.countVsDisk', {}) }}</span>
          </template>
          <div v-if="mix" class="flex flex-1 flex-col gap-5">
            <div class="flex flex-col gap-3.5">
              <div>
                <div class="mb-1.5 flex items-center justify-between lm-t-label text-muted">
                  <span>{{ t('webui.stats.byCount', {}) }}</span>
                  <span class="font-mono tabular-nums">{{ formatInt(summary!.total_models) }}</span>
                </div>
                <div class="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-surface-2">
                  <div v-for="r in mix.rows" :key="`c-${r.key}`" :style="{ width: `${(r.count / mix.totalCount) * 100}%`, background: r.color, opacity: r.opacity ?? 1 }" />
                </div>
              </div>
              <div>
                <div class="mb-1.5 flex items-center justify-between lm-t-label text-muted">
                  <span>{{ t('webui.stats.bySize', {}) }}</span>
                  <span class="lm-num-unit font-mono tabular-nums">{{ formatFileSize(summary!.total_size) }}</span>
                </div>
                <div class="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-surface-2">
                  <div v-for="r in mix.rows" :key="`s-${r.key}`" :style="{ width: `${(r.size / mix.totalSize) * 100}%`, background: r.color, opacity: r.opacity ?? 1 }" />
                </div>
              </div>
            </div>

            <div class="mt-1">
              <div v-for="(r, i) in mix.rows" :key="`row-${r.key}`" class="flex items-center justify-between py-2 lm-t-base" :class="i > 0 ? 'border-t border-line' : ''">
                <span class="flex items-center gap-2 text-ink-soft">
                  <span class="size-2 rounded-[2px]" :style="{ background: r.color, opacity: r.opacity ?? 1 }" aria-hidden="true" />{{ r.label }}
                </span>
                <span class="flex items-center gap-4 font-mono lm-t-label tabular-nums">
                  <span class="w-12 text-right text-muted">{{ formatInt(r.count) }}</span>
                  <span class="lm-num-unit w-20 text-right font-medium text-ink">{{ formatFileSize(r.size) }}</span>
                </span>
              </div>
            </div>

            <p v-if="mixTakeaway" class="m-0 mt-auto border-t border-line pt-3 lm-t-label leading-relaxed text-muted">{{ mixTakeaway }}</p>
          </div>
        </SectionCard>
      </div>

      <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
        <SectionCard :title="t('webui.stats.baseModelCompare', {})" class="xl:col-span-8" data-testid="base-model-card">
          <template #actions>
            <div class="flex items-center gap-3 lm-t-label text-muted">
              <span class="inline-flex items-center gap-1.5"><span class="h-1 w-4 rounded-full bg-accent" />{{ t('webui.stats.runsCol', {}) }}</span>
              <span class="inline-flex items-center gap-1.5"><span class="h-1 w-4 rounded-full" style="background: var(--lm-ink); opacity: .32;" />{{ t('webui.stats.modelsLabel', {}) }}</span>
            </div>
          </template>
          <div v-if="baseRows.length" class="flex flex-1 flex-col justify-between gap-2.5 pt-1">
            <div v-for="row in baseRows" :key="row.label" class="flex items-center gap-4">
              <span class="w-32 flex-none truncate lm-t-label font-medium text-ink" :title="row.label">{{ row.label }}</span>
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                <div class="h-2 rounded-sm bg-accent" :style="{ width: `${row.runW}%` }" />
                <div class="h-2 rounded-sm" :style="{ width: `${row.modelW}%`, background: 'var(--lm-ink)', opacity: '0.28' }" />
              </div>
              <span class="lm-num-unit w-24 flex-none text-right font-mono lm-t-label tabular-nums text-muted">{{ row.runPct }}% / {{ row.modelPct }}%</span>
            </div>
          </div>
          <p v-else class="m-0 py-6 text-center lm-t-label text-muted">{{ t('webui.stats.noData', {}) }}</p>
        </SectionCard>

        <SectionCard :title="t('webui.stats.downloadsTitle', {})" class="xl:col-span-4" data-testid="overview-downloads-card">
          <template #actions>
            <button type="button" class="inline-flex items-center gap-1 lm-t-label font-medium text-accent hover:underline" data-testid="open-downloads-link" @click="emit('openDownloads')">{{ t('webui.stats.open', {}) }}<ArrowRight :size="12" :stroke-width="2" aria-hidden="true" /></button>
          </template>
          <div v-if="dl" class="flex flex-1 flex-col">
            <div class="flex items-baseline gap-2.5">
              <span class="lm-t-stat font-semibold text-ink tabular-nums">{{ formatInt(dl.summary.files) }}</span>
              <span class="lm-t-label text-muted">{{ t('webui.stats.lastNDays', { days: 30 }) }}</span>
            </div>
            <div class="mt-3 flex h-16 items-end gap-[3px]" aria-hidden="true">
              <div v-for="b in miniBars" :key="b.date" class="min-w-[2px] flex-1 rounded-t-[2px]" :class="b.total > 0 ? 'bg-accent' : 'bg-line'" :style="{ height: `${b.total > 0 ? b.h : 4}%` }" :title="`${b.date}: ${b.total}`" />
            </div>
            <div v-if="dl.task_log.failed > 0" class="mt-auto flex items-center justify-between border-t border-line pt-3 lm-t-label">
              <span class="flex items-center gap-2 text-amber">
                <span class="size-2 rounded-full bg-amber" aria-hidden="true" />{{ t('webui.stats.failedTasksLabel', {}) }}
              </span>
              <span class="font-mono font-semibold text-amber">{{ dl.task_log.failed }}</span>
            </div>
          </div>
        </SectionCard>
      </div>
    </template>
  </div>
</template>
