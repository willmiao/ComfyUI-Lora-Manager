<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { keepPreviousData, useQuery } from '@tanstack/vue-query'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeft, ChevronRight, Search } from '@lucide/vue'
import { fetchStatsDashboard, fetchStatsModels, type ModelScope } from '@/api/stats'
import { formatFileSize } from '@/lib/format'
import { t } from '@/i18n'
import { formatInt, formatLastUsed } from './statsFormat'
import { openModelInLibrary } from './statsNavigation'
import {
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
import SegmentedControl from './components/SegmentedControl.vue'
import ModelThumb from './components/ModelThumb.vue'

const props = defineProps<{ scope: ModelScope }>()
const router = useRouter()
const route = useRoute()

const PAGE_SIZE = 8
const sort = ref<'runs' | 'active_days'>('runs')
const searchInput = ref('')
const q = ref('')
const offset = ref(0)
let timer: ReturnType<typeof setTimeout> | null = null

watch(searchInput, (val) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    q.value = val.trim()
    offset.value = 0
  }, 260)
})

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})

watch(sort, () => {
  offset.value = 0
})

const dashboardQuery = useQuery({
  queryKey: computed(() => ['stats', 'dashboard', 30, props.scope] as const),
  queryFn: () => fetchStatsDashboard({ days: 30, type: props.scope }),
  staleTime: 20_000,
  retry: false,
})

const tableQuery = useQuery({
  queryKey: computed(() => ['stats', 'models', 'usage', props.scope, sort.value, q.value, offset.value] as const),
  queryFn: () => fetchStatsModels({ type: props.scope, filter: 'all', sort: sort.value, q: q.value, limit: PAGE_SIZE, offset: offset.value }),
  placeholderData: keepPreviousData,
  staleTime: 10_000,
  retry: false,
})

const data = computed(() => dashboardQuery.data.value)
const page = computed(() => tableQuery.data.value)
const items = computed(() => page.value?.items || [])
const total = computed(() => page.value?.total || 0)
const canPrev = computed(() => offset.value > 0)
const canNext = computed(() => offset.value + PAGE_SIZE < total.value)
const rangeText = computed(() => {
  if (!total.value) return '0'
  const start = offset.value + 1
  const end = Math.min(total.value, offset.value + items.value.length)
  const params = { start, end, total: formatInt(total.value) }
  return t('webui.stats.showingRange', params)
})

const labels = computed(() => ({ today: t('webui.stats.today', {}), yesterday: t('webui.stats.yesterday', {}) }))

const sortOptions = computed(() => [
  { value: 'runs', label: t('webui.stats.sortByRuns', {}) },
  { value: 'active_days', label: t('webui.stats.sortByActiveDays', {}) },
])

const runDist = computed(() => {
  const rows = data.value?.run_count_distribution || []
  const sum = Math.max(1, rows.reduce((a, b) => a + b.count, 0))
  const max = Math.max(1, ...rows.map((r) => r.count))
  const few = (rows.find((r) => r.bucket === '0')?.count || 0) + (rows.find((r) => r.bucket === '1-4')?.count || 0)
  return {
    rows: rows.map((r) => ({ ...r, pct: (r.count / max) * 100 })),
    total: rows.reduce((a, b) => a + b.count, 0) || sum,
    few,
  }
})

const tags = computed(() => (data.value?.tags_by_runs || []).slice(0, 7))
const quietRows = computed(() => (data.value?.quiet_models || []).slice(0, 5))
const consistentRows = computed(() => (data.value?.consistent_models || []).slice(0, 5))

function clearFilter(): void {
  searchInput.value = ''
  q.value = ''
  offset.value = 0
}
</script>

