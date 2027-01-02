<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/vue-query'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeft, ChevronRight, ExternalLink, Trash2 } from '@lucide/vue'
import {
  buildDownloadRetryJob,
  deleteDownloadHistoryItem,
  fetchDownloadAnalytics,
  type DownloadAttentionItem,
  type ModelScope,
} from '@/api/stats'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { batchSummaryState } from '@/features/download/downloadUiState'
import { formatFileSize } from '@/lib/format'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { formatDateTimeShort, formatInt } from './statsFormat'
import { openModelInLibrary } from './statsNavigation'
import {
  ST_BTN_PRIMARY,
  ST_ICON_BTN,
  ST_LINK_BTN,
  ST_NAME_BTN,
  ST_TABLE,
  ST_TD,
  ST_TD_RIGHT,
  ST_TH,
  ST_TH_RIGHT,
} from './statsTableClasses'
import SectionCard from './components/SectionCard.vue'
import StatSummaryBand, { type SummaryCell } from './components/StatSummaryBand.vue'
import SegmentedControl from './components/SegmentedControl.vue'
import DownloadBarChart from './components/DownloadBarChart.vue'
import ModelThumb from './components/ModelThumb.vue'

const props = defineProps<{ days: number; scope: ModelScope }>()
const emit = defineEmits<{ changeDays: [days: number] }>()

const router = useRouter()
const route = useRoute()
const toast = useToastStore()
const queryClient = useQueryClient()

const PAGE_SIZE = 8
const chartMode = ref<'total' | 'type'>('total')
const tableFilter = ref<'all' | 'never_used' | 'used'>('all')
const tableOffset = ref(0)
const taskFilter = ref<'all' | 'failed' | 'canceled'>('all')

watch([() => props.days, () => props.scope, tableFilter], () => {
  tableOffset.value = 0
})

const analyticsQuery = useQuery({
  queryKey: computed(() => ['stats', 'downloads', props.days, props.scope, tableFilter.value, tableOffset.value] as const),
  queryFn: () => fetchDownloadAnalytics({ days: props.days, type: props.scope, filter: tableFilter.value, limit: PAGE_SIZE, offset: tableOffset.value }),
  placeholderData: keepPreviousData,
  staleTime: 15_000,
  retry: false,
})

const data = computed(() => analyticsQuery.data.value)
const taskLog = computed(() => data.value?.task_log)

const rangeOptions = computed(() => [
  { value: '7', label: t('webui.stats.daysShort', { days: 7 }) },
  { value: '30', label: t('webui.stats.daysShort', { days: 30 }) },
  { value: '90', label: t('webui.stats.daysShort', { days: 90 }) },
])

const modeOptions = computed(() => [
  { value: 'total', label: t('webui.stats.filesMode', {}) },
  { value: 'type', label: t('webui.stats.byTypeMode', {}) },
])

const tableFilterOptions = computed(() => [
  { value: 'all', label: t('webui.stats.allFilter', {}) },
  { value: 'never_used', label: t('webui.stats.neverUsedFilter', {}) },
  { value: 'used', label: t('webui.stats.usedFilter', {}) },
])

const summaryCells = computed<SummaryCell[]>(() => {
  const d = data.value
  if (!d) return []
  const s = d.summary
  const errNote = primaryErrorLabel(d.task_log)
  return [
    {
      key: 'files',
      label: t('webui.stats.filesDownloadedLabel', {}),
      value: formatInt(s.files),
      sub: `${s.lora} ${t('webui.stats.loraShort', {})} · ${s.checkpoint} ${t('webui.stats.checkpointShort', {})} · ${s.embedding} ${t('webui.stats.embeddingShort', {})}`,
      info: t('webui.stats.fileRegistryInfo', {}),
    },
    {
      key: 'used',
      label: t('webui.stats.usedAfterLabel', {}),
      value: `${formatInt(s.used)} / ${formatInt(s.matched)}`,
      sub: s.matched > 0 ? t('webui.stats.usedFractionSub', {}) : t('webui.stats.noMatchedHint', {}),
      subTone: s.used > 0 ? 'success' : 'muted',
      info: t('webui.stats.afterDownloadInfo', {}),
    },
    {
      key: 'unused',
      label: t('webui.stats.neverUsedFilter', {}),
      value: formatInt(s.never_used),
      sub: s.never_used > 0 ? formatFileSize(s.never_used_bytes) : t('webui.stats.allUsedHint', {}),
      subTone: s.never_used > 0 ? 'amber' : 'muted',
    },
    {
      key: 'failed',
      label: t('webui.stats.failedTasksLabel', {}),
      value: formatInt(d.task_log.failed),
      sub: d.task_log.failed > 0 ? errNote || t('webui.stats.taskLogRetainedHint', {}) : t('webui.stats.noneInWindow', {}),
      subTone: d.task_log.failed > 0 ? 'amber' : 'muted',
      info: props.scope !== 'all'
        ? `${t('webui.stats.taskLogInfo', {})} ${t('webui.stats.queueLogScopeNote', {})}`
        : t('webui.stats.taskLogInfo', {}),
    },
  ]
})

