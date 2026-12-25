<script setup lang="ts">
import { computed } from 'vue'
import { computeStackedBars, type ChartSeries } from '../chartMath'

const props = withDefaults(defineProps<{
  categories: string[]
  series: ChartSeries[]
  emptyText?: string
}>(), {
  emptyText: '',
})

const layout = computed(() => computeStackedBars(props.categories, props.series, 760, 270))
const hasData = computed(() => props.categories.length > 0 && layout.value.rects.length > 0)

function fmtTick(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}
</script>

<template>
  <div data-testid="svg-stacked-bar-chart">
    <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <span v-for="s in series" :key="s.key" class="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
        <span class="size-2.5 rounded-sm" :style="{ backgroundColor: s.color }" />
        {{ s.name }}
      </span>
    </div>

    <svg v-if="hasData" viewBox="0 0 760 270" class="h-auto w-full" role="img">
      <g>
        <line
          v-for="(t, idx) in layout.ticks"
          :key="`grid-${idx}`"
          x1="46"
          :x2="746"
          :y1="t.y"
          :y2="t.y"
          stroke="var(--lm-line)"
          stroke-dasharray="3 4"
        />
        <text
          v-for="(t, idx) in layout.ticks"
          :key="`ylabel-${idx}`"
          x="38"
          :y="t.y + 3.5"
          text-anchor="end"
          fill="var(--lm-muted)"
          font-size="10.5"
        >{{ fmtTick(t.value) }}</text>
      </g>

      <g data-testid="stacked-bar-rects">
        <rect
          v-for="(r, idx) in layout.rects"
          :key="idx"
          :x="r.x"
          :y="r.y"
          :width="r.width"
          :height="r.height"
          :fill="r.color"
          rx="2"
          class="transition-opacity hover:opacity-85"
          data-testid="stacked-bar-rect"
        >
          <title>{{ r.category }} — {{ r.seriesName }}: {{ r.value }}</title>
        </rect>
      </g>

      <g>
        <text
          v-for="(lbl, idx) in layout.xLabels"
          :key="`xlbl-${idx}`"
          :x="lbl.x"
          y="252"
          text-anchor="middle"
          fill="var(--lm-muted)"
          font-size="10.5"
        >
          {{ lbl.label }}
          <title>{{ lbl.full }}</title>
        </text>
      </g>
    </svg>
    <div v-else class="grid h-[200px] place-items-center text-[12.5px] text-muted">{{ emptyText }}</div>
  </div>
</template>
