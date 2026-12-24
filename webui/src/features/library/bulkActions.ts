import type { Component } from 'vue'
import {
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCheck,
  Folder,
  Images,
  Layers,
  RefreshCw,
  Send,
  Shield,
  Star,
  Tags,
  Trash2,
  X,
} from '@lucide/vue'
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
    icon?: Component,
    extra: Partial<ContextMenuActionItem> = {},
  ): ContextMenuActionItem => ({
    id,
    label: t(labelKey, undefined, fallback),
    group,
    ...(icon ? { icon } : {}),
    testid: `bulk-menu-${id}`,
    disabled,
    ...extra,
  })

  const sendChildren: ContextMenuActionItem[] = [
    item('bulk-send-append', 'webui.menu.sendAppend', 'Append to workflow', 0, Send, {
      testid: 'bulk-menu-send-append',
      disabled: disabled || state.standalone,
      disabledReason: state.standalone ? t('webui.workflow.unavailableStandalone', undefined, 'Unavailable in standalone mode') : undefined,
    }),
    item('bulk-send-replace', 'webui.menu.sendReplace', 'Replace in workflow', 0, Send, {
      testid: 'bulk-menu-send-replace',
      disabled: disabled || state.standalone,
    }),
  ]

  const favoriteLabel = state.favoriteLabel || t('loras.bulkOperations.setFavorite', undefined, 'Set as Favorite')
  const items: ContextMenuActionItem[] = [
    item('bulk-tags', 'webui.bulk.addTags', 'Add tags…', 0, Tags),
    item('bulk-favorite', 'loras.bulkOperations.setFavorite', favoriteLabel, 0, Star, {
      label: favoriteLabel,
      disabled: disabled || Boolean(state.favoriteBusy),
      testid: 'bulk-menu-bulk-favorite',
    }),
    item('bulk-move', 'webui.bulk.moveToFolderMenu', 'Move to folder…', 0, Folder),
    item('bulk-base-model', 'webui.bulk.setBaseModel', 'Set base model…', 0, Layers),
    item('bulk-rating', 'webui.bulk.setRating', 'Set content rating…', 0, Shield),
    {
      id: 'bulk-send',
      label: t('webui.bulk.sendToWorkflow', undefined, 'Send to workflow'),
      group: 0,
      icon: Send,
      testid: 'bulk-menu-bulk-send',
      disabled: disabled || state.standalone,
      disabledReason: state.standalone
        ? t('webui.workflow.unavailableStandalone', undefined, 'Unavailable in standalone mode — use Copy syntax')
        : undefined,
      children: sendChildren,
    },
    // Top-level fallback so Copy all syntax stays reachable in standalone where Send is disabled.
    item('bulk-copy-all', 'webui.bulk.copyAllSyntax', 'Copy all syntax', 0, Copy, {
      testid: 'bulk-menu-copy-all',
      disabled,
    }),
    item('bulk-refresh', 'webui.menu.refreshMetadata', 'Refresh metadata', 1, RefreshCw),
    item('bulk-check-updates', 'webui.bulk.checkUpdates', 'Check updates for selected', 1, FileCheck),
  ]

  const skipCount = state.skipCount ?? 0
  const known = state.knownSkipCount ?? state.count
  if (known > 0 && skipCount < known) {
    items.push(item('bulk-skip-refresh', 'webui.bulk.skipRefresh', 'Skip metadata refresh', 1, EyeOff))
  }
  if (skipCount > 0) {
    items.push(
      item('bulk-resume-refresh', 'webui.bulk.resumeRefresh', 'Resume metadata refresh', 1, Eye, {
        hint: skipCount > 0 && skipCount < known ? String(skipCount) : undefined,
      }),
    )
  }

  const exampleChildren: ContextMenuActionItem[] = [
    item('bulk-examples-missing', 'webui.bulk.examplesMissing', 'Missing examples', 0, Download),
    item('bulk-examples-force', 'webui.bulk.examplesForce', 'All examples (Force)', 0, RefreshCw),
  ]

  items.push(
    item('bulk-auto-organize', 'webui.bulk.autoOrganize', 'Auto-organize…', 2, Folder),
    {
      id: 'bulk-examples',
      label: t('webui.bulk.downloadExamplesMenu', undefined, 'Download examples'),
      group: 2,
      icon: Images,
      testid: 'bulk-menu-bulk-examples',
      disabled,
      children: exampleChildren,
    },
  )
  if (state.count > 0) {
    items.push(item('bulk-clear-selection', 'webui.bulk.clearSelection', 'Clear selection', 3, X))
  }
  items.push(
    item('bulk-delete', 'webui.bulk.deleteCount', `Delete ${state.count} models…`, 4, Trash2, {
      label:
        state.count === 1
          ? t('webui.bulk.deleteOne', { count: 1 }, 'Delete 1 model…')
          : t('webui.bulk.deleteCount', { count: state.count }, `Delete ${state.count} models…`),
      danger: true,
      testid: 'bulk-menu-bulk-delete',
    }),
  )
  return items
}
