<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, Eye, EyeOff, LoaderCircle, Send, X } from '@lucide/vue'
import { t } from '@/i18n'

interface LightboxItem {
  key: string
  src: string
  videoSrc: string
  alt: string
  isVideo: boolean
  blurred: boolean
  nsfwLabel: string
  badgeLabel: string
  caption: string
  originalHref?: string
}

const props = withDefaults(
  defineProps<{
    open: boolean
    items: LightboxItem[]
    activeKey: string
    canSendToWorkflow?: boolean
    sendImageBusy?: boolean
    canCreateRecipe?: boolean
    createRecipeImported?: boolean
    createRecipeBusy?: boolean
  }>(),
  {
    canSendToWorkflow: false,
    sendImageBusy: false,
    canCreateRecipe: false,
    createRecipeImported: false,
    createRecipeBusy: false,
  },
)

const emit = defineEmits<{
  close: []
  select: [key: string]
  reveal: [key: string]
  'send-image': [key: string]
  'create-recipe': [key: string]
}>()

const closeButton = ref<HTMLButtonElement | null>(null)
const dialogEl = ref<HTMLElement | null>(null)
let previouslyFocused: HTMLElement | null = null
let previouslyFocusVisible = false

const activeIndex = computed(() => {
  const index = props.items.findIndex((item) => item.key === props.activeKey)
  return index >= 0 ? index : 0
})
const activeItem = computed<LightboxItem | null>(() => props.items[activeIndex.value] ?? null)
const createRecipeLabel = computed(() =>
  props.createRecipeImported
    ? t('webui.detail.recipeAlreadyImported', {})
    : t('webui.detail.createRecipeFromExample', {}),
)
const positionLabel = computed(() => {
  if (!props.items.length) return '00 / 00'
  return `${String(activeIndex.value + 1).padStart(2, '0')} / ${String(props.items.length).padStart(2, '0')}`
})

function step(delta: number): void {
  const count = props.items.length
  if (count < 2) return
  const next = (activeIndex.value + delta + count) % count
  const item = props.items[next]
  if (item) emit('select', item.key)
}

function onBackdropPointerDown(event: PointerEvent): void {
  if (event.target === event.currentTarget) emit('close')
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])'

function trapTab(event: KeyboardEvent): void {
  const root = dialogEl.value
  if (!root) return
  const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => element.getAttribute('aria-hidden') !== 'true',
  )
  if (!focusable.length) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  const active = document.activeElement
  if (event.shiftKey && (active === first || !root.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !root.contains(active))) {
    event.preventDefault()
    first.focus()
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const tEl = event.target as HTMLElement | null
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || tEl?.tagName === 'VIDEO') return
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    event.stopPropagation()
    step(-1)
    return
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    event.stopPropagation()
    step(1)
    return
  }
  if (event.key === 'Home') {
    const first = props.items[0]
    if (first) {
      event.preventDefault()
      event.stopPropagation()
      emit('select', first.key)
    }
    return
  }
  if (event.key === 'End') {
    const last = props.items[props.items.length - 1]
    if (last) {
      event.preventDefault()
      event.stopPropagation()
      emit('select', last.key)
    }
    return
  }
  if (event.key === 'Tab') trapTab(event)
}

function restoreFocus(): void {
  const target = previouslyFocused
  const visible = previouslyFocusVisible
  previouslyFocused = null
  previouslyFocusVisible = false
  if (target && target.isConnected) target.focus({ preventScroll: true, focusVisible: visible })
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      previouslyFocused = (document.activeElement as HTMLElement | null) ?? null
      previouslyFocusVisible = Boolean(previouslyFocused?.matches(':focus-visible'))
      window.addEventListener('keydown', onKeydown, true)
      void nextTick(() => closeButton.value?.focus())
    } else if (wasOpen) {
      window.removeEventListener('keydown', onKeydown, true)
      restoreFocus()
    }
  },
  { immediate: true },
)

