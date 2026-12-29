<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  LoaderCircle,
  Send,
  Shield,
  Trash2,
} from '@lucide/vue'
import { t } from '@/i18n'
import {
  EXAMPLE_RATING_OPTIONS,
  normalizedExampleRating,
  type ModelDetailExample,
} from '../modelDetail'

/**
 * Example actions menu (Studio Console).
 *
 * Floating menu for a single example in the detail gallery: set as preview,
 * copy prompt, change content rating (an inline rating view), open original
 * and delete (custom examples and archived historical examples). Rendered at the pointer position and
 * clamped to the viewport; a transparent backdrop dismisses it. Keyboard
 * handling mirrors `ModelContextMenu` (arrow/Home/End/Tab roving focus,
 * Escape/backdrop/scroll/resize close, focus restored on close).
 */

type MenuView = 'actions' | 'rating'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    example: ModelDetailExample | null
    isPreviewSource?: boolean
    canManage?: boolean
    canSendImage?: boolean
    canCreateRecipe?: boolean
    createRecipeImported?: boolean
    createRecipeBusy?: boolean
    initialView?: 'actions' | 'rating'
    /** Open directly on a standalone Content rating view (e.g. for the cover preview). */
    ratingOnly?: boolean
    targetKey?: string
    ratingLevel?: number | null
    ratingBusy?: boolean
  }>(),
  {
    isPreviewSource: false,
    canManage: false,
    canSendImage: false,
    canCreateRecipe: false,
    createRecipeImported: false,
    createRecipeBusy: false,
    initialView: 'actions',
    ratingOnly: false,
    targetKey: '',
    ratingLevel: null,
    ratingBusy: false,
  },
)

const emit = defineEmits<{
  close: []
  'set-preview': [key: string]
  'send-image': [key: string]
  'copy-prompt': [key: string]
  'create-recipe': [key: string]
  'set-rating': [key: string, level: number]
  'open-original': [key: string]
  delete: [key: string]
}>()

const MENU_WIDTH = 224
const VIEWPORT_MARGIN = 8
const ITEM_HEIGHT = 36
const MENU_CHROME_HEIGHT = 26

const menuEl = ref<HTMLElement | null>(null)
const view = ref<MenuView>(props.initialView)
/** True when the rating view was reached from the actions view (shows Back). */
const fromActions = ref(props.initialView === 'actions')
const measuredHeight = ref(0)

let returnFocus: HTMLElement | null = null
let returnFocusVisible = false
let backdropDismissed = false

const exampleKey = computed(() => props.example?.key || props.targetKey || '')
const isCustom = computed(() => props.example?.source === 'custom')
const canDeleteExample = computed(
  () => isCustom.value || Boolean(props.example?.archivedFromCivitai),
)
const showSendImage = computed(() =>
  Boolean(props.canSendImage && props.example && !props.example.isVideo),
)
const showCreateRecipe = computed(() => Boolean(props.canCreateRecipe && props.example))
const createRecipeLabel = computed(() =>
  props.createRecipeImported
    ? t('webui.detail.recipeAlreadyImported', {})
    : t('webui.detail.createRecipeFromExample', {}),
)

/* ---------------------------------------------------------------------------
 * Labels and state
 * ------------------------------------------------------------------------- */

const ratingOptions = computed(() =>
  EXAMPLE_RATING_OPTIONS.map((option) => ({
    level: option.level,
    label: t(option.labelKey, {}, option.fallback),
  })),
)

const currentLevel = computed(() =>
  normalizedExampleRating(
    props.ratingLevel !== null && props.ratingLevel !== undefined
      ? props.ratingLevel
      : props.example?.nsfwLevel,
  ),
)

const currentRatingLabel = computed(() => {
  const match = ratingOptions.value.find((option) => option.level === currentLevel.value)
  return match ? match.label : t('webui.rating.unrated', {})
})

const previewDisabled = computed(() => props.isPreviewSource || !props.example)
const previewLabel = computed(() =>
  props.isPreviewSource
    ? t('webui.detail.currentPreview', {})
    : t('webui.detail.setAsPreview', {}),
)
const copyDisabled = computed(() => !props.example?.meta?.prompt)
const ratingDisabled = computed(() => !props.canManage)
const openOriginalDisabled = computed(() => !props.example)
const deleteDisabled = computed(() => !props.canManage)

/* ---------------------------------------------------------------------------
 * Viewport clamping
 * ------------------------------------------------------------------------- */

