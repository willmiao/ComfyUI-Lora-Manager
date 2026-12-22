<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown, LoaderCircle, Trash2, X } from '@lucide/vue'
import { t } from '@/i18n'

/**
 * Floating Studio Console bulk-action bar.
 *
 * Strictly presentational: the parent owns selection, modals and mutations.
 * The bar mirrors the Select design canvas (dot + "N selected" | Add tags /
 * Favorite / Move / More | Delete icon / Exit icon). Select-all and Clear are
 * intentionally handled by the library toolbar, and "More" is only an intent:
 * the parent opens its menu/popover from the `more` event.
 *
 * Emits are emitted with no payload; every click stops propagation so the bar
 * can be rendered inside the card grid without triggering card activation.
 */

export type BulkActionKey = 'tags' | 'favorite' | 'move' | 'more' | 'delete' | 'exit'

const props = withDefaults(
  defineProps<{
    count: number
    /** Loaded page size; exposed for integration/e2e and future select-all affordances. */
    loadedCount?: number
    /** Whether every loaded row is already selected; exposed like loadedCount. */
    allLoadedSelected?: boolean
    busy?: boolean
    favoriteBusy?: boolean
    favoriteLabel?: string
    disabledActions?: string[]
    /**
     * Positioning mode. `absolute` (default) centers the bar in the nearest
     * positioned ancestor (e.g. the library shell, matching the Select
     * canvas). `fixed` pins it to the viewport for pages without one.
     */
    position?: 'absolute' | 'fixed'
  }>(),
  {
    allLoadedSelected: false,
    busy: false,
    favoriteBusy: false,
    favoriteLabel: '',
    disabledActions: () => [],
    position: 'absolute',
  },
)

const emit = defineEmits<{
  favorite: []
  tags: []
  move: []
  more: []
  delete: []
  exit: []
}>()

const disabledSet = computed(() => new Set(props.disabledActions ?? []))
const noSelection = computed(() => props.count <= 0)

const disabled = computed<Record<BulkActionKey, boolean>>(() => {
  const explicitlyDisabled = disabledSet.value
  return {
    tags: props.busy || noSelection.value || explicitlyDisabled.has('tags'),
    favorite:
      props.busy || props.favoriteBusy || noSelection.value || explicitlyDisabled.has('favorite'),
    move: props.busy || noSelection.value || explicitlyDisabled.has('move'),
    more: props.busy || explicitlyDisabled.has('more'),
    delete: props.busy || noSelection.value || explicitlyDisabled.has('delete'),
    // Exit stays available while busy/empty so the user can always leave bulk
    // mode; an explicit disabledActions entry can still switch it off.
    exit: explicitlyDisabled.has('exit'),
  }
})

const countLabel = computed(() =>
  t('loras.bulkOperations.selected', { count: props.count }, `${props.count} selected`),
)
const toolbarLabel = computed(() => t('webui.bulk.toolbar', {}, 'Bulk actions'))
const tagsLabel = computed(() => t('webui.bulk.addTags', {}, 'Add tags'))
const tagsTitle = computed(() =>
  t('loras.bulkOperations.addTags', {}, 'Add tags to selected'),
)
const favoriteLabel = computed(() => props.favoriteLabel || t('webui.bulk.favorite', {}, 'Favorite'))
const favoriteTitle = computed(() =>
  t('loras.bulkOperations.setFavorite', {}, 'Set as Favorite'),
)
const moveLabel = computed(() => t('common.actions.move', {}, 'Move'))
const moveTitle = computed(() =>
  t('loras.bulkOperations.moveAll', {}, 'Move selected to folder'),
)
const moreLabel = computed(() => t('webui.bulk.more', {}, 'More'))
const moreTitle = computed(() => t('modelCard.actions.moreActions', {}, 'More actions'))
const deleteLabel = computed(() =>
  t('loras.bulkOperations.deleteAll', {}, 'Delete selected'),
)
const exitLabel = computed(() =>
  t('help.shortcuts.entries.exitBulkMode', {}, 'Exit bulk mode'),
)