watch(
  () => props.items.length,
  (length) => {
    if (props.open && length === 0) emit('close')
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="dialogEl"
      class="lm-lightbox fixed inset-0 z-[130] flex flex-col bg-[rgba(4,6,9,0.94)] text-white backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      :aria-label="t('webui.detail.viewerLabel', {})"
      data-testid="detail-lightbox"
    >
      <header class="flex shrink-0 items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div class="flex min-w-0 items-center gap-2.5 font-mono lm-t-micro uppercase tracking-[0.08em] text-white/80">
          <span class="truncate">{{ activeItem?.badgeLabel }}</span>
          <span class="text-white/35" aria-hidden="true">·</span>
          <span class="shrink-0 tabular-nums" data-testid="detail-lightbox-count">{{ positionLabel }}</span>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <button
            v-if="canSendToWorkflow && activeItem && !activeItem.isVideo"
            type="button"
            class="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/15 px-3 lm-t-micro text-white/85 transition-colors hover:bg-white/10"
            :title="t('modals.model.showcase.sendImage', {})"
            data-testid="lightbox-send-image"
            :disabled="sendImageBusy"
            @click.stop="emit('send-image', activeItem.key)"
          >
            <Send :size="14" :stroke-width="1.8" aria-hidden="true" />
            <span class="hidden sm:inline">{{ sendImageBusy ? t('webui.workflow.sendingImage', {}) : t('loras.bulkOperations.sendToWorkflow', {}) }}</span>
          </button>
          <button
            v-if="canCreateRecipe && activeItem"
            type="button"
            class="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/15 px-3 lm-t-micro text-white/85 transition-colors hover:bg-white/10 disabled:opacity-50"
            :title="createRecipeLabel"
            :aria-label="createRecipeLabel"
            data-testid="lightbox-create-recipe"
            :disabled="createRecipeImported || createRecipeBusy"
            @click.stop="emit('create-recipe', activeItem.key)"
          >
            <LoaderCircle v-if="createRecipeBusy" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
            <BookOpen v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
            <span class="hidden sm:inline">{{ createRecipeLabel }}</span>
          </button>
          <a
            v-if="activeItem?.originalHref"
            :href="activeItem.originalHref"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/15 px-3 lm-t-micro text-white/85 transition-colors hover:bg-white/10"
            data-testid="detail-lightbox-original"
          >
            <span class="hidden sm:inline">{{ t('webui.detail.openOriginal', {}) }}</span>
            <ExternalLink :size="14" :stroke-width="1.8" aria-hidden="true" />
          </a>
          <button
            ref="closeButton"
            type="button"
            class="grid h-10 w-10 place-items-center rounded-full border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            :aria-label="t('help.shortcuts.entries.closeViewer', {})"
            data-testid="detail-lightbox-close"
            @click="emit('close')"
          >
            <X :size="16" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div
        class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-14 pb-2 sm:px-20"
        data-testid="detail-lightbox-stage"
        @pointerdown="onBackdropPointerDown"
      >
        <video
          v-if="activeItem && activeItem.isVideo"
          :key="activeItem.videoSrc"
          :src="activeItem.videoSrc"
          :aria-label="activeItem.alt"
          class="max-h-full max-w-full object-contain"
          :class="{ 'lm-lightbox-img-blurred': activeItem.blurred }"
          controls
          loop
          muted
          playsinline
          :autoplay="true"
          data-testid="detail-lightbox-video"
        />
        <img
          v-else-if="activeItem && !activeItem.isVideo"
          :key="activeItem.key"
          :src="activeItem.src"
          :alt="activeItem.alt"
          class="max-h-full max-w-full select-none object-contain transition-[filter] duration-200"
          :class="{ 'lm-lightbox-img-blurred': activeItem.blurred }"
          draggable="false"
          data-testid="detail-lightbox-image"
        />

        <div
          v-if="activeItem?.blurred"
          class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[rgba(7,10,14,0.45)] px-4 text-center"
          role="group"
          :aria-label="activeItem.nsfwLabel"
        >
          <span class="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/45 px-3 py-1 font-mono lm-t-micro uppercase tracking-[0.08em]">
            <EyeOff :size="12" :stroke-width="2" aria-hidden="true" />
            {{ activeItem.nsfwLabel }}
          </span>
          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-4 lm-t-label font-semibold text-accent-ink shadow-lg transition-colors hover:bg-accent-strong"
            data-testid="detail-lightbox-show"
            @click="emit('reveal', activeItem.key)"
          >
            <Eye :size="14" :stroke-width="1.8" aria-hidden="true" />
            {{ t('modelCard.actions.show', {}) }}
          </button>
        </div>

        <button
          type="button"
          class="absolute left-3 top-1/2 z-20 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/70 disabled:opacity-30 sm:left-5 sm:h-11 sm:w-11"
          :disabled="items.length < 2"
          :aria-label="t('webui.detail.previousExample', {})"
          data-testid="detail-lightbox-prev"
          @click="step(-1)"
        >
          <ChevronLeft :size="20" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="absolute right-3 top-1/2 z-20 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/70 disabled:opacity-30 sm:right-5 sm:h-11 sm:w-11"
          :disabled="items.length < 2"
          :aria-label="t('webui.detail.nextExample', {})"
          data-testid="detail-lightbox-next"
          @click="step(1)"
        >
          <ChevronRight :size="20" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>

      <footer class="shrink-0 px-4 pb-4 pt-2 text-center sm:px-6">
        <p class="mx-auto line-clamp-2 max-w-3xl text-xs leading-relaxed text-white/75" data-testid="detail-lightbox-caption">
          {{ activeItem?.caption }}
        </p>
      </footer>
    </div>
  </Teleport>
</template>

<style scoped>
.lm-lightbox-img-blurred {
  filter: blur(22px);
  transform: scale(1.04);
}
</style>
