<script setup lang="ts">
import InfoTip from './InfoTip.vue'

withDefaults(
  defineProps<{ title: string; info?: string; pad?: boolean }>(),
  { info: '', pad: true },
)
</script>

<template>
  <section class="flex min-w-0 flex-col rounded-xl border border-line bg-surface">
    <header class="flex min-h-[52px] flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
      <div class="flex min-w-0 items-center gap-1">
        <h2 class="m-0 lm-t-base font-semibold text-ink">{{ title }}</h2>
        <InfoTip v-if="info" :text="info" />
      </div>
      <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2">
        <slot name="actions" />
      </div>
    </header>
    <div :class="pad ? 'flex min-h-0 flex-1 flex-col px-4 pb-3.5' : 'flex min-h-0 flex-1 flex-col px-4 pb-2.5'">
      <slot />
    </div>
  </section>
</template>
