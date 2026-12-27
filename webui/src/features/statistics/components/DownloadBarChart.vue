<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '@/i18n'
import type { DownloadDailyPoint } from '@/api/stats'
import { formatAxisDate, niceAxisMax, pickTickIndices } from '../statsFormat'

const props = defineProps<{ points: DownloadDailyPoint[]; mode: 'total' | 'type' }>()

const W = 880
const H = 232
const X0 = 38
const X1 = 870
const Y_TOP = 18
const Y_BASE = 198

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

const tickFont = computed(() => Math.max(11, (11 * W) / cssWidth.value))
const vbHeight = computed(() => Y_BASE + Math.max(28, tickFont.value + 12))

const ticks = computed(() => niceAxisMax(Math.max(0, ...props.points.map((p) => p.total)), true))
const maxVal = computed(() => ticks.value[ticks.value.length - 1] || 1)

const slotW = computed(() => (props.points.length ? (X1 - X0) / props.points.length : (X1 - X0)))
const barW = computed(() => Math.max(2, Math.min(14, slotW.value * 0.56)))

const labelIndices = computed(() => pickTickIndices(props.points.length, cssWidth.value < 500 ? 4 : 7))

const bars = computed(() =>
  props.points.map((p, i) => {
    const cx = X0 + slotW.value * (i + 0.5)
    const h = (v: number) => Math.max(v > 0 ? 3 : 0, ((Y_BASE - Y_TOP) * v) / maxVal.value)
    const hL = h(p.lora)
    const hC = h(p.checkpoint)
    const hE = h(p.embedding)
    const totalH = Math.max(hL + hC + hE, h(p.total))
    return {
      index: i,
      x: cx - barW.value / 2,
      cx,
      hL: p.lora > 0 ? hL : 0,
      hC: p.checkpoint > 0 ? hC : 0,
      hE: p.embedding > 0 ? hE : 0,
      hTotal: p.total > 0 ? Math.max(3, totalH) : 0,
    }
  }),
)

const active = computed(() => {
  const i = hoverIndex.value
  if (i === null || !props.points[i] || !bars.value[i]) return null
  return { point: props.points[i]!, bar: bars.value[i]! }
})

const tooltipLeft = computed(() => {
  if (!active.value) return 50
  return Math.min(88, Math.max(12, (active.value.bar.cx / W) * 100))
})

function onMove(event: MouseEvent): void {
  const el = svgEl.value
  if (!el || !props.points.length) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const vbX = ((event.clientX - rect.left) / rect.width) * W
  const idx = Math.floor((vbX - X0) / slotW.value)
  if (idx >= 0 && idx < props.points.length) hoverIndex.value = idx
  else hoverIndex.value = null
}
</script>

<template>
  <div ref="wrapEl" class="relative w-full select-none" @mouseleave="hoverIndex = null">
    <div v-if="mode === 'type'" class="mb-1.5 flex flex-wrap items-center justify-end gap-3 lm-t-label text-muted">
      <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-[2px] bg-accent" aria-hidden="true" />{{ t('webui.stats.lorasLabel', {}) }}</span>
      <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-[2px]" style="background: var(--lm-ink); opacity: 0.35;" aria-hidden="true" />{{ t('webui.stats.checkpointsLabel', {}) }}</span>
      <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-[2px] bg-amber" aria-hidden="true" />{{ t('webui.stats.embeddingsLabel', {}) }}</span>
    </div>
    <svg
      ref="svgEl"
      :viewBox="`0 0 ${W} ${vbHeight}`"
      class="block h-auto w-full overflow-visible focus:outline-none"
      @mousemove="onMove"
    >
      <g v-for="tk in ticks.slice(1)" :key="tk">
        <line :x1="X0" :x2="X1" :y1="Y_BASE - ((Y_BASE - Y_TOP) * tk) / maxVal" :y2="Y_BASE - ((Y_BASE - Y_TOP) * tk) / maxVal" stroke="var(--lm-line)" stroke-width="1" />
        <text :x="X0 - 8" :y="Y_BASE - ((Y_BASE - Y_TOP) * tk) / maxVal + tickFont * 0.36" text-anchor="end" fill="var(--lm-muted)" :font-size="tickFont" font-family="'JetBrains Mono', monospace">{{ tk }}</text>
      </g>
      <line :x1="X0" :x2="X1" :y1="Y_BASE" :y2="Y_BASE" stroke="var(--lm-line-strong)" stroke-width="1" />
      <text :x="X0 - 8" :y="Y_BASE + tickFont * 0.36" text-anchor="end" fill="var(--lm-muted)" :font-size="tickFont" font-family="'JetBrains Mono', monospace">0</text>

      <template v-for="b in bars" :key="`bar-${b.index}`">
        <rect
          v-if="active && active.bar.index === b.index"
          :x="b.cx - slotW / 2"
          :y="Y_TOP"
          :width="slotW"
          :height="Y_BASE - Y_TOP"
          fill="var(--lm-accent)"
          fill-opacity="0.07"
        />
        <g v-if="mode === 'total'">
          <rect
            v-if="b.hTotal > 0"
            :x="b.x"
            :y="Y_BASE - b.hTotal"
            :width="barW"
            :height="b.hTotal"
            rx="2.5"
            fill="var(--lm-accent)"
            :fill-opacity="active && active.bar.index !== b.index ? 0.55 : 1"
          />
        </g>
        <g v-else>
          <rect v-if="b.hL > 0" :x="b.x" :y="Y_BASE - b.hL" :width="barW" :height="b.hL" rx="2" fill="var(--lm-accent)" />
          <rect v-if="b.hC > 0" :x="b.x" :y="Y_BASE - b.hL - b.hC" :width="barW" :height="b.hC" rx="1.5" style="fill: var(--lm-ink); fill-opacity: 0.34;" />
          <rect v-if="b.hE > 0" :x="b.x" :y="Y_BASE - b.hL - b.hC - b.hE" :width="barW" :height="b.hE" rx="1.5" fill="var(--lm-amber)" />
        </g>
      </template>

      <g v-for="idx in labelIndices" :key="`xl-${idx}`">
        <text
          v-if="points[idx]"
          :x="X0 + slotW * (idx + 0.5)"
          :y="vbHeight - 8"
          :text-anchor="idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'"
          fill="var(--lm-subtle)"
          :font-size="tickFont"
          font-family="Inter, system-ui, sans-serif"
        >{{ formatAxisDate(points[idx]!.date) }}</text>
      </g>
    </svg>

    <div
      v-if="active"
      data-testid="download-chart-tooltip"
      class="pointer-events-none absolute z-20 rounded-lg border border-line-strong bg-surface px-3 py-2 shadow-[var(--lm-menu-shadow)]"
      :style="{ left: `${tooltipLeft}%`, top: '28px', transform: 'translateX(-50%)' }"
    >
      <p class="m-0 lm-t-label font-semibold text-ink">{{ formatAxisDate(active.point.date) }}</p>
      <p class="mt-1 mb-0 lm-t-label text-ink-soft">
        <span class="font-mono font-semibold tabular-nums">{{ active.point.total }}</span>
        {{ active.point.total === 1 ? t('webui.stats.fileOne', {}) : t('webui.stats.fileMany', {}) }}
      </p>
      <p class="mt-0.5 mb-0 lm-t-label text-muted tabular-nums">
        {{ t('webui.stats.loraShort', {}) }} {{ active.point.lora }} · {{ t('webui.stats.checkpointShort', {}) }} {{ active.point.checkpoint }} · {{ t('webui.stats.embeddingShort', {}) }} {{ active.point.embedding }}
      </p>
    </div>
  </div>
</template>
