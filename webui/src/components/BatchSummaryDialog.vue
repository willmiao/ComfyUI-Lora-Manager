<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, type Component } from 'vue'
import { X } from '@lucide/vue'
import { t } from '@/i18n'

export interface BatchSummaryStatItem {
  key: string
  label: string
  value: string | number
  danger?: boolean
  testid?: string
}

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    subtitle?: string
    icon?: Component
    tone?: 'neutral' | 'danger' | 'warning'
    stats?: BatchSummaryStatItem[]
    closeLabel?: string
    testIdPrefix?: string
    dialogTestid?: string
    overlayTestid?: string
    closeButtonTestid?: string
    showFooterClose?: boolean
  }>(),
  {
    subtitle: '',
    icon: undefined,
    tone: 'neutral',
    stats: () => [],
    closeLabel: '',
    testIdPrefix: 'batch-summary',
    dialogTestid: '',
    overlayTestid: '',
    closeButtonTestid: '',
    showFooterClose: true,
  },
)

const emit = defineEmits<{ close: [] }>()

const dialogRef = ref<HTMLElement | null>(null)
const closeBtnRef = ref<HTMLButtonElement | null>(null)

const effectiveCloseLabel = computed(() => props.closeLabel || t('common.actions.close', {}))
const effectiveDialogTestid = computed(() => props.dialogTestid || `${props.testIdPrefix}-modal`)

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const buttons = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') ?? [],
  ).filter((el) => !el.closest('[inert]'))
  if (!buttons.length) return
  event.preventDefault()
  const currentIndex = buttons.indexOf(document.activeElement as HTMLElement)
  const nextIndex =
    currentIndex < 0
      ? event.shiftKey
        ? buttons.length - 1
        : 0
      : (currentIndex + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length
  buttons[nextIndex]?.focus()
}

watch(
  () => props.open,
  (open) => {
    window.removeEventListener('keydown', onKeydown, true)
    if (open) {
      window.addEventListener('keydown', onKeydown, true)
      void nextTick(() => {
        if (props.open) {
          if (closeBtnRef.value) closeBtnRef.value.focus()
          else dialogRef.value?.querySelector<HTMLElement>('button:not([disabled]), a[href]')?.focus()
        }
      })
    }
  },
  { immediate: true, flush: 'post' },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[135] grid place-items-center bg-[var(--lm-overlay)] p-4"
      :data-testid="overlayTestid || `${testIdPrefix}-overlay`"
      @click.self="emit('close')"
    >
      <div
        ref="dialogRef"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        class="flex max-h-[86vh] w-[680px] max-w-full flex-col rounded-2xl border border-line-strong bg-surface p-5 text-ink shadow-[var(--lm-menu-shadow)]"
        :data-testid="effectiveDialogTestid"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex min-w-0 items-start gap-3">
            <span
              v-if="icon"
              class="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border"
              :class="
                tone === 'danger'
                  ? 'border-danger/35 bg-danger/10 text-danger'
                  : tone === 'warning'
                    ? 'border-amber/40 bg-amber/10 text-amber'
                    : 'border-line-strong bg-surface-2 text-subtle'
              "
              aria-hidden="true"
            >
              <component :is="icon" :size="16" :stroke-width="1.8" />
            </span>
            <div class="min-w-0">
              <h2 class="m-0 lm-t-h2 font-semibold tracking-[-0.01em] text-ink-strong">{{ title }}</h2>
              <p v-if="subtitle" class="mt-1 lm-t-label leading-relaxed text-muted" :data-testid="`${testIdPrefix}-subtitle`">{{ subtitle }}</p>
            </div>
          </div>
          <button
            type="button"
            class="grid size-8 shrink-0 place-items-center rounded-lg text-subtle transition-colors hover:bg-hover hover:text-ink"
            :data-testid="closeButtonTestid || `${testIdPrefix}-x`"
            :aria-label="t('common.actions.close', {})"
            @click="emit('close')"
          >
            <X :size="16" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>

        <div
          v-if="stats.length"
          class="mt-4 grid grid-cols-2 gap-2"
          :class="stats.length === 4 ? 'sm:grid-cols-4' : stats.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-5'"
        >
          <div v-for="stat in stats" :key="stat.key" class="rounded-xl border border-line bg-surface-2 px-3 py-2">
            <div class="lm-t-label font-medium text-subtle">{{ stat.label }}</div>
            <div
              class="mt-0.5 font-mono text-lg font-semibold tabular-nums"
              :class="stat.danger ? 'text-danger' : 'text-ink'"
              :data-testid="stat.testid"
            >
              {{ stat.value }}
            </div>
          </div>
        </div>

        <div class="mt-4 min-h-0 flex-1 overflow-y-auto">
          <slot />
        </div>

        <div class="mt-4 flex flex-wrap items-center justify-end gap-2">
          <slot name="actions" />
          <button
            v-if="showFooterClose"
            ref="closeBtnRef"
            type="button"
            class="h-9 rounded-lg bg-accent px-3.5 lm-t-label font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
            :data-testid="`${testIdPrefix}-close`"
            @click="emit('close')"
          >
            {{ effectiveCloseLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
