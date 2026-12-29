<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { keepPreviousData, useQuery } from '@tanstack/vue-query'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight, ChevronLeft, ChevronRight, Folder, RefreshCw } from '@lucide/vue'
import { fetchStatsDashboard, fetchStatsModels, type ModelScope } from '@/api/stats'
import { formatFileSize } from '@/lib/format'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { formatInt, formatModifiedDate } from './statsFormat'
import { openModelInLibrary, reviewPathsInLibrary } from './statsNavigation'
import {
  ST_BTN_PRIMARY,
  ST_ICON_BTN,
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
import ModelThumb from './components/ModelThumb.vue'

const props = defineProps<{ scope: ModelScope; storageFilter: string }>()
const emit = defineEmits<{ changeFilter: [filter: string] }>()
const router = useRouter()
const route = useRoute()
const toast = useToastStore()

const PAGE_SIZE = 8
const offset = ref(0)

watch(
  () => [props.storageFilter, props.scope],
  () => {
    offset.value = 0
  },
)

const dashboardQuery = useQuery({
  queryKey: computed(() => ['stats', 'dashboard', 30, props.scope] as const),
  queryFn: () => fetchStatsDashboard({ days: 30, type: props.scope }),
  staleTime: 20_000,
  retry: false,
})

const tableQuery = useQuery({
  queryKey: computed(() => ['stats', 'models', 'storage', props.scope, props.storageFilter, offset.value] as const),
  queryFn: () => fetchStatsModels({ type: props.scope, filter: props.storageFilter, sort: 'size', limit: PAGE_SIZE, offset: offset.value }),
  placeholderData: keepPreviousData,
  staleTime: 10_000,
  retry: false,
})

const summary = computed(() => dashboardQuery.data.value?.summary)
const data = computed(() => dashboardQuery.data.value)
const page = computed(() => tableQuery.data.value)
const items = computed(() => page.value?.items || [])
const total = computed(() => page.value?.total || 0)
const canPrev = computed(() => offset.value > 0)
const canNext = computed(() => offset.value + PAGE_SIZE < total.value)

const filterOptions = computed(() => [
  { value: 'never_used', label: t('webui.stats.neverUsedFilter', {}) },
  { value: 'superseded', label: t('webui.stats.supersededFilter', {}) },
  { value: 'largest', label: t('webui.stats.largestFilter', {}) },
])

const summaryCells = computed<SummaryCell[]>(() => {
  const s = summary.value
  if (!s) return []
  return [
    {
      key: 'disk',
      label: t('webui.stats.onDiskLabel', {}),
      value: formatFileSize(s.total_size),
      sub: `${formatInt(s.total_models)} ${t('webui.stats.modelsLower', {})}`,
    },
    {
      key: 'unused',
      label: t('webui.stats.neverUsedBytesLabel', {}),
      value: formatFileSize(s.never_used_bytes),
      sub: s.never_used_count > 0 ? `${formatInt(s.never_used_count)} ${t('webui.stats.neverUsedCountSub', {})}` : t('webui.stats.allUsedHint', {}),
      subTone: s.never_used_count > 0 ? 'amber' : 'muted',
      info: t('webui.stats.neverUsedInfo', {}),
    },
    {
      key: 'sup',
      label: t('webui.stats.supersededBytesLabel', {}),
      value: formatFileSize(s.superseded_bytes),
      sub: `${formatInt(s.superseded_count)} ${t('webui.stats.supersededSubUnit', {})}`,
      info: t('webui.stats.supersededInfo', {}),
    },
  ]
})

const rootRows = computed(() => {
  const roots = data.value?.storage.by_root || []
  const totalSize = Math.max(1, summary.value?.total_size || 1)
  return roots.slice(0, 4).map((r) => ({
    key: r.root || '__other__',
    label: r.root || t('webui.stats.otherRootsLabel', {}),
    size: r.size,
    models: r.models,
    pct: Math.round((r.size / totalSize) * 1000) / 10,
    width: (r.size / totalSize) * 100,
  }))
})

const folderRows = computed(() => (data.value?.storage.top_folders || []).slice(0, 5))

const SEGMENT_STYLES = [
  { background: 'var(--lm-accent)' },
  { background: 'color-mix(in srgb, var(--lm-accent) 62%, var(--lm-ink))' },
  { background: 'color-mix(in srgb, var(--lm-ink) 36%, transparent)' },
  { background: 'color-mix(in srgb, var(--lm-ink) 20%, transparent)' },
  { background: 'var(--lm-amber)' },
  { background: 'var(--lm-line-strong)' },
]

const baseDisk = computed(() => {
  const list = data.value?.storage.by_base_model || []
  if (!list.length) return []
  const top = list.slice(0, 5).map((b) => ({ ...b }))
  const rest = list.slice(5)
  if (rest.length) {
    top.push({
      base_model: t('webui.stats.allOther', {}),
      models: rest.reduce((a, b) => a + b.models, 0),
      size: rest.reduce((a, b) => a + b.size, 0),
      runs: 0,
    })
  }
  const totalSize = Math.max(1, top.reduce((a, b) => a + b.size, 0))
  return top.map((b, i) => ({
    key: b.base_model,
    label: b.base_model,
    size: formatFileSize(b.size),
    pctText: `${Math.round((b.size / totalSize) * 100)}%`,
    width: (b.size / totalSize) * 100,
    style: SEGMENT_STYLES[i % SEGMENT_STYLES.length]!,
  }))
})

const reviewing = ref(false)

async function reviewInLibrary(): Promise<void> {
  if (reviewing.value) return
  reviewing.value = true
  try {
    const paths: string[] = []
    const pageSize = 1000
    let off = 0
    while (paths.length < 10000) {
      const res = await fetchStatsModels({
        type: props.scope,
        filter: props.storageFilter,
        sort: 'size',
        limit: pageSize,
        offset: off,
      })
      for (const m of res.items) if (m.file_path) paths.push(m.file_path)
      if (paths.length >= res.total || res.items.length < pageSize) break
      off += pageSize
    }
    if (!paths.length) {
      toast.info(t('webui.stats.noMatchingFiles', {}))
      return
    }
    await reviewPathsInLibrary(router, route, paths)
  } catch {
    toast.error(t('webui.stats.reviewOpenFailed', {}))
  } finally {
    reviewing.value = false
  }
}
</script>

<template>
  <div data-testid="stats-storage-panel" class="flex flex-col gap-3.5">
    <StatSummaryBand v-if="summary" :items="summaryCells" :cols="3" />
    <div v-else class="h-[94px] animate-pulse rounded-xl border border-line bg-surface-2" />

    <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
      <SectionCard :title="t('webui.stats.reclaimTitle', {})" :info="t('webui.stats.reclaimInfo', {})" :pad="false" class="xl:col-span-8" data-testid="reclaim-card">
        <template #actions>
          <SegmentedControl
            :model-value="storageFilter"
            :options="filterOptions"
            :aria-label="t('webui.stats.reclaimAria', {})"
            @update:model-value="(v) => emit('changeFilter', v)"
          />
        </template>

        <div class="overflow-x-auto">
          <table :class="ST_TABLE" class="min-w-[560px]">
            <thead>
              <tr>
                <th scope="col" :class="ST_TH" class="w-[40%]">{{ t('webui.stats.colModel', {}) }}</th>
                <th scope="col" :class="ST_TH" class="w-[24%]">{{ t('webui.stats.colBaseModel', {}) }}</th>
                <th scope="col" :class="ST_TH_RIGHT" class="w-[18%]">{{ t('webui.stats.sizeCol', {}) }}</th>
                <th scope="col" :class="ST_TH_RIGHT" class="w-[18%]">{{ t('webui.stats.modifiedCol', {}) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="tableQuery.isPending.value">
                <td colspan="4" class="py-12 text-center lm-t-label text-muted">…</td>
              </tr>
              <tr v-else-if="!items.length">
                <td colspan="4" class="py-12 text-center">
                  <p class="m-0 lm-t-base font-semibold text-ink">{{ t('webui.stats.noMatchingFiles', {}) }}</p>
                  <button v-if="storageFilter !== 'never_used'" type="button" class="mt-2 lm-t-label text-accent hover:underline" @click="emit('changeFilter', 'never_used')">{{ t('webui.stats.neverUsedFilter', {}) }}</button>
                </td>
              </tr>
              <tr v-for="m in items" v-else :key="m.file_path || m.sha256" class="transition-colors hover:bg-hover/50">
                <td :class="ST_TD">
                  <div class="flex min-w-0 items-center gap-2.5">
                    <ModelThumb :src="m.preview_url" :nsfw-level="m.preview_nsfw_level" :kind="m.model_type" />
                    <div class="min-w-0 flex-1">
                      <button type="button" :class="ST_NAME_BTN" :title="m.file_path" @click="openModelInLibrary(router, route, m.file_path)">{{ m.name }}</button>
                      <p class="m-0 truncate lm-t-label text-muted">{{ [m.version_name, m.versions_count > 1 ? `${m.versions_count} ${t('webui.stats.versionsUnit', {})}` : ''].filter(Boolean).join(' · ') }}</p>
                    </div>
                  </div>
                </td>
                <td :class="ST_TD"><span class="block truncate" :title="m.base_model">{{ m.base_model }}</span></td>
                <td :class="ST_TD_RIGHT" class="lm-num-unit font-mono font-medium text-ink">{{ formatFileSize(m.size) }}</td>
                <td :class="ST_TD_RIGHT" class="text-muted">{{ formatModifiedDate(m.modified) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2.5">
          <div class="flex items-center gap-2 lm-t-label text-muted tabular-nums">
              <span class="font-mono text-ink-soft">{{ formatInt(total) }}</span>
              <span>{{ total === 1 ? t('webui.stats.fileOne', {}) : t('webui.stats.fileMany', {}) }}</span>
            <span aria-hidden="true">·</span>
            <span class="lm-num-unit font-mono text-ink-soft">{{ formatFileSize(page?.bytes || 0) }}</span>
          </div>
          <div class="flex items-center gap-2">
            <div v-if="total > PAGE_SIZE" class="flex items-center gap-1.5">
              <button type="button" :class="ST_ICON_BTN" :disabled="!canPrev" :aria-label="t('webui.stats.prevPage', {})" @click="offset = Math.max(0, offset - PAGE_SIZE)"><ChevronLeft :size="14" :stroke-width="1.8" /></button>
              <button type="button" :class="ST_ICON_BTN" :disabled="!canNext" :aria-label="t('webui.stats.nextPage', {})" @click="offset += PAGE_SIZE"><ChevronRight :size="14" :stroke-width="1.8" /></button>
            </div>
            <button type="button" :class="ST_BTN_PRIMARY" data-testid="review-in-library-cta" :disabled="total === 0 || reviewing" @click="reviewInLibrary">
              <RefreshCw v-if="reviewing" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
              {{ t('webui.stats.reviewInLibrary', {}) }}
              <ArrowRight :size="14" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>
        </div>
      </SectionCard>

      <div class="flex flex-col gap-3.5 xl:col-span-4">
        <SectionCard :title="t('webui.stats.byRootTitle', {})" data-testid="by-root-card">
          <template #actions>
            <span class="lm-t-label text-muted">{{ rootRows.length }} {{ t('webui.stats.rootsUnit', {}) }}</span>
          </template>
          <div v-if="rootRows.length" class="flex flex-1 flex-col gap-3.5">
            <div v-for="r in rootRows" :key="r.key">
              <div class="mb-1.5 flex items-baseline justify-between gap-2">
                <span class="truncate font-mono lm-t-label text-ink" :title="r.label">{{ r.label }}</span>
                <span class="lm-num-unit flex-none font-mono lm-t-label font-semibold text-ink tabular-nums">{{ formatFileSize(r.size) }}</span>
              </div>
              <div class="h-2 w-full overflow-hidden rounded-sm bg-surface-2">
                <div class="h-full rounded-sm bg-accent" :style="{ width: `${r.width}%` }" />
              </div>
              <div class="mt-1 flex items-center justify-between lm-t-label text-muted tabular-nums">
                <span>{{ formatInt(r.models) }} {{ t('webui.stats.modelsLower', {}) }}</span>
                <span class="font-mono">{{ r.pct }}%</span>
              </div>
            </div>
          </div>
          <p v-else class="m-0 py-4 text-center lm-t-label text-muted">{{ dashboardQuery.isPending.value ? '…' : t('webui.stats.noData', {}) }}</p>
        </SectionCard>

        <SectionCard :title="t('webui.stats.largestFoldersTitle', {})" :pad="false">
          <div class="pb-1">
            <div v-for="f in folderRows" :key="f.folder" class="flex items-center justify-between gap-3 border-b border-line/60 py-2 last:border-b-0 lm-t-label">
              <span class="flex min-w-0 items-center gap-2 text-ink-soft">
                <Folder :size="14" :stroke-width="1.8" class="flex-none text-muted" aria-hidden="true" />
                <span class="truncate" :title="f.folder">{{ f.label }}</span>
              </span>
              <span class="lm-num-unit flex-none font-mono font-medium text-ink tabular-nums">{{ formatFileSize(f.size) }}</span>
            </div>
            <p v-if="!folderRows.length" class="my-3 text-center lm-t-label text-muted">{{ dashboardQuery.isPending.value ? '…' : t('webui.stats.noData', {}) }}</p>
          </div>
        </SectionCard>
      </div>
    </div>

    <SectionCard :title="t('webui.stats.diskByBaseTitle', {})" data-testid="disk-by-base-card">
      <template #actions>
        <span class="lm-t-label text-muted">{{ t('webui.stats.diskShareLabel', {}) }}</span>
      </template>
      <template v-if="baseDisk.length">
        <div class="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
          <div v-for="b in baseDisk" :key="b.key" :style="{ width: `${b.width}%`, ...b.style }" />
        </div>
        <div class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <div v-for="b in baseDisk" :key="`leg-${b.key}`" class="min-w-0">
            <div class="flex items-center gap-1.5 lm-t-label text-ink-soft">
              <span class="size-2 flex-none rounded-[2px]" :style="b.style" aria-hidden="true" />
              <span class="truncate" :title="b.label">{{ b.label }}</span>
            </div>
            <p class="lm-num-unit mt-0.5 mb-0 font-mono lm-t-label text-muted tabular-nums">{{ b.size }} · {{ b.pctText }}</p>
          </div>
        </div>
      </template>
      <p v-else class="m-0 py-3 text-center lm-t-label text-muted">{{ dashboardQuery.isPending.value ? '…' : t('webui.stats.noData', {}) }}</p>
    </SectionCard>
  </div>
</template>
