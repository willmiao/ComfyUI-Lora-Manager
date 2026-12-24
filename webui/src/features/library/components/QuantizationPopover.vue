<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { LoraModel } from '@/api/types'
import { t } from '@/i18n'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    model: LoraModel | null
    busy?: boolean
  }>(),
  {
    busy: false,
  },
)

const emit = defineEmits<{
  save: [value: string | null]
  close: []
}>()

const PRESETS = ['FP8', 'NVFP4', 'INT8', 'Q4_K_M', 'Q5_K_M', 'Q6_K', 'Q8_0'] as const
const POPOVER_WIDTH = 320
const VIEWPORT_MARGIN = 8

const popoverEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)
const draft = ref('')
let returnFocus: HTMLElement | null = null

const isManual = computed(() => props.model?.quantization_source === 'manual')
const originalValue = computed(() => props.model?.quantization || '')
const isDirty = computed(() => draft.value.trim() !== originalValue.value)

const position = computed(() => {
  const estimated = 300
  if (typeof window === 'undefined') {
    return { left: `${props.x}px`, top: `${props.y}px` }
  }
  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN)
  const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - estimated - VIEWPORT_MARGIN)
  return {
    left: `${Math.max(VIEWPORT_MARGIN, Math.min(props.x, maxLeft))}px`,
    top: `${Math.max(VIEWPORT_MARGIN, Math.min(props.y, maxTop))}px`,
  }
})

function resetDraftAndFocus(): void {
  draft.value = props.model?.quantization || ''
  void nextTick(() => {
    if (!props.open) return
    inputEl.value?.focus()
    inputEl.value?.select()
  })
}

function onSave(): void {
  if (props.busy || !isDirty.value) return
  const trimmed = draft.value.trim()
  emit('save', trimmed ? trimmed : null)
}

function onResetAuto(): void {
  if (props.busy || (!isManual.value && !originalValue.value)) return
  emit('save', null)
}

function onBackdropPointerDown(event: PointerEvent): void {
  if (event.target !== event.currentTarget) return
  event.stopPropagation()
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  }
}

function onViewportChange(): void {
  if (props.open) emit('close')
}

watch(
  () => [props.open, props.model?.file_path, props.model?.quantization] as const,
  ([open, filePath, quant], previous) => {
    const wasOpen = previous?.[0] ?? false
    const prevPath = previous?.[1]
    const prevQuant = previous?.[2]
    if (open && !wasOpen) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      resetDraftAndFocus()
    } else if (open && wasOpen && (filePath !== prevPath || quant !== prevQuant)) {
      draft.value = quant || ''
    } else if (!open && wasOpen) {
      const target = returnFocus
      returnFocus = null
      void nextTick(() => {
        if (target?.isConnected) target.focus({ preventScroll: true })
      })
    }
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', onViewportChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onViewportChange)
  if (props.open && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
  returnFocus = null
})
</script>

<template>
  <Teleport to="body">
    <template v-if="open">
      <div
        class="fixed inset-0 z-[94]"
        aria-hidden="true"
        data-testid="quantization-backdrop"
        @pointerdown="onBackdropPointerDown"
      />

      <div
        ref="popoverEl"
        role="dialog"
        aria-modal="false"
        :aria-label="t('webui.quantization.label', {}, 'Precision / Quantization')"
        class="fixed z-[95] max-h-[calc(100vh-16px)] w-[320px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border border-line-strong bg-surface p-3 shadow-[var(--lm-menu-shadow)]"
        :style="position"
        data-testid="quantization-popover"
        @pointerdown.stop
        @contextmenu.prevent.stop
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="lm-t-sm font-semibold text-ink-strong">
            {{ t('modals.model.metadata.precision', {}, 'Precision') }}
          </span>
          <span
            v-if="isManual"
            class="rounded-md bg-amber/15 px-1.5 py-0.5 font-mono lm-t-micro font-semibold text-amber"
            data-testid="quant-manual-badge"
          >
            {{ t('webui.quantization.manualBadge', {}, 'MANUAL OVERRIDE') }}
          </span>
        </div>

        <label class="mt-3 block">
          <span class="sr-only">{{ t('modals.model.metadata.precision', {}, 'Precision') }}</span>
          <input
            ref="inputEl"
            v-model="draft"
            type="text"
            maxlength="32"
            placeholder="FP8, NVFP4, INT8…"
            class="h-9 w-full rounded-lg border border-line-strong bg-surface-2 px-2.5 font-mono lm-t-sm text-ink-strong outline-none transition-colors placeholder:text-subtle focus:border-accent"
            data-testid="quant-input"
            :disabled="busy"
            @keydown.enter.prevent="onSave"
          />
        </label>

        <div class="mt-2 flex flex-wrap gap-1.5">
          <button
            v-for="preset in PRESETS"
            :key="preset"
            type="button"
            class="rounded-md border px-2 py-1 font-mono lm-t-xs transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-40"
            :class="
              draft.trim().toUpperCase() === preset
                ? 'border-accent-border bg-accent-soft text-accent'
                : 'border-line bg-surface-2 text-ink-soft hover:border-line-strong hover:bg-hover'
            "
            data-testid="quant-preset"
            :data-value="preset"
            :disabled="busy"
            @click="draft = preset"
          >
            {{ preset }}
          </button>
        </div>

        <p v-if="isManual" class="mt-2.5 lm-t-xs leading-relaxed text-amber" data-testid="quant-manual-hint">
          {{
            t(
              'webui.quantization.manualHint',
              {},
              'Manual overrides are protected from automatic quantization detection until you Reset to Auto.',
            )
          }}
        </p>

        <div class="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5">
          <button
            type="button"
            class="h-8 rounded-lg px-3 lm-t-sm text-subtle transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-40"
            data-testid="quant-reset-auto"
            :disabled="busy || (!isManual && !model?.quantization)"
            @click="onResetAuto"
          >
            {{ t('modelCard.footer.quantResetAuto', {}, 'Reset to Auto') }}
          </button>

          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="h-8 rounded-lg px-3 lm-t-sm text-ink-soft transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover"
              data-testid="quant-cancel"
              @click="emit('close')"
            >
              {{ t('common.actions.cancel', {}, 'Cancel') }}
            </button>
            <button
              type="button"
              class="h-8 rounded-lg bg-accent px-3 lm-t-sm font-semibold text-accent-ink transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-40"
              data-testid="quant-save"
              :disabled="busy || !isDirty"
              @click="onSave"
            >
              {{ busy ? t('webui.quantization.setting', {}, 'Setting…') : t('common.actions.save', {}, 'Save') }}
            </button>
          </div>
        </div>
      </div>
    </template>
  </Teleport>
</template>
