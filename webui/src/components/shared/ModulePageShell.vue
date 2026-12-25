<script setup lang="ts">
import { Search, X } from '@lucide/vue'
import { t } from '@/i18n'
import ModelCardSkeleton from '@/features/library/components/ModelCardSkeleton.vue'

withDefaults(defineProps<{
  title: string
  countText?: string
  searchValue?: string
  searchPlaceholder?: string
  loading?: boolean
  errorText?: string
  empty?: boolean
  emptyTitle?: string
  showSearch?: boolean
  testId?: string
}>(), {
  countText: '',
  searchValue: '',
  searchPlaceholder: '',
  loading: false,
  errorText: '',
  empty: false,
  emptyTitle: '',
  showSearch: true,
  testId: 'module-page',
})

const emit = defineEmits<{
  'update:searchValue': [value: string]
  retry: []
}>()

function onSearchInput(ev: Event): void {
  emit('update:searchValue', (ev.target as HTMLInputElement).value)
}
</script>

<template>
  <section class="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-ground" :data-testid="testId">
    <!-- Thin top accent progress bar while fetching over existing content -->
    <div v-if="loading && !empty" class="pointer-events-none absolute left-0 right-0 top-0 z-20 h-[2px] overflow-hidden bg-accent/15" :data-testid="`${testId}-progress`">
      <div class="h-full w-1/3 animate-pulse bg-accent" />
    </div>

    <header class="shrink-0 border-b border-line bg-surface px-6 pb-3 pt-4 max-md:px-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-baseline gap-2.5">
          <h2 class="text-[18px] font-semibold leading-tight tracking-[-0.015em] text-ink-strong">{{ title }}</h2>
          <span v-if="countText" class="text-[12.5px] font-medium text-subtle" :data-testid="`${testId}-count`">{{ countText }}</span>
        </div>
        <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2">
          <slot name="actions" />
        </div>
      </div>

      <div v-if="showSearch || $slots.filters" class="mt-3 flex flex-wrap items-center gap-2.5">
        <div v-if="showSearch" class="flex h-9 min-w-[200px] max-w-[460px] flex-1 items-center gap-2 rounded-[10px] border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-3 transition-colors focus-within:border-accent-border">
          <Search :size="14" class="shrink-0 text-subtle" aria-hidden="true" />
          <input
            :value="searchValue"
            type="search"
            autocomplete="off"
            :placeholder="searchPlaceholder || t('settings.search.placeholder', {})"
            class="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-subtle"
            :data-testid="`${testId}-search`"
            @input="onSearchInput"
          />
          <button v-if="searchValue" type="button" class="grid size-5 shrink-0 place-items-center rounded text-subtle hover:bg-hover hover:text-ink" :aria-label="t('settings.search.clear', {})" @click="emit('update:searchValue', '')">
            <X :size="12" />
          </button>
        </div>
        <div v-if="$slots.filters" class="flex flex-wrap items-center gap-2">
          <slot name="filters" />
        </div>
      </div>

      <div v-if="$slots.toolbar" class="mt-2.5">
        <slot name="toolbar" />
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto px-6 py-4 max-md:px-4" :data-testid="`${testId}-scroll`">
      <!-- Initial loading skeleton -->
      <div v-if="loading && empty" class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6" :data-testid="`${testId}-skeleton`">
        <ModelCardSkeleton v-for="i in 12" :key="i" />
      </div>

      <!-- Error state (when nothing to show yet) -->
      <div v-else-if="errorText && empty" class="flex flex-col items-center justify-center rounded-[14px] border border-line bg-surface px-6 py-14 text-center" :data-testid="`${testId}-error`">
        <p class="max-w-[520px] text-[13px] text-danger">{{ errorText }}</p>
        <button type="button" class="mt-4 h-9 rounded-lg border border-line-strong bg-surface px-4 text-[12.5px] font-medium text-ink hover:bg-hover" :data-testid="`${testId}-retry`" @click="emit('retry')">{{ t('common.actions.retry', {}) }}</button>
      </div>

      <!-- Empty state -->
      <div v-else-if="empty" class="flex flex-col items-center justify-center rounded-[14px] border border-dashed border-line-strong bg-surface/60 px-6 py-16 text-center" :data-testid="`${testId}-empty`">
        <p class="text-[14px] font-medium text-ink-soft">{{ emptyTitle || t('webui.library.noResultsTitle', {}) }}</p>
        <div v-if="$slots.emptyActions" class="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          <slot name="emptyActions" />
        </div>
      </div>

      <slot v-else />
    </div>
  </section>
</template>
