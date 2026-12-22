<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Layers, LoaderCircle, Search } from '@lucide/vue'
import { t } from '@/i18n'

const MAX_OPTIONS = 30
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), input:not([disabled]):not([type="hidden"]), [tabindex]:not([tabindex="-1"]):not([disabled])'

const props = withDefaults(
  defineProps<{
    open: boolean
    count?: number
    baseModels?: Array<{ name: string; count?: number }>
    busy?: boolean
  }>(),
  {
    count: 1,
    baseModels: () => [],
    busy: false,
  },
)

const emit = defineEmits<{
  apply: [baseModel: string]
  close: []

}>()

const query = ref('')
const dialogEl = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)

const filteredOptions = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const source = needle
    ? props.baseModels.filter((model) => model.name.toLowerCase().includes(needle))
    : props.baseModels
  return source.slice(0, MAX_OPTIONS)
})

watch(
  () => props.open,
  (open, wasOpen) => {
    if (!open || wasOpen) return
    query.value = ''
    void nextTick(() => {
      if (props.open) searchEl.value?.focus()
    })
  },
  { immediate: true },
)

function pickOption(name: string): void {
  if (props.busy) return
  query.value = name
}

function onCancel(): void {
  if (props.busy) return
  emit('close')
}

let lastOverlayPointerDownAt = 0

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

function onSubmit(): void {
  const value = query.value.trim()
  if (props.busy || !value) return
  emit('apply', value)
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (!props.busy) emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const root = dialogEl.value
  if (!root) return
  const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !(el as HTMLButtonElement | HTMLInputElement).disabled,
  )
  if (!focusables.length) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const current = focusables.indexOf(document.activeElement as HTMLElement)
  const delta = event.shiftKey ? -1 : 1
  const next =
    current < 0
      ? event.shiftKey
        ? focusables.length - 1
        : 0
      : (current + delta + focusables.length) % focusables.length
  focusables[next]?.focus()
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
      class="fixed inset-0 z-[90] flex items-center justify-center bg-[rgba(4,6,9,0.68)] p-3 backdrop-blur-[3px]"
      data-testid="base-model-overlay"
      @pointerdown="onOverlayPointerDown"
      @click="onOverlayClick"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="base-model-title"
        :aria-busy="busy ? 'true' : undefined"
        class="w-[min(440px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)]"
        data-testid="base-model-dialog"
        @pointerdown.stop
        @click.stop
      >
        <div class="flex items-center gap-2.5">
          <span class="grid size-8 place-items-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
            <Layers :size="16" :stroke-width="1.8" />
          </span>
          <div>
            <h2 id="base-model-title" class="lm-t-sm font-semibold text-ink-strong">
              {{ t('webui.library.baseModelTitle', {}, 'Set base model') }}
            </h2>
            <p class="lm-t-meta text-muted">
              {{ t('webui.library.baseModelSubtitle', { count }, `Apply to ${count} selected model(s)`) }}
            </p>
          </div>
        </div>

        <div class="mt-4 flex items-center gap-2 rounded-xl border border-line-strong bg-surface-2 px-3 py-2 focus-within:border-accent-border">
          <Search :size="14" class="shrink-0 text-muted" aria-hidden="true" />
          <input
            ref="searchEl"
            v-model="query"
            type="text"
            class="w-full bg-transparent lm-t-xs text-ink placeholder:text-muted focus:outline-none disabled:opacity-60"
            :placeholder="t('webui.library.baseModelSearchPlaceholder', {}, 'Search or enter base model…')"
            :disabled="busy"
            data-testid="base-model-search"
            @keydown.enter.prevent="onSubmit"
          >
        </div>

        <div class="mt-2 max-h-[260px] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface-2">
          <button
            v-for="model in filteredOptions"
            :key="model.name"
            type="button"
            class="flex w-full items-center justify-between gap-2 px-3 py-2 text-left lm-t-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :class="{ 'bg-accent-soft text-accent': query === model.name }"
            :disabled="busy"
            data-testid="base-model-option"
            :data-value="model.name"
            @click="pickOption(model.name)"
          >
            <span class="truncate">{{ model.name }}</span>
            <span v-if="model.count !== undefined" class="shrink-0 font-mono text-[11px] text-muted">{{ model.count }}</span>
          </button>
          <p v-if="!filteredOptions.length" class="px-3 py-3 lm-t-meta text-muted">
            {{ t('webui.library.baseModelNoMatch', {}, 'No matching base models — press Save to use the typed value') }}
          </p>
        </div>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            class="inline-flex h-8 items-center rounded-lg border border-line-strong px-3 lm-t-meta font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy"
            data-testid="base-model-cancel"
            @click="onCancel"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 lm-t-meta font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy || !query.trim()"
            data-testid="base-model-submit"
            @click="onSubmit"
          >
            <LoaderCircle v-if="busy" :size="13" class="animate-spin" aria-hidden="true" />
            {{ busy ? t('webui.library.baseModelSaving', {}, 'Working…') : t('webui.library.baseModelSave', {}, 'Save') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
