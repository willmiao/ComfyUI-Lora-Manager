<script setup lang="ts">
import { computed, ref } from 'vue'
import { t } from '@/i18n'
import { computeScatterLayout, type ScatterInput } from '../chartMath'
import { formatCount } from '../utils'

const props = withDefaults(defineProps<{
  points: ScatterInput[]
  emptyText?: string
}>(), {
  emptyText: '',
})

const layout = computed(() => computeScatterLayout(props.points, 720, 280))
const activeId = ref<string | null>(null)

function dotTooltip(d: { name: string; sizeLabel: string; usageCount: number }): string {
  const params = { name: d.name, size: d.sizeLabel, count: d.usageCount }
  return t('statistics.tooltips.chartUsage', params)
}
</script>

<template>
  <div data-testid="svg-scatter-chart">
    <svg v-if="layout.dots.length" viewBox="0 0 720 280" class="h-auto w-full overflow-visible" role="img">
      <line
        v-for="(t, idx) in layout.yTicks"
        :key="`yg-${idx}`"
        x1="46"
        x2="700"
        :y1="t.y"
        :y2="t.y"
        stroke="var(--lm-line)"
        stroke-dasharray="3 4"
      />
      <text
        v-for="(t, idx) in layout.yTicks"
        :key="`yl-${idx}`"
        x="38"
        :y="t.y + 3.5"
        text-anchor="end"
        fill="var(--lm-muted)"
        font-size="10.5"
      >{{ formatCount(t.value) }}</text>

      <text
        v-for="(t, idx) in layout.xTicks"
        :key="`xl-${idx}`"
        :x="t.x"
        y="266"
        text-anchor="middle"
        fill="var(--lm-muted)"
        font-size="10.5"
      >{{ t.label }}</text>

      <g data-testid="scatter-dots">
        <circle
          v-for="d in layout.dots"
          :key="d.id"
          :cx="d.cx"
          :cy="d.cy"
          :r="activeId === d.id ? 8.5 : 6.5"
          :fill="d.color"
          fill-opacity="0.8"
          stroke="var(--lm-surface)"
          stroke-width="1.5"
          class="cursor-pointer transition-all"
          data-testid="scatter-dot"
          @mouseenter="activeId = d.id"
          @mouseleave="activeId = null"
        >
          <title>{{ dotTooltip(d) }}</title>
        </circle>
      </g>
    </svg>
    <div v-else class="grid h-[200px] place-items-center text-[12.5px] text-muted" data-testid="scatter-empty">{{ emptyText }}</div>
  </div>
</template>
