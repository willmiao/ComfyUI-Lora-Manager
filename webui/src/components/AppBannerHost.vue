<script setup lang="ts">
import { computed } from 'vue'
import {
  TriangleAlert,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  X,
} from '@lucide/vue'
import { t } from '@/i18n'
import { useBannersStore, type BannerViewAction } from '@/stores/banners'
import type { BannerIconKind } from '@/lib/bannerRules'

const store = useBannersStore()

const ICONS = {
  alert: TriangleAlert,
  refresh: RefreshCw,
  sparkles: Sparkles,
} as const

const current = computed(() => store.currentBanner)

const iconComponent = computed(() => {
  const kind: BannerIconKind = current.value?.icon || 'sparkles'
  return ICONS[kind] || Sparkles
})

const rootToneClass = computed(() => {
  switch (current.value?.tone) {
    case 'critical':
      return 'border-danger/30 bg-danger/10'
    case 'warning':
      return 'border-amber/30 bg-amber/10'
    default:
      return 'border-accent-border bg-accent-soft'
  }
})

const iconToneClass = computed(() => {
  switch (current.value?.tone) {
    case 'critical':
      return 'text-danger'
    case 'warning':
      return 'text-amber'
    default:
      return 'text-accent'
  }
})

function actionClasses(action: BannerViewAction): string {
  const base =
    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 lm-t-label font-medium transition-colors disabled:cursor-default disabled:opacity-60'
  if (action.style === 'primary') {
    return `${base} bg-accent text-accent-ink font-semibold hover:opacity-90`
  }
  if (action.style === 'secondary') {
    return `${base} border border-line-strong bg-surface text-ink hover:bg-hover`
  }
  return `${base} text-accent hover:underline`
}

const positionParams = computed(() => ({
  current: store.displayPosition,
  total: store.activeBanners.length,
}))

const positionLabel = computed(() => t('banners.pager.position', positionParams.value))
</script>

<template>
  <div
    v-if="current"
    class="shrink-0 border-b px-4 py-2 lm-t-label text-ink"
    :class="rootToneClass"
    :role="current.tone === 'critical' ? 'alert' : 'status'"
    :aria-live="current.tone === 'critical' ? undefined : 'polite'"
    data-testid="app-banner-host"
    :data-banner-id="current.id"
  >
    <div class="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1.5">
      <component
        :is="iconComponent"
        :size="16"
        :stroke-width="1.8"
        class="shrink-0"
        :class="iconToneClass"
        aria-hidden="true"
      />
      <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <span class="font-semibold text-ink-strong" data-testid="app-banner-title">{{ current.title }}</span>
        <span v-if="current.description" class="leading-snug text-muted" data-testid="app-banner-desc">
          {{ current.description }}
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <button
          v-for="action in current.actions"
          :key="action.id"
          type="button"
          :class="actionClasses(action)"
          :disabled="store.busyBannerId === current.id"
          :aria-busy="store.busyBannerId === current.id ? 'true' : undefined"
          :data-testid="`app-banner-action-${action.kind}`"
          @click="action.run()"
        >
          <LoaderCircle
            v-if="store.busyBannerId === current.id"
            :size="12"
            :stroke-width="2"
            class="animate-spin"
            aria-hidden="true"
          />
          <span>{{ action.label }}</span>
        </button>
      </div>

      <div v-if="store.activeBanners.length > 1" class="flex items-center gap-0.5 text-muted">
        <button
          type="button"
          class="grid size-6 place-items-center rounded-full hover:bg-hover hover:text-ink"
          :aria-label="t('banners.pager.previous', {})"
          :title="t('banners.pager.previous', {})"
          data-testid="app-banner-pager-prev"
          @click="store.showAdjacent(-1)"
        >
          <ChevronLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <span class="min-w-[2.8em] text-center font-mono lm-t-label tabular-nums" :aria-label="positionLabel">
          {{ store.displayPosition }} / {{ store.activeBanners.length }}
        </span>
        <button
          type="button"
          class="grid size-6 place-items-center rounded-full hover:bg-hover hover:text-ink"
          :aria-label="t('banners.pager.next', {})"
          :title="t('banners.pager.next', {})"
          data-testid="app-banner-pager-next"
          @click="store.showAdjacent(1)"
        >
          <ChevronRight :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>

      <button
        v-if="current.dismissible"
        type="button"
        class="grid size-6 shrink-0 place-items-center rounded-full text-muted hover:bg-hover hover:text-ink"
        :aria-label="t('banners.cacheHealth.dismiss', {})"
        :title="t('banners.cacheHealth.dismiss', {})"
        data-testid="app-banner-dismiss"
        @click="store.dismissCurrent()"
      >
        <X :size="14" :stroke-width="1.8" aria-hidden="true" />
      </button>
    </div>

    <p
      v-if="store.errorByBanner[current.id]"
      class="mx-auto mt-1 max-w-[1600px] lm-t-label text-danger"
      role="alert"
      data-testid="app-banner-error"
    >
      {{ store.errorByBanner[current.id] }}
    </p>
  </div>
</template>
