import type { ContextMenuActionItem } from '@/components/contextMenuTypes'

export function validateFolderLeafName(name: string): string {
  const trimmed = (name || '').trim()
  if (!trimmed) return 'Folder name is required'
  if (trimmed.length > 120) return 'Folder name is too long (max 120 chars)'
  if (trimmed === '.' || trimmed === '..' || /[\\/:*?"<>|]/.test(trimmed)) {
    return 'Invalid characters in folder name (\\ / : * ? " < > |)'
  }
  return ''
}

export function buildFolderMenuItems(opts: { folderRel: string; isRoot?: boolean }): ContextMenuActionItem[] {
  const make = (id: string, label: string, group: number): ContextMenuActionItem => ({
    id,
    group,
    label,
    testid: `folder-menu-${id}`,
    disabled: false,
  })
  const items: ContextMenuActionItem[] = []
  if (!opts.isRoot && opts.folderRel) {
    items.push(make('folder-open', 'Open folder', 0))
  }
  items.push(make('folder-new-sub', 'New subfolder', opts.isRoot ? 0 : 1))
  if (!opts.isRoot && opts.folderRel) {
    items.push(make('folder-rename', 'Rename folder…', 1))
    items.push(make('folder-scan', 'Scan this folder', 2))
    items.push(make('folder-check-updates', 'Check updates in folder', 2))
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

/** Merge locally created folder paths (incl. empty folders absent from model-count index) into FolderNode tree. */
export function mergeExtraFoldersIntoTree(nodes: FolderNode[], extraPaths: string[]): FolderNode[] {
  const clone = (list: FolderNode[]): FolderNode[] => list.map((n) => ({ ...n, children: clone(n.children || []) }))
  const root = clone(nodes || [])
  const sorted = [...new Set((extraPaths || []).filter(Boolean))].sort()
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
      }
      list = found.children
    }
  }
  return root
}
