<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EyeOff, LoaderCircle, RotateCcw, Trash2 } from '@lucide/vue'
import { t } from '@/i18n'

const props = withDefaults(
  defineProps<{
    open: boolean
    kind: 'delete' | 'bulk-delete' | 'exclude' | 'restore-workflow'
    count?: number
    modelName?: string
    filePath?: string
    sizeBytes?: number | null
    previewUrl?: string
    busy?: boolean
    error?: string
    titleOverride?: string
    messageOverride?: string
    warningOverride?: string
    acceptLabelOverride?: string
  }>(),
  {
    count: 1,
    modelName: '',
    filePath: '',
    sizeBytes: null,
    previewUrl: '',
    busy: false,
    error: '',
    titleOverride: '',
    messageOverride: '',
    warningOverride: '',
    acceptLabelOverride: '',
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
let lastOverlayPointerDownAt = 0

const isExclude = computed(() => props.kind === 'exclude')
const isBulk = computed(() => props.kind === 'bulk-delete')
const isRestore = computed(() => props.kind === 'restore-workflow')

const titleText = computed(() => {
  if (props.titleOverride) return props.titleOverride
  if (isRestore.value) return t('workflows.restoreDownloaded.title', {})
  if (props.kind === 'bulk-delete') {
    return t('webui.library.confirmBulkDeleteTitle', {})
  }
  if (props.kind === 'exclude') {
    return t('webui.library.confirmExcludeTitle', {})
  }
  return t('webui.library.confirmDeleteTitle', {})
})

const bodyText = computed(() => {
  if (props.messageOverride) return props.messageOverride
  if (isRestore.value) return t('workflows.restoreDownloaded.message', {})
  if (props.kind === 'bulk-delete') {
    return t(
      'modals.bulkDelete.message',
      {},
      'Are you sure you want to delete all selected models and their associated files?',
    )
  }
  if (props.kind === 'exclude') {
    return t(
      'modals.excludeModel.message',
      {},
      "Are you sure you want to exclude this model? Excluded models won't appear in searches or model lists.",
    )
  }
  return t('modals.deleteModel.message', {}, 'Are you sure you want to delete this model and all associated files?')
})

const warningText = computed(() => {
  if (props.warningOverride) return props.warningOverride
  if (isRestore.value) return t('workflows.restoreDownloaded.message', {})
  if (isExclude.value) {
    return t(
      'webui.confirm.excludeNonDestructiveHint',
      {},
      'Files stay on disk. You can restore them anytime from Excluded models.',
    )
  }
  return t('modals.deleteModel.recoverableWarning', {}, 'This will permanently delete the file after 20 seconds unless you undo.')
})

const acceptLabel = computed(() => {
  if (props.acceptLabelOverride) return props.acceptLabelOverride
  if (isRestore.value) return t('workflows.restoreDownloaded.confirmButton', {})
  if (props.kind === 'bulk-delete') {
    return props.count === 1 ? t('common.actions.delete', {}) : t('webui.library.bulkDeleteConfirmCta', { count: props.count })
  }
  if (props.kind === 'exclude') return t('modals.exclude.confirm', {}, 'Exclude')
  return t('common.actions.delete', {}, 'Delete')
})

const sizeLabel = computed(() => {
  if (props.sizeBytes === null || props.sizeBytes === undefined || !Number.isFinite(props.sizeBytes)) return ''
  return `${(props.sizeBytes / 1048576).toFixed(1)} MB`
})

const sizeFreedText = computed(() =>
  sizeLabel.value ? t('modals.deleteModel.freesSpace', { size: sizeLabel.value }, `Frees ${sizeLabel.value}`) : '',
)

// Directory segments let us offer soft wrap points after each "/" so a long
// path wraps at folder boundaries instead of splitting filenames mid-word.
const pathSegments = computed(() => (props.filePath ? props.filePath.split('/') : []))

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
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      focusCancel()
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
      class="fixed inset-0 z-[94] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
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
        class="w-[min(480px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]"
        data-testid="model-confirm-dialog"
        @pointerdown.stop
        @click.stop
      >
        <div class="flex items-center gap-3">
          <span
            class="grid size-10 shrink-0 place-items-center rounded-xl border"
            :class="isExclude
              ? 'border-amber/40 bg-amber/10 text-amber'
              : 'border-danger/40 bg-danger/10 text-danger'"
            aria-hidden="true"
          >
            <EyeOff v-if="isExclude" :size="18" :stroke-width="1.7" />
            <RotateCcw v-else-if="isRestore" :size="18" :stroke-width="1.7" />
            <Trash2 v-else :size="18" :stroke-width="1.7" />
          </span>
          <h2 id="model-confirm-title" class="lm-t-h2 font-semibold tracking-[-0.01em] text-ink-strong">
            {{ titleText }}
          </h2>
        </div>

        <div
          v-if="!isBulk && (modelName || filePath || sizeLabel)"
          class="mt-4 flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-3"
          data-testid="model-confirm-info"
        >
          <img
            v-if="previewUrl"
            :src="previewUrl"
            alt=""
            class="h-16 w-[52px] shrink-0 rounded-lg border border-line object-cover object-top"
          >
          <div class="min-w-0 flex-1">
            <p v-if="modelName" class="break-words lm-t-sm font-semibold text-ink">{{ modelName }}</p>
            <p v-if="filePath" class="mt-1 break-words font-mono text-[11.5px] leading-relaxed text-muted" :title="filePath">
              <template v-for="(segment, index) in pathSegments" :key="index"><span v-if="index > 0">/<wbr></span>{{ segment }}</template>
            </p>
            <p v-if="kind === 'delete' && sizeFreedText" class="mt-1 font-mono text-[11.5px] tabular-nums text-muted">
              {{ sizeFreedText }}
            </p>
          </div>
        </div>

        <p id="model-confirm-body" class="mt-4 lm-t-base leading-[1.6] text-ink-soft">{{ bodyText }}</p>
        <p v-if="warningText" class="mt-2 lm-t-xs leading-[1.55] text-muted">{{ warningText }}</p>

        <p
          v-if="error"
          role="alert"
          class="mt-3 break-words rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 lm-t-xs leading-relaxed text-danger"
          data-testid="model-confirm-error"
        >
          {{ error }}
        </p>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            ref="cancelButton"
            type="button"
            class="inline-flex h-[34px] items-center justify-center rounded-lg border border-line-strong bg-transparent px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy"
            data-testid="model-confirm-cancel"
            @click="onCancel"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>
          <button
            ref="acceptButton"
            type="button"
            class="inline-flex h-[34px] items-center justify-center gap-1.5 rounded-lg px-3.5 lm-t-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-55"
            :class="isExclude || isRestore
              ? 'border border-amber/40 bg-amber/10 text-amber hover:bg-amber/20'
              : 'bg-danger-solid text-danger-solid-ink shadow-[0_2px_8px_rgba(169,71,82,0.28)] hover:bg-danger-solid/90'"
            :disabled="busy"
            :aria-busy="busy ? 'true' : undefined"
            data-testid="model-confirm-accept"
            @click="onConfirm"
          >
            <LoaderCircle v-if="busy" :size="14" :stroke-width="1.9" class="animate-spin" aria-hidden="true" />
            {{ busy ? t('webui.library.confirmWorking', {}, 'Working…') : acceptLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
