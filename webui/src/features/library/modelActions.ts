import type { LoraModel } from '@/api/types'
import { t } from '@/i18n'
import { getCivitaiTarget } from '@/lib/model'
import type { CardSendKind } from './modelLibraryProfile'

export type CardMenuActionId =
  | 'open-example-images'
  | 'download-examples-missing'
  | 'download-examples-force'
  | 'toggle-favorite'
  | 'open-source'
  | 'copy-syntax'
  | 'send-append'
  | 'send-replace'
  | 'replace-preview'
  | 'set-rating'
  | 'refresh-metadata'
  | 'check-updates'
  | 'edit-precision'
  | 'move-model'
  | 'move-other'
  | 'workflow-open-comfy'
  | 'workflow-copy'
  | 'workflow-update-from-comfy'
  | 'workflow-restore'
  | 'wildcard-details'
  | 'wildcard-toggle-active'
  | 'link-model'
  | 'link-civitai'
  | 'link-source'
  | 'enrich-hf-llm'
  | 'exclude'
  | 'restore'
  | 'delete'

export type CardMenuIcon =
  | 'copy'
  | 'star'
  | 'source'
  | 'path'
  | 'file'
  | 'hash'
  | 'edit'
  | 'external'
  | 'folder'
  | 'send'
  | 'image'
  | 'shield'
  | 'refresh'
  | 'download'
  | 'updates'
  | 'gauge'
  | 'trash'
  | 'eyeOff'
  | 'link'
  | 'wand'
  | 'zap'
  | 'restore'

export interface CardMenuItem {
  id: string
  labelKey: string
  fallback: string
  params?: Record<string, string>
  icon?: CardMenuIcon
  group: number
  disabled?: boolean
  disabledReason?: string
  hint?: string
  danger?: boolean
  checked?: boolean
  accent?: boolean
  testid?: string
  children?: CardMenuItem[]
}

export interface CardMenuContext {
  favorite: boolean
  sourceLabel: string | null
  hasHash: boolean
  standalone: boolean
  /** Excluded view swaps Exclude Model -> Restore Model in place (classic parity). */
  excluded: boolean
  /** Source-gated disabled state and optional setup hint for AI enrichment. */
  enrichDisabled?: boolean
  enrichDisabledReason?: string
  enrichHint?: string
  /** Controls Send submenu vs single item and Copy label. Defaults to `'lora'`. */
  sendKind?: CardSendKind
  /** Checkpoint `move-other` target sub-type label (e.g. `Diffusion Model`). */
  moveOtherLabel?: string
  /** Library kind used to tailor card menu for other/workflows/wildcards. */
  libraryKind?: string
  wildcardActive?: boolean
}

export function cardMenuContext(
  model: LoraModel,
  favorite: boolean,
  standalone = false,
  excluded = false,
  enrich?: { disabled?: boolean; disabledReason?: string; hint?: string },
): CardMenuContext {
  const target = getCivitaiTarget(model)
  return {
    favorite,
    sourceLabel: target?.label || null,
    hasHash: Boolean(model.sha256),
    standalone,
    excluded: excluded || Boolean(model.exclude),
    enrichDisabled: enrich?.disabled ?? false,
    enrichDisabledReason: enrich?.disabledReason,
    enrichHint: enrich?.hint,
  }
}

function leaf(partial: Omit<CardMenuItem, 'group'> & { group: number }): CardMenuItem {
  return { testid: `card-menu-${partial.id}`, ...partial }
}

/**
 * Card context menu aligned with classic LoRA menu group order for muscle memory:
 * 0 Metadata & links -> 1 Workflow (flat Append/Replace) -> 2 Examples & preview ->
 * 3 Attributes (rating, favorite) -> 4 Organize (move, copy file info) -> 5 Exclude/Restore + Delete.
 */
