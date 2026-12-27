import type { Component } from 'vue'
import {
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCheck,
  FileText,
  Folder,
  FolderTree,
  Images,
  Layers,
  Link2,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  Star,
  Tags,
  Trash2,
  WandSparkles,
  X,
  Zap,
} from '@lucide/vue'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { t as translateMenu } from '@/i18n'
import { libraryPluralNoun, librarySingularNoun } from './libraryNounCopy'

export interface BulkMenuState {
  /** Library API prefix (e.g. `loras`, `checkpoints`, `embeddings`) for noun-aware labels. */
  libraryKind?: string
  /** Send strategy kind (`lora` default keeps Append/Replace flyout). */
  sendKind?: 'lora' | 'model-widget' | 'prompt-append' | 'workflow-open' | 'none'
  wildcardBulk?: boolean
  /** Hide example-image download actions on libraries without example libraries (workflows, wildcards). Default true. */
  supportsExamples?: boolean
  /** Hide apply filename template on libraries without a filename template type. Default true. */
  supportsFilenameTemplate?: boolean
  /** Build the recipe-specific bulk menu (mirrors classic BulkContextMenu for recipes). */
  recipeBulk?: boolean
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
 * toolbar's "Bulk Operations" dropdown. Group order mirrors classic habits:
 * Metadata -> Workflow -> Attributes -> Download -> Organize -> Selection -> Delete.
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

  const items: ContextMenuActionItem[] = [
    // 0. Metadata
    item('bulk-refresh', 'webui.menu.refreshMetadata', 'Refresh metadata', 0, RefreshCw),
    item('bulk-check-updates', 'loras.bulkOperations.checkUpdates', 'Check updates for selected', 0, FileCheck),
  ]

  const skipCount = state.skipCount ?? 0
  const known = state.knownSkipCount ?? state.count
  if (known > 0 && skipCount < known) {
    items.push(item('bulk-skip-refresh', 'webui.bulk.skipRefresh', 'Skip metadata refresh', 0, EyeOff))
  }
  if (skipCount > 0) {
    items.push(
      item('bulk-resume-refresh', 'webui.bulk.resumeRefresh', 'Resume metadata refresh', 0, Eye, {
        hint: skipCount > 0 && skipCount < known ? String(skipCount) : undefined,
      }),
    )
  }
  items.push(item('bulk-enrich-ai', 'loras.bulkOperations.enrichHfAgent', 'Enrich Metadata with AI', 0, WandSparkles))

  // 1. Workflow
  if (state.wildcardBulk) {
    items.push(
      item('bulk-wildcard-activate', 'wildcards.actions.activate', 'Activate', 1, Zap, {
        label: t('wildcards.actions.activate', undefined, 'Activate'),
        testid: 'bulk-menu-wildcard-activate',
      }),
      item('bulk-wildcard-deactivate', 'wildcards.actions.deactivate', 'Deactivate', 1, Zap, {
        label: t('wildcards.actions.deactivate', undefined, 'Deactivate'),
        testid: 'bulk-menu-wildcard-deactivate',
      }),
    )
  } else if (state.sendKind === 'none' || state.sendKind === 'workflow-open') {
    // Workflow / other pages have no per-item LoRA syntax bulk send.
  } else if (state.sendKind && state.sendKind !== 'lora') {
    items.push(
      item('bulk-send-append', 'checkpoints.contextMenu.sendToWorkflow', 'Send to Workflow', 1, Send, {
        label:
          state.sendKind === 'prompt-append'
            ? t('modelCard.actions.sendEmbeddingToWorkflow', undefined, 'Send to ComfyUI')
            : t('checkpoints.contextMenu.sendToWorkflow', undefined, 'Send to Workflow'),
        testid: 'bulk-menu-send-workflow-direct',
        disabled: disabled || state.standalone,
        disabledReason: state.standalone
          ? translateMenu('webui.workflow.unavailableStandalone', {})
          : undefined,
      }),
      item(
        'bulk-copy-all',
        state.libraryKind === 'embeddings' || state.sendKind === 'prompt-append'
          ? 'webui.library.copyEmbeddingSyntaxLabel'
          : 'loras.contextMenu.copyFilename',
        'Copy model filename',
        1,
        Copy,
        {
          label:
            state.libraryKind === 'embeddings' || state.sendKind === 'prompt-append'
              ? translateMenu('webui.library.copyEmbeddingSyntaxLabel', {})
              : t('loras.contextMenu.copyFilename', undefined, 'Copy model filename'),
          testid: 'bulk-menu-copy-all',
          disabled,
        },
      ),
    )
  } else {
    const sendChildren: ContextMenuActionItem[] = [
      item('bulk-send-append', 'loras.contextMenu.sendToWorkflowAppend', 'Send to Workflow (Append)', 0, Send, {
        testid: 'bulk-menu-send-append',
        disabled: disabled || state.standalone,
        disabledReason: state.standalone ? translateMenu('webui.workflow.unavailableStandalone', {}) : undefined,
      }),
      item('bulk-send-replace', 'loras.contextMenu.sendToWorkflowReplace', 'Send to Workflow (Replace)', 0, Send, {
        testid: 'bulk-menu-send-replace',
        disabled: disabled || state.standalone,
      }),
    ]
    items.push(
      {
        id: 'bulk-send',
        label: t('loras.bulkOperations.sendToWorkflow', undefined, 'Send to Workflow'),
        group: 1,
        icon: Send,
        testid: 'bulk-menu-bulk-send',
        disabled: disabled || state.standalone,
        disabledReason: state.standalone
          ? translateMenu('webui.workflow.unavailableStandalone', {})
          : undefined,
        children: sendChildren,
      },
      item(
        'bulk-copy-all',
        state.libraryKind === 'embeddings' ? 'webui.library.copyEmbeddingSyntaxLabel' : 'webui.bulk.copyAllSyntax',
        'Copy all syntax',
        1,
        Copy,
        {
          ...(state.libraryKind === 'embeddings'
            ? { label: translateMenu('webui.library.copyEmbeddingSyntaxLabel', {}) }
            : {}),
          testid: 'bulk-menu-copy-all',
          disabled,
        },
      ),
    )
  }