function fire(action: BulkActionKey): void {
  if (disabled.value[action]) return
  switch (action) {
    case 'tags':
      emit('tags')
      break
    case 'favorite':
      emit('favorite')
      break
    case 'move':
      emit('move')
      break
    case 'more':
      emit('more')
      break
    case 'delete':
      emit('delete')
      break
    case 'exit':
      emit('exit')
      break
  }
}
</script>

<template>
  <div
    class="lm-bulk-bar"
    :class="position === 'fixed' ? 'lm-bulk-bar--fixed' : 'lm-bulk-bar--absolute'"
    role="toolbar"
    aria-orientation="horizontal"
    :aria-label="toolbarLabel"
    :aria-busy="busy ? 'true' : undefined"
    :data-testid="'bulk-action-bar'"
    :data-count="count"
    :data-loaded-count="loadedCount"
    :data-all-loaded-selected="allLoadedSelected ? 'true' : 'false'"
    @click.stop
  >
    <div class="lm-bulk-count" aria-live="polite" aria-atomic="true" data-testid="bulk-count">
      <span class="lm-bulk-dot" aria-hidden="true" />
      <span class="lm-bulk-count-text tabular-nums inline-block min-w-[7.5ch]">{{ countLabel }}</span>
    </div>

    <span class="lm-bulk-divider" aria-hidden="true" />

    <div class="lm-bulk-actions">
      <button
        type="button"
        class="lm-bulk-btn"
        :title="tagsTitle"
        :disabled="disabled.tags"
        :aria-disabled="disabled.tags ? 'true' : undefined"
        data-testid="bulk-tags"
        @click.stop="fire('tags')"
      >
        {{ tagsLabel }}
      </button>

      <button
        type="button"
        class="lm-bulk-btn lm-bulk-favorite"
        :title="favoriteTitle"
        :disabled="disabled.favorite"
        :aria-disabled="disabled.favorite ? 'true' : undefined"
        :aria-busy="favoriteBusy ? 'true' : undefined"
        data-testid="bulk-favorite"
        @click.stop="fire('favorite')"
      >
        <span v-if="favoriteBusy" class="inline-flex animate-spin motion-reduce:animate-none" aria-hidden="true">
          <LoaderCircle :size="12" :stroke-width="2" aria-hidden="true" />
        </span>
        <span>{{ favoriteLabel }}</span>
      </button>

      <button
        type="button"
        class="lm-bulk-btn"
        :title="moveTitle"
        :disabled="disabled.move"
        :aria-disabled="disabled.move ? 'true' : undefined"
        data-testid="bulk-move"
        @click.stop="fire('move')"
      >
        {{ moveLabel }}
      </button>

      <button
        type="button"
        class="lm-bulk-btn lm-bulk-more"
        :title="moreTitle"
        aria-haspopup="menu"
        :disabled="disabled.more"
        :aria-disabled="disabled.more ? 'true' : undefined"
        data-testid="bulk-more"
        @click.stop="fire('more')"
      >
        <span>{{ moreLabel }}</span>
        <ChevronDown :size="10" :stroke-width="2" aria-hidden="true" />
      </button>
    </div>

    <span class="lm-bulk-spacer" aria-hidden="true" />

    <div class="lm-bulk-end">
      <button
        type="button"
        class="lm-bulk-icon lm-bulk-delete"
        :title="deleteLabel"
        :aria-label="deleteLabel"
        :disabled="disabled.delete"
        :aria-disabled="disabled.delete ? 'true' : undefined"
        data-testid="bulk-delete"
        @click.stop="fire('delete')"
      >
        <Trash2 :size="14" :stroke-width="1.7" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="lm-bulk-icon lm-bulk-exit"
        :title="exitLabel"
        :aria-label="exitLabel"
        :disabled="disabled.exit"
        :aria-disabled="disabled.exit ? 'true' : undefined"
        data-testid="bulk-exit"
        @click.stop="fire('exit')"
      >
        <X :size="13" :stroke-width="2" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.lm-bulk-bar {
  position: absolute;
  left: 50%;
  bottom: calc(18px + env(safe-area-inset-bottom, 0px));
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 4px;
  width: 690px;
  max-width: calc(100% - 24px);
  height: 50px;
  padding: 0 8px 0 14px;
  border: 1px solid var(--lm-bulkbar-border);
  border-radius: 13px;
  background: var(--lm-bulkbar);
  box-shadow:
    var(--lm-shadow),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
  backdrop-filter: blur(16px);
  color: var(--lm-ink);
  font-family: 'Inter Variable', 'Inter', 'Segoe UI', system-ui, sans-serif;
  transform: translateX(-50%);
}

