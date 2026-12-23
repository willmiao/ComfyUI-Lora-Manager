<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from '@lucide/vue'
import { useToastStore, type ToastItem } from '@/stores/toasts'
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

// Ticks the progress bar and (Ns) label locally; dismissal itself is owned by
// the store timer (and paused/resumed by hover or keyboard focus on a toast).
const now = ref(Date.now())
let tickTimer: ReturnType<typeof setInterval> | null = null

function remainingMs(toast: ToastItem): number {
  if (toast.duration <= 0) return 0
  return Math.max(0, toast.paused ? toast.remainingMs : toast.expiresAt - now.value)
}

function progressPercent(toast: ToastItem): number {
  if (toast.duration <= 0) return 0
  return Math.max(0, Math.min(100, (remainingMs(toast) / toast.duration) * 100))
}

function countdownSeconds(toast: ToastItem): number {
  return Math.max(0, Math.ceil(remainingMs(toast) / 1000))
}

onMounted(() => {
  tickTimer = setInterval(() => {
    now.value = Date.now()
  }, 100)
})

onBeforeUnmount(() => {
  if (tickTimer !== null) clearInterval(tickTimer)
  tickTimer = null
})
</script>

<template>
  <Teleport to="body">
    <div
      class="pointer-events-none fixed left-1/2 z-[136] flex w-[min(420px,calc(100vw-32px))] -translate-x-1/2 flex-col items-center gap-2 transition-[bottom] duration-150"
      :class="selection.bulkMode ? 'bottom-[78px]' : 'bottom-5'"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
    >
      <TransitionGroup name="toast">
        <div
          v-for="toast in toasts.items"
          :key="toast.id"
          class="pointer-events-auto relative flex items-center gap-2.5 overflow-hidden rounded-xl border bg-surface px-3.5 pt-2.5 pb-3 lm-t-xs leading-snug text-ink shadow-[var(--lm-menu-shadow)]"
          :class="toneFor[toast.kind]"
          role="status"
          @mouseenter="toasts.pause(toast.id)"
          @mouseleave="toasts.resume(toast.id)"
          @focusin="toasts.pause(toast.id)"
          @focusout="toasts.resume(toast.id)"
        >
          <component :is="iconFor[toast.kind]" :size="15" :stroke-width="1.8" class="flex-none" aria-hidden="true" />
          <span class="min-w-0 flex-1 lm-t-sm text-ink">{{ toast.message }}</span>
          <span class="flex flex-none items-center gap-1.5 self-center">
            <button
              v-if="toast.actionLabel && toast.onAction"
              type="button"
              class="h-7 rounded-lg border border-accent-border bg-accent-soft px-2.5 lm-t-xs font-semibold text-accent transition-colors hover:border-accent hover:bg-accent hover:text-accent-ink"
              :data-testid="`toast-action-${toast.id}`"
              @click="toasts.dismiss(toast.id); void toast.onAction?.()"
            >{{ toast.actionLabel }}</button>
            <span
              v-if="toast.actionLabel && toast.onAction && toast.duration > 0"
              class="font-mono lm-t-meta tabular-nums text-subtle"
              aria-hidden="true"
              :data-testid="`toast-countdown-${toast.id}`"
            >({{ countdownSeconds(toast) }}s)</span>
          </span>
          <button
            type="button"
            class="-mr-1 -mt-1 grid size-6 flex-none place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
            aria-label="Dismiss notification"
            @click="toasts.dismiss(toast.id)"
          >
            <X :size="13" :stroke-width="1.9" aria-hidden="true" />
          </button>
          <div
            v-if="toast.duration > 0"
            class="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-current opacity-45"
            aria-hidden="true"
            :data-testid="`toast-progress-${toast.id}`"
            :style="{ width: `${progressPercent(toast)}%` }"
          ></div>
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
