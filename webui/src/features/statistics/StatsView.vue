<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { useRoute, useRouter } from 'vue-router'
import { RefreshCw } from '@lucide/vue'
import type { ModelScope, StatsTab } from '@/api/stats'
import { i18nState, t } from '@/i18n'
import OverviewPanel from './OverviewPanel.vue'
import UsagePanel from './UsagePanel.vue'
import StoragePanel from './StoragePanel.vue'
import DownloadsPanel from './DownloadsPanel.vue'

const route = useRoute()
const router = useRouter()
const queryClient = useQueryClient()

// Reserve the page scrollbar gutter while Stats is mounted so switching tabs
// between shorter and taller views never shifts the centered container.
onMounted(() => {
  document.documentElement.classList.add('lm-stats-stable-gutter')
})
onBeforeUnmount(() => {
  document.documentElement.classList.remove('lm-stats-stable-gutter')
})

watch(
  [() => i18nState.locale, () => i18nState.messages],
  () => {
    document.title = `${t('webui.stats.title', {})} · LoRA Manager`
  },
  { immediate: true },
)

function firstString(v: unknown): string {
  if (typeof v === 'string') return v
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0]
  return ''
}

const tab = computed<StatsTab>(() => {
  const raw = firstString(route.query.tab)
  return raw === 'usage' || raw === 'storage' || raw === 'downloads' ? raw : 'overview'
})

const days = computed<number>(() => {
  const raw = Number(firstString(route.query.days))
  return raw === 7 || raw === 90 ? raw : 30
})

const scope = computed<ModelScope>(() => {
  const raw = firstString(route.query.type)
  return raw === 'lora' || raw === 'checkpoint' || raw === 'embedding' ? raw : 'all'
})

const storageFilter = computed<string>(() => {
  const raw = firstString(route.query.sf)
  return raw === 'superseded' || raw === 'largest' ? raw : 'never_used'
})

function buildQuery(patch: Record<string, string | undefined>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries(route.query)) {
    if (typeof v === 'string') next[k] = v
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === '') delete next[k]
    else next[k] = v
  }
  return next
}

async function selectTab(next: StatsTab): Promise<void> {
  if (next === tab.value) return
  const prevY = window.scrollY
  await router.push({ path: '/statistics', query: buildQuery({ tab: next === 'overview' ? undefined : next }) })
  await nextTick()
  if (Math.abs(window.scrollY - prevY) > 2) window.scrollTo({ top: prevY, left: window.scrollX, behavior: 'instant' })
}

function setDays(value: number): void {
  void router.replace({ path: '/statistics', query: buildQuery({ days: value === 30 ? undefined : String(value) }) })
}

function setScope(value: ModelScope): void {
  void router.replace({ path: '/statistics', query: buildQuery({ type: value === 'all' ? undefined : value }) })
}

function setStorageFilter(value: string): void {
  void router.replace({ path: '/statistics', query: buildQuery({ sf: value === 'never_used' ? undefined : value }) })
}

function onOverviewStorage(filter: 'never_used' | 'superseded'): void {
  void router.push({
    path: '/statistics',
    query: buildQuery({ tab: 'storage', sf: filter === 'never_used' ? undefined : filter }),
  })
}

const tabs = computed<Array<{ key: StatsTab; label: string }>>(() => [
  { key: 'overview', label: t('webui.stats.tabOverview', {}) },
  { key: 'usage', label: t('webui.stats.tabUsage', {}) },
  { key: 'storage', label: t('webui.stats.tabStorage', {}) },
  { key: 'downloads', label: t('webui.stats.tabDownloads', {}) },
])

const scopeOptions = computed<Array<{ value: ModelScope; label: string }>>(() => [
  { value: 'all', label: t('webui.stats.scopeTrackedModels', {}) },
  { value: 'lora', label: t('webui.stats.lorasLabel', {}) },
  { value: 'checkpoint', label: t('webui.stats.checkpointsLabel', {}) },
  { value: 'embedding', label: t('webui.stats.embeddingsLabel', {}) },
])

const refreshing = ref(false)
async function refreshAll(): Promise<void> {
  if (refreshing.value) return
  refreshing.value = true
  try {
    await queryClient.refetchQueries({ queryKey: ['stats'] })
  } finally {
    refreshing.value = false
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-[1800px] px-4 pt-4 pb-8 sm:px-5" data-testid="stats-view">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h1 class="m-0 lm-t-h1 font-semibold tracking-[-0.015em] text-ink-strong">{{ t('webui.stats.title', {}) }}</h1>
        <p class="mt-1 lm-t-label text-muted" data-testid="stats-scope-note">
          {{ t('webui.stats.scopeNote', {}) }}
        </p>
      </div>
      <div class="flex items-center gap-2">
        <label class="sr-only" for="stats-scope-select">{{ t('webui.stats.scopeAria', {}) }}</label>
        <select
          id="stats-scope-select"
          :value="scope"
          class="h-8 rounded-lg border border-line bg-surface px-2.5 lm-t-label text-ink focus:border-accent-border focus:outline-none"
          data-testid="stats-scope-select"
          @change="setScope(($event.target as HTMLSelectElement).value as ModelScope)"
        >
          <option v-for="opt in scopeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
        </select>
        <button
          type="button"
          class="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          :aria-label="t('webui.stats.refreshAria', {})"
          :title="t('webui.stats.refreshAria', {})"
          data-testid="stats-refresh-button"
          :disabled="refreshing"
          @click="refreshAll"
        >
          <RefreshCw :size="14" :stroke-width="1.8" :class="refreshing ? 'animate-spin' : ''" aria-hidden="true" />
        </button>
      </div>
    </div>

    <nav
      class="mt-3 flex items-center gap-5 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      role="tablist"
      :aria-label="t('webui.stats.tabsAria', {})"
    >
      <button
        v-for="item in tabs"
        :key="item.key"
        type="button"
        role="tab"
        :aria-selected="tab === item.key"
        class="relative flex h-11 flex-none items-center border-0 bg-transparent px-0 lm-t-base transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        :class="tab === item.key ? 'font-semibold text-ink' : 'font-medium text-muted hover:text-ink'"
        :data-testid="`stats-tab-${item.key}`"
        @click="selectTab(item.key)"
      >
        {{ item.label }}
        <span v-if="tab === item.key" class="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent" aria-hidden="true" />
      </button>
    </nav>

    <div class="mt-4 min-h-[60vh]" role="tabpanel">
      <OverviewPanel
        v-if="tab === 'overview'"
        :days="days"
        :scope="scope"
        @change-days="setDays"
        @open-storage="onOverviewStorage"
        @open-downloads="selectTab('downloads')"
      />
      <UsagePanel v-else-if="tab === 'usage'" :scope="scope" />
      <StoragePanel
        v-else-if="tab === 'storage'"
        :scope="scope"
        :storage-filter="storageFilter"
        @change-filter="setStorageFilter"
      />
      <DownloadsPanel v-else :days="days" :scope="scope" @change-days="setDays" />
    </div>
  </div>
</template>

<style>
html.lm-stats-stable-gutter {
  scrollbar-gutter: stable;
}
</style>
