<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { LoaderCircle, Trash2 } from '@lucide/vue'
import { t } from '@/i18n'

/**
 * Confirmation dialog for deleting a custom or archived historical example image.
 *
 * Teleported above the detail sheet. The overlay and dialog stop pointerdown
 * propagation so the surrounding Reka dialog does not treat presses as an
 * outside dismiss. Cancel takes initial focus; Tab cycles the two buttons;
 * Escape/backdrop cancel unless a delete request is in flight.
 */

const FALLBACK_BODY =
  "{name} will be removed from this model's gallery and deleted from the example images folder. This can't be undone."
const FALLBACK_BODY_GENERIC =
  "This example will be removed from this model's gallery and deleted from the example images folder. This can't be undone."

const props = withDefaults(
  defineProps<{
    open: boolean
    exampleName?: string
    archived?: boolean
    busy?: boolean
    error?: string | null
  }>(),
  {
    exampleName: '',
    archived: false,
    busy: false,
    error: null,
  },
)

const emit = defineEmits<{
  cancel: []
  confirm: []
}>()

const cancelButton = ref<HTMLButtonElement | null>(null)
const confirmButton = ref<HTMLButtonElement | null>(null)

let returnFocus: HTMLElement | null = null
let returnFocusVisible = false
let overlayDismissed = false

const displayName = computed(() => (props.exampleName || '').trim())

/** Translated sentence with the `{name}` placeholder left intact. */
const bodyTemplate = computed(() => t('webui.detail.deleteBody', {}))

/**
 * Split the body around `{name}` so the file name can be rendered in mono
 * while the rest stays plain. Falls back to a generic sentence without a name.
 */
const bodySegments = computed(() => {
  if (!displayName.value) return null
  const placeholder = '{name}'
  const index = bodyTemplate.value.indexOf(placeholder)
  if (index < 0) return null
  return {
    before: bodyTemplate.value.slice(0, index),
    name: displayName.value,
    after: bodyTemplate.value.slice(index + placeholder.length),
  }
})

const bodyText = computed(() => {
  if (bodySegments.value) return ''
  if (displayName.value) {
    return t('webui.detail.deleteBody', { name: displayName.value })
  }
  return t('webui.detail.deleteBodyGeneric', {})
})

function focusCancel(): void {
  void nextTick(() => {
    if (!props.open) return
    cancelButton.value?.focus()
  })
}

function restoreFocus(): void {
  const target = returnFocus
  const visible = returnFocusVisible
  returnFocus = null
  returnFocusVisible = false
  if (!target?.isConnected) return
  void nextTick(() => {
    if (!target.isConnected) return
    // If the parent already moved focus while closing, leave it there.
    const active = document.activeElement
    if (active && active !== document.body && active !== document.documentElement) return
    target.focus({ preventScroll: true, focusVisible: visible })
  })
}

watch(
  () => props.open,
  (open, wasOpen) => {
    overlayDismissed = false
    if (open) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      focusCancel()
    } else if (wasOpen) {
      restoreFocus()
    }
  },
  { immediate: true },
)

function onCancel(): void {
  if (props.busy) return
  emit('cancel')
}

function onConfirm(): void {
  if (props.busy) return
  emit('confirm')
}

function onOverlayPointerDown(event: Event): void {
  if (!props.open || event.target !== event.currentTarget) return
  // Keep the surrounding detail dialog open: Reka dismisses on any pointerdown
  // outside its content, and this overlay lives outside that content.
  event.preventDefault()
  event.stopPropagation()
  if (props.busy) return
  overlayDismissed = true
  emit('cancel')
}

function onOverlayClick(event: MouseEvent): void {
  if (!props.open || event.target !== event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  if (props.busy) return
  // Swallow the trailing click after a pointerdown dismissal.
  if (overlayDismissed) {
    overlayDismissed = false
    return
  }
  emit('cancel')
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    // Capture on window so the parent detail dialog does not also close.
    event.preventDefault()
    event.stopPropagation()
    if (!props.busy) emit('cancel')
    return
  }
  if (event.key !== 'Tab') return
  event.preventDefault()
  event.stopPropagation()
  if (props.busy) return
  const buttons = [cancelButton.value, confirmButton.value].filter(
    (button): button is HTMLButtonElement => Boolean(button),
  )
  if (!buttons.length) return
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.shiftKey ? -1 : 1
  const next = current < 0 ? 0 : (current + delta + buttons.length) % buttons.length
  buttons[next]?.focus()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  restoreFocus()
})
</script>

<template>
  <Teleport to="body">
    <template v-if="open">
      <div
        class="fixed inset-0 z-[94] bg-[rgba(4,6,9,0.68)] backdrop-blur-[3px]"
        aria-hidden="true"
        data-testid="example-delete-overlay"
        @pointerdown="onOverlayPointerDown"
        @click="onOverlayClick"
      />

      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="example-delete-title"
        aria-describedby="example-delete-body"
        :aria-busy="busy ? 'true' : undefined"
        class="fixed left-1/2 top-1/2 z-[95] max-h-[calc(100vh-24px)] w-[min(440px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-line-strong bg-surface p-4 shadow-[var(--lm-shadow)] sm:p-5"
        data-testid="example-delete-dialog"
        @pointerdown.stop
        @click.stop
      >
        <div class="flex items-center gap-3">
          <span
            class="grid size-10 shrink-0 place-items-center rounded-xl border border-danger/40 bg-danger/10 text-danger"
            aria-hidden="true"
          >
            <Trash2 :size="20" :stroke-width="1.8" />
          </span>
          <h2
            id="example-delete-title"
            class="lm-t-h2 font-semibold tracking-[-0.01em] text-ink-strong"
            data-testid="example-delete-title"
          >
            {{ props.archived ? t('webui.detail.deleteArchivedTitle', {}) : t('webui.detail.deleteTitle', {}) }}
          </h2>
        </div>
        <p
          id="example-delete-body"
          class="mt-4 break-words lm-t-base leading-[1.6] text-ink"
          data-testid="example-delete-body"
        >
          <template v-if="bodySegments"
            ><span>{{ bodySegments.before }}</span
            ><strong class="break-words font-mono lm-t-label font-semibold text-ink-soft">{{ bodySegments.name }}</strong
            ><span>{{ bodySegments.after }}</span></template
          >
          <template v-else>{{ bodyText }}</template>
        </p>

        <p
          v-if="error"
          role="alert"
          class="mt-3 break-words rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 lm-t-label leading-relaxed text-danger"
          data-testid="example-delete-error"
        >
          {{ error }}
        </p>

        <div class="mt-4 flex items-center justify-end gap-2">
          <button
            ref="cancelButton"
            type="button"
            class="inline-flex h-9 items-center justify-center rounded-lg border border-line-strong bg-transparent px-3.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy"
            data-testid="example-delete-cancel"
            @click="onCancel"
          >
            {{ t('common.actions.cancel', {}) }}
          </button>
          <button
            ref="confirmButton"
            type="button"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#b6535c] px-3.5 lm-t-label font-semibold text-white shadow-[0_2px_8px_rgba(182,83,92,0.28)] transition-colors hover:bg-[#9f414b] focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-55"
            :disabled="busy"
            :aria-busy="busy ? 'true' : undefined"
            data-testid="example-delete-confirm"
            @click="onConfirm"
          >
            <LoaderCircle
              v-if="busy"
              :size="14"
              :stroke-width="1.8"
              class="animate-spin"
              aria-hidden="true"
            />
            {{ t('webui.detail.deleteConfirm', {}) }}
          </button>
        </div>
      </div>
    </template>
  </Teleport>
</template>
