<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, type Component } from 'vue'
import { LoaderCircle, Trash2 } from '@lucide/vue'
import { t } from '@/i18n'

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    body?: string
    note?: string
    error?: string
    confirmLabel?: string
    cancelLabel?: string
    busy?: boolean
    danger?: boolean
    role?: 'dialog' | 'alertdialog'
    icon?: Component
    showCancel?: boolean
    testIdPrefix?: string
  }>(),
  {
    body: '',
    note: '',
    error: '',
    confirmLabel: '',
    cancelLabel: '',
    busy: false,
    danger: false,
    role: 'dialog',
    icon: undefined,
    showCancel: true,
    testIdPrefix: 'app-confirm',
  },
)

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const dialogEl = ref<HTMLElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const acceptButton = ref<HTMLButtonElement | null>(null)

let returnFocus: HTMLElement | null = null
let returnFocusVisible = false

const titleId = computed(() => `${props.testIdPrefix}-title`)
const bodyId = computed(() => `${props.testIdPrefix}-body`)
const effectiveIcon = computed(() => props.icon || (props.danger ? Trash2 : undefined))
const cancelText = computed(() => props.cancelLabel || t('common.actions.cancel', {}))
const acceptText = computed(() => props.confirmLabel || t('common.actions.confirm', {}))

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open && !wasOpen) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      void nextTick(() => {
        if (!props.open) return
        const target = props.showCancel ? cancelButton.value : acceptButton.value
        target?.focus()
      })
    } else if (!open && wasOpen) {
      const target = returnFocus
      const visible = returnFocusVisible
      returnFocus = null
      void nextTick(() => {
        if (target?.isConnected && document.activeElement === document.body) {
          target.focus({ preventScroll: true, focusVisible: visible })
        }
      })
    }
  },
  { immediate: true, flush: 'post' },
)

function onCancel(): void {
  if (props.busy) return
  emit('cancel')
}

function onOverlayPointerDown(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
}

function onOverlayClick(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  onCancel()
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    onCancel()
    return
  }
  if (event.key !== 'Tab') return
  event.preventDefault()
  event.stopPropagation()
  const buttons = [cancelButton.value, acceptButton.value].filter(
    (button): button is HTMLButtonElement => button !== null && !button.disabled,
  )
  if (!buttons.length) return
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.shiftKey ? -1 : 1
  const next = current < 0 ? 0 : (current + delta + buttons.length) % buttons.length
  buttons[next]?.focus()
}

watch(
  () => props.open,
  (open) => {
    window.removeEventListener('keydown', onKeydown, true)
    if (open) window.addEventListener('keydown', onKeydown, true)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[130] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      :data-testid="`${testIdPrefix}-overlay`"
      @pointerdown="onOverlayPointerDown"
      @click="onOverlayClick"
    >
      <div
        ref="dialogEl"
        :role="role"
        aria-modal="true"
        :aria-labelledby="titleId"
        :aria-describedby="body ? bodyId : undefined"
        :aria-busy="busy ? 'true' : undefined"
        class="max-h-[calc(100vh-24px)] w-[min(480px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-line-strong bg-surface p-5 text-ink shadow-[var(--lm-shadow)] outline-none"
        :data-testid="`${testIdPrefix}-dialog`"
        @pointerdown.stop
        @click.stop
      >
        <div class="flex items-center gap-3">
          <span
            v-if="effectiveIcon"
            class="grid size-10 shrink-0 place-items-center rounded-xl border"
            :class="danger ? 'border-danger/40 bg-danger/10 text-danger' : 'border-accent/30 bg-accent-soft text-accent'"
            aria-hidden="true"
          >
            <component :is="effectiveIcon" :size="18" :stroke-width="1.7" />
          </span>
          <h2 :id="titleId" class="lm-t-h2 m-0 font-semibold tracking-[-0.01em] text-ink-strong">
            {{ title }}
          </h2>
        </div>

        <p v-if="body" :id="bodyId" class="lm-t-base mt-4 leading-[1.6] text-ink-soft" :data-testid="`${testIdPrefix}-body`">{{ body }}</p>
        <p v-if="note" class="mt-2 lm-t-xs leading-[1.55] text-muted">{{ note }}</p>

        <slot />

        <p
          v-if="error"
          role="alert"
          class="mt-3 break-words rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 lm-t-xs leading-relaxed text-danger"
          :data-testid="`${testIdPrefix}-error`"
        >
          {{ error }}
        </p>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            v-if="showCancel"
            ref="cancelButton"
            type="button"
            class="inline-flex h-[34px] items-center justify-center rounded-lg border border-line-strong bg-transparent px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy"
            :data-testid="`${testIdPrefix}-cancel`"
            @click="onCancel"
          >
            {{ cancelText }}
          </button>
          <button
            ref="acceptButton"
            type="button"
            class="inline-flex h-[34px] items-center justify-center gap-1.5 rounded-lg px-3.5 lm-t-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-55"
            :class="
              danger
                ? 'bg-danger-solid text-danger-solid-ink shadow-[0_2px_8px_rgba(169,71,82,0.28)] hover:bg-danger-solid/90'
                : 'bg-accent text-accent-ink hover:bg-accent-strong'
            "
            :disabled="busy"
            :aria-busy="busy ? 'true' : undefined"
            :data-testid="`${testIdPrefix}-accept`"
            @click="emit('confirm')"
          >
            <LoaderCircle v-if="busy" :size="14" :stroke-width="1.9" class="animate-spin" aria-hidden="true" />
            {{ busy ? t('webui.library.confirmWorking', {}) : acceptText }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
