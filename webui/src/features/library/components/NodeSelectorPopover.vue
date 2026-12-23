<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EyeOff, Send } from '@lucide/vue'
import { t } from '@/i18n'

export interface NodeSelectorItem {
  key: string
  id: string | number
  title: string
  graphName?: string
  comfyClass?: string
  bgcolor?: string
  graph_id?: string | null
}

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    mode: 'append' | 'replace'
    nodes: NodeSelectorItem[]
    canSendAll?: boolean
    elevated?: boolean
    actionLabel?: string
  }>(),
  {
    canSendAll: true,
    elevated: false,
    actionLabel: '',
  },
)

const emit = defineEmits<{
  select: [keys: string[]]
  'exclude-class': [comfyClass: string]
  close: []
}>()

const POPOVER_WIDTH = 320
const VIEWPORT_MARGIN = 8
const ACTION_SELECTOR = '[data-node-action="true"]:not([disabled])'

const popoverEl = ref<HTMLElement | null>(null)
let returnFocus: HTMLElement | null = null
let returnFocusVisible = false

const modeLabel = computed(() =>
  props.actionLabel
    ? props.actionLabel
    : props.mode === 'append'
      ? t('uiHelpers.nodeSelector.append', {}, 'Append')
      : t('uiHelpers.nodeSelector.replace', {}, 'Replace'),
)

const excludeLabel = computed(() =>
  t('uiHelpers.nodeSelector.excludeNodeType', {}, 'Never suggest this node type'),
)

const position = computed(() => {
  const estimated = Math.min(320, Math.max(1, props.nodes.length) * 44) + 112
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

function actionButtons(): HTMLButtonElement[] {
  return [...(popoverEl.value?.querySelectorAll<HTMLButtonElement>(ACTION_SELECTOR) || [])]
}

function onBackdropPointerDown(event: PointerEvent): void {
  if (event.target !== event.currentTarget) return
  event.stopPropagation()
  emit('close')
}

function chooseNode(item: NodeSelectorItem): void {
  emit('select', [item.key])
  emit('close')
}

function sendToAll(): void {
  if (!props.canSendAll) return
  emit('select', props.nodes.map((item) => item.key))
  emit('close')
}

function onExclude(item: NodeSelectorItem): void {
  if (!item.comfyClass) return
  emit('exclude-class', item.comfyClass)
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Tab') {
    const list = actionButtons()
    if (!list.length) return
    event.preventDefault()
    event.stopPropagation()
    const current = list.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey) ? -1 : 1
    const next = current < 0 ? 0 : (current + delta + list.length) % list.length
    list[next]?.focus()
    return
  }
  if (event.key === 'Enter') {
    const target = event.target instanceof Element ? event.target : null
    const active = document.activeElement
    const button =
      (target?.closest?.(ACTION_SELECTOR) as HTMLButtonElement | null) ||
      (active instanceof HTMLElement ? (active.closest(ACTION_SELECTOR) as HTMLButtonElement | null) : null)
    if (button && popoverEl.value?.contains(button)) {
      event.preventDefault()
      event.stopPropagation()
      button.click()
    }
  }
}

function onViewportChange(): void {
  if (props.open) emit('close')
}

function onWindowScroll(event: Event): void {
  if (!props.open) return
  if (event.target instanceof Node && popoverEl.value?.contains(event.target)) return
  emit('close')
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      // Esc sets browser focus modality to keyboard; only keep :focus-visible on
      // restore when the trigger had it before opening (keyboard activation).
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      void nextTick(() => {
        if (!props.open) return
        actionButtons()[0]?.focus()
      })
    } else if (wasOpen) {
      const target = returnFocus
      const visible = returnFocusVisible
      returnFocus = null
      void nextTick(() => {
        if (target?.isConnected) target.focus({ preventScroll: true, focusVisible: visible })
      })
    }
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onWindowScroll, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onWindowScroll, true)
  if (props.open && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true, focusVisible: returnFocusVisible })
  returnFocus = null
})
</script>

<template>
  <Teleport to="body">
    <template v-if="open">
      <div
        class="fixed inset-0"
        :class="elevated ? 'z-[139]' : 'z-[94]'"
        aria-hidden="true"
        data-testid="node-selector-backdrop"
        @pointerdown="onBackdropPointerDown"
      />

      <div
        ref="popoverEl"
        role="dialog"
        :aria-label="modeLabel"
        class="fixed max-h-[calc(100vh-16px)] w-[320px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border border-line-strong bg-surface p-2 shadow-[var(--lm-menu-shadow)]"
        :class="elevated ? 'z-[140]' : 'z-[95]'"
        :style="position"
        data-testid="node-selector"
        @pointerdown.stop
        @contextmenu.prevent.stop
      >
        <div class="px-2 pb-1.5 pt-1">
          <div class="font-mono lm-t-micro font-semibold uppercase tracking-wider text-accent">
            {{ modeLabel }}
          </div>
          <div class="mt-0.5 lm-t-xs text-subtle">
            {{ t('uiHelpers.nodeSelector.selectTargetNode', {}, 'Select target node') }}
          </div>
        </div>

        <div class="max-h-[320px] overflow-y-auto">
          <div
            v-for="node in nodes"
            :key="node.key"
            class="flex items-center gap-1 rounded-lg transition-colors hover:bg-hover"
          >
            <button
              type="button"
              class="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left lm-t-sm text-ink-soft transition-colors outline-none hover:text-ink focus-visible:bg-hover focus-visible:text-ink"
              data-node-action="true"
              data-testid="node-selector-item"
              :data-key="node.key"
              @click="chooseNode(node)"
            >
              <span
                class="size-2.5 flex-none rounded-full ring-1 ring-white/15"
                :style="{ backgroundColor: node.bgcolor || '#7EA5FF' }"
                aria-hidden="true"
              />
              <span class="flex-none font-mono lm-t-micro text-subtle">#{{ node.id }}</span>
              <span v-if="node.graphName" class="max-w-[96px] flex-none truncate lm-t-micro text-subtle">
                {{ node.graphName }}
              </span>
              <span class="min-w-0 flex-1 truncate">{{ node.title }}</span>
            </button>

            <button
              v-if="node.comfyClass"
              type="button"
              class="grid size-7 flex-none place-items-center rounded-md text-subtle transition-colors outline-none hover:bg-surface hover:text-danger focus-visible:bg-hover focus-visible:text-danger"
              data-testid="node-selector-exclude"
              :data-class="node.comfyClass"
              :aria-label="excludeLabel"
              :title="excludeLabel"
              @click.stop="onExclude(node)"
            >
              <EyeOff :size="13" :stroke-width="1.7" aria-hidden="true" />
            </button>
          </div>

          <div v-if="!nodes.length" class="px-2 py-3 text-center lm-t-xs text-subtle">
            {{ t('webui.workflow.noTargetNodes', {}, 'No matching nodes on canvas') }}
          </div>
        </div>

        <div class="mt-1.5 border-t border-line pt-1.5">
          <button
            type="button"
            class="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-accent-soft px-3 lm-t-sm font-medium text-accent transition-colors outline-none hover:bg-accent/20 focus-visible:bg-accent/20 disabled:pointer-events-none disabled:opacity-40"
            data-node-action="true"
            data-testid="node-selector-send-all"
            :disabled="!canSendAll"
            @click="sendToAll"
          >
            <Send :size="13" :stroke-width="1.8" aria-hidden="true" />
            <span>{{ t('uiHelpers.nodeSelector.sendToAll', {}, 'Send to All') }}</span>
          </button>
        </div>
      </div>
    </template>
  </Teleport>
</template>