<template>
  <div data-testid="stats-usage-panel" class="flex flex-col gap-3.5">
    <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
      <SectionCard :title="t('webui.stats.mostUsedTitle', {})" :info="t('webui.stats.usageTooltip', {})" :pad="false" class="xl:col-span-8" data-testid="most-used-card">
        <template #actions>
          <SegmentedControl
            :model-value="sort"
            :options="sortOptions"
            :aria-label="t('webui.stats.sortAria', {})"
            @update:model-value="(v) => (sort = v as 'runs' | 'active_days')"
          />
          <label class="flex h-8 w-44 items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2.5 text-muted focus-within:border-accent-border">
            <Search :size="14" :stroke-width="1.8" aria-hidden="true" />
            <input
              v-model="searchInput"
              type="text"
              :placeholder="t('webui.stats.filterModelsPlaceholder', {})"
              :aria-label="t('webui.stats.filterModelsPlaceholder', {})"
              class="min-w-0 flex-1 border-0 bg-transparent p-0 lm-t-label text-ink outline-none placeholder:text-subtle"
            />
          </label>
        </template>

        <div v-if="tableQuery.isError.value" class="flex flex-col items-center px-4 py-14 text-center">
          <p class="m-0 lm-t-base font-semibold text-ink">{{ t('webui.stats.loadFailedTitle', {}) }}</p>
          <button type="button" class="mt-3 h-8 rounded-lg border border-line bg-surface px-3 lm-t-label text-ink hover:bg-hover" @click="tableQuery.refetch()">{{ t('webui.stats.retry', {}) }}</button>
        </div>

        <template v-else>
          <div class="overflow-x-auto">
            <table :class="ST_TABLE" class="min-w-[620px]">
            <thead>
              <tr>
                <th scope="col" :class="ST_TH" class="w-[34%]">{{ t('webui.stats.colModel', {}) }}</th>
                <th scope="col" :class="ST_TH" class="w-[20%]">{{ t('webui.stats.colBaseModel', {}) }}</th>
                <th scope="col" :class="ST_TH_RIGHT" class="w-[14%]">{{ t('webui.stats.runsCol', {}) }}</th>
                <th scope="col" :class="ST_TH_RIGHT" class="w-[16%]">{{ t('webui.stats.activeDaysUnit', {}) }}</th>
                <th scope="col" :class="ST_TH_RIGHT" class="w-[16%]">{{ t('webui.stats.lastUsedCol', {}) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="tableQuery.isPending.value">
                <td colspan="5" class="py-12 text-center lm-t-label text-muted">…</td>
              </tr>
              <tr v-else-if="!items.length">
                <td colspan="5" class="py-14 text-center">
                  <p class="m-0 lm-t-base font-semibold text-ink" data-testid="usage-empty-title">{{ q ? t('webui.stats.noFilterResults', {}) : t('webui.stats.noData', {}) }}</p>
                  <button v-if="q" type="button" :class="ST_LINK_BTN" class="mt-2.5" @click="clearFilter">{{ t('webui.stats.clearFilter', {}) }}</button>
                </td>
              </tr>
              <tr v-for="m in items" v-else :key="m.file_path || m.sha256" class="transition-colors hover:bg-hover/50">
                <td :class="ST_TD">
                  <div class="flex min-w-0 items-center gap-2.5">
                    <ModelThumb :src="m.preview_url" :nsfw-level="m.preview_nsfw_level" :kind="m.model_type" />
                    <div class="min-w-0 flex-1">
                      <button type="button" :class="ST_NAME_BTN" :title="m.file_path" @click="openModelInLibrary(router, route, m.file_path)">{{ m.name }}</button>
                      <p class="m-0 truncate lm-t-label text-muted">{{ [m.version_name, formatFileSize(m.size)].filter(Boolean).join(' · ') }}</p>
                    </div>
                  </div>
                </td>
                <td :class="ST_TD"><span class="block truncate" :title="m.base_model">{{ m.base_model }}</span></td>
                <td :class="ST_TD_RIGHT" class="font-mono font-semibold text-ink">{{ formatInt(m.runs) }}</td>
                <td :class="ST_TD_RIGHT" class="font-mono">{{ formatInt(m.active_days) }}</td>
                <td :class="ST_TD_RIGHT" class="text-muted">{{ formatLastUsed(m.last_used, labels) }}</td>
              </tr>
            </tbody>
            </table>
          </div>

          <div class="mt-auto flex items-center justify-between py-2">
            <span class="lm-t-label text-muted tabular-nums">{{ rangeText }}</span>
            <div v-if="total > PAGE_SIZE" class="flex items-center gap-1.5">
              <button type="button" :class="ST_ICON_BTN" :disabled="!canPrev" :aria-label="t('webui.stats.prevPage', {})" @click="offset = Math.max(0, offset - PAGE_SIZE)"><ChevronLeft :size="14" :stroke-width="1.8" /></button>
              <button type="button" :class="ST_ICON_BTN" :disabled="!canNext" :aria-label="t('webui.stats.nextPage', {})" @click="offset += PAGE_SIZE"><ChevronRight :size="14" :stroke-width="1.8" /></button>
            </div>
          </div>
        </template>
      </SectionCard>

      <div class="flex flex-col gap-3.5 xl:col-span-4">
        <SectionCard :title="t('webui.stats.byRunCountTitle', {})" data-testid="run-dist-card">
          <template #actions>
            <span class="lm-t-label text-muted">{{ t('webui.stats.allTimeLabel', {}) }}</span>
          </template>
          <div v-if="runDist.rows.length" class="flex flex-1 flex-col gap-3 pt-1">
            <div v-for="r in runDist.rows" :key="r.bucket" class="flex items-center gap-3">
              <span class="w-12 flex-none font-mono lm-t-label text-muted">{{ r.bucket }}</span>
              <div class="h-2 flex-1 overflow-hidden rounded-sm bg-surface-2">
                <div class="h-full rounded-sm bg-accent" :style="{ width: `${r.pct}%` }" />
              </div>
              <span class="w-11 flex-none text-right font-mono lm-t-label tabular-nums text-ink">{{ formatInt(r.count) }}</span>
            </div>
            <p v-if="runDist.total > 0" class="m-0 mt-auto border-t border-line pt-3 lm-t-label text-muted">
              {{ t('webui.stats.fewRunsNote', { count: formatInt(runDist.few) }) }}
            </p>
          </div>
        </SectionCard>

        <SectionCard :title="t('webui.stats.tagsByRunsTitle', {})" :info="t('webui.stats.tagAttributionInfo', {})" :pad="false">
          <div class="pb-1">
            <table :class="ST_TABLE">
              <thead>
                <tr>
                  <th scope="col" :class="ST_TH" class="border-0 px-0">{{ t('webui.stats.colTag', {}) }}</th>
                  <th scope="col" :class="ST_TH_RIGHT" class="w-[24%] px-0">{{ t('webui.stats.runsCol', {}) }}</th>
                  <th scope="col" :class="ST_TH_RIGHT" class="w-16 px-0">{{ t('webui.stats.modelsLabel', {}) }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="tag in tags" :key="tag.tag">
                  <td :class="ST_TD" class="px-0"><span class="block truncate" :title="tag.tag">{{ tag.tag }}</span></td>
                  <td :class="ST_TD_RIGHT" class="px-0 font-mono font-semibold text-ink">{{ formatInt(tag.runs) }}</td>
                  <td :class="ST_TD_RIGHT" class="px-0 font-mono text-muted">{{ formatInt(tag.models) }}</td>
                </tr>
                <tr v-if="!tags.length && !dashboardQuery.isPending.value">
                  <td colspan="3" class="py-6 text-center lm-t-label text-muted">{{ t('webui.stats.noData', {}) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </SectionCard>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
      <SectionCard :title="t('webui.stats.quietTitle', {})" :info="t('webui.stats.quietInfo', {})" :pad="false" class="xl:col-span-7" data-testid="quiet-models-card">
        <template #actions>
          <span class="lm-t-label text-muted">{{ t('webui.stats.zeroRuns60d', {}) }}</span>
        </template>
        <div class="overflow-x-auto">
        <table :class="ST_TABLE" class="min-w-[500px]">
          <thead>
            <tr>
              <th scope="col" :class="ST_TH" class="w-[44%]">{{ t('webui.stats.colModel', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[20%]">{{ t('webui.stats.earlierRuns', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[22%]">{{ t('webui.stats.lastUsedCol', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[14%]">{{ t('webui.stats.actionCol', {}) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in quietRows" :key="m.file_path || m.sha256">
              <td :class="ST_TD">
                <div class="truncate font-semibold text-ink">{{ m.name }}</div>
                <div class="truncate lm-t-label text-muted">{{ m.base_model }}</div>
              </td>
              <td :class="ST_TD_RIGHT" class="font-mono">{{ formatInt(m.runs) }}</td>
              <td :class="ST_TD_RIGHT" class="text-muted">{{ formatLastUsed(m.last_used, labels) }}</td>
              <td :class="ST_TD_RIGHT">
                <button v-if="m.file_path" type="button" :class="ST_LINK_BTN" @click="openModelInLibrary(router, route, m.file_path)">{{ t('webui.stats.inspectAction', {}) }}</button>
                <span v-else class="text-muted">—</span>
              </td>
            </tr>
            <tr v-if="!quietRows.length">
              <td colspan="4" class="py-8 text-center lm-t-label text-muted">{{ dashboardQuery.isPending.value ? '…' : t('webui.stats.noQuietModels', {}) }}</td>
            </tr>
          </tbody>
        </table>
        </div>
      </SectionCard>

      <SectionCard :title="t('webui.stats.consistentTitle', {})" :info="t('webui.stats.consistentInfo', {})" :pad="false" class="xl:col-span-5" data-testid="consistent-models-card">
        <div class="overflow-x-auto">
        <table :class="ST_TABLE" class="min-w-[360px]">
          <thead>
            <tr>
              <th scope="col" :class="ST_TH" class="w-[56%]">{{ t('webui.stats.colModel', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[24%]">{{ t('webui.stats.activeDaysUnit', {}) }}</th>
              <th scope="col" :class="ST_TH_RIGHT" class="w-[20%]">{{ t('webui.stats.runsCol', {}) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in consistentRows" :key="m.file_path || m.sha256">
              <td :class="ST_TD">
                <div class="truncate font-semibold text-ink">{{ m.name }}</div>
                <div class="truncate lm-t-label text-muted">{{ m.base_model }}</div>
              </td>
              <td :class="ST_TD_RIGHT" class="font-mono">{{ formatInt(m.active_days) }}</td>
              <td :class="ST_TD_RIGHT" class="font-mono text-muted">{{ formatInt(m.runs) }}</td>
            </tr>
            <tr v-if="!consistentRows.length">
              <td colspan="3" class="py-8 text-center lm-t-label text-muted">{{ dashboardQuery.isPending.value ? '…' : t('webui.stats.noData', {}) }}</td>
            </tr>
          </tbody>
        </table>
        </div>
      </SectionCard>
    </div>
  </div>
</template>
