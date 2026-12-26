<script setup lang="ts">
import { LoaderCircle, Trash2 } from '@lucide/vue'
import { t } from '@/i18n'

withDefaults(
  defineProps<{
    open: boolean
    title: string
    body: string
    note?: string
    confirmLabel?: string
    busy?: boolean
    error?: string
  }>(),
  { note: '', confirmLabel: '', busy: false, error: '' },
)

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[130] grid place-items-center p-4 backdrop-blur-[2px]"
      style="background: var(--lm-overlay)"
      data-testid="recipe-confirm-overlay"
      @pointerdown.self="!busy && emit('cancel')"
      @keydown.esc.stop.prevent="!busy && emit('cancel')"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        :aria-label="title"
        class="flex w-[min(440px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
        data-testid="recipe-confirm-dialog"
      >
        <div class="px-5 pb-2 pt-5">
          <h2 class="lm-t-h2 m-0 font-semibold text-ink-strong">{{ title }}</h2>
        </div>
        <div class="px-5 pb-4 text-[13px] leading-relaxed text-ink-soft">
          <p class="m-0">{{ body }}</p>
          <p v-if="note" class="mt-2 text-xs text-muted">{{ note }}</p>
          <p v-if="error" class="mt-2 text-xs text-danger" role="alert" data-testid="recipe-confirm-error">{{ error }}</p>
        </div>
        <div class="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <button
            type="button"
            class="inline-flex h-9 items-center justify-center rounded-lg border border-line px-3.5 lm-t-sm font-medium text-ink-soft transition hover:bg-hover hover:text-ink disabled:opacity-50"
            :disabled="busy"
            @click="emit('cancel')"
          >
            {{ t('common.actions.cancel', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-danger/40 bg-danger/15 px-3.5 lm-t-sm font-semibold text-danger transition hover:bg-danger/25 disabled:opacity-50"
            :disabled="busy"
            data-testid="recipe-confirm-accept"
            @click="emit('confirm')"
          >
            <LoaderCircle v-if="busy" :size="14" class="animate-spin" aria-hidden="true" />
            <Trash2 v-else :size="14" aria-hidden="true" />
            <span>{{ confirmLabel || t('common.actions.delete', {}) }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
