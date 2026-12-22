<script setup lang="ts">
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from '@lucide/vue'
import { useToastStore } from '@/stores/toasts'
import { useSelectionStore } from '@/stores/selection'

const toasts = useToastStore()
const selection = useSelectionStore()

const iconFor = {
  success: CheckCircle2,
  error: XCircle,
  warning: TriangleAlert,
  info: Info,
} as const

const toneFor = {
  success: 'text-success border-success/35',
  error: 'text-danger border-danger/35',
  warning: 'text-amber border-amber/35',
  info: 'text-accent border-accent-border',
} as const
</script>

<template>
  <Teleport to="body">
    <div
      class="pointer-events-none fixed left-1/2 z-[136] flex w-[min(400px,calc(100vw-32px))] -translate-x-1/2 flex-col items-center gap-2 transition-[bottom] duration-150"
      :class="selection.bulkMode ? 'bottom-[78px]' : 'bottom-5'"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
    >
      <TransitionGroup name="toast">
        <div
          v-for="toast in toasts.items"
          :key="toast.id"
          class="pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-surface px-3.5 py-3 lm-t-sm leading-snug text-ink shadow-[var(--lm-menu-shadow)]"
          :class="toneFor[toast.kind]"
          role="status"
        >
          <component :is="iconFor[toast.kind]" :size="15" :stroke-width="1.8" class="mt-px flex-none" aria-hidden="true" />
          <span class="min-w-0 flex-1 text-ink">{{ toast.message }}</span>
          <button
            v-if="toast.actionLabel && toast.onAction"
            type="button"
            class="h-7 flex-none rounded-lg border border-accent-border bg-accent-soft px-2.5 lm-t-xs font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink"
            :data-testid="`toast-action-${toast.id}`"
            @click="toasts.dismiss(toast.id); void toast.onAction?.()"
          >{{ toast.actionLabel }}</button>
          <button
            type="button"
            class="-mr-1 -mt-1 grid size-6 flex-none place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
            aria-label="Dismiss notification"
            @click="toasts.dismiss(toast.id)"
          >
            <X :size="13" :stroke-width="1.9" aria-hidden="true" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 160ms ease,
    transform 160ms ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
