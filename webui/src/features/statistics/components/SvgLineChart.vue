<script setup lang="ts">
import { computed, ref } from 'vue'
import { computeLineChart, type ChartSeries } from '../chartMath'
import { formatCount } from '../utils'

const props = withDefaults(defineProps<{
  labels: string[]
  series: ChartSeries[]
  emptyText?: string
}>(), {
  emptyText: '',
})

const layout = computed(() => computeLineChart(props.labels, props.series, 760, 270))
const hasData = computed(() => props.labels.length > 0)
const hoverIndex = ref<number | null>(null)

const tooltipInfo = computed(() => {
  const idx = hoverIndex.value
  if (idx === null || idx < 0 || idx >= props.labels.length) return null
  const firstPt = layout.value.series[0]?.points[idx]
  const x = firstPt ? firstPt.x : 0
  const leftPct = Math.min(86, Math.max(8, (x / 760) * 100))
  return {
    label: props.labels[idx]!,
    leftPct,
    items: props.series.map((s) => ({
      key: s.key,
      name: s.name,
      color: s.color,
      value: s.values[idx] || 0,
    })),
  }
})

function onMove(event: MouseEvent): void {
  const svg = event.currentTarget as SVGSVGElement | null
  if (!svg || !props.labels.length) return
  const rect = svg.getBoundingClientRect()
  if (!rect.width) return
  const viewX = ((event.clientX - rect.left) / rect.width) * 760
  let best = 0
  let bestDist = Infinity
  const pts = layout.value.series[0]?.points || []
  for (const p of pts) {
    const d = Math.abs(p.x - viewX)
    if (d < bestDist) {
      bestDist = d
      best = p.index
    }
  }
  hoverIndex.value = best
}

function fmtTick(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}
</script>

<template>
  <div data-testid="svg-line-chart">
    <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <span v-for="s in series" :key="s.key" class="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
        <span class="h-[3px] w-3.5 rounded-full" :style="{ backgroundColor: s.color }" />
        {{ s.name }}
      </span>
    </div>

    <div v-if="hasData" class="relative">
      <svg
        viewBox="0 0 760 270"
        class="h-auto w-full overflow-visible"
        role="img"
        @mousemove="onMove"
        @mouseleave="hoverIndex = null"
      >
        <defs>
          <linearGradient
            v-for="(s, i) in layout.series"
            :id="`line-grad-${s.key}-${i}`"
            :key="`grad-${s.key}`"
            x1="0"
            y1="0"
            x2="0"
            y2="1"
          >
            <stop offset="0%" :stop-color="s.color" stop-opacity="0.22" />
            <stop offset="100%" :stop-color="s.color" stop-opacity="0.01" />
          </linearGradient>
        </defs>

        <line
          v-for="(t, idx) in layout.ticks"
          :key="`grid-${idx}`"
          x1="46"
          x2="740"
          :y1="t.y"
          :y2="t.y"
          stroke="var(--lm-line)"
          :stroke-dasharray="idx === 0 ? undefined : '3 4'"
        />
        <text
          v-for="(t, idx) in layout.ticks"
          :key="`yt-${idx}`"
          x="38"
          :y="t.y + 3.5"
          text-anchor="end"
          fill="var(--lm-muted)"
          font-size="10.5"
        >{{ fmtTick(t.value) }}</text>

        <g data-testid="line-series-group">
          <g v-for="(s, i) in layout.series" :key="s.key" :data-series="s.key">
            <path v-if="s.areaD" :d="s.areaD" :fill="`url(#line-grad-${s.key}-${i})`" stroke="none" />
            <path
              :d="s.pathD"
              fill="none"
              :stroke="s.color"
              stroke-width="2.4"
              stroke-linecap="round"
              stroke-linejoin="round"
              data-testid="line-path"
            />
            <circle
              v-if="hoverIndex !== null && s.points[hoverIndex]"
              :cx="s.points[hoverIndex]!.x"
              :cy="s.points[hoverIndex]!.y"
              r="4.5"
              :fill="s.color"
              stroke="var(--lm-surface)"
              stroke-width="2"
            />
          </g>
        </g>

        <text
          v-for="(lbl, idx) in layout.xLabels"
          :key="`xlbl-${idx}`"
          :x="lbl.x"
          y="260"
          text-anchor="middle"
          fill="var(--lm-muted)"
          font-size="10.5"
        >{{ lbl.label }}</text>

        <line
          v-if="hoverIndex !== null && layout.series[0]?.points[hoverIndex]"
          :x1="layout.series[0]!.points[hoverIndex]!.x"
          :x2="layout.series[0]!.points[hoverIndex]!.x"
          y1="16"
          :y2="layout.baselineY"
          stroke="var(--lm-line-strong)"
        />
      </svg>

      <div
        v-if="tooltipInfo"
        class="pointer-events-none absolute top-2 z-10 -translate-x-1/2 rounded-[10px] border border-line-strong bg-[var(--lm-menu-bg,var(--lm-surface))] px-3 py-2 shadow-lg"
        :style="{ left: `${tooltipInfo.leftPct}%` }"
        data-testid="line-tooltip"
      >
        <p class="mb-1 font-mono text-[11px] font-semibold text-ink">{{ tooltipInfo.label }}</p>
        <div v-for="it in tooltipInfo.items" :key="it.key" class="flex items-center justify-between gap-4 text-[11.5px] leading-5">
          <span class="flex items-center gap-1.5 text-muted">
            <span class="size-2 rounded-full" :style="{ backgroundColor: it.color }" />
            {{ it.name }}
          </span>
          <span class="font-mono font-semibold text-ink">{{ formatCount(it.value) }}</span>
        </div>
      </div>
    </div>

    <div v-else class="grid h-[200px] place-items-center text-[12.5px] text-muted">{{ emptyText }}</div>
  </div>
</template>
