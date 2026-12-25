<script setup lang="ts">
import { t } from '@/i18n'

withDefaults(defineProps<{ message: string }>(), { message: '' })
const emit = defineEmits<{ retry: [] }>()
</script>

<template>
  <div role="alert" class="rounded-[12px] border border-danger/30 bg-danger/10 px-4 py-3" data-testid="stats-section-error">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-[12.5px] font-medium text-danger">{{ t('statistics.placeholders.errorLoading', {}) }}</p>
      <button
        type="button"
        class="rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink hover:bg-hover"
        data-testid="stats-section-retry"
        @click="emit('retry')"
      >{{ t('common.actions.retry', {}) }}</button>
    </div>
    <p v-if="message" class="mt-1 break-words text-[11.5px] text-muted">{{ message }}</p>
  </div>
</template>
