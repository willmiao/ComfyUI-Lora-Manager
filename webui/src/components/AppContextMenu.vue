<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { Check, ChevronRight } from '@lucide/vue'
import { t } from '@/i18n'
import type { ContextMenuActionItem } from './contextMenuTypes'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    items: ContextMenuActionItem[]
    title?: string
    testIdPrefix?: string
    menuTestId?: string
    width?: number
  }>(),
  {
    title: '',
    testIdPrefix: 'ctx-menu',
    menuTestId: '',
    width: 248,
  },
)

const emit = defineEmits<{
  select: [id: string]
  close: []

}>()

const MENU_ITEM_HEIGHT = 34
const SEPARATOR_HEIGHT = 9
const CHROME_HEIGHT = 12
const TITLE_HEIGHT = 38
const FLYOUT_WIDTH = 232
const VIEWPORT_MARGIN = 8
const HOVER_CLOSE_GRACE_MS = 250
const ITEM_SELECTOR =
  '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([aria-disabled="true"])'

const menuEl = ref<HTMLElement | null>(null)
const flyoutEl = ref<HTMLElement | null>(null)
const measuredHeight = ref(0)
const flyoutMeasuredHeight = ref(0)
const openParentId = ref<string | null>(null)
const parentButtonEl = ref<HTMLElement | null>(null)
const flyoutPosition = ref<{ left: number; top: number }>({ left: 8, top: 8 })

let returnFocus: HTMLElement | null = null
let returnFocusVisible = false
let actionChosen = false
let hoverCloseTimer: ReturnType<typeof setTimeout> | null = null

const activeParent = computed(
  () => props.items.find((item) => item.id === openParentId.value) ?? null,
)
const submenuItems = computed(() => activeParent.value?.children ?? [])

function hasChildren(item: ContextMenuActionItem): boolean {
  return Boolean(item.children && item.children.length)
}

function usesLeadingSlot(items: ContextMenuActionItem[]): boolean {
  return items.some((item) => Boolean(item.icon) || item.checked !== undefined)
}

function hasLeadingIcon(item: ContextMenuActionItem): boolean {
  return Boolean(iconComponent(item.icon))
}

function hasGroupSeparator(index: number): boolean {
  if (index <= 0) return false
  return (props.items[index]?.group ?? 0) !== (props.items[index - 1]?.group ?? 0)
}

const position = computed(() => {
  const estimated =
    props.items.length * MENU_ITEM_HEIGHT +
    props.items.filter((_, index) => hasGroupSeparator(index)).length * SEPARATOR_HEIGHT +
    (props.title ? TITLE_HEIGHT : 0) +
    CHROME_HEIGHT
  if (typeof window === 'undefined') {
    return { left: `${props.x}px`, top: `${props.y}px`, width: `${props.width}px` }
  }
  const height = measuredHeight.value || estimated
  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - props.width - VIEWPORT_MARGIN)
  const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN)
  return {
    left: `${Math.max(VIEWPORT_MARGIN, Math.min(props.x, maxLeft))}px`,
    top: `${Math.max(VIEWPORT_MARGIN, Math.min(props.y, maxTop))}px`,
    width: `${props.width}px`,
  }
})

const flyoutStyle = computed(() => ({
  left: `${flyoutPosition.value.left}px`,
  top: `${flyoutPosition.value.top}px`,
  width: `${FLYOUT_WIDTH}px`,
}))

function iconComponent(icon: unknown): Component | null {
  return icon ? (icon as Component) : null
}

function rightHint(item: ContextMenuActionItem): string {
  // Explicit `hint` (including '') wins so long labels can opt out of auto badges.
  if (item.hint !== undefined) return item.hint
  if (item.disabled && item.disabledReason) {
    if (item.disabledReason.length <= 20) return item.disabledReason
    return /standalone/i.test(item.disabledReason)
      ? t('webui.menu.standaloneShort', {})
      : t('settings.about.unavailable', {})
  }
  return item.hint || ''
}

function itemTestId(item: ContextMenuActionItem): string {
  return item.testid || `${props.testIdPrefix}-${item.id}`
}

