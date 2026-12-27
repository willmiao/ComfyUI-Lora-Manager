import type { Component } from 'vue'
import { FileText, FolderPlus, FolderSearch, Pencil, RefreshCw, Trash2 } from '@lucide/vue'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { t } from '@/i18n'

export function validateFolderLeafName(name: string): string {
  const trimmed = (name || '').trim()
  if (!trimmed) return t('sidebar.dragDrop.emptyFolderName', {}, 'Please enter a folder name')
  if (trimmed.length > 120) return t('webui.folder.nameTooLong', {}, 'Folder name is too long (max 120 characters)')
  if (trimmed === '.' || trimmed === '..' || /[\\/:*?"<>|]/.test(trimmed)) {
    return t('sidebar.dragDrop.invalidFolderName', {}, 'Folder name contains invalid characters')
  }
  return ''
}

export function buildFolderMenuItems(opts: { folderRel: string; isRoot?: boolean; busyKey?: string; supportsFilenameTemplate?: boolean }): ContextMenuActionItem[] {
  const make = (id: string, label: string, group: number, icon: Component, danger = false, disabled = false): ContextMenuActionItem => ({
    id,
    group,
    label,
    icon,
    testid: `folder-menu-${id}`,
    disabled,
    ...(disabled ? { disabledReason: t('webui.folder.runningShort', {}, 'Running…') } : {}),
    ...(danger ? { danger: true } : {}),
  })
  const items: ContextMenuActionItem[] = []
  const isSub = !opts.isRoot && Boolean(opts.folderRel)
  const busyKey = opts.busyKey || ''
  const scanBusy = busyKey === `scan:${opts.folderRel || ''}`
  const updatesBusy = busyKey === `updates:${opts.folderRel || ''}`
  // F07 M1 / board 16 groups: scan/template, new/rename, then danger delete in its own group.
  items.push(make('folder-scan', t('sidebar.scanFolder', {}, 'Scan this folder'), 0, FolderSearch, false, scanBusy))
  if (isSub) {
    items.push(make('folder-check-updates', t('sidebar.folderUpdateCheck.label', {}, 'Check for updates in this folder'), 0, RefreshCw, false, updatesBusy))
    if (opts.supportsFilenameTemplate !== false) {
      items.push(make('apply-template', t('sidebar.applyFilenameTemplate', {}, 'Apply filename template to this folder'), 0, FileText))
    }
  }
  items.push(make('folder-new-sub', t('sidebar.newSubfolder', {}, 'New subfolder'), 1, FolderPlus))
  if (isSub) {
    items.push(make('folder-rename', t('sidebar.renameFolder', {}, 'Rename folder'), 1, Pencil))
    items.push(make('delete-folder', t('sidebar.deleteFolder', {}, 'Delete folder'), 2, Trash2, true))
  }
  return items
}

export function rekeyFolderPath(currentFolder: string, oldRel: string, newRel: string): string {
  if (!oldRel) return currentFolder
  if (currentFolder === oldRel) return newRel
  if (currentFolder.startsWith(oldRel + '/')) return newRel + currentFolder.slice(oldRel.length)
  return currentFolder
}

export function rekeyExpandedFolders(keys: Iterable<string>, oldRel: string, newRel: string): string[] {
  return [...keys].map((k) => rekeyFolderPath(k, oldRel, newRel))
}

export function joinRelativeSubfolder(parentRel: string, leafName: string): string {
  const cleanParent = (parentRel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const cleanLeaf = (leafName || '').trim()
  return cleanParent ? `${cleanParent}/${cleanLeaf}` : cleanLeaf
}

import type { FolderNode } from '@/api/types'

function compareFolderNodes(a: FolderNode, b: FolderNode): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name)
}

export function compareFolderPaths(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b)
}

/** Merge extra folder paths (incl. empty folders absent from model-count index) into a sorted FolderNode tree. */
export function mergeExtraFoldersIntoTree(nodes: FolderNode[], extraPaths: string[]): FolderNode[] {
  const clone = (list: FolderNode[]): FolderNode[] =>
    list
      .map((n) => ({ ...n, children: clone(n.children || []) }))
      .sort(compareFolderNodes)
  const root = clone(nodes || [])
  const sorted = [...new Set((extraPaths || []).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b),
  )
  for (const rel of sorted) {
    const segs = rel.split('/').filter(Boolean)
    let list = root
    let curPath = ''
    for (const seg of segs) {
      curPath = curPath ? `${curPath}/${seg}` : seg
      let found = list.find((n) => n.path === curPath)
      if (!found) {
        found = { name: seg, path: curPath, count: 0, children: [] }
        list.push(found)
        list.sort(compareFolderNodes)
      }
      list = found.children
    }
  }
  return root
}

/** Drop empty subtrees (subtree model count === 0) for Show empty folders = off. */
export function filterNonEmptyFolderTree(nodes: FolderNode[]): FolderNode[] {
  return nodes
    .filter((n) => n.count > 0)
    .map((n) => ({ ...n, children: filterNonEmptyFolderTree(n.children || []) }))
}

/** Folders at the same level as `targetRel` (its parent children); for root `''` returns top-level folders. */
export function siblingLevelFolders(rootNodes: FolderNode[], targetRel: string): FolderNode[] {
  const nodes = rootNodes || []
  if (!targetRel) return nodes
  const segs = targetRel.split('/').filter(Boolean)
  let level = nodes
  for (let i = 0; i < segs.length - 1; i++) {
    const next = level.find((n) => n.name === segs[i])
    if (!next) return []
    level = next.children || []
  }
  return level
}

export function collectFolderPaths(nodes: FolderNode[]): Set<string> {
  const out = new Set<string>()
  const walk = (list: FolderNode[]) => {
    for (const n of list) {
      out.add(n.path)
      if (n.children?.length) walk(n.children)
    }
  }
  walk(nodes || [])
  return out
}
