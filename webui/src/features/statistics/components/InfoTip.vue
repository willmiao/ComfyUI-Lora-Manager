<script setup lang="ts">
import { Info } from '@lucide/vue'

defineProps<{ text: string }>()
</script>

<template>
  <button
    type="button"
    class="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    :title="text"
    :aria-label="text"
  >
    <Info :size="13" :stroke-width="1.8" aria-hidden="true" />
  </button>
</template>
