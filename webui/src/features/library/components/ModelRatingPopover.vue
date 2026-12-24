<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '@/i18n'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    currentLevel?: number | null
    ratings?: number[]
    title?: string
    subtitle?: string
  }>(),
  {
    currentLevel: null,
    ratings: undefined,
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
let staleClickCleanup: (() => void) | null = null

const options = computed(() => [
  { level: 1, label: t('modals.contentRating.levels.pg', {}, 'PG') },
  { level: 2, label: t('modals.contentRating.levels.pg13', {}, 'PG-13') },
  { level: 4, label: t('modals.contentRating.levels.r', {}, 'R') },
  { level: 8, label: t('modals.contentRating.levels.x', {}, 'X') },
  { level: 16, label: t('modals.contentRating.levels.xxx', {}, 'XXX') },
])

const unratedLabel = computed(() => t('webui.rating.unrated', {}, 'Unrated'))

function normalizeRatingValue(value: unknown): number {
  const num = Number(value ?? 0)
  return Number.isFinite(num) && num > 0 ? num : 0
}

const normalizedRatings = computed(() => (props.ratings ?? []).map(normalizeRatingValue))

const isMixed = computed(() => {
  if (!props.ratings) return false
  const values = normalizedRatings.value
  if (values.length < 2) return false
  return values.some((value) => value !== values[0])
})

const effectiveLevel = computed<number | null>(() => {
  if (props.ratings) {
    const values = normalizedRatings.value
    if (!values.length) return 0
    return isMixed.value ? null : (values[0] ?? 0)
  }
  if (props.currentLevel == null) return null
  return normalizeRatingValue(props.currentLevel)
})

function levelLabel(level: number): string {
  if (level === 0) return unratedLabel.value
  const match = options.value.find((opt) => opt.level === level)
  return match ? match.label : String(level)
}

const effectiveSubtitle = computed(() => {
  if (props.ratings) {
    if (isMixed.value) return t('modals.contentRating.multiple', {}, 'Multiple values')
    return t(
      'webui.rating.currentLabel',
      { value: levelLabel(effectiveLevel.value ?? 0) },
      `Current: ${levelLabel(effectiveLevel.value ?? 0)}`,
    )
  }
  return props.subtitle
})

function isOptionActive(level: number): boolean {
  return effectiveLevel.value != null && effectiveLevel.value === level
}

const position = computed(() => {
  const estimated = 156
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

function onViewportChange(): void {
  if (!props.open) return
  suppressNextClick()
  emit('close')
}

function onWindowScroll(event: Event): void {
  if (!props.open) return
  if (event.target instanceof Node && popoverEl.value?.contains(event.target)) return
  suppressNextClick()
  emit('close')
}

// Swallow the trailing click after a scroll/resize closes the popover so the
// underlying trigger cannot immediately reopen it on pointerup.
function suppressNextClick(): void {
  staleClickCleanup?.()
  const onClick = (event: MouseEvent): void => {
    event.preventDefault()
    event.stopImmediatePropagation()
    cleanup()
  }
  const timer = window.setTimeout(() => cleanup(), 400)
  function cleanup(): void {
    window.removeEventListener('click', onClick, true)
    window.clearTimeout(timer)
    staleClickCleanup = null
  }
  staleClickCleanup = cleanup
  window.addEventListener('click', onClick, true)
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onWindowScroll, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onWindowScroll, true)
  staleClickCleanup?.()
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
          <div v-if="effectiveSubtitle" class="mt-0.5 lm-t-micro text-subtle" data-testid="model-rating-subtitle">
            {{ effectiveSubtitle }}
          </div>
        </div>

        <div class="grid grid-cols-5 gap-1 px-0 pb-1" style="grid-template-columns: repeat(5, minmax(0, 1fr))">
          <button
            v-for="opt in options"
            :key="opt.level"
            type="button"
            role="menuitemradio"
            class="flex h-8 w-full min-w-0 items-center justify-center rounded-[7px] px-0.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent"
            :class="
              isOptionActive(opt.level)
                ? 'bg-accent-soft text-accent ring-1 ring-accent/50'
                : 'text-ink-soft hover:bg-hover hover:text-ink'
            "
            data-testid="model-rating-option"
            :data-level="opt.level"
            :aria-checked="isOptionActive(opt.level) ? 'true' : 'false'"
            @click="choose(opt.level)"
          >
            {{ opt.label }}
          </button>
        </div>

        <div class="px-0 pt-0.5">
          <button
            type="button"
            role="menuitemradio"
            class="flex h-8 w-full items-center justify-center rounded-[7px] px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-1 focus-visible:ring-accent"
            :class="
              isOptionActive(0)
                ? 'bg-accent-soft text-accent ring-1 ring-accent/50'
                : 'text-ink-soft hover:bg-hover hover:text-ink'
            "
            data-testid="model-rating-option"
            data-level="0"
            :aria-checked="isOptionActive(0) ? 'true' : 'false'"
            @click="choose(0)"
          >
            {{ unratedLabel }} (0)
          </button>
        </div>
      </div>
    </template>
  </Teleport>
</template>
