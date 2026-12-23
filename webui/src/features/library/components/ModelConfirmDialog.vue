<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EyeOff, LoaderCircle, Trash2 } from '@lucide/vue'
import { t } from '@/i18n'

const props = withDefaults(
  defineProps<{
    open: boolean
    kind: 'delete' | 'bulk-delete' | 'exclude'
    count?: number
    modelName?: string
    filePath?: string
    sizeBytes?: number | null
    previewUrl?: string
    busy?: boolean
    error?: string
  }>(),
  {
    count: 1,
    modelName: '',
    filePath: '',
    sizeBytes: null,
    previewUrl: '',
    busy: false,
    error: '',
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
let lastOverlayPointerDownAt = 0

const isExclude = computed(() => props.kind === 'exclude')
const isBulk = computed(() => props.kind === 'bulk-delete')

const titleText = computed(() => {
  if (props.kind === 'bulk-delete') {
    return t('webui.library.confirmBulkDeleteTitle', { count: props.count }, `Delete ${props.count} LoRAs?`)
  }
  if (props.kind === 'exclude') {
    return t('webui.library.confirmExcludeTitle', {}, 'Exclude this model from library?')
  }
  return t('webui.library.confirmDeleteTitle', {}, 'Delete this LoRA?')
})

const bodyText = computed(() => {
  if (props.kind === 'bulk-delete') {
    return t(
      'webui.library.confirmBulkDeleteBody',
      {},
      'Files are staged for deletion. You have 20 seconds to Undo after confirming.',
    )
  }
  if (props.kind === 'exclude') {
    return t(
      'webui.library.confirmExcludeBody',
      {},
      'The file stays on disk and can be restored anytime from Manage excluded models.',
    )
  }
  return t(
    'webui.library.confirmDeleteBodyWithSidecars',
    {},
    'Deletes the model file and its metadata/preview sidecars from your library (staged in trash). You have 20 seconds to Undo.',
  )
})

const acceptLabel = computed(() => {
  if (props.kind === 'bulk-delete') {
    return t('webui.library.confirmBulkDeleteAccept', { count: props.count }, `Delete ${props.count} models`)
  }
  if (props.kind === 'exclude') return t('webui.library.confirmExcludeAccept', {}, 'Exclude model')
  return t('modals.model.versions.actions.delete', {}, 'Delete')
})

const sizeLabel = computed(() => {
  if (props.sizeBytes === null || props.sizeBytes === undefined || !Number.isFinite(props.sizeBytes)) return ''
  return `${(props.sizeBytes / 1048576).toFixed(1)} MB`
})

function focusCancel(): void {
  void nextTick(() => {
    if (props.open) cancelButton.value?.focus()
  })
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open && !wasOpen) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      focusCancel()
    } else if (!open && wasOpen) {
      const target = returnFocus
      returnFocus = null
      void nextTick(() => {
        if (target?.isConnected && document.activeElement === document.body) {
          target.focus({ preventScroll: true })
        }
      })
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

function onOverlayPointerDown(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  lastOverlayPointerDownAt = Date.now()
  onCancel()
}

function onOverlayClick(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  if (Date.now() - lastOverlayPointerDownAt < 400) return
  onCancel()
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!props.busy) emit('cancel')
    return
  }
  if (event.key !== 'Tab') return
  event.preventDefault()
  event.stopPropagation()
  const buttons = [cancelButton.value, acceptButton.value].filter(
    (button): button is HTMLButtonElement => Boolean(button) && !button!.disabled,
  )
  if (!buttons.length) return
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.shiftKey ? -1 : 1
  const next =
    current < 0 ? 0 : (current + delta + buttons.length) % buttons.length
  buttons[next]?.focus()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[94] flex items-center justify-center bg-[rgba(4,6,9,0.68)] p-3 backdrop-blur-[3px]"
      data-testid="model-confirm-overlay"
      @pointerdown="onOverlayPointerDown"
      @click="onOverlayClick"
    >
      <div
        ref="dialogEl"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="model-confirm-title"
        aria-describedby="model-confirm-body"
        :aria-busy="busy ? 'true' : undefined"
        class="w-[min(440px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]"
        data-testid="model-confirm-dialog"
        @pointerdown.stop
        @click.stop
      >
        <div class="flex items-start gap-3">
          <span
            class="grid size-9 shrink-0 place-items-center rounded-lg border"
            :class="isExclude
              ? 'border-amber/40 bg-amber/10 text-amber'
              : 'border-danger/40 bg-danger/10 text-danger'"
            aria-hidden="true"
          >
            <EyeOff v-if="isExclude" :size="16" :stroke-width="1.7" />
            <Trash2 v-else :size="16" :stroke-width="1.7" />
          </span>
          <div class="min-w-0 flex-1">
            <h2 id="model-confirm-title" class="lm-t-sm font-semibold tracking-[-0.01em] text-ink-strong">
              {{ titleText }}
            </h2>

            <div class="mt-2 flex items-start gap-3">
              <img
                v-if="previewUrl"
                :src="previewUrl"
                alt=""
                class="size-14 shrink-0 rounded-lg border border-line object-cover"
              >
              <div class="min-w-0 flex-1">
                <p v-if="modelName" class="break-words lm-t-xs font-medium text-ink-soft">{{ modelName }}</p>
                <p v-if="filePath && kind === 'delete'" class="mt-0.5 break-all font-mono text-[11px] text-muted">
                  {{ filePath }}
                </p>
                <p v-if="sizeLabel && kind === 'delete'" class="mt-1 font-mono text-[11px] text-muted">
                  {{ t('webui.library.confirmSizeFreed', { size: sizeLabel }, `Frees ${sizeLabel}`) }}
                </p>
              </div>
            </div>

            <p
              v-if="isBulk"
              class="mt-2.5 lm-t-xs font-semibold text-ink-strong"
              data-testid="model-confirm-count"
            >
              {{ t('webui.library.confirmBulkCount', { count }, `${count} models will be deleted`) }}
            </p>

            <p id="model-confirm-body" class="mt-1.5 lm-t-xs leading-[1.6] text-muted">{{ bodyText }}</p>
          </div>
        </div>

        <p
          v-if="error"
          role="alert"
          class="mt-3 break-words rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 lm-t-meta leading-relaxed text-danger"
          data-testid="model-confirm-error"
        >
          {{ error }}
        </p>

        <div class="mt-4 flex items-center justify-end gap-2">
          <button
            ref="cancelButton"
            type="button"
            class="inline-flex h-8 items-center justify-center rounded-lg border border-line-strong bg-transparent px-3 lm-t-meta font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy"
            data-testid="model-confirm-cancel"
            @click="onCancel"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>
          <button
            ref="acceptButton"
            type="button"
            class="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 lm-t-meta font-semibold transition-colors disabled:pointer-events-none disabled:opacity-55"
            :class="isExclude
              ? 'border border-amber/40 bg-amber/10 text-amber hover:bg-amber/20'
              : 'bg-[#b6535c] text-white shadow-[0_2px_8px_rgba(182,83,92,0.28)] hover:bg-[#9f414b]'"
            :disabled="busy"
            :aria-busy="busy ? 'true' : undefined"
            data-testid="model-confirm-accept"
            @click="onConfirm"
          >
            <LoaderCircle v-if="busy" :size="13" :stroke-width="1.9" class="animate-spin" aria-hidden="true" />
            {{ busy ? t('webui.library.confirmWorking', {}, 'Working…') : acceptLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