const afterDownload = computed(() => data.value?.after_download)
const afterSegments = computed(() => {
  const ad = afterDownload.value
  if (!ad || ad.total <= 0) return []
  const total = ad.total
  return [
    { key: 'used', label: t('webui.stats.usedInWorkflow', {}), count: ad.used, width: (ad.used / total) * 100, color: 'var(--lm-accent)' },
    { key: 'unused', label: t('webui.stats.downloadedNeverUsed', {}), count: ad.never_used, width: (ad.never_used / total) * 100, color: 'var(--lm-amber)' },
    { key: 'unmatched', label: t('webui.stats.notMatchedLocally', {}), count: ad.unmatched, width: (ad.unmatched / total) * 100, color: 'var(--lm-ink)' },
  ]
})

const showTaskRecovery = computed(() => (taskLog.value?.attention_total || 0) > 0)

const taskFilterOptions = computed(() => {
  const tlog = taskLog.value
  if (!tlog) return []
  return [
    { value: 'all', label: `${t('webui.stats.allFilter', {})} (${tlog.attention_total})` },
    ...(tlog.failed > 0 ? [{ value: 'failed', label: `${t('webui.stats.failedShort', {})} (${tlog.failed})` }] : []),
    ...(tlog.canceled > 0 ? [{ value: 'canceled', label: `${t('webui.stats.canceledShort', {})} (${tlog.canceled})` }] : []),
  ]
})

watch(taskFilterOptions, (opts) => {
  if (opts.length && !opts.some((o) => o.value === taskFilter.value)) taskFilter.value = 'all'
})

const filteredAttention = computed(() => {
  const list = taskLog.value?.attention || []
  const filtered = taskFilter.value === 'all' ? list : list.filter((i) => i.status === taskFilter.value)
  return filtered.slice(0, 12)
})

function errorKindLabel(kind: string): string {
  switch (kind) {
    case 'payment_required':
      return t('webui.stats.errPayment', {})
    case 'rate_limited':
      return t('webui.stats.errRateLimit', {})
    case 'early_access':
      return t('webui.stats.errEarlyAccess', {})
    case 'auth':
      return t('webui.stats.errAuth', {})
    case 'network':
      return t('webui.stats.errNetwork', {})
    default:
      return t('webui.stats.errOther', {})
  }
}

function primaryErrorLabel(tlog: DownloadAnalyticsLike): string {
  const failedFirst = tlog.attention.find((a) => a.status === 'failed')
  return failedFirst ? errorKindLabel(failedFirst.error_kind) : ''
}

interface DownloadAnalyticsLike {
  attention: DownloadAttentionItem[]
}

function modelKindLabel(kind: string): string {
  if (kind === 'lora') return t('webui.stats.lorasLabel', {})
  if (kind === 'checkpoint') return t('webui.stats.checkpointsLabel', {})
  if (kind === 'embedding') return t('webui.stats.embeddingsLabel', {})
  return kind
}

const retrying = ref(false)
const retryLabel = computed(() => {
  if (taskFilter.value === 'failed') return t('webui.stats.retryFailedCta', {})
  if (taskFilter.value === 'canceled') return t('webui.stats.retryCanceledCta', {})
  const f = taskLog.value?.failed || 0
  const c = taskLog.value?.canceled || 0
  if (f > 0 && c > 0) return t('webui.stats.retryBothCta', {})
  return f > 0 ? t('webui.stats.retryFailedCta', {}) : t('webui.stats.retryCanceledCta', {})
})

