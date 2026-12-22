import type { LoraModel } from '@/api/types'
import { getCivitaiTarget } from '@/lib/model'

export type CardMenuActionId =
  | 'open-details'
  | 'copy-syntax'
  | 'toggle-favorite'
  | 'open-source'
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

export interface CardMenuItem {
  id: CardMenuActionId
  labelKey: string
  fallback: string
  params?: Record<string, string>
  icon: CardMenuIcon
  group: number
  disabled?: boolean
  danger?: boolean
}

export interface CardMenuContext {
  favorite: boolean
  sourceLabel: string | null
  hasHash: boolean
}

export function cardMenuContext(model: LoraModel, favorite: boolean): CardMenuContext {
  const target = getCivitaiTarget(model)
  return {
    favorite,
    sourceLabel: target?.label || null,
    hasHash: Boolean(model.sha256),
  }
}

/** Shared right-click menu model; the Lead maps action ids to handlers. */
export function buildCardMenuItems(ctx: CardMenuContext): CardMenuItem[] {
  const items: CardMenuItem[] = [
    {
      id: 'open-details',
      labelKey: 'webui.menu.openDetails',
      fallback: 'Open details',
      icon: 'details',
      group: 0,
    },
    {
      id: 'copy-syntax',
      labelKey: 'modelCard.actions.copyLoRASyntax',
      fallback: 'Copy LoRA syntax',
      icon: 'copy',
      group: 0,
    },
    {
      id: 'toggle-favorite',
      labelKey: ctx.favorite ? 'modelCard.actions.removeFromFavorites' : 'modelCard.actions.addToFavorites',
      fallback: ctx.favorite ? 'Remove from favorites' : 'Add to favorites',
      icon: 'star',
      group: 1,
    },
  ]
  if (ctx.sourceLabel) {
    items.push({
      id: 'open-source',
      labelKey: 'modelCard.actions.viewOnSource',
      fallback: 'View on {source}',
      params: { source: ctx.sourceLabel },
      icon: 'source',
      group: 1,
    })
  }
  items.push(
    {
      id: 'copy-path',
      labelKey: 'webui.menu.copyFilePath',
      fallback: 'Copy file path',
      icon: 'path',
      group: 2,
    },
    {
      id: 'copy-filename',
      labelKey: 'webui.menu.copyFileName',
      fallback: 'Copy file name',
      icon: 'file',
      group: 2,
    },
    {
      id: 'copy-hash',
      labelKey: 'modals.model.actions.copyHash',
      fallback: 'Copy hash',
      icon: 'hash',
      group: 2,
      disabled: !ctx.hasHash,
    },
    {
      id: 'edit-classic',
      labelKey: 'webui.menu.editClassic',
      fallback: 'Edit metadata (classic UI)',
      icon: 'edit',
      group: 3,
    },
    {
      id: 'open-classic',
      labelKey: 'webui.menu.openClassicLibrary',
      fallback: 'Open classic library',
      icon: 'external',
      group: 3,
    },
  )
  return items
}