.lm-bulk-bar--fixed {
  position: fixed;
}

@media (min-width: 1600px) {
  .lm-bulk-bar {
    height: 52px;
  }

  .lm-bulk-btn {
    height: 34px;
  }
}

.lm-bulk-count {
  display: flex;
  flex: none;
  align-items: center;
  gap: 7px;
  padding-right: 10px;
}

.lm-bulk-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 999px;
  background: var(--lm-accent);
  box-shadow: 0 0 0 3px var(--lm-accent-soft);
}

.lm-bulk-count-text {
  color: var(--lm-ink);
  font-size: var(--lm-fs-sm);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.lm-bulk-divider {
  width: 1px;
  height: 22px;
  flex: none;
  background: var(--lm-line-strong);
}

.lm-bulk-actions {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
}

.lm-bulk-spacer {
  flex: 1 1 auto;
  min-width: 0;
}

.lm-bulk-end {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.lm-bulk-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--lm-ink-soft);
  font-size: var(--lm-fs-sm);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.lm-bulk-btn:hover:not(:disabled) {
  background: rgba(128, 128, 128, 0.14);
  color: var(--lm-ink);
}

.lm-bulk-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.lm-bulk-btn:focus-visible,
.lm-bulk-icon:focus-visible {
  outline: 2px solid var(--lm-focus);
  outline-offset: 2px;
}

.lm-bulk-icon {
  display: grid;
  width: 32px;
  height: 32px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease,
    border-color 120ms ease;
}

.lm-bulk-delete {
  color: var(--lm-danger);
}

.lm-bulk-delete:hover:not(:disabled) {
  background: rgba(190, 80, 84, 0.15);
  color: var(--lm-danger);
}

.lm-bulk-exit {
  border: 1px solid var(--lm-line-strong);
  background: var(--lm-surface-3);
  color: var(--lm-muted);
}

.lm-bulk-exit:hover:not(:disabled) {
  background: rgba(128, 128, 128, 0.18);
  color: var(--lm-ink);
}

.lm-bulk-icon:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* Wrap onto a second row while the bar is too narrow for one line. The
   breakpoint accounts for the content-area width (the library sidebar can
   leave the bar under ~500px while the viewport is still ~760px). */
@media (max-width: 760px) {
  .lm-bulk-bar {
    height: auto;
    min-height: 50px;
    flex-wrap: wrap;
    row-gap: 4px;
    gap: 2px;
    padding: 6px 8px;
  }

  .lm-bulk-count {
    padding-right: 6px;
  }

  .lm-bulk-btn {
    padding: 0 7px;
    font-size: var(--lm-fs-xs);
  }

  .lm-bulk-divider,
  .lm-bulk-spacer {
    display: none;
  }

  .lm-bulk-end {
    margin-left: auto;
  }

  .lm-bulk-actions {
    order: 3;
    flex-basis: 100%;
    flex-wrap: wrap;
  }
}

@media (prefers-reduced-motion: reduce) {
  .lm-bulk-btn,
  .lm-bulk-icon {
    transition: none;
  }
}
</style>