async function runRetry(): Promise<void> {
  if (retrying.value || batchSummaryState.running) {
    if (batchSummaryState.running) toast.info(t('webui.stats.batchBusy', {}))
    return
  }
  const tlog = taskLog.value
  if (!tlog) return
  const pool = taskFilter.value === 'all' ? tlog.attention : tlog.attention.filter((i) => i.status === taskFilter.value)
  const jobs = pool.map(buildDownloadRetryJob).filter((j): j is NonNullable<typeof j> => Boolean(j))
  if (!jobs.length) {
    toast.warning(t('webui.stats.noRetryableItems', {}))
    return
  }
  retrying.value = true
  try {
    // Only delete old history rows after the batch lock is acquired and each job actually starts.
    const pairs = pool
      .map((item) => ({ item, job: buildDownloadRetryJob(item) }))
      .filter((p): p is { item: (typeof pool)[number]; job: NonNullable<typeof p.job> } => Boolean(p.job))
    const historyDeletes: Promise<unknown>[] = []
    await runBatchDownloadJobs(jobs, {
      onJobStart: ({ index }) => {
        const id = pairs[index]?.item.id
        if (id != null) historyDeletes.push(deleteDownloadHistoryItem(id).catch(() => undefined))
      },
    })
    await Promise.allSettled(historyDeletes)
  } finally {
    retrying.value = false
    await queryClient.invalidateQueries({ queryKey: ['stats'] })
  }
}

async function removeLogEntry(id: number | null): Promise<void> {
  if (id === null) return
  try {
    await deleteDownloadHistoryItem(id)
    toast.success(t('webui.stats.logEntryRemoved', {}))
    await queryClient.invalidateQueries({ queryKey: ['stats', 'downloads'] })
  } catch {
    toast.error(t('webui.stats.logActionFailed', {}))
  }
}

const tableItems = computed(() => data.value?.table.items || [])
const tableTotal = computed(() => data.value?.table.total || 0)
const canPrev = computed(() => tableOffset.value > 0)
const canNext = computed(() => tableOffset.value + PAGE_SIZE < tableTotal.value)
const showingRange = computed(() => {
  if (!tableTotal.value) return '0'
  const end = Math.min(tableTotal.value, tableOffset.value + tableItems.value.length)
  const params = { start: tableOffset.value + 1, end, total: formatInt(tableTotal.value) }
  return t('webui.stats.showingRange', params)
})

function showingRangeForAttention(shown: number, total: number): string {
  if (!total) return '0'
  const params = { start: 1, end: shown, total: formatInt(total) }
  return t('webui.stats.showingRange', params)
}
</script>