function updateFlyoutPosition(anchor: HTMLElement): void {
  if (typeof window === 'undefined') return
  const rect = anchor.getBoundingClientRect()
  const estimated = submenuItems.value.length * MENU_ITEM_HEIGHT + CHROME_HEIGHT
  const height = flyoutMeasuredHeight.value || estimated
  const rightLeft = rect.right + 2
  const left =
    rightLeft + FLYOUT_WIDTH <= window.innerWidth - VIEWPORT_MARGIN
      ? rightLeft
      : Math.max(VIEWPORT_MARGIN, rect.left - FLYOUT_WIDTH - 2)
  const top = Math.max(
    VIEWPORT_MARGIN,
    Math.min(rect.top - 5, window.innerHeight - height - VIEWPORT_MARGIN),
  )
  flyoutPosition.value = { left, top }
}

function mainEnabledItems(): HTMLButtonElement[] {
  return [...(menuEl.value?.querySelectorAll<HTMLButtonElement>(ITEM_SELECTOR) || [])]
}

function flyoutEnabledItems(): HTMLButtonElement[] {
  return [...(flyoutEl.value?.querySelectorAll<HTMLButtonElement>(ITEM_SELECTOR) || [])]
}

function openSubmenu(item: ContextMenuActionItem, button: HTMLElement, focusFirstChild = false): void {
  if (item.disabled || !hasChildren(item)) return
  clearHoverCloseTimer()
  openParentId.value = item.id
  parentButtonEl.value = button
  flyoutMeasuredHeight.value = 0
  updateFlyoutPosition(button)
  void nextTick(() => {
    if (openParentId.value !== item.id) return
    updateFlyoutPosition(button)
    flyoutMeasuredHeight.value = flyoutEl.value?.offsetHeight || 0
    if (focusFirstChild) flyoutEnabledItems()[0]?.focus()
  })
}

function closeSubmenu(restoreParentFocus = false): void {
  clearHoverCloseTimer()
  const fallbackParentId = openParentId.value
  openParentId.value = null
  const anchor = parentButtonEl.value
  void nextTick(() => {
    if (restoreParentFocus) {
      const target =
        anchor?.isConnected
          ? anchor
          : mainEnabledItems().find(
              (el) => el.dataset.testid === `${props.testIdPrefix}-${fallbackParentId ?? ''}`,
            ) || null
      target?.focus()
    }
    if (!restoreParentFocus || openParentId.value === null) parentButtonEl.value = null
  })
}

function clearHoverCloseTimer(): void {
  if (hoverCloseTimer !== null) {
    clearTimeout(hoverCloseTimer)
    hoverCloseTimer = null
  }
}

function scheduleCloseSubmenu(): void {
  clearHoverCloseTimer()
  if (openParentId.value === null) return
  hoverCloseTimer = setTimeout(() => {
    hoverCloseTimer = null
    closeSubmenu(false)
  }, HOVER_CLOSE_GRACE_MS)
}

function toggleSubmenu(item: ContextMenuActionItem, button: HTMLElement): void {
  if (openParentId.value === item.id) closeSubmenu(false)
  else openSubmenu(item, button, false)
}

function chooseLeaf(item: ContextMenuActionItem): void {
  if (item.disabled || hasChildren(item)) return
  actionChosen = true
  emit('select', item.id)
  emit('close')
}

function onItemClick(item: ContextMenuActionItem, event: MouseEvent): void {
  if (item.disabled) return
  const button = event.currentTarget as HTMLElement
  if (hasChildren(item)) {
    // Hover already opens the submenu on pointerenter; a click on the parent
    // must keep it open (idempotent), never toggle it shut.
    openSubmenu(item, button, false)
    return
  }
  chooseLeaf(item)
}

function onItemEnterKey(item: ContextMenuActionItem, event: KeyboardEvent): void {
  if (item.disabled) return
  const button = event.currentTarget as HTMLElement
  if (hasChildren(item)) {
    openSubmenu(item, button, true)
    return
  }
  chooseLeaf(item)
}

function onItemHover(item: ContextMenuActionItem, event: PointerEvent): void {
  clearHoverCloseTimer()
  if (item.disabled) {
    scheduleCloseSubmenu()
    return
  }
  if (hasChildren(item)) {
    openSubmenu(item, event.currentTarget as HTMLElement, false)
  } else if (openParentId.value !== null) {
    scheduleCloseSubmenu()
  }
}

function onItemLeave(item: ContextMenuActionItem): void {
  if (item.disabled || !hasChildren(item)) return
  if (openParentId.value === item.id) scheduleCloseSubmenu()
}

