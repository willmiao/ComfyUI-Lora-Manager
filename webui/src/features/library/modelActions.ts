import type { LoraModel } from '@/api/types'
import { getCivitaiTarget } from '@/lib/model'

export type CardMenuActionId =
  | 'open-details'
  | 'open-example-images'
  | 'toggle-favorite'
  | 'open-source'
  | 'copy-syntax'
  | 'send-append'
  | 'send-replace'
  | 'replace-preview'
  | 'set-rating'
  | 'refresh-metadata'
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
  | 'edit-classic'
  | 'open-classic'

export type CardMenuIcon =
  | 'details'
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
    leaf({ id: 'open-details', group: 0, labelKey: 'webui.menu.openDetails', fallback: 'Open details', icon: 'details' }),
  ]
  if (ctx.hasHash) {
    items.push(
      leaf({
        id: 'open-example-images',
        group: 0,
        labelKey: 'webui.menu.openExampleImages',
        fallback: 'Open example images',
        icon: 'folder',
      }),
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
    leaf({ id: 'copy-syntax', group: 1, labelKey: 'modelCard.actions.copyLoRASyntax', fallback: 'Copy LoRA syntax', icon: 'copy' }),
    {
      id: 'send-to-workflow',
      group: 1,
      labelKey: 'webui.menu.sendToComfyui',
      fallback: 'Send to ComfyUI',
      icon: 'send',
      disabled: sendDisabled,
      disabledReason: sendDisabled ? 'Unavailable in standalone mode — use Copy syntax' : undefined,
      testid: 'card-menu-send-to-workflow',
      children: [
        leaf({
          id: 'send-append',
          group: 0,
          labelKey: 'webui.menu.sendAppend',
          fallback: 'Append to workflow',
          disabled: sendDisabled,
        }),
        leaf({
          id: 'send-replace',
          group: 0,
          labelKey: 'webui.menu.sendReplace',
          fallback: 'Replace in workflow',
          disabled: sendDisabled,
        }),
      ],
    },
    leaf({
      id: 'replace-preview',
      group: 1,
      labelKey: 'webui.menu.replacePreview',
      fallback: 'Replace preview…',
      icon: 'image',
    }),
    leaf({
      id: 'set-rating',
      group: 1,
      labelKey: 'webui.menu.setContentRating',
      fallback: 'Set content rating…',
      icon: 'shield',
    }),
  )

  items.push(
    leaf({
      id: 'refresh-metadata',
      group: 2,
      labelKey: 'webui.menu.refreshMetadata',
      fallback: 'Refresh metadata',
      icon: 'refresh',
    }),
    leaf({
      id: 'edit-precision',
      group: 2,
      labelKey: 'webui.card.editQuantization',
      fallback: 'Edit precision…',
      icon: 'gauge',
    }),
  )

  items.push({
    id: 'link-model',
    group: 3,
    labelKey: 'webui.menu.linkModel',
    fallback: 'Link model',
    icon: 'link',
    testid: 'card-menu-link-model',
    children: [
      leaf({ id: 'link-civitai', group: 0, labelKey: 'webui.menu.linkCivitai', fallback: 'Relink to CivitAI…' }),
      leaf({ id: 'link-source', group: 0, labelKey: 'webui.menu.linkSourceUrl', fallback: 'Link model source URL…' }),
    ],
  })
  items.push({
    id: 'move-model',
    group: 3,
    labelKey: 'webui.menu.moveToFolder',
    fallback: 'Move to folder…',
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
    labelKey: 'webui.menu.excludeModel',
    fallback: 'Exclude model',
    icon: 'eyeOff',
  })
  items.push({
    id: 'delete',
    group: 4,
    labelKey: 'webui.menu.deleteModel',
    fallback: 'Delete model…',
    icon: 'trash',
    danger: true,
  })

  items.push(
    leaf({ id: 'edit-classic', group: 5, labelKey: 'webui.menu.editClassic', fallback: 'Edit metadata (classic UI)', icon: 'edit' }),
    leaf({ id: 'open-classic', group: 5, labelKey: 'webui.library.openClassic', fallback: 'Open classic UI', icon: 'external' }),
  )
  return items
}