const estimatedHeight = computed(() => {
  const rows =
    view.value === 'rating'
      ? ratingOptions.value.length + 1
      : 4 +
        (canDeleteExample.value ? 1 : 0) +
        (showSendImage.value ? 1 : 0) +
        (showCreateRecipe.value ? 1 : 0)
  return rows * ITEM_HEIGHT + MENU_CHROME_HEIGHT
})

/** Prefer the rendered height; jsdom reports 0 so fall back to the estimate. */
const menuHeight = computed(() => measuredHeight.value || estimatedHeight.value)

const position = computed(() => {
  if (typeof window === 'undefined') return { left: `${props.x}px`, top: `${props.y}px` }
  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN)
  const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - menuHeight.value - VIEWPORT_MARGIN)
  return {
    left: `${Math.max(VIEWPORT_MARGIN, Math.min(props.x, maxLeft))}px`,
    top: `${Math.max(VIEWPORT_MARGIN, Math.min(props.y, maxTop))}px`,
  }
})

function measureMenu(): void {
  measuredHeight.value = menuEl.value?.offsetHeight || 0
}

/* ---------------------------------------------------------------------------
 * Focus and keyboard navigation
 * ------------------------------------------------------------------------- */

function enabledItems(): HTMLButtonElement[] {
  return [
    ...(menuEl.value?.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled])',
    ) || []),
  ]
}

function focusInitial(): void {
  void nextTick(() => {
    if (!props.open) return
    if (view.value === 'rating') {
      const current = menuEl.value?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"][aria-checked="true"]:not([disabled])',
      )
      ;(current || enabledItems()[0])?.focus()
    } else {
      enabledItems()[0]?.focus()
    }
  })
}

function moveFocus(delta: number): void {
  const items = enabledItems()
  if (!items.length) return
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  const next = current < 0 ? 0 : (current + delta + items.length) % items.length
  items[next]?.focus()
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    // Capture on window so the parent detail dialog does not also close.
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'Home' &&
    event.key !== 'End' &&
    event.key !== 'Tab'
  ) {
    return
  }
  const items = enabledItems()
  if (!items.length) return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Home') {
    items[0]?.focus()
  } else if (event.key === 'End') {
    items[items.length - 1]?.focus()
  } else if (event.key === 'Tab') {
    moveFocus(event.shiftKey ? -1 : 1)
  } else {
    moveFocus(event.key === 'ArrowDown' ? 1 : -1)
  }
}

/* ---------------------------------------------------------------------------
 * Open/close lifecycle: reset the view, focus and restore focus
 * ------------------------------------------------------------------------- */

function resetView(): void {
  view.value = props.ratingOnly ? 'rating' : props.initialView
  fromActions.value = !props.ratingOnly && props.initialView === 'actions'
  measuredHeight.value = 0
  backdropDismissed = false
}

watch(
  () => [props.open, exampleKey.value, props.ratingOnly] as const,
  ([open, key, ratingOnly], previous) => {
    const wasOpen = previous?.[0] ?? false
    const previousKey = previous?.[1] ?? ''
    const previousRatingOnly = previous?.[2] ?? false
    if (open && (!wasOpen || previousKey !== key || ratingOnly !== previousRatingOnly)) resetView()
    if (open && (!wasOpen || previousKey !== key || ratingOnly !== previousRatingOnly)) {
      if (!wasOpen) {
        returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
        returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      }
      focusInitial()
    } else if (!open && wasOpen) {
      const target = returnFocus
      const visible = returnFocusVisible
      returnFocus = null
      returnFocusVisible = false
      void nextTick(() => {
        if (!target?.isConnected) return
        // If another control (for example the delete confirmation) already
        // claimed focus while closing, leave it there.
        const active = document.activeElement
        if (active && active !== document.body && active !== document.documentElement) return
        target.focus({ preventScroll: true, focusVisible: visible })
      })
    }
  },
  { immediate: true },
)

watch(
  () => [props.initialView, props.ratingOnly] as const,
  (value) => {
    if (!props.open) return
    const initialView = value[0]
    view.value = props.ratingOnly ? 'rating' : initialView
    fromActions.value = !props.ratingOnly && initialView === 'actions'
    measuredHeight.value = 0
    focusInitial()
  },
)

watch(view, () => {
  measuredHeight.value = 0
  if (!props.open) return
  focusInitial()
  void nextTick(measureMenu)
})

watch([exampleKey, () => props.open], () => {
  measuredHeight.value = 0
  if (!props.open) return
  void nextTick(measureMenu)
})

/* ---------------------------------------------------------------------------
 * Backdrop, viewport and scroll dismissal
 * ------------------------------------------------------------------------- */