<template>
  <div data-testid="stats-downloads-panel" class="flex flex-col gap-3.5">
    <StatSummaryBand v-if="data" :items="summaryCells" />
    <div v-else class="h-[94px] animate-pulse rounded-xl border border-line bg-surface-2" />

    <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
      <SectionCard :title="t('webui.stats.downloadActivityTitle', {})" :info="t('webui.stats.fileRegistryInfo', {})" class="xl:col-span-8" data-testid="download-activity-card">
        <template #actions>
          <SegmentedControl
            :model-value="chartMode"
            :options="modeOptions"
            :aria-label="t('webui.stats.chartModeAria', {})"
            @update:model-value="(v) => (chartMode = v as 'total' | 'type')"
          />
          <SegmentedControl
            :model-value="String(days)"
            :options="rangeOptions"
            :aria-label="t('webui.stats.rangeAria', {})"
            @update:model-value="(v) => emit('changeDays', Number(v))"
          />
        </template>
        <div v-if="data && data.daily.length" class="flex flex-1 flex-col justify-center pt-1">
          <DownloadBarChart :points="data.daily" :mode="chartMode" />
        </div>
        <p v-else class="py-16 text-center lm-t-label text-muted">{{ analyticsQuery.isPending.value ? '…' : t('webui.stats.noDownloadRecords', {}) }}</p>
      </SectionCard>

      <SectionCard :title="t('webui.stats.afterDownloadTitle', {})" :info="t('webui.stats.afterDownloadInfo', {})" class="xl:col-span-4" data-testid="after-download-card">
        <template #actions>
          <span class="lm-t-label text-muted">{{ t('webui.stats.matchedNote', { total: data?.summary.matched ?? 0 }) }}</span>
        </template>
        <div v-if="afterDownload && afterDownload.total > 0" class="flex flex-1 flex-col">
          <div class="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
            <div
              v-for="seg in afterSegments"
              :key="seg.key"
              :style="{ width: `${seg.width}%`, background: seg.color, ...(seg.key === 'unmatched' ? { opacity: '0.32' } : {}) }"
            />
          </div>
          <div class="mt-3 flex flex-1 flex-col justify-center">
            <div v-for="(seg, i) in afterSegments" :key="seg.key" class="flex items-center justify-between py-2.5 lm-t-base" :class="i > 0 ? 'border-t border-line' : ''">
              <span class="flex items-center gap-2 text-ink-soft">
                <span class="size-2 rounded-[2px]" :style="{ background: seg.color, ...(seg.key === 'unmatched' ? { opacity: '0.4' } : {}) }" aria-hidden="true" />
                {{ seg.label }}
              </span>
              <span class="font-mono font-semibold text-ink tabular-nums">{{ formatInt(seg.count) }}</span>
            </div>
          </div>
          <div v-if="afterDownload.never_used > 0" class="mt-auto border-t border-line pt-3 text-right">
            <button type="button" :class="ST_LINK_BTN" data-testid="review-unused-downloads-link" @click="tableFilter = 'never_used'">
              {{ t('webui.stats.reviewUnusedAction', { count: afterDownload.never_used }) }} →
            </button>
          </div>
        </div>
        <p v-else class="m-0 my-auto py-12 text-center lm-t-label text-muted">{{ analyticsQuery.isPending.value ? '…' : t('webui.stats.noDownloadRecords', {}) }}</p>
      </SectionCard>
    </div>

    <SectionCard
      v-if="showTaskRecovery && taskLog"
      :title="t('webui.stats.taskRecoveryTitle', {})"
      :info="t('webui.stats.taskLogInfo', {})"
      :pad="false"
      data-testid="task-recovery-card"
    >
      <template #actions>
        <span v-if="scope !== 'all'" class="hidden md:inline lm-t-label text-muted">{{ t('webui.stats.queueLogScopeShort', {}) }}</span>
        <SegmentedControl
          :model-value="taskFilter"
          :options="taskFilterOptions"
          :aria-label="t('webui.stats.taskFilterAria', {})"
          @update:model-value="(v) => (taskFilter = v as 'all' | 'failed' | 'canceled')"
        />
      </template>

      <div class="overflow-x-auto">
        <table :class="ST_TABLE" class="min-w-[680px]">
          <thead>
            <tr>
              <th scope="col" :class="ST_TH" class="w-[34%]">{{ t('webui.stats.colModel', {}) }}</th>
              <th scope="col" :class="ST_TH" class="w-[24%]">{{ t('webui.stats.resultCol', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[12%]">{{ t('webui.stats.sizeCol', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[18%]">{{ t('webui.stats.timeCol', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[12%]">{{ t('webui.stats.actionCol', {}) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in filteredAttention" :key="String(item.id ?? item.download_id)" class="hover:bg-hover/40">
              <td :class="ST_TD">
                <div class="flex items-center gap-2.5">
                  <ModelThumb kind="lora" />
                  <div class="min-w-0 flex-1">
                    <p class="m-0 truncate font-semibold text-ink" :title="item.name">{{ item.name }}</p>
                    <p v-if="item.version_name" class="m-0 truncate lm-t-label text-muted">{{ item.version_name }}</p>
                  </div>
                </div>
              </td>
              <td :class="ST_TD">
                <div class="flex min-w-0 items-center gap-2" :title="item.error || item.name">
                  <span class="size-2 flex-none rounded-full" :class="item.status === 'failed' ? 'bg-amber' : 'bg-subtle'" aria-hidden="true" />
                  <span class="flex-none text-ink">{{ item.status === 'failed' ? t('webui.stats.failedShort', {}) : t('webui.stats.canceledShort', {}) }}</span>
                  <span v-if="item.status === 'failed'" class="truncate text-muted" :title="errorKindLabel(item.error_kind)">· {{ errorKindLabel(item.error_kind) }}</span>
                </div>
              </td>
              <td :class="ST_TD_RIGHT" class="lm-num-unit font-mono">{{ item.bytes_downloaded > 0 ? formatFileSize(item.bytes_downloaded) : '—' }}</td>
              <td :class="ST_TD_RIGHT" class="text-muted tabular-nums">{{ formatDateTimeShort(item.completed_at) }}</td>
              <td :class="ST_TD_RIGHT">
                <div class="inline-flex items-center gap-1.5">
                  <a
                    v-if="item.source_url"
                    :href="item.source_url"
                    target="_blank"
                    rel="noopener noreferrer"
                    :class="ST_ICON_BTN"
                    :aria-label="t('webui.stats.openSource', {})"
                    :title="t('webui.stats.openSource', {})"
                  ><ExternalLink :size="14" :stroke-width="1.8" aria-hidden="true" /></a>
                  <button
                    type="button"
                    :class="ST_ICON_BTN"
                    :aria-label="t('webui.stats.removeLogEntry', {})"
                    :title="t('webui.stats.removeLogEntry', {})"
                    :data-testid="`remove-log-${item.id}`"
                    @click="removeLogEntry(item.id)"
                  ><Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" /></button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2.5">
        <span class="lm-t-label text-muted tabular-nums">{{ showingRangeForAttention(filteredAttention.length, taskFilter === 'all' ? taskLog.attention_total : taskFilter === 'failed' ? taskLog.failed : taskLog.canceled) }}</span>
        <button type="button" :class="ST_BTN_PRIMARY" data-testid="retry-attention-cta" :disabled="retrying || batchSummaryState.running" @click="runRetry">
          {{ retrying || batchSummaryState.running ? t('webui.stats.retryingBusy', {}) : retryLabel }}
        </button>
      </div>
    </SectionCard>

    <SectionCard :title="t('webui.stats.recentDownloadsTitle', {})" :info="t('webui.stats.fileRegistryInfo', {})" :pad="false" data-testid="recent-downloads-card">
      <template #actions>
        <SegmentedControl
          :model-value="tableFilter"
          :options="tableFilterOptions"
          :aria-label="t('webui.stats.tableFilterAria', {})"
          @update:model-value="(v) => (tableFilter = v as 'all' | 'never_used' | 'used')"
        />
      </template>

      <div class="overflow-x-auto">
        <table :class="ST_TABLE" class="min-w-[720px]">
          <thead>
            <tr>
              <th scope="col" :class="ST_TH" class="w-[32%]">{{ t('webui.stats.colModel', {}) }}</th>
              <th scope="col" :class="ST_TH" class="w-[11%]">{{ t('webui.stats.typeCol', {}) }}</th>
              <th scope="col" :class="ST_TH" class="w-[17%]">{{ t('webui.stats.colBaseModel', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[12%]">{{ t('webui.stats.sizeCol', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[8%]">{{ t('webui.stats.runsCol', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[20%]">{{ t('webui.stats.downloadedCol', {}) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="analyticsQuery.isPending.value">
              <td colspan="6" class="py-12 text-center lm-t-label text-muted">…</td>
            </tr>
            <tr v-else-if="!tableItems.length">
              <td colspan="6" class="py-12 text-center lm-t-label text-muted" data-testid="recent-downloads-empty">{{ tableFilter === 'all' ? t('webui.stats.noDownloadRecords', {}) : t('webui.stats.noFilteredDownloads', {}) }}</td>
            </tr>
            <tr v-for="m in tableItems" v-else :key="m.key" class="transition-colors hover:bg-hover/40">
              <td :class="ST_TD">
                <div class="flex min-w-0 items-center gap-2.5">
                  <ModelThumb :src="m.preview_url" :nsfw-level="m.preview_nsfw_level" :kind="m.model_type" />
                  <div class="min-w-0 flex-1">
                    <button
                      v-if="m.matched && m.file_path"
                      type="button"
                      :class="ST_NAME_BTN"
                      :title="m.file_path"
                      @click="openModelInLibrary(router, route, m.file_path)"
                    >{{ m.name }}</button>
                    <p v-else class="m-0 truncate font-semibold text-ink" :title="m.name">{{ m.name }}</p>
                    <p class="m-0 truncate lm-t-label text-muted">{{ m.version_name || m.file_name }}</p>
                  </div>
                </div>
              </td>
              <td :class="ST_TD"><span class="block truncate" :title="modelKindLabel(m.model_type)">{{ modelKindLabel(m.model_type) }}</span></td>
              <td :class="ST_TD"><span class="block truncate" :title="m.base_model">{{ m.base_model || '—' }}</span></td>
              <td :class="ST_TD_RIGHT" class="lm-num-unit font-mono">{{ m.size !== null ? formatFileSize(m.size) : '—' }}</td>
              <td :class="ST_TD_RIGHT" class="font-mono">{{ m.runs !== null ? formatInt(m.runs) : '—' }}</td>
              <td :class="ST_TD_RIGHT" class="text-muted">{{ formatDateTimeShort(m.downloaded_at) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mt-auto flex items-center justify-between py-2">
        <span class="lm-t-label text-muted tabular-nums">{{ showingRange }}</span>
        <div v-if="tableTotal > PAGE_SIZE" class="flex items-center gap-1.5">
          <button type="button" :class="ST_ICON_BTN" :disabled="!canPrev" :aria-label="t('webui.stats.prevPage', {})" @click="tableOffset = Math.max(0, tableOffset - PAGE_SIZE)"><ChevronLeft :size="14" :stroke-width="1.8" /></button>
          <button type="button" :class="ST_ICON_BTN" :disabled="!canNext" :aria-label="t('webui.stats.nextPage', {})" @click="tableOffset += PAGE_SIZE"><ChevronRight :size="14" :stroke-width="1.8" /></button>
        </div>
      </div>
    </SectionCard>
  </div>
</template>