  // 2. Attributes
  const favoriteLabel = state.favoriteLabel || t('loras.bulkOperations.setFavorite', undefined, 'Set as Favorite')
  if (state.recipeBulk) {
    const deleteLabel =
      state.count === 1
        ? translateMenu('webui.recipes.bulkDeleteOne', { count: 1 })
        : translateMenu('webui.recipes.bulkDeleteCount', { count: state.count })
    return [
      item('bulk-rematch', 'loras.contextMenu.rematchMetadata', 'Rematch to local models', 0, Link2),
      item('bulk-reimport', 'loras.contextMenu.reimportMetadata', 'Re-import from source', 0, RotateCcw),
      item('bulk-tags', 'webui.bulk.addTags', 'Add tags…', 1, Tags),
      item('bulk-base-model', 'webui.bulk.setBaseModel', 'Set base model…', 1, Layers),
      item('bulk-favorite', 'loras.bulkOperations.setFavorite', favoriteLabel, 1, Star, {
        label: favoriteLabel,
        disabled: disabled || Boolean(state.favoriteBusy),
        testid: 'bulk-menu-bulk-favorite',
      }),
      item('bulk-rating', 'loras.contextMenu.setContentRating', 'Set content rating…', 1, Shield),
      item('bulk-download-missing-loras', 'loras.bulkOperations.downloadMissingLoras', 'Download missing LoRAs', 2, Download),
      item('bulk-move', 'loras.contextMenu.moveToFolder', 'Move to folder…', 3, Folder),
      item('bulk-clear-selection', 'loras.bulkOperations.clear', 'Clear selection', 4, X),
      item('bulk-delete', 'webui.bulk.deleteCount', 'Delete…', 5, Trash2, {
        label: deleteLabel,
        danger: true,
      }),
    ]
  }
  items.push(
    item('bulk-tags', 'webui.bulk.addTags', 'Add tags…', 2, Tags),
    item('bulk-base-model', 'webui.bulk.setBaseModel', 'Set base model…', 2, Layers),
    item('bulk-favorite', 'loras.bulkOperations.setFavorite', favoriteLabel, 2, Star, {
      label: favoriteLabel,
      disabled: disabled || Boolean(state.favoriteBusy),
      testid: 'bulk-menu-bulk-favorite',
    }),
    item('bulk-rating', 'loras.contextMenu.setContentRating', 'Set content rating…', 2, Shield),
  )

  // 3. Download
  if (state.supportsExamples !== false) {
    items.push({
      id: 'bulk-examples',
      label: t('loras.contextMenu.downloadExamples', undefined, 'Download Example Images'),
      group: 3,
      icon: Images,
      testid: 'bulk-menu-bulk-examples',
      disabled,
      children: [
        item('bulk-examples-missing', 'loras.contextMenu.downloadMissingExamples', 'Download Missing', 0, Download),
        item('bulk-examples-force', 'loras.contextMenu.reprocessExamples', 'Re-process All', 0, RefreshCw),
      ],
    })
  }

  // 4. Organize
  if (state.supportsFilenameTemplate !== false) {
    items.push(
      item('bulk-apply-template', 'webui.bulk.applyFilenameTemplateSelected', 'Apply filename template…', 4, FileText, {
        hint: state.count > 0 ? String(state.count) : undefined,
      }),
    )
  }
  items.push(
    item('bulk-auto-organize', 'webui.bulk.autoOrganize', 'Auto-organize…', 4, FolderTree),
    item('bulk-move', 'loras.contextMenu.moveToFolder', 'Move to folder…', 4, Folder),
  )

  // 5. Selection housekeeping
  if (state.count > 0) {
    items.push(item('bulk-clear-selection', 'loras.bulkOperations.clear', 'Clear selection', 5, X))
  }

  // 6. Destructive
  const customNounDeleteLabel =
    state.libraryKind && state.libraryKind !== 'loras'
      ? translateMenu('webui.library.bulkDeleteNounLabel', {
          count: state.count,
          type: state.count === 1 ? librarySingularNoun(state.libraryKind) : libraryPluralNoun(state.libraryKind),
        })
      : null
  items.push(
    item('bulk-delete', 'webui.bulk.deleteCount', `Delete ${state.count} models…`, 6, Trash2, {
      label:
        customNounDeleteLabel !== null
          ? customNounDeleteLabel
          : state.count === 1
            ? t('webui.bulk.deleteOne', { count: 1 }, 'Delete 1 model…')
            : t('webui.bulk.deleteCount', { count: state.count }, `Delete ${state.count} models…`),
      danger: true,
      testid: 'bulk-menu-bulk-delete',
    }),
  )
  return items
}
