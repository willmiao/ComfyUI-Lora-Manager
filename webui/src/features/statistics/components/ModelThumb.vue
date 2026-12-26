<script setup lang="ts">
import { computed, ref } from 'vue'
import { Layers, BadgeCheck, Code } from '@lucide/vue'
import { runtime } from '@/runtime/adapter'
import { useUiStore } from '@/stores/ui'
import { blurAmount, shouldBlurPreview } from '@/lib/nsfw'
import { isVideoPreviewUrl } from '@/lib/media'

const props = withDefaults(
  defineProps<{ src?: string; nsfwLevel?: number; kind?: string }>(),
  { src: '', nsfwLevel: 0, kind: 'lora' },
)

const ui = useUiStore()
const failed = ref(false)

const previewSrc = computed(() => (props.src ? runtime.mediaUrl(props.src) || '' : ''))
const showImage = computed(() => Boolean(previewSrc.value) && !failed.value && !isVideoPreviewUrl(previewSrc.value))
const blurStyle = computed(() => {
  if (!shouldBlurPreview(props.nsfwLevel, ui.settings)) return undefined
  return { filter: `blur(${blurAmount(ui.settings)}px)` }
})
const icon = computed(() => (props.kind === 'checkpoint' ? BadgeCheck : props.kind === 'embedding' ? Code : Layers))
</script>

<template>
  <div class="relative size-[30px] flex-none overflow-hidden rounded-lg border border-line bg-surface-2" aria-hidden="true">
    <img
      v-if="showImage"
      :src="previewSrc"
      :style="blurStyle"
      alt=""
      loading="lazy"
      class="size-full scale-105 object-cover"
      @error="failed = true"
    />
    <div v-else class="flex size-full items-center justify-center text-muted">
      <component :is="icon" :size="14" :stroke-width="1.8" />
    </div>
  </div>
</template>
