<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, LoaderCircle } from '@lucide/vue'
import { t } from '@/i18n'
import { useStartupGateStore } from '@/stores/startupGate'
import { formatCount, formatFileSize } from '@/lib/format'
import {
  currentStageLabel,
  etaLabel,
  libraryLabelKey,
  moduleInitTitleKey,
  scanStageIndex,
  stepperLabel,
} from '@/lib/startupStage'

const props = defineProps<{ pageType: string }>()
const gate = useStartupGateStore()

const retryBusy = ref(false)
const retryError = ref(false)

const entry = computed(() => gate.byPageType[props.pageType])
const isError = computed(() => gate.moduleGateMode(props.pageType) === 'error')
const progress = computed(() => {
  const p = entry.value?.progress
  return typeof p === 'number' && Number.isFinite(p) ? Math.min(100, Math.max(0, Math.round(p))) : undefined
})
const isIndeterminate = computed(() => progress.value === undefined || entry.value?.stage === 'loading_cache')
const activeStep = computed(() => {
  const idx = scanStageIndex(entry.value?.stage)
  return idx >= 0 ? idx : (progress.value ?? 0) > 0 ? 2 : 1
})
const etaText = computed(() => etaLabel(entry.value?.etaSeconds))

const rows = computed(() => {
  // Show user-enabled libraries only; backend also warms opt-in scanners even
  // when their feature toggles are off, which shouldn't clutter this list.
  const all = gate.visibleScannerEntries()
  return [...all].sort((a, b) => {
    if (a.pageType === props.pageType) return -1
    if (b.pageType === props.pageType) return 1
    return a.pageType.localeCompare(b.pageType)
  })
})

async function onRetry(): Promise<void> {
  retryBusy.value = true
  retryError.value = false
  try {
    const ok = await gate.resumeInitialScan([props.pageType])
    retryError.value = !ok
  } finally {
    retryBusy.value = false
  }
}

const featureCards = [
  {
    key: 'download',
    titleKey: 'initialization.tips.download.title',
    bodyKey: 'initialization.tips.download.description',
  },
  {
    key: 'recipes',
    titleKey: 'initialization.tips.recipes.title',
    bodyKey: 'initialization.tips.recipes.description',
  },
  {
    key: 'search',
    titleKey: 'initialization.tips.search.title',
    bodyKey: 'initialization.tips.search.description',
  },
] as const
</script>

