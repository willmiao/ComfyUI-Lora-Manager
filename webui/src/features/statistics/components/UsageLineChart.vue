<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '@/i18n'
import type { UsageTimelinePoint } from '@/api/stats'
import { areaPath, formatAxisDate, linePath, niceAxisMax, pickTickIndices, toPlotPoints } from '../statsFormat'

const props = defineProps<{ points: UsageTimelinePoint[] }>()

const W = 860
const H = 248
const X0 = 38
const X1 = 850
const Y_TOP = 20
const Y_BASE = 218

const hoverIndex = ref<number | null>(null)
const svgEl = ref<SVGSVGElement | null>(null)
const wrapEl = ref<HTMLDivElement | null>(null)
const cssWidth = ref(W)

let ro: ResizeObserver | null = null
onMounted(() => {
  if (wrapEl.value && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w && w > 0) cssWidth.value = w
    })
    ro.observe(wrapEl.value)
  }
})
onBeforeUnmount(() => {
  ro?.disconnect()
})

// Counter-scale SVG tick text so on-screen labels stay >= 11px even in narrow containers.
const tickFont = computed(() => Math.max(11, (11 * W) / cssWidth.value))
const vbHeight = computed(() => Y_BASE + Math.max(28, tickFont.value + 12))

const ticks = computed(() => {
  const raw = Math.max(
    0,
    ...props.points.map((p) => Math.max(p.current, p.previous)),
  )
  return niceAxisMax(raw, true)
})

const maxVal = computed(() => ticks.value[ticks.value.length - 1] || 1)

const currentCoords = computed(() =>
  toPlotPoints(props.points.map((p) => p.current), X0, X1, Y_BASE, Y_TOP, maxVal.value),
)
const previousCoords = computed(() =>
  toPlotPoints(props.points.map((p) => p.previous), X0, X1, Y_BASE, Y_TOP, maxVal.value),
)
const currentLine = computed(() => linePath(currentCoords.value))
const currentArea = computed(() => areaPath(currentCoords.value, Y_BASE))
const previousLine = computed(() => linePath(previousCoords.value))

const labelIndices = computed(() => pickTickIndices(props.points.length, cssWidth.value < 500 ? 4 : 7))

const activePoint = computed(() => {
  const i = hoverIndex.value
  if (i === null || !props.points[i]) return null
  return { index: i, point: props.points[i]!, cur: currentCoords.value[i]!, prev: previousCoords.value[i]! }
})

const tooltipLeftPercent = computed(() => {
  if (!activePoint.value) return 50
  const pct = (activePoint.value.cur.x / W) * 100
  return Math.min(86, Math.max(14, pct))
})

function onMove(event: MouseEvent): void {
  const el = svgEl.value
  if (!el || !props.points.length) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const vbX = ((event.clientX - rect.left) / rect.width) * W
  const ratio = (vbX - X0) / (X1 - X0)
  const idx = Math.round(ratio * (props.points.length - 1))
  hoverIndex.value = Math.max(0, Math.min(props.points.length - 1, idx))
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    event.preventDefault()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const cur = hoverIndex.value ?? (delta > 0 ? 0 : props.points.length - 1)
    hoverIndex.value = Math.max(0, Math.min(props.points.length - 1, cur + delta))
  } else if (event.key === 'Escape') {
    hoverIndex.value = null
  }
}
</script>

