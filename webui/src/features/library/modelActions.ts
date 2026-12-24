import type { LoraModel } from '@/api/types'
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
  | 'exclude'
  | 'restore'
  | 'delete'
  | 'copy-path'
  | 'copy-filename'
  | 'copy-hash'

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
  testid?: string
  children?: CardMenuItem[]
}

export interface CardMenuContext {
  favorite: boolean
  sourceLabel: string | null
  hasHash: boolean
  standalone: boolean
}

export function cardMenuContext(
  model: LoraModel,
  favorite: boolean,
  standalone = false,
): CardMenuContext {
  const target = getCivitaiTarget(model)
  return {
    favorite,
    sourceLabel: target?.label || null,
    hasHash: Boolean(model.sha256),
    standalone,
  }
}

function leaf(partial: Omit<CardMenuItem, 'group'> & { group: number }): CardMenuItem {
  return { testid: `card-menu-${partial.id}`, ...partial }
}

/**
 * Grouped card context menu (canvas board 16): groups keep classic action parity
 * while submenus absorb long-tail copy and Send-to-workflow variants. Destructive
 * items (exclude/delete) are added in the bulk/delete slice with danger styling.
 */
export function buildCardMenuItems(ctx: CardMenuContext): CardMenuItem[] {
  const sendDisabled = ctx.standalone
  const items: CardMenuItem[] = [
  ]
  if (ctx.hasHash) {
    items.push(
      leaf({
        id: 'open-example-images',
        group: 0,
        labelKey: 'loras.contextMenu.openExamples',
        fallback: 'Open Examples Folder',
        icon: 'folder',
      }),
      {
        id: 'download-examples',
        group: 0,
        labelKey: 'webui.bulk.downloadExamplesMenu',
        fallback: 'Download examples',
        icon: 'download',
        testid: 'card-menu-download-examples',
        children: [
          leaf({ id: 'download-examples-missing', group: 0, labelKey: 'webui.bulk.examplesMissing', fallback: 'Missing examples' }),
          leaf({ id: 'download-examples-force', group: 0, labelKey: 'webui.bulk.examplesForce', fallback: 'All examples (Force)' }),
        ],
      },
    )
  }
  items.push(
    leaf({
      id: 'toggle-favorite',
      group: 0,
      labelKey: ctx.favorite ? 'modelCard.actions.removeFromFavorites' : 'modelCard.actions.addToFavorites',
      fallback: ctx.favorite ? 'Remove from favorites' : 'Add to favorites',
      icon: 'star',
    }),
  )
  if (ctx.sourceLabel) {
    items.push(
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

  items.push(
    leaf({ id: 'copy-syntax', group: 1, labelKey: 'loras.contextMenu.copySyntax', fallback: 'Copy LoRA Syntax', icon: 'copy' }),
    {
      id: 'send-to-workflow',
      group: 1,
      labelKey: 'modals.model.actions.sendToWorkflow',
      fallback: 'Send to ComfyUI',
      icon: 'send',
      disabled: sendDisabled,
      disabledReason: sendDisabled ? 'Unavailable in standalone mode — use Copy syntax' : undefined,
      hint: sendDisabled ? 'Standalone' : undefined,
      testid: 'card-menu-send-to-workflow',
      children: [
        leaf({
          id: 'send-append',
          group: 0,
          labelKey: 'loras.contextMenu.sendToWorkflowAppend',
          fallback: 'Send to Workflow (Append)',
          disabled: sendDisabled,
        }),
        leaf({
          id: 'send-replace',
          group: 0,
          labelKey: 'loras.contextMenu.sendToWorkflowReplace',
          fallback: 'Send to Workflow (Replace)',
          disabled: sendDisabled,
        }),
      ],
    },
    leaf({
      id: 'replace-preview',
      group: 1,
      labelKey: 'loras.contextMenu.replacePreview',
      fallback: 'Replace Preview',
      icon: 'image',
    }),
    leaf({
      id: 'set-rating',
      group: 1,
      labelKey: 'loras.contextMenu.setContentRating',
      fallback: 'Set Content Rating',
      icon: 'shield',
    }),
  )

  items.push(
    leaf({
      id: 'refresh-metadata',
      group: 2,
      labelKey: 'loras.contextMenu.refreshMetadata',
      fallback: 'Refresh CivitAI Data',
      icon: 'refresh',
    }),
    leaf({
      id: 'check-updates',
      group: 2,
      labelKey: 'loras.contextMenu.checkUpdates',
      fallback: 'Check Updates',
      icon: 'updates',
    }),
    leaf({
      id: 'edit-precision',
      group: 2,
      labelKey: 'loras.contextMenu.editPrecision',
      fallback: 'Edit Precision',
      icon: 'gauge',
    }),
  )

  items.push({
    id: 'link-model',
    group: 3,
    labelKey: 'loras.contextMenu.linkModel',
    fallback: 'Link Model',
    icon: 'link',
    testid: 'card-menu-link-model',
    children: [
      leaf({ id: 'link-civitai', group: 0, labelKey: 'loras.contextMenu.linkCivitai', fallback: 'Link to CivitAI' }),
      leaf({ id: 'link-source', group: 0, labelKey: 'loras.contextMenu.linkModelSource', fallback: 'Link to Model Source' }),
    ],
  })
  items.push({
    id: 'move-model',
    group: 3,
    labelKey: 'loras.contextMenu.moveToFolder',
    fallback: 'Move to Folder',
    icon: 'folder',
  })
  items.push({
    id: 'copy-info',
    group: 3,
    labelKey: 'webui.menu.copyFileInfo',
    fallback: 'Copy file info',
    icon: 'copy',
    testid: 'card-menu-copy-info',
    children: [
      leaf({ id: 'copy-path', group: 0, labelKey: 'webui.menu.copyFilePath', fallback: 'Copy file path', icon: 'path' }),
      leaf({ id: 'copy-filename', group: 0, labelKey: 'webui.menu.copyFileName', fallback: 'Copy file name', icon: 'file' }),
      leaf({
        id: 'copy-hash',
        group: 0,
        labelKey: 'webui.menu.copySha256',
        fallback: 'Copy SHA256',
        icon: 'hash',
        disabled: !ctx.hasHash,
      }),
    ],
  })

  items.push({
    id: 'exclude',
    group: 4,
    labelKey: 'loras.contextMenu.excludeModel',
    fallback: 'Exclude Model',
    icon: 'eyeOff',
  })
  items.push({
    id: 'delete',
    group: 4,
    labelKey: 'loras.contextMenu.deleteModel',
    fallback: 'Delete Model',
    icon: 'trash',
    danger: true,
  })

  return items
}
