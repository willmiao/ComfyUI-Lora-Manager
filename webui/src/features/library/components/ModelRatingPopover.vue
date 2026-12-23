<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '@/i18n'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    currentLevel?: number | null
    title?: string
    subtitle?: string
  }>(),
  {
    currentLevel: null,
    title: 'Preview rating',
    subtitle: '',
  },
)

const emit = defineEmits<{
  select: [level: number]
  close: []
}>()

const POPOVER_WIDTH = 256
const VIEWPORT_MARGIN = 8

const popoverEl = ref<HTMLElement | null>(null)
let returnFocus: HTMLElement | null = null

const options = computed(() => [
  { level: 1, label: t('modals.contentRating.levels.pg', {}, 'PG') },
  { level: 2, label: t('modals.contentRating.levels.pg13', {}, 'PG-13') },
  { level: 4, label: t('modals.contentRating.levels.r', {}, 'R') },
  { level: 8, label: t('modals.contentRating.levels.x', {}, 'X') },
  { level: 16, label: t('modals.contentRating.levels.xxx', {}, 'XXX') },
])

const position = computed(() => {
  const estimated = 112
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

function optionButtons(): HTMLButtonElement[] {
  return [...(popoverEl.value?.querySelectorAll<HTMLButtonElement>('[data-testid="model-rating-option"]') || [])]
}

function focusInitial(): void {
  void nextTick(() => {
    if (!props.open) return
    const active =
      popoverEl.value?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ||
      optionButtons()[0]
    active?.focus()
  })
}

function choose(level: number): void {
  emit('select', level)
  emit('close')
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
    return
  }
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    const list = optionButtons()
    if (!list.length) return
    event.preventDefault()
    event.stopPropagation()
    const current = list.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
    const next = current < 0 ? 0 : (current + delta + list.length) % list.length
    list[next]?.focus()
  }
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      focusInitial()
    } else if (wasOpen) {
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
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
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
        data-testid="model-rating-backdrop"
        @pointerdown="onBackdropPointerDown"
      />

      <div
        ref="popoverEl"
        role="menu"
        :aria-label="title"
        class="fixed z-[95] w-64 max-w-[calc(100vw-16px)] rounded-xl border border-line-strong bg-surface p-1.5 shadow-[var(--lm-menu-shadow)]"
        :style="position"
        data-testid="model-rating-popover"
        @pointerdown.stop
        @contextmenu.prevent.stop
      >
        <div class="px-2.5 pb-1.5 pt-1">
          <div class="lm-t-sm font-semibold text-ink-strong">{{ title }}</div>
          <div v-if="subtitle" class="mt-0.5 lm-t-micro text-subtle">{{ subtitle }}</div>
        </div>

        <div class="grid grid-cols-5 gap-1 px-0 pb-1" style="grid-template-columns: repeat(5, minmax(0, 1fr))">
          <button
            v-for="opt in options"
            :key="opt.level"
            type="button"
            role="menuitemradio"
            class="flex h-8 w-full min-w-0 items-center justify-center rounded-[7px] px-0.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent"
            :class="
              currentLevel === opt.level
                ? 'bg-accent-soft text-accent ring-1 ring-accent/50'
                : 'text-ink-soft hover:bg-hover hover:text-ink'
            "
            data-testid="model-rating-option"
            :data-level="opt.level"
            :aria-checked="currentLevel === opt.level ? 'true' : 'false'"
            @click="choose(opt.level)"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>
    </template>
  </Teleport>
</template>