function onBackdropPointerDown(event: Event): void {
  if (!props.open || event.target !== event.currentTarget) return
  event.stopPropagation()
  backdropDismissed = true
  emit('close')
}

function onBackdropClick(event: MouseEvent): void {
  if (!props.open || event.target !== event.currentTarget) return
  // Swallow the trailing click after a pointerdown dismissal.
  if (backdropDismissed) {
    backdropDismissed = false
    return
  }
  emit('close')
}

function onBackdropContextMenu(event: Event): void {
  event.preventDefault()
  if (!props.open || event.target !== event.currentTarget) return
  emit('close')
}

function onViewportChange(): void {
  if (props.open) emit('close')
}

function onScroll(event: Event): void {
  if (!props.open) return
  // Scrolling the menu's own overflow area must not dismiss it.
  if (event.target instanceof Node && menuEl.value?.contains(event.target)) return
  emit('close')
}

/* ---------------------------------------------------------------------------
 * Actions
 * ------------------------------------------------------------------------- */

function onSetPreview(): void {
  if (previewDisabled.value || !props.example) return
  emit('set-preview', props.example.key)
  emit('close')
}

function onSendImage(): void {
  if (!showSendImage.value || !props.example) return
  emit('send-image', props.example.key)
  emit('close')
}

function onCopyPrompt(): void {
  const example = props.example
  if (!example || !example.meta?.prompt) return
  emit('copy-prompt', example.key)
  emit('close')
}

function onCreateRecipe(): void {
  if (
    !showCreateRecipe.value ||
    props.createRecipeImported ||
    props.createRecipeBusy ||
    !props.example
  ) {
    return
  }
  emit('create-recipe', props.example.key)
  emit('close')
}

function onOpenRating(): void {
  if (!props.canManage) return
  fromActions.value = true
  view.value = 'rating'
}

function onBack(): void {
  view.value = 'actions'
}

function onChooseRating(level: number): void {
  if (props.ratingBusy) return
  const key = exampleKey.value
  if (!key) return
  if (!props.example && !props.ratingOnly) return
  emit('set-rating', key, level)
  emit('close')
}

function onOpenOriginal(): void {
  const example = props.example
  if (!example) return
  emit('open-original', example.key)
  emit('close')
}

function onDelete(): void {
  const example = props.example
  if (!example || !canDeleteExample.value || !props.canManage) return
  emit('delete', example.key)
  emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onScroll, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onScroll, true)
})
</script>