<template>
  <div
    class="relative w-full select-none"
    ref="wrapEl"
    tabindex="0"
    role="group"
    :aria-label="t('webui.stats.usageChartAria', {})"
    @keydown="onKeydown"
    @mouseleave="hoverIndex = null"
  >
    <div class="mb-1.5 flex items-center justify-end gap-4 lm-t-label text-muted">
      <span class="inline-flex items-center gap-1.5">
        <span class="h-0.5 w-4 rounded-full bg-accent" aria-hidden="true" />{{ t('webui.stats.thisPeriod', {}) }}
      </span>
      <span class="inline-flex items-center gap-1.5">
        <svg width="18" height="4" aria-hidden="true"><line x1="0" y1="2" x2="18" y2="2" stroke="currentColor" stroke-width="1.6" stroke-dasharray="4 3" /></svg>
        {{ t('webui.stats.previousPeriod', { days: points.length }) }}
      </span>
    </div>
    <svg
      ref="svgEl"
      :viewBox="`0 0 ${W} ${vbHeight}`"
      class="block h-auto w-full overflow-visible focus:outline-none"
      @mousemove="onMove"
    >
      <g v-for="tk in ticks.slice(1)" :key="tk">
        <line
          :x1="X0"
          :x2="X1"
          :y1="Y_BASE - ((Y_BASE - Y_TOP) * tk) / maxVal"
          :y2="Y_BASE - ((Y_BASE - Y_TOP) * tk) / maxVal"
          stroke="var(--lm-line)"
          stroke-width="1"
        />
        <text
          :x="X0 - 8"
          :y="Y_BASE - ((Y_BASE - Y_TOP) * tk) / maxVal + 4"
          text-anchor="end"
          fill="var(--lm-muted)"
          :font-size="tickFont"
          font-family="'JetBrains Mono', monospace"
        >{{ tk }}</text>
      </g>
      <line :x1="X0" :x2="X1" :y1="Y_BASE" :y2="Y_BASE" stroke="var(--lm-line-strong)" stroke-width="1" />
      <text :x="X0 - 8" :y="Y_BASE + tickFont * 0.36" text-anchor="end" fill="var(--lm-muted)" :font-size="tickFont" font-family="'JetBrains Mono', monospace">0</text>

      <path v-if="currentArea" :d="currentArea" fill="var(--lm-accent)" fill-opacity="0.12" />
      <path v-if="previousLine" :d="previousLine" fill="none" stroke="var(--lm-muted)" stroke-width="1.6" stroke-dasharray="5 4" />
      <path v-if="currentLine" :d="currentLine" fill="none" stroke="var(--lm-accent)" stroke-width="2.2" stroke-linejoin="round" />

      <g v-for="idx in labelIndices" :key="`lbl-${idx}`">
        <text
          v-if="points[idx]"
          :x="currentCoords[idx]?.x ?? X0"
          :y="vbHeight - 8"
          :text-anchor="idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'"
          fill="var(--lm-subtle)"
          :font-size="tickFont"
          font-family="Inter, system-ui, sans-serif"
        >{{ formatAxisDate(points[idx]!.date) }}</text>
      </g>

      <g v-if="activePoint">
        <line :x1="activePoint.cur.x" :x2="activePoint.cur.x" :y1="Y_TOP" :y2="Y_BASE" stroke="var(--lm-accent)" stroke-opacity="0.4" stroke-dasharray="3 3" />
        <circle :cx="activePoint.prev.x" :cy="activePoint.prev.y" r="3.5" fill="var(--lm-surface)" stroke="var(--lm-muted)" stroke-width="1.6" />
        <circle :cx="activePoint.cur.x" :cy="activePoint.cur.y" r="4.5" fill="var(--lm-accent)" stroke="var(--lm-surface)" stroke-width="2" />
      </g>
    </svg>

    <div
      v-if="activePoint"
      data-testid="usage-chart-tooltip"
      class="pointer-events-none absolute top-7 z-20 min-w-[168px] rounded-lg border border-line-strong bg-surface px-3 py-2 shadow-[var(--lm-menu-shadow)]"
      :style="{ left: `${tooltipLeftPercent}%`, transform: 'translateX(-50%)' }"
    >
      <p class="m-0 lm-t-label font-semibold text-ink">{{ formatAxisDate(activePoint.point.date) }}</p>
      <p class="mt-1 mb-0 flex items-center gap-1.5 lm-t-label text-ink-soft">
        <span class="size-1.5 rounded-full bg-accent" aria-hidden="true" />
        <span class="font-mono font-semibold tabular-nums">{{ activePoint.point.current }}</span>
        <span>{{ t('webui.stats.runsThisPeriod', {}) }}</span>
      </p>
      <p class="mt-0.5 mb-0 lm-t-label text-muted">
        {{ t('webui.stats.previousRuns', {}) }}: <span class="font-mono tabular-nums">{{ activePoint.point.previous }}</span>
      </p>
    </div>
  </div>
</template>
