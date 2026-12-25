import type { LoraModel } from '@/api/types'
import { t } from '@/i18n'
import { getCivitaiTarget } from '@/lib/model'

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
    leaf({ id: 'link-source', group: 0, labelKey: 'loras.contextMenu.linkModelSource', fallback: 'Link to Model Source', icon: 'link' }),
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
      fallback: 'Refresh CivitAI Data',
      icon: 'refresh',
    }),
    leaf({
      id: 'check-updates',
      group: 0,
      labelKey: 'loras.contextMenu.checkUpdates',
      fallback: 'Check Updates',
      icon: 'updates',
    }),
    leaf({
      id: 'edit-precision',
      group: 0,
      labelKey: 'loras.contextMenu.editPrecision',
      fallback: 'Edit Precision',
      icon: 'gauge',
    }),
    {
      id: 'link-model',
      group: 0,
      labelKey: 'loras.contextMenu.linkModel',
      fallback: 'Link Model',
      icon: 'link',
      testid: 'card-menu-link-model',
      children: linkChildren,
    },
    leaf({
      id: 'enrich-hf-llm',
      group: 0,
      labelKey: 'loras.contextMenu.enrichHfAgent',
      fallback: 'Enrich Metadata with AI',
      icon: 'wand',
      disabled: ctx.enrichDisabled,
      disabledReason: ctx.enrichDisabledReason,
      hint: ctx.enrichHint,
      testid: 'card-menu-enrich-hf-llm',
    }),
    // 1. Workflow — flat like classic sendappend/sendreplace
    leaf({ id: 'copy-syntax', group: 1, labelKey: 'loras.contextMenu.copySyntax', fallback: 'Copy LoRA Syntax', icon: 'copy' }),
    leaf({
      id: 'send-append',
      group: 1,
      labelKey: 'loras.contextMenu.sendToWorkflowAppend',
      fallback: 'Send to Workflow (Append)',
      icon: 'send',
      disabled: sendDisabled,
      disabledReason: sendDisabled ? t('webui.workflow.unavailableStandalone', {}) : undefined,
      hint: '',
      testid: 'card-menu-send-append',
    }),
    leaf({
      id: 'send-replace',
      group: 1,
      labelKey: 'loras.contextMenu.sendToWorkflowReplace',
      fallback: 'Send to Workflow (Replace)',
      icon: 'send',
      disabled: sendDisabled,
      disabledReason: sendDisabled ? t('webui.workflow.unavailableStandalone', {}) : undefined,
      hint: '',
      testid: 'card-menu-send-replace',
    }),
    // 2. Examples & preview
    leaf({
      id: 'replace-preview',
      group: 2,
      labelKey: 'loras.contextMenu.replacePreview',
      fallback: 'Replace Preview',
      icon: 'image',
    }),
    // 3. Attributes
    leaf({
      id: 'set-rating',
      group: 3,
      labelKey: 'loras.contextMenu.setContentRating',
      fallback: 'Set Content Rating',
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
      fallback: 'Move to Folder',
      icon: 'folder',
    }),
  ]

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
        fallback: 'Open Examples Folder',
        icon: 'path',
      }),
      {
        id: 'download-examples',
        group: 2,
        labelKey: 'loras.contextMenu.downloadExamples',
        fallback: 'Download Example Images',
        icon: 'download',
        testid: 'card-menu-download-examples',
        children: [
          leaf({ id: 'download-examples-missing', group: 0, labelKey: 'loras.contextMenu.downloadMissingExamples', fallback: 'Download Missing', icon: 'download' }),
          leaf({ id: 'download-examples-force', group: 0, labelKey: 'loras.contextMenu.reprocessExamples', fallback: 'Re-process All', icon: 'refresh' }),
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
      fallback: 'Exclude Model',
      icon: 'eyeOff',
    })
  }
  items.push({
    id: 'delete',
    group: 5,
    labelKey: 'loras.contextMenu.deleteModel',
    fallback: 'Delete Model',
    icon: 'trash',
    danger: true,
  })

  return items
}
