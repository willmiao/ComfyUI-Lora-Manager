<script setup lang="ts">
import { computed } from 'vue'
import { shortLabel, type HorizontalBarItem } from '../chartMath'
import { formatCount } from '../utils'

const props = withDefaults(defineProps<{
  items: HorizontalBarItem[]
  emptyText?: string
}>(), {
  emptyText: '',
})

const maxValue = computed(() => props.items.reduce((m, item) => Math.max(m, item.value), 0))
const rowHeight = 34
const trackX = 196
const trackW = 430
</script>

<template>
  <div data-testid="svg-horizontal-bar-chart">
    <svg
      v-if="items.length"
      :viewBox="`0 0 720 ${Math.max(40, items.length * rowHeight)}`"
      class="h-auto w-full"
      role="img"
    >
      <g v-for="(item, idx) in items" :key="item.key" :transform="`translate(0 ${idx * rowHeight})`" data-testid="hbar-row">
        <text x="0" y="20" fill="var(--lm-ink)" font-size="12">
          {{ shortLabel(item.name, 24) }}
          <title>{{ item.name }}</title>
        </text>
        <rect :x="trackX" y="8" :width="trackW" height="16" rx="5" fill="var(--lm-surface-2)" />
        <rect
          :x="trackX"
          y="8"
          :width="Math.max(3, maxValue > 0 ? (item.value / maxValue) * trackW : 0)"
          height="16"
          rx="5"
          :fill="item.color"
          data-testid="hbar-rect"
        >
          <title>{{ item.name }}: {{ item.value }}</title>
        </rect>
        <text :x="trackX + trackW + 14" y="20" fill="var(--lm-ink-soft)" font-size="11.5" font-family="monospace">
          {{ formatCount(item.value) }}
        </text>
      </g>
    </svg>
    <p v-else class="py-8 text-center text-[12.5px] text-muted">{{ emptyText }}</p>
  </div>
</template>