<template>
  <Teleport to="body">
    <template v-if="open">
      <div
        class="fixed inset-0 z-[95]"
        aria-hidden="true"
        data-testid="example-actions-backdrop"
        @pointerdown="onBackdropPointerDown"
        @click="onBackdropClick"
        @contextmenu.prevent="onBackdropContextMenu"
      />

      <div
        ref="menuEl"
        role="menu"
        :aria-label="ratingOnly ? t('webui.detail.contentRating', {}) : t('webui.detail.exampleActions', {})"
        class="fixed z-[96] max-h-[calc(100vh-16px)] w-[224px] overflow-y-auto rounded-xl border border-line-strong bg-surface p-1.5 shadow-[var(--lm-menu-shadow)]"
        :style="position"
        data-testid="example-actions-menu"
        @pointerdown.stop
        @click.stop
        @contextmenu.prevent.stop
      >
        <!-- Actions view -->
        <template v-if="view === 'actions' && !ratingOnly">
          <button
            v-if="showSendImage"
            type="button"
            role="menuitem"
            class="flex h-[34px] w-full items-center gap-[9px] rounded-lg px-2.5 text-left lm-t-menu text-ink-soft transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-40"
            data-testid="example-menu-send-image"
            @click="onSendImage"
          >
            <Send :size="16" :stroke-width="1.8" class="flex-none text-accent" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">
              {{ t('modals.model.showcase.sendImage', {}) }}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            class="flex h-[34px] w-full items-center gap-[9px] rounded-lg px-2.5 text-left lm-t-menu text-ink-soft transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-40"
            :disabled="previewDisabled"
            :aria-disabled="previewDisabled ? 'true' : undefined"
            data-testid="example-menu-set-preview"
            @click="onSetPreview"
          >
            <ImageIcon
              :size="16"
              :stroke-width="1.8"
              class="flex-none text-accent"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate">{{ previewLabel }}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            class="flex h-[34px] w-full items-center gap-[9px] rounded-lg px-2.5 text-left lm-t-menu text-ink-soft transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-40"
            :disabled="copyDisabled"
            :aria-disabled="copyDisabled ? 'true' : undefined"
            data-testid="example-menu-copy-prompt"
            @click="onCopyPrompt"
          >
            <Copy :size="16" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ t('webui.detail.copyPrompt', {}) }}</span>
          </button>

          <button
            v-if="showCreateRecipe"
            type="button"
            role="menuitem"
            class="flex h-[34px] w-full items-center gap-[9px] rounded-lg px-2.5 text-left lm-t-menu text-ink-soft transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-40"
            :disabled="createRecipeImported || createRecipeBusy"
            :aria-disabled="createRecipeImported || createRecipeBusy ? 'true' : undefined"
            :title="createRecipeLabel"
            data-testid="example-menu-create-recipe"
            @click="onCreateRecipe"
          >
            <LoaderCircle
              v-if="createRecipeBusy"
              :size="16"
              :stroke-width="1.8"
              class="flex-none animate-spin text-accent"
              aria-hidden="true"
            />
            <BookOpen
              v-else
              :size="16"
              :stroke-width="1.8"
              class="flex-none text-accent"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate">{{ createRecipeLabel }}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            class="flex h-[34px] w-full items-center gap-[9px] rounded-lg px-2.5 text-left lm-t-menu text-ink-soft transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-40"
            :disabled="ratingDisabled"
            :aria-disabled="ratingDisabled ? 'true' : undefined"
            data-testid="example-menu-rating"
            @click="onOpenRating"
          >
            <Shield :size="16" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">
              {{ t('webui.detail.contentRating', {}) }}
            </span>{{ ' ' }}
            <span class="ml-auto flex shrink-0 items-center gap-1 lm-t-label text-muted">
              {{ currentRatingLabel }}
              <ChevronRight :size="14" :stroke-width="1.8" aria-hidden="true" />
            </span>
          </button>

          <div class="my-1 h-px bg-line" role="separator" aria-hidden="true" />

          <button
            type="button"
            role="menuitem"
            class="flex h-[34px] w-full items-center gap-[9px] rounded-lg px-2.5 text-left lm-t-menu text-ink-soft transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-40"
            :disabled="openOriginalDisabled"
            :aria-disabled="openOriginalDisabled ? 'true' : undefined"
            data-testid="example-menu-open-original"
            @click="onOpenOriginal"
          >
            <ExternalLink :size="16" :stroke-width="1.8" class="flex-none text-subtle" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ t('webui.detail.openOriginal', {}) }}</span>
          </button>

          <button
            v-if="canDeleteExample"
            type="button"
            role="menuitem"
            class="flex h-[34px] w-full items-center gap-[9px] rounded-lg px-2.5 text-left lm-t-menu text-danger transition-colors outline-none hover:bg-danger/10 hover:text-danger focus-visible:bg-danger/10 disabled:pointer-events-none disabled:opacity-40"
            :disabled="deleteDisabled"
            :aria-disabled="deleteDisabled ? 'true' : undefined"
            data-testid="example-menu-delete"
            @click="onDelete"
          >
            <Trash2 :size="16" :stroke-width="1.8" class="flex-none" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ t('webui.detail.deleteExample', {}) }}</span>
          </button>
        </template>

        <!-- Rating view -->
        <template v-else>
          <div class="flex items-center gap-1 px-0.5 pb-1 pt-0.5">
            <button
              v-if="fromActions && !ratingOnly"
              type="button"
              class="grid size-7 shrink-0 place-items-center rounded-md text-subtle transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover"
              :aria-label="t('common.actions.back', {})"
              data-testid="example-menu-back"
              @click="onBack"
            >
              <ArrowLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
            </button>
            <span
              class="min-w-0 flex-1 truncate px-1 text-xs font-semibold text-ink-soft"
              data-testid="example-actions-title"
            >{{ t('webui.detail.contentRating', {}) }}</span>
          </div>

          <button
            v-for="option in ratingOptions"
            :key="option.level"
            type="button"
            role="menuitemradio"
            :aria-checked="currentLevel === option.level ? 'true' : 'false'"
            class="flex h-[34px] w-full items-center gap-[9px] rounded-lg px-2.5 text-left lm-t-menu transition-colors outline-none hover:bg-hover focus-visible:bg-hover"
            :class="currentLevel === option.level ? 'text-ink-strong' : 'text-ink-soft'"
            :disabled="ratingBusy"
            :data-testid="`example-rating-option-${option.level}`"
            @click="onChooseRating(option.level)"
          >
            <span class="size-4 flex-none" aria-hidden="true">
              <Check v-if="currentLevel === option.level" :size="16" :stroke-width="1.8" class="text-accent" />
            </span>
            <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
          </button>
        </template>
      </div>
    </template>
  </Teleport>
</template>