function onFlyoutEnter(): void {
  clearHoverCloseTimer()
}

function onFlyoutLeave(): void {
  scheduleCloseSubmenu()
}

function moveInList(list: HTMLButtonElement[], delta: number): void {
  if (!list.length) return
  const current = list.indexOf(document.activeElement as HTMLButtonElement)
  const next = current < 0 ? 0 : (current + delta + list.length) % list.length
  list[next]?.focus()
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape' || event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') {
    clearHoverCloseTimer()
  }

  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (openParentId.value !== null) closeSubmenu(true)
    else emit('close')
    return
  }

  const active = document.activeElement
  const inFlyout = Boolean(flyoutEl.value && active instanceof Node && flyoutEl.value.contains(active))

  if (event.key === 'ArrowRight' && !inFlyout) {
    const currentItem = props.items.find(
      (item) => itemTestId(item) === (active as HTMLElement | null)?.dataset?.testid,
    )
    if (currentItem && hasChildren(currentItem) && !currentItem.disabled) {
      event.preventDefault()
      event.stopPropagation()
      openSubmenu(currentItem, active as HTMLElement, true)
    }
    return
  }

  if (event.key === 'ArrowLeft' && inFlyout) {
    event.preventDefault()
    event.stopPropagation()
    closeSubmenu(true)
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

  const list = inFlyout ? flyoutEnabledItems() : mainEnabledItems()
  if (!list.length) return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Home') list[0]?.focus()
  else if (event.key === 'End') list[list.length - 1]?.focus()
  else if (event.key === 'Tab') moveInList(list, event.shiftKey ? -1 : 1)
  else moveInList(list, event.key === 'ArrowDown' ? 1 : -1)
}

function onBackdropPointerDown(event: PointerEvent): void {
  if (event.target !== event.currentTarget) return
  event.stopPropagation()
  emit('close')
}

function onBackdropContextMenu(event: MouseEvent): void {
  event.preventDefault()
  event.stopPropagation()
  if (event.target !== event.currentTarget) return
  const x = event.clientX
  const y = event.clientY
  emit('close')
  // Re-dispatch at the same coordinates after the backdrop closes so one
  // right-click switches directly to the menu of the card underneath.
  void nextTick(() => {
    if (typeof document.elementsFromPoint !== 'function') return
    try {
      const target = document
        .elementsFromPoint(x, y)
        .find(
          (node) =>
            node instanceof Element &&
            !node.closest('[data-testid="context-menu-backdrop"]'),
        )
      target?.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          button: 2,
        }),
      )
    } catch {
      /* Synthetic contextmenu re-dispatch must never throw unhandled. */
    }
  })
}

function onViewportResize(): void {
  if (props.open) emit('close')
}

function onScroll(event: Event): void {
  if (!props.open) return
  if (
    event.target instanceof Node &&
    (menuEl.value?.contains(event.target) || flyoutEl.value?.contains(event.target))
  ) {
    return
  }
  emit('close')
}

watch(
  () => props.open,
  (open, wasOpen) => {
    clearHoverCloseTimer()
    if (open) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      // Esc switches browser modality to keyboard; preserve :focus-visible on
      // restore only when the opener itself had keyboard focus visibility.
      returnFocusVisible = Boolean(returnFocus?.matches(':focus-visible'))
      actionChosen = false
      openParentId.value = null
      parentButtonEl.value = null
      measuredHeight.value = 0
      void nextTick(() => {
        if (!props.open) return
        measuredHeight.value = menuEl.value?.offsetHeight || 0
        mainEnabledItems()[0]?.focus()
      })
    } else if (wasOpen) {
      openParentId.value = null
      parentButtonEl.value = null
      measuredHeight.value = 0
      const target = returnFocus
      const visible = returnFocusVisible
      returnFocus = null
      const restoreTarget = actionChosen ? null : target
      actionChosen = false
      void nextTick(() => {
        if (restoreTarget?.isConnected) restoreTarget.focus({ preventScroll: true, focusVisible: visible })
      })
    }
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', onViewportResize)
  window.addEventListener('scroll', onScroll, true)
  if (props.open) {
    void nextTick(() => {
      measuredHeight.value = menuEl.value?.offsetHeight || 0
    })
  }
})

