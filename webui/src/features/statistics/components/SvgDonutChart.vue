<script setup lang="ts">
import { computed } from 'vue'
import { computeDonutArcs, type DonutSegmentInput } from '../chartMath'

const props = withDefaults(defineProps<{
  segments: DonutSegmentInput[]
  centerValue: string
  centerLabel?: string
  emptyText?: string
}>(), {
  centerLabel: '',
  emptyText: '',
})

const radius = 62
const chart = computed(() => computeDonutArcs(props.segments, radius))

function fmtPct(pct: number): string {
  return `${pct.toFixed(1)}%`
}
</script>

<template>
  <div class="flex flex-col items-center justify-center gap-6 sm:flex-row" data-testid="svg-donut-chart">
    <div class="relative size-[184px] shrink-0">
      <svg viewBox="0 0 180 180" class="size-full overflow-visible" role="img">
        <circle
          cx="90"
          cy="90"
          :r="radius"
          fill="none"
          stroke="var(--lm-surface-2)"
          stroke-width="22"
        />
        <g v-if="chart.arcs.length" transform="rotate(-90 90 90)">
          <circle
            v-for="arc in chart.arcs"
            :key="arc.key || arc.label"
            cx="90"
            cy="90"
            :r="radius"
            fill="none"
            :stroke="arc.color"
            stroke-width="22"
            :stroke-dasharray="arc.dasharray"
            :stroke-dashoffset="arc.dashoffset"
            class="transition-all duration-300"
            data-testid="donut-segment"
          >
            <title>{{ arc.label }}: {{ arc.displayValue || arc.value }} ({{ fmtPct(arc.pct) }})</title>
          </circle>
        </g>
      </svg>
      <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span class="font-mono text-[22px] font-semibold leading-tight text-ink-strong" data-testid="donut-center-value">{{ centerValue }}</span>
        <span v-if="centerLabel" class="mt-0.5 text-[11.5px] text-muted">{{ centerLabel }}</span>
      </div>
    </div>

    <ul v-if="chart.arcs.length" class="w-full min-w-0 max-w-[280px] flex-1 space-y-2.5">
      <li
        v-for="arc in chart.arcs"
        :key="arc.key || arc.label"
        class="flex items-center justify-between gap-3 rounded-[10px] px-2.5 py-1.5 hover:bg-hover"
        :title="`${arc.label}: ${arc.displayValue || arc.value}`"
        data-testid="donut-legend-item"
      >
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="size-2.5 shrink-0 rounded-full" :style="{ backgroundColor: arc.color }" />
          <span class="truncate text-[12.5px] text-ink-soft">{{ arc.label }}</span>
        </div>
        <div class="flex shrink-0 items-baseline gap-2 font-mono text-[12px]">
          <span class="text-muted">{{ arc.displayValue || arc.value }}</span>
          <span class="font-semibold text-ink">{{ fmtPct(arc.pct) }}</span>
        </div>
      </li>
    </ul>
    <p v-else class="text-center text-[12.5px] text-muted">{{ emptyText }}</p>
  </div>
</template>
