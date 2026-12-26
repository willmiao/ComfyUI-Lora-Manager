<script setup lang="ts">
import InfoTip from './InfoTip.vue'

export interface SummaryCell {
  key: string
  label: string
  value: string
  sub?: string
  info?: string
  subTone?: 'amber' | 'success' | 'muted'
}

withDefaults(defineProps<{ items: SummaryCell[]; cols?: 3 | 4 }>(), { cols: 4 })
</script>

<template>
  <section
    data-testid="stats-summary-band"
    class="grid gap-px overflow-hidden rounded-xl border border-line bg-line"
    :class="cols === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'"
  >
    <div v-for="item in items" :key="item.key" class="min-w-0 bg-surface px-4 py-3.5" :data-testid="`summary-${item.key}`">
      <div class="flex items-center gap-1 lm-t-xs text-muted">
        <span>{{ item.label }}</span>
        <InfoTip v-if="item.info" :text="item.info" />
      </div>
      <p class="mt-1 lm-t-stat font-semibold leading-tight text-ink tabular-nums">{{ item.value }}</p>
      <p
        v-if="item.sub"
        class="mt-1 truncate lm-t-meta"
        :class="item.subTone === 'amber' ? 'text-amber' : item.subTone === 'success' ? 'text-success' : 'text-muted'"
        :title="item.sub"
      >
        {{ item.sub }}
      </p>
    </div>
  </section>
</template>