onBeforeUnmount(() => {
  clearHoverCloseTimer()
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onViewportResize)
  window.removeEventListener('scroll', onScroll, true)
  if (props.open && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true, focusVisible: returnFocusVisible })
  returnFocus = null
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[149]"
      data-testid="context-menu-backdrop"
      @pointerdown="onBackdropPointerDown"
      @contextmenu="onBackdropContextMenu"
    >
      <div
        ref="menuEl"
        role="menu"
        :aria-label="title || t('webui.menu.title', {})"
        class="ctx-menu-panel fixed z-[150] max-h-[calc(100vh-16px)] overflow-y-auto rounded-xl p-1.5 shadow-[var(--lm-menu-shadow)]"
        :style="position"
        :data-testid="menuTestId || 'context-menu'"
        @pointerdown.stop
        @contextmenu.prevent.stop
      >
        <div
          v-if="title"
          class="ctx-menu-header lm-t-menu mb-1 flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-2 font-semibold text-ink"
          :data-testid="`${testIdPrefix}-title`"
        >
          <span class="min-w-0 truncate">{{ title }}</span>
        </div>

        <template v-for="(item, index) in items" :key="item.id">
          <div
            v-if="hasGroupSeparator(index)"
            class="ctx-menu-sep mx-1.5 my-1.5 h-px"
            role="separator"
            aria-hidden="true"
          />
          <button
            type="button"
            :role="item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'"
            :aria-checked="item.checked !== undefined ? (item.checked ? 'true' : 'false') : undefined"
            :aria-haspopup="hasChildren(item) ? 'menu' : undefined"
            :aria-expanded="hasChildren(item) ? (openParentId === item.id ? 'true' : 'false') : undefined"
            class="ctx-menu-item flex w-full items-center text-left outline-none transition-colors duration-100"
            :class="[
              item.danger
                ? 'ctx-item-danger text-danger'
                : item.accent
                  ? 'ctx-item-accent text-accent hover:bg-accent-soft focus-visible:bg-accent-soft'
                  : 'ctx-item-normal text-ink',
              openParentId === item.id ? 'ctx-item-open' : '',
              item.disabled ? 'cursor-not-allowed opacity-40' : '',
            ]"
            :aria-disabled="item.disabled ? 'true' : undefined"
            :title="item.disabled && item.disabledReason ? item.disabledReason : undefined"
            :data-testid="itemTestId(item)"
            @click.stop="onItemClick(item, $event)"
            @keydown.enter.stop.prevent="onItemEnterKey(item, $event)"
            @pointerenter="onItemHover(item, $event)"
            @pointerleave="onItemLeave(item)"
          >
            <template v-if="usesLeadingSlot(items)">
              <Check
                v-if="item.checked"
                :size="16"
                :stroke-width="1.8"
                class="flex-none text-accent"
                aria-hidden="true"
              />
              <component
                :is="iconComponent(item.icon)"
                v-else-if="hasLeadingIcon(item)"
                :size="16"
                :stroke-width="1.8"
                class="ctx-item-icon flex-none"
                :class="item.danger ? 'text-danger' : item.accent ? 'text-accent' : 'text-muted'"
                aria-hidden="true"
              />
              <span v-else class="size-4 flex-none" aria-hidden="true" />
            </template>
            <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
            <span
              v-if="rightHint(item)"
              class="lm-t-micro max-w-[88px] shrink-0 truncate font-normal text-muted"
            >{{ rightHint(item) }}</span>
            <ChevronRight
              v-if="hasChildren(item) && !item.disabled"
              :size="14"
              :stroke-width="1.8"
              class="flex-none text-muted"
              aria-hidden="true"
            />
          </button>
        </template>
      </div>

      <div
        v-if="openParentId !== null && activeParent && submenuItems.length"
        ref="flyoutEl"
        role="menu"
        :aria-label="activeParent.label"
        class="ctx-menu-panel fixed z-[151] max-h-[calc(100vh-16px)] overflow-y-auto rounded-xl p-1.5 shadow-[var(--lm-menu-shadow)]"
        :style="flyoutStyle"
        data-testid="context-menu-flyout"
        @pointerdown.stop
        @contextmenu.prevent.stop
        @pointerenter="onFlyoutEnter"
        @pointerleave="onFlyoutLeave"
      >
        <template v-for="(child, childIndex) in submenuItems" :key="child.id">
          <div
            v-if="childIndex > 0 && (child.group ?? 0) !== (submenuItems[childIndex - 1]?.group ?? 0)"
            class="ctx-menu-sep mx-1.5 my-1.5 h-px"
            role="separator"
            aria-hidden="true"
          />
          <button
            type="button"
            :role="child.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'"
            :aria-checked="child.checked !== undefined ? (child.checked ? 'true' : 'false') : undefined"
            class="ctx-menu-item flex w-full items-center text-left outline-none transition-colors duration-100"
            :class="[
              child.danger
                ? 'ctx-item-danger text-danger'
                : child.accent
                  ? 'ctx-item-accent text-accent hover:bg-accent-soft focus-visible:bg-accent-soft'
                  : 'ctx-item-normal text-ink',
              openParentId !== null && openParentId === child.id ? 'ctx-item-open' : '',
              child.disabled ? 'cursor-not-allowed opacity-40' : '',
            ]"
            :aria-disabled="child.disabled ? 'true' : undefined"
            :title="child.disabled && child.disabledReason ? child.disabledReason : undefined"
            :data-testid="itemTestId(child)"
            @click.stop="onItemClick(child, $event)"
            @keydown.enter.stop.prevent="onItemEnterKey(child, $event)"
            @pointerenter="onFlyoutEnter"
          >
            <template v-if="usesLeadingSlot(submenuItems)">
              <Check
                v-if="child.checked"
                :size="16"
                :stroke-width="1.8"
                class="flex-none text-accent"
                aria-hidden="true"
              />
              <component
                :is="iconComponent(child.icon)"
                v-else-if="hasLeadingIcon(child)"
                :size="16"
                :stroke-width="1.8"
                class="ctx-item-icon flex-none"
                :class="child.danger ? 'text-danger' : child.accent ? 'text-accent' : 'text-muted'"
                aria-hidden="true"
              />
              <span v-else class="size-4 flex-none" aria-hidden="true" />
            </template>
            <span class="min-w-0 flex-1 truncate">{{ child.label }}</span>
            <span v-if="rightHint(child)" class="lm-t-micro max-w-[88px] shrink-0 truncate font-normal text-muted">{{ rightHint(child) }}</span>
          </button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ctx-menu-panel {
  background-color: var(--lm-menu-bg);
  border: 1px solid var(--lm-menu-border);
}