export function buildCardMenuItems(ctx: CardMenuContext): CardMenuItem[] {
  const sendDisabled = ctx.standalone
  const linkChildren: CardMenuItem[] = [
    leaf({ id: 'link-civitai', group: 0, labelKey: 'loras.contextMenu.linkCivitai', fallback: 'Link to CivitAI', icon: 'external' }),
    leaf({ id: 'link-source', group: 0, labelKey: 'loras.contextMenu.linkModelSource', fallback: 'Link to model source', icon: 'link' }),
  ]
  if (ctx.sourceLabel) {
    linkChildren.push(
      leaf({
        id: 'open-source',
        group: 0,
        labelKey: 'modelCard.actions.viewOnSource',
        fallback: 'View on {source}',
        params: { source: ctx.sourceLabel },
        icon: 'source',
      }),
    )
  }

  const items: CardMenuItem[] = [
    // 0. Metadata & links (classic top block)
    leaf({
      id: 'refresh-metadata',
      group: 0,
      labelKey: 'loras.contextMenu.refreshMetadata',
      fallback: 'Refresh CivitAI data',
      icon: 'refresh',
    }),
    leaf({
      id: 'check-updates',
      group: 0,
      labelKey: 'loras.contextMenu.checkUpdates',
      fallback: 'Check updates',
      icon: 'updates',
    }),
    leaf({
      id: 'edit-precision',
      group: 0,
      labelKey: 'loras.contextMenu.editPrecision',
      fallback: 'Edit precision',
      icon: 'gauge',
    }),
    {
      id: 'link-model',
      group: 0,
      labelKey: 'loras.contextMenu.linkModel',
      fallback: 'Link model',
      icon: 'link',
      testid: 'card-menu-link-model',
      children: linkChildren,
    },
    leaf({
      id: 'enrich-hf-llm',
      group: 0,
      labelKey: 'loras.contextMenu.enrichHfAgent',
      fallback: 'Enrich metadata with AI',
      icon: 'wand',
      disabled: ctx.enrichDisabled,
      disabledReason: ctx.enrichDisabledReason,
      hint: ctx.enrichHint,
      testid: 'card-menu-enrich-hf-llm',
    }),
    // 1. Workflow — LoRA keeps Append/Replace flyout; model-widget and prompt-append use single item.
    leaf({
      id: 'copy-syntax',
      group: 1,
      labelKey:
        ctx.sendKind === 'model-widget'
          ? 'modelCard.actions.copyCheckpointName'
          : ctx.sendKind === 'prompt-append'
            ? 'modelCard.actions.copyEmbeddingName'
            : 'loras.contextMenu.copySyntax',
      fallback:
        ctx.sendKind === 'model-widget'
          ? 'Copy checkpoint name'
          : ctx.sendKind === 'prompt-append'
            ? 'Copy embedding syntax'
            : 'Copy LoRA syntax',
      icon: 'copy',
    }),
    ...(ctx.sendKind && ctx.sendKind !== 'lora'
      ? [
          leaf({
            id: 'send-append',
            group: 1,
            labelKey: 'checkpoints.contextMenu.sendToWorkflow',
            fallback: 'Send to workflow',
            icon: 'send',
            disabled: sendDisabled,
            disabledReason: sendDisabled ? t('webui.workflow.unavailableStandalone', {}) : undefined,
            testid: 'card-menu-send-workflow-direct',
          }),
        ]
      : [
          {
            id: 'send-workflow',
            group: 1,
            labelKey: 'loras.bulkOperations.sendToWorkflow',
            fallback: 'Send to workflow',
            icon: 'send' as CardMenuIcon,
            testid: 'card-menu-send-workflow',
            children: [
              leaf({
                id: 'send-append',
                group: 1,
                labelKey: 'uiHelpers.nodeSelector.append',
                fallback: 'Append',
                icon: 'send',
                disabled: sendDisabled,
                disabledReason: sendDisabled ? t('webui.workflow.unavailableStandalone', {}) : undefined,
                hint: '',
                testid: 'card-menu-send-append',
              }),
              leaf({
                id: 'send-replace',
                group: 1,
                labelKey: 'uiHelpers.nodeSelector.replace',
                fallback: 'Replace',
                icon: 'send',
                disabled: sendDisabled,
                disabledReason: sendDisabled ? t('webui.workflow.unavailableStandalone', {}) : undefined,
                hint: '',
                testid: 'card-menu-send-replace',
              }),
            ],
          },
        ]),
    // 2. Examples & preview
    leaf({
      id: 'replace-preview',
      group: 2,
      labelKey: 'loras.contextMenu.replacePreview',
      fallback: 'Replace preview',
      icon: 'image',
    }),
    // 3. Attributes
    leaf({
      id: 'set-rating',
      group: 3,
      labelKey: 'loras.contextMenu.setContentRating',
      fallback: 'Set content rating',
      icon: 'shield',
    }),
    leaf({
      id: 'toggle-favorite',
      group: 3,
      labelKey: ctx.favorite ? 'modelCard.actions.removeFromFavorites' : 'modelCard.actions.addToFavorites',
      fallback: ctx.favorite ? 'Remove from favorites' : 'Add to favorites',
      icon: 'star',
    }),
    // 4. Organize
    leaf({
      id: 'move-model',
      group: 4,
      labelKey: 'loras.contextMenu.moveToFolder',
      fallback: 'Move to folder',
      icon: 'folder',
    }),
  ]

  if (ctx.moveOtherLabel) {
    items.push({
      id: 'move-other',
      group: 4,
      labelKey: 'checkpoints.contextMenu.moveToOtherTypeFolder',
      fallback: `Move to ${ctx.moveOtherLabel} Folder`,
      params: { otherType: ctx.moveOtherLabel },
      icon: 'folder',
      testid: 'card-menu-move-other',
    })
  }

  // Insert Open Examples Folder + Download Example Images ahead of Replace Preview in group 2 when hash exists.
  if (ctx.hasHash) {
    const firstPreviewIndex = items.findIndex((item) => item.id === 'replace-preview')
    items.splice(
      firstPreviewIndex,
      0,
      leaf({
        id: 'open-example-images',
        group: 2,
        labelKey: 'loras.contextMenu.openExamples',
        fallback: 'Open examples folder',
        icon: 'path',
      }),
      {
        id: 'download-examples',
        group: 2,
        labelKey: 'loras.contextMenu.downloadExamples',
        fallback: 'Download example images',
        icon: 'download',
        testid: 'card-menu-download-examples',
        children: [
          leaf({ id: 'download-examples-missing', group: 0, labelKey: 'loras.contextMenu.downloadMissingExamples', fallback: 'Download missing', icon: 'download' }),
          leaf({ id: 'download-examples-force', group: 0, labelKey: 'loras.contextMenu.reprocessExamples', fallback: 'Re-process all', icon: 'refresh' }),
        ],
      },
    )
  }

  // 5. Destructive / Restore (classic swap in place in Excluded view)
  if (ctx.excluded) {
    items.push({
      id: 'restore',
      group: 5,
      labelKey: 'loras.contextMenu.restoreModel',
      fallback: 'Restore model',
      icon: 'restore',
      accent: true,
      testid: 'card-menu-restore',
    })
  } else {
    items.push({
      id: 'exclude',
      group: 5,
      labelKey: 'loras.contextMenu.excludeModel',
      fallback: 'Exclude model',
      icon: 'eyeOff',
    })
  }
  items.push({
    id: 'delete',
    group: 5,
    labelKey: 'loras.contextMenu.deleteModel',
    fallback: 'Delete model',
    icon: 'trash',
    danger: true,
  })

  const libraryKind = ctx.libraryKind || 'loras'
  if (libraryKind === 'other') {
    const hidden = new Set(['send-workflow', 'send-append', 'send-replace'])
    const filtered = items.filter((item) => !hidden.has(item.id))
    const copyItem = filtered.find((item) => item.id === 'copy-syntax')
    if (copyItem) {
      copyItem.labelKey = 'loras.contextMenu.copyFilename'
      copyItem.fallback = 'Copy model filename'
    }
    return filtered
  }

  if (libraryKind === 'workflows' || libraryKind === 'wildcards') {
    const hidden = new Set([
      'send-workflow',
      'send-append',
      'send-replace',
      'copy-syntax',
      'edit-precision',
      'enrich-hf-llm',
      'open-example-images',
      'download-examples',
      ...(libraryKind === 'workflows' ? ['exclude', 'restore'] : []),
    ])
    const filtered = items.filter((item) => !hidden.has(item.id))
    const insertAt = Math.max(0, filtered.findIndex((item) => item.group === 1 || item.group >= 2))
    const groupOne: CardMenuItem[] =
      libraryKind === 'workflows'
        ? [
            leaf({
              id: 'workflow-open-comfy',
              group: 1,
              labelKey: 'workflows.contextMenu.sendToComfy',
              fallback: 'Open in ComfyUI',
              icon: 'send',
              disabled: ctx.standalone,
              disabledReason: ctx.standalone ? t('webui.workflow.unavailableStandalone', {}, 'Unavailable in standalone mode') : undefined,
              testid: 'card-menu-workflow-open-comfy',
            }),
            leaf({
              id: 'workflow-copy',
              group: 1,
              labelKey: 'workflows.contextMenu.copyWorkflow',
              fallback: 'Copy Workflow',
              icon: 'copy',
              testid: 'card-menu-workflow-copy',
            }),
            leaf({
              id: 'workflow-update-from-comfy',
              group: 1,
              labelKey: 'workflows.contextMenu.updateFromComfy',
              fallback: 'Update from ComfyUI',
              icon: 'refresh',
              disabled: ctx.standalone,
              disabledReason: ctx.standalone ? t('webui.workflow.unavailableStandalone', {}, 'Unavailable in standalone mode') : undefined,
              testid: 'card-menu-workflow-update-from-comfy',
            }),
            leaf({
              id: 'workflow-restore',
              group: 1,
              labelKey: 'workflows.contextMenu.restoreDownloaded',
              fallback: 'Restore Downloaded Version',
              icon: 'restore',
              testid: 'card-menu-workflow-restore',
            }),
          ]
        : [
            leaf({
              id: 'wildcard-details',
              group: 1,
              labelKey: 'wildcards.actions.details',
              fallback: 'Details',
              icon: 'file',
              testid: 'card-menu-wildcard-details',
            }),
            leaf({
              id: 'wildcard-toggle-active',
              group: 1,
              labelKey: ctx.wildcardActive ? 'wildcards.actions.deactivate' : 'wildcards.actions.activateWithOptions',
              fallback: ctx.wildcardActive ? 'Deactivate' : 'Activate...',
              icon: 'zap',
              testid: 'card-menu-wildcard-toggle',
            }),
          ]
    // Insert ahead of group 2/3 metadata items: place workflow/wildcard actions right after group 0 items.
    const firstAfterGroup0 = filtered.findIndex((item) => item.group > 0)
    const spliceIndex = firstAfterGroup0 === -1 ? filtered.length : firstAfterGroup0
    filtered.splice(spliceIndex, 0, ...groupOne)
    if (libraryKind === 'workflows') {
      const moveItem = filtered.find((item) => item.id === 'move-model')
      if (moveItem) {
        moveItem.labelKey = 'workflows.contextMenu.moveWorkflow'
        moveItem.fallback = 'Move Workflow to Folder'
      }
      const deleteItem = filtered.find((item) => item.id === 'delete')
      if (deleteItem) {
        deleteItem.labelKey = 'workflows.contextMenu.deleteWorkflow'
        deleteItem.fallback = 'Delete Workflow'
      }
    }
    return filtered
  }

  return items
}
