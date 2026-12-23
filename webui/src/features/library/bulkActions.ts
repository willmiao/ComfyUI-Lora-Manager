import type { ContextMenuActionItem } from '@/components/contextMenuTypes'

export interface BulkMenuState {
  count: number
  standalone: boolean
  /** Number of selected items whose `skip_metadata_refresh` flag is known true. */
  skipCount?: number
  /** Total selected items for which skip_metadata_refresh is known. */
  knownSkipCount?: number
  /** Label for bulk favorite toggle (Set as Favorite / Remove from Favorites). */
  favoriteLabel?: string
  favoriteBusy?: boolean
}

/**
 * Shared items for the Bulk right-click menu (selected cards) and the bulk-mode
 * toolbar's "Bulk Operations" dropdown. Action ids are handled by `LibraryView`.
 */
export function buildBulkMenuItems(state: BulkMenuState, t: (key: string, params: Record<string, unknown> | undefined, fallback: string) => string = (_k, _p, fb) => fb): ContextMenuActionItem[] {
  const disabled = state.count <= 0
  const item = (
    id: string,
    labelKey: string,
    fallback: string,
    group: number,
    extra: Partial<ContextMenuActionItem> = {},
  ): ContextMenuActionItem => ({
    id,
    label: t(labelKey, undefined, fallback),
    group,
    testid: `bulk-menu-${id}`,
    disabled,
    ...extra,
  })

  const sendChildren: ContextMenuActionItem[] = [
    item('bulk-send-append', 'webui.menu.sendAppend', 'Append to workflow', 0, {
      testid: 'bulk-menu-send-append',
      disabled: disabled || state.standalone,
      disabledReason: state.standalone ? t('webui.workflow.unavailableStandalone', undefined, 'Unavailable in standalone mode') : undefined,
    }),
    item('bulk-send-replace', 'webui.menu.sendReplace', 'Replace in workflow', 0, {
      testid: 'bulk-menu-send-replace',
      disabled: disabled || state.standalone,
    }),
  ]

  const favoriteLabel = state.favoriteLabel || t('loras.bulkOperations.setFavorite', undefined, 'Set as Favorite')
  const items: ContextMenuActionItem[] = [
    item('bulk-tags', 'webui.bulk.addTags', 'Add tags…', 0),
    item('bulk-favorite', 'loras.bulkOperations.setFavorite', favoriteLabel, 0, {
      label: favoriteLabel,
      disabled: disabled || Boolean(state.favoriteBusy),
      testid: 'bulk-menu-bulk-favorite',
    }),
    item('bulk-move', 'common.actions.move', 'Move to folder…', 0),
    item('bulk-base-model', 'webui.bulk.setBaseModel', 'Set base model…', 0),
    item('bulk-rating', 'webui.bulk.setRating', 'Set content rating…', 0),
    {
      id: 'bulk-send',
      label: t('webui.bulk.sendToWorkflow', undefined, 'Send to workflow'),
      group: 1,
      testid: 'bulk-menu-bulk-send',
      disabled: disabled || state.standalone,
      disabledReason: state.standalone
        ? t('webui.workflow.unavailableStandalone', undefined, 'Unavailable in standalone mode — use Copy syntax')
        : undefined,
      children: sendChildren,
    },
    // Top-level fallback so Copy all syntax stays reachable in standalone where Send is disabled.
    item('bulk-copy-all', 'webui.bulk.copyAllSyntax', 'Copy all syntax', 1, {
      testid: 'bulk-menu-copy-all',
      disabled,
    }),
    item('bulk-refresh', 'webui.menu.refreshMetadata', 'Refresh metadata', 2),
    item('bulk-check-updates', 'webui.bulk.checkUpdates', 'Check updates for selected', 2),
  ]

  const skipCount = state.skipCount ?? 0
  const known = state.knownSkipCount ?? state.count
  if (known > 0 && skipCount < known) {
    items.push(item('bulk-skip-refresh', 'webui.bulk.skipRefresh', 'Skip metadata refresh', 2))
  }
  if (skipCount > 0) {
    items.push(
      item('bulk-resume-refresh', 'webui.bulk.resumeRefresh', 'Resume metadata refresh', 2, {
        hint: skipCount > 0 && skipCount < known ? String(skipCount) : undefined,
      }),
    )
  }

  items.push(
    item('bulk-auto-organize', 'webui.bulk.autoOrganize', 'Auto-organize…', 3),
    item('bulk-examples-missing', 'webui.bulk.downloadExamples', 'Download missing examples', 3),
  )
  if (state.count > 0) {
    items.push(item('bulk-clear-selection', 'webui.bulk.clearSelection', 'Clear selection', 4))
  }
  items.push(
    item('bulk-delete', 'webui.bulk.deleteCount', `Delete ${state.count} model(s)…`, 4, {
      label: t('webui.bulk.deleteCount', { count: state.count }, `Delete ${state.count} models…`),
      danger: true,
      testid: 'bulk-menu-bulk-delete',
    }),
  )
  return items
}