.ctx-menu-header {
  border-bottom: 1px solid var(--lm-menu-sep);
}

.ctx-menu-sep {
  background-color: var(--lm-menu-sep);
}

.ctx-menu-item {
  height: 34px;
  min-height: 34px;
  padding-left: 10px;
  padding-right: 10px;
  gap: 9px;
  border-radius: 8px;
  font-size: var(--lm-fs-menu);
  line-height: 1.4;
}

.ctx-menu-item.ctx-item-normal {
  color: var(--lm-ink);
}

.ctx-menu-item.ctx-item-danger {
  color: var(--lm-menu-danger);
}

.ctx-menu-item .ctx-item-icon {
  color: var(--lm-menu-icon);
}

.ctx-menu-item.ctx-item-accent .ctx-item-icon {
  color: var(--lm-accent);
}

.ctx-menu-item.ctx-item-danger .ctx-item-icon {
  color: var(--lm-menu-danger);
}

.ctx-menu-item:not([aria-disabled='true']):hover,
.ctx-menu-item:not([aria-disabled='true']):focus,
.ctx-menu-item.ctx-item-open {
  background-color: var(--lm-menu-hover);
}

.ctx-menu-item.ctx-item-normal:not([aria-disabled='true']):hover,
.ctx-menu-item.ctx-item-normal:not([aria-disabled='true']):focus {
  color: var(--lm-ink-strong);
}

.ctx-menu-item.ctx-item-normal:not([aria-disabled='true']):hover .ctx-item-icon,
.ctx-menu-item.ctx-item-normal:not([aria-disabled='true']):focus .ctx-item-icon {
  color: var(--lm-accent);
}

.ctx-menu-item.ctx-item-danger:not([aria-disabled='true']):hover,
.ctx-menu-item.ctx-item-danger:not([aria-disabled='true']):focus {
  background-color: color-mix(in srgb, var(--lm-menu-danger) 16%, transparent);
}

@media (pointer: coarse) {
  .ctx-menu-item {
    height: 40px;
    min-height: 40px;
  }
}
</style>