<template>
  <div class="flex-1 overflow-y-auto bg-ground px-4 py-6 sm:px-8 sm:py-7" :data-testid="`startup-progress-${pageType}`">
    <div class="mx-auto w-full max-w-[880px]">
      <div class="flex flex-wrap items-baseline justify-between gap-3">
        <h1 class="lm-startup-title m-0 font-semibold tracking-[-0.025em] text-ink-strong">{{ t(moduleInitTitleKey(pageType), {}) }}</h1>
        <span v-if="!isError" class="lm-t-label font-medium text-muted">{{ etaText }}</span>
      </div>

      <!-- 4-stage stepper (hidden on narrow phones where the compact label below replaces it) -->
      <div class="mt-3.5 hidden flex-wrap items-center gap-x-2.5 gap-y-2 lm-t-label sm:flex" aria-hidden="true">
        <template v-for="idx in [0, 1, 2, 3]" :key="idx">
          <span
            class="flex items-center gap-1.5"
            :class="isError ? 'text-muted' : idx < activeStep ? 'text-ink-soft' : idx === activeStep ? 'font-semibold text-accent' : 'text-muted'"
          >
            <span
              class="grid size-[19px] place-items-center rounded-full lm-t-micro"
              :class="!isError && idx < activeStep ? 'bg-success/15 text-success' : !isError && idx === activeStep ? 'bg-accent text-accent-ink' : 'border border-line-bright text-muted'"
            >
              <Check v-if="!isError && idx < activeStep" :size="12" :stroke-width="2" />
              <template v-else>{{ idx + 1 }}</template>
            </span>
            {{ stepperLabel(idx) }}
          </span>
          <span v-if="idx < 3" class="h-px w-6 bg-line-strong" />
        </template>
      </div>

      <!-- Compact single-line stage label on mobile -->
      <div class="mt-3 flex items-center gap-2 text-xs font-medium text-accent sm:hidden">
        <span class="grid size-[18px] place-items-center rounded-full bg-accent lm-t-micro text-accent-ink">{{ activeStep + 1 }}</span>
        <span>{{ currentStageLabel(entry?.stage, entry?.total) }}</span>
      </div>

      <section class="mt-4 rounded-2xl border border-line-strong bg-sheet px-4 pt-5 pb-2 sm:px-6" :aria-busy="!isError">
        <template v-if="!isError">
          <div class="flex items-end justify-between gap-4">
            <span class="lm-t-display font-mono font-semibold leading-none tracking-[-0.03em] text-ink-strong">{{ progress === undefined ? '—' : `${progress}%` }}</span>
            <div class="flex flex-col items-end gap-1 text-right">
              <span v-if="entry?.processed !== undefined && entry?.total !== undefined" class="lm-num-unit font-mono text-xs text-ink-soft">{{ formatCount(entry.processed) }} / {{ formatCount(entry.total) }}</span>
              <span v-if="entry?.bytesDone !== undefined && entry?.bytesTotal" class="lm-num-unit font-mono lm-t-label text-muted">{{ formatFileSize(entry.bytesDone) }} / {{ formatFileSize(entry.bytesTotal) }}</span>
            </div>
          </div>
          <div class="mt-3.5 h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100">
            <div class="h-full rounded-full bg-accent transition-[width] duration-200" :class="isIndeterminate ? 'w-1/3 animate-pulse' : ''" :style="isIndeterminate ? undefined : { width: `${progress}%` }" />
          </div>
          <div class="sr-only">{{ currentStageLabel(entry?.stage, entry?.total) }}</div>
        </template>

        <!-- Failed initial scan for this module: inline reason + targeted retry -->
        <div v-else class="py-1" role="alert" data-testid="startup-module-error">
          <div class="flex items-center justify-between gap-3">
            <h2 class="m-0 text-sm font-semibold text-danger">{{ t('initialization.error.title', {}) }}</h2>
            <button
              type="button"
              class="h-8 flex-none rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink disabled:opacity-50"
              :disabled="retryBusy"
              data-testid="startup-module-retry"
              @click="onRetry"
            >{{ t('initialization.error.retry', {}) }}</button>
          </div>
          <p v-if="entry?.error" class="mt-2 break-words text-xs leading-relaxed text-danger">{{ entry.error }}</p>
          <p v-else-if="retryError" class="mt-2 text-xs text-danger">{{ t('firstRun.errors.startFailed', {}) }}</p>
        </div>

        <!-- Concurrent per-library rows -->
        <div class="mt-4 border-t border-line">
          <div
            v-for="row in rows"
            :key="row.pageType"
            class="flex min-h-[46px] items-center justify-between gap-3 border-b border-line py-2 last:border-b-0"
            :data-testid="`startup-scanner-row-${row.pageType}`"
          >
            <span class="truncate lm-t-base" :class="row.pageType === pageType ? 'font-semibold text-ink' : 'font-medium text-ink'">{{ t(libraryLabelKey(row.pageType), {}) }}</span>
            <span class="flex flex-none items-center gap-3">
              <span
                class="flex w-[104px] items-center gap-1.5 text-xs"
                :class="row.state === 'ready' ? 'text-success' : row.state === 'error' ? 'text-danger' : row.state === 'initializing' ? 'text-accent' : 'text-muted'"
              >
                <template v-if="row.state === 'ready'"><Check :size="14" :stroke-width="1.8" />{{ t('settings.metadataArchive.completed', {}) }}</template>
                <template v-else-if="row.state === 'error'"><span>{{ t('recipes.batchImport.failed', {}) }}</span></template>
                <template v-else-if="row.state === 'initializing'"><LoaderCircle :size="14" :stroke-width="1.8" class="animate-spin" />{{ t('webui.tasks.running', {}) }}</template>
                <template v-else><span class="size-[12px] rounded-full border border-line-bright" />{{ t('extension.status.checking', {}) }}</template>
              </span>
              <span class="hidden h-[5px] w-20 overflow-hidden rounded-full bg-surface-3 sm:block">
                <span
                  class="block h-full rounded-full bg-accent"
                  :style="{ width: `${row.state === 'ready' ? 100 : row.state === 'initializing' ? (row.progress ?? 0) : 0}%` }"
                />
              </span>
              <span class="w-16 text-right font-mono lm-t-label text-muted">
                {{ row.state === 'initializing' && row.progress !== undefined ? `${Math.round(row.progress)}%` : row.state === 'ready' ? '100%' : '—' }}
              </span>
            </span>
          </div>
        </div>
      </section>

      <!-- Non-carousel feature slices: static cards, pure capability copy, no UI指路 -->
      <div class="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
        <div
          v-for="(card, index) in featureCards"
          :key="card.key"
          class="flex items-center gap-3 rounded-xl border border-line bg-surface p-3.5"
          :data-testid="`startup-feature-${card.key}`"
        >
          <div class="flex h-[72px] w-[100px] flex-none flex-col justify-between rounded-lg border border-line-strong bg-ground p-2" aria-hidden="true">
            <div v-if="index === 0" class="flex h-full flex-col justify-between">
              <div class="h-3.5 rounded border border-line-strong bg-surface" />
              <div class="flex items-center justify-between rounded bg-accent-soft px-1.5 py-1">
                <span class="h-1.5 w-10 rounded-full bg-accent/50" />
                <span class="size-3 rounded-full bg-accent" />
              </div>
            </div>
            <template v-else-if="index === 1">
              <div class="flex-1 rounded bg-surface-3" />
              <div class="flex items-center gap-1">
                <span class="size-3 rounded bg-accent-soft ring-1 ring-accent-border" />
                <span class="h-1.5 w-11 rounded-full bg-surface-3" />
              </div>
            </template>
            <div v-else class="flex h-full flex-col justify-center gap-1.5">
              <div class="flex h-4 items-center gap-1 rounded border border-line-strong bg-surface px-1.5">
                <span class="size-1.5 rounded-full bg-accent" />
                <span class="h-1 w-12 rounded bg-line-bright" />
              </div>
              <div class="flex gap-1">
                <span class="h-3.5 w-10 rounded border border-accent-border bg-accent-soft" />
                <span class="h-3.5 w-8 rounded border border-line-strong" />
              </div>
            </div>
          </div>
          <div class="min-w-0">
            <div class="lm-t-base font-semibold text-ink">{{ t(card.titleKey, {}) }}</div>
            <p class="mt-1 mb-0 text-xs leading-relaxed text-muted">{{ t(card.bodyKey, {}) }}</p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lm-startup-title {
  font-size: var(--lm-fs-h1);
}

@media (max-width: 640px) {
  .lm-startup-title {
    font-size: var(--lm-fs-detail);
  }
}
</style>
