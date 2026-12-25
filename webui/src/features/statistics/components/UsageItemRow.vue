<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatCount } from '../utils'

const props = withDefaults(defineProps<{
  name: string
  usageCount: number
  baseModel?: string
  folder?: string
  previewUrl?: string
  color?: string
}>(), {
  baseModel: '',
  folder: '',
  previewUrl: '',
  color: '#7c9aff',
})

const imgError = ref(false)
watch(() => props.previewUrl, () => { imgError.value = false })

const initial = computed(() => (props.name || '?').trim().charAt(0).toUpperCase() || '?')
const metaText = computed(() => [props.baseModel, props.folder].filter(Boolean).join(' · '))
</script>

<template>
  <li class="flex items-center gap-3 rounded-[10px] px-2 py-2 transition-colors hover:bg-hover" data-testid="usage-model-row">
    <div class="relative size-10 shrink-0 overflow-hidden rounded-[8px] border border-line bg-surface-2">
      <img
        v-if="previewUrl && !imgError"
        :src="previewUrl"
        :alt="name"
        loading="lazy"
        class="size-full object-cover"
        @error="imgError = true"
      />
      <div
        v-else
        class="grid size-full place-items-center text-[14px] font-semibold"
        :style="{ backgroundColor: `${color}22`, color }"
      >{{ initial }}</div>
    </div>
    <div class="min-w-0 flex-1">
      <p class="truncate text-[12.5px] font-medium text-ink" :title="name">{{ name }}</p>
      <p class="truncate font-mono text-[11px] text-muted" :title="metaText">{{ metaText || '—' }}</p>
    </div>
    <span class="shrink-0 rounded-full bg-accent-soft px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-accent" data-testid="usage-count-badge">{{ formatCount(usageCount) }}</span>
  </li>
</template>
