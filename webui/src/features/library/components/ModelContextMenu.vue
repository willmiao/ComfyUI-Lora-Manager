<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Copy,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Globe,
  Hash,
  Pencil,
  Star,
} from '@lucide/vue'
import type { LoraModel } from '@/api/types'
import { t } from '@/i18n'
import { buildCardMenuItems, cardMenuContext, type CardMenuActionId, type CardMenuIcon } from '../modelActions'

const props = defineProps<{
  open: boolean
  x: number
  y: number
  model: LoraModel | null
  favorite: boolean
}>()

const emit = defineEmits<{
  select: [id: CardMenuActionId]
  close: []
}>()

const menuEl = ref<HTMLElement | null>(null)
let returnFocus: HTMLElement | null = null
const items = computed(() => (props.model ? buildCardMenuItems(cardMenuContext(props.model, props.favorite)) : []))

const ICONS: Record<CardMenuIcon, typeof Eye> = {
  details: Eye,
  copy: Copy,
  star: Star,
  source: Globe,
  path: FolderOpen,
  file: FileText,
  hash: Hash,
  edit: Pencil,
  external: ExternalLink,
}

const MENU_WIDTH = 240
const ITEM_HEIGHT = 36

const position = computed(() => {
  if (typeof window === 'undefined') return { left: `${props.x}px`, top: `${props.y}px` }
  const estimatedHeight = items.value.length * ITEM_HEIGHT + 40
  const left = Math.max(8, Math.min(props.x, window.innerWidth - MENU_WIDTH - 8))
  const top = Math.max(8, Math.min(props.y, window.innerHeight - estimatedHeight - 8))
  return { left: `${left}px`, top: `${top}px` }
})

function labelFor(item: (typeof items.value)[number]): string {
  return t(item.labelKey, item.params, item.fallback)
}

function enabledItems(): HTMLButtonElement[] {
  return [...(menuEl.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') || [])]
}

function focusFirst(): void {
  nextTick(() => {
    if (!props.open) return
    enabledItems()[0]?.focus()
  })
}

function choose(id: CardMenuActionId): void {
  emit('select', id)
  emit('close')
}

function moveFocus(delta: number): void {
  const buttons = enabledItems()
  if (!buttons.length) return
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const next = current < 0 ? 0 : (current + delta + buttons.length) % buttons.length
  buttons[next]?.focus()
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveFocus(1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveFocus(-1)
  } else if (event.key === 'Home') {
    event.preventDefault()
    enabledItems()[0]?.focus()
  } else if (event.key === 'End') {
    event.preventDefault()
    const buttons = enabledItems()
    buttons[buttons.length - 1]?.focus()
  } else if (event.key === 'Tab') {
    event.preventDefault()
    moveFocus(event.shiftKey ? -1 : 1)
  }
}

function onViewportChange(): void {
  if (props.open) emit('close')
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      focusFirst()
    } else if (wasOpen) {
      // Return focus to the card (or control) that owned it before opening.
      const target = returnFocus
      returnFocus = null
      nextTick(() => {
        if (target?.isConnected) target.focus({ preventScroll: true })
      })
    }
  },
  { immediate: true },
)

onMounted(() => {
  if (props.open) focusFirst()
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && model"
      class="fixed inset-0 z-[84]"
      data-testid="card-context-backdrop"
      @pointerdown="emit('close')"
      @contextmenu.prevent="emit('close')"
    >
      <div
        ref="menuEl"
        role="menu"
        :aria-label="t('webui.menu.title', {}, 'Model actions')"
        class="fixed z-[85] max-h-[calc(100vh-16px)] w-[240px] overflow-y-auto rounded-xl border border-line-strong bg-surface p-1.5 shadow-[var(--lm-menu-shadow)]"
        :style="position"
        data-testid="card-context-menu"
        @pointerdown.stop
        @contextmenu.prevent
      >
        <template v-for="(item, index) in items" :key="item.id">
          <div
            v-if="index > 0 && item.group !== items[index - 1]?.group"
            class="my-1 h-px bg-line"
            role="separator"
            aria-hidden="true"
          />
          <button
            type="button"
            role="menuitem"
            class="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left lm-t-sm transition-colors outline-none hover:bg-hover focus-visible:bg-hover disabled:pointer-events-none disabled:opacity-40"
            :class="item.id === 'toggle-favorite' && favorite ? 'text-ink-strong' : 'text-ink-soft'"
            :disabled="item.disabled"
            :aria-disabled="item.disabled ? 'true' : undefined"
            :data-testid="`card-menu-${item.id}`"
            @click="choose(item.id)"
          >
            <component
              :is="ICONS[item.icon]"
              :size="14"
              :stroke-width="1.7"
              class="flex-none"
              :class="
                item.id === 'toggle-favorite' && favorite
                  ? 'text-[var(--lm-gold)]'
                  : 'text-subtle'
              "
              :fill="item.id === 'toggle-favorite' && favorite ? 'currentColor' : 'none'"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate">{{ labelFor(item) }}</span>
          </button>
        </template>
      </div>
    </div>
  </Teleport>
</template>
