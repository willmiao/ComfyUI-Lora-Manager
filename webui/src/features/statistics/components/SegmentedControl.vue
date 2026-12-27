<script setup lang="ts">
export interface SegmentOption {
  value: string
  label: string
}

defineProps<{
  modelValue: string
  options: SegmentOption[]
  ariaLabel?: string
}>()

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

function choose(value: string): void {
  emit('update:modelValue', value)
}
</script>

<template>
  <div
    class="inline-flex flex-none items-center gap-0.5 rounded-lg border border-line bg-surface-2 p-0.5"
    role="group"
    :aria-label="ariaLabel"
  >
    <button
      v-for="opt in options"
      :key="opt.value"
      type="button"
      :data-value="opt.value"
      :aria-pressed="opt.value === modelValue"
      class="flex h-[25px] items-center whitespace-nowrap rounded-[6px] px-2.5 lm-t-label font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      :class="opt.value === modelValue ? 'bg-surface font-semibold text-ink shadow-sm' : 'text-muted hover:text-ink'"
      @click="choose(opt.value)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>
