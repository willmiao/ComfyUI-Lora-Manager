<script setup lang="ts">
import { computed } from 'vue'
import { runtime } from '@/runtime/adapter'

type BrandIconName = 'github' | 'discord' | 'youtube' | 'civitai' | 'patreon'

const props = withDefaults(
  defineProps<{
    name: BrandIconName
    size?: number
  }>(),
  { size: 14 },
)

const civitaiMaskStyle = computed(() => ({
  '--civitai-icon-mask': `url('${runtime.assetUrl('/loras_static/images/civitai-icon.svg')}')`,
  width: `${props.size}px`,
  height: `${props.size}px`,
  maskSize: 'contain',
}))
</script>

<template>
  <svg
    v-if="name !== 'civitai'"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    class="shrink-0"
    aria-hidden="true"
  >
    <template v-if="name === 'github'">
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </template>
    <template v-else-if="name === 'discord'">
      <path d="M18.9 5.6A16.3 16.3 0 0 0 15 4.5l-.5 1a14.6 14.6 0 0 0-5 0l-.5-1a16.3 16.3 0 0 0-3.9 1.1C2.7 9.6 2 13.5 2.3 17.3a16.6 16.6 0 0 0 5 2.5l1-1.7c-.6-.2-1.1-.5-1.6-.8l.4-.3a11.8 11.8 0 0 0 10 0l.4.3c-.5.3-1 .6-1.6.8l1 1.7a16.6 16.6 0 0 0 5-2.5c.4-4.4-.7-8.2-2.9-11.7Z" />
      <circle cx="9" cy="12.5" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12.5" r="1.2" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'youtube'">
      <rect x="2" y="5" width="20" height="14" rx="4" />
      <path d="m10 9 5 3-5 3Z" />
    </template>
    <template v-else>
      <rect x="3" y="4" width="4.5" height="16" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="4" />
    </template>
  </svg>
  <span
    v-else
    class="brand-icon-civitai inline-block shrink-0"
    :style="civitaiMaskStyle"
    aria-hidden="true"
  />
</template>

<style scoped>
.brand-icon-civitai {
  background-color: currentColor;
  -webkit-mask: var(--civitai-icon-mask) center / contain no-repeat;
  mask: var(--civitai-icon-mask) center / contain no-repeat;
}
</style>
