import type { Component } from 'vue'
import { FileText, FolderPlus, FolderSearch, Pencil, RefreshCw, Trash2 } from '@lucide/vue'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import type { ModelLibraryProfile } from './modelLibraryProfile'
import { t } from '@/i18n'

/** Folder-tree actions a library supports, resolved from its profile. */
export interface FolderMenuCapabilities {
  scan: boolean
  updateCheck: boolean
  filenameTemplate: boolean
  delete: boolean
}

export const DEFAULT_FOLDER_MENU_CAPABILITIES: FolderMenuCapabilities = {
  scan: true,
  updateCheck: true,
  filenameTemplate: true,
  delete: true,
}

export function folderMenuCapabilitiesForProfile(
  profile: Pick<
    ModelLibraryProfile,
    'supportsFolderScan' | 'supportsFolderUpdateCheck' | 'supportsFilenameTemplate' | 'supportsFolderDelete'
  >,
): FolderMenuCapabilities {
  return {
    scan: profile.supportsFolderScan,
    updateCheck: profile.supportsFolderUpdateCheck,
    filenameTemplate: profile.supportsFilenameTemplate,
    delete: profile.supportsFolderDelete,
  }
}

export function validateFolderLeafName(name: string): string {
  const trimmed = (name || '').trim()
  if (!trimmed) return t('sidebar.dragDrop.emptyFolderName', {})
  if (trimmed.length > 120) return t('webui.folder.nameTooLong', {})
  if (trimmed === '.' || trimmed === '..' || /[\\/:*?"<>|]/.test(trimmed)) {
    return t('sidebar.dragDrop.invalidFolderName', {})
  }
  return ''
}

export function buildFolderMenuItems(opts: {
  folderRel: string
  isRoot?: boolean
  busyKey?: string
  /** Legacy single-flag form; prefer `capabilities`. */
  supportsFilenameTemplate?: boolean
  capabilities?: Partial<FolderMenuCapabilities>
}): ContextMenuActionItem[] {
  const capabilities = {
    ...DEFAULT_FOLDER_MENU_CAPABILITIES,
    ...(opts.supportsFilenameTemplate === false ? { filenameTemplate: false } : {}),
    ...(opts.capabilities || {}),
  }
  const make = (id: string, label: string, group: number, icon: Component, danger = false, disabled = false): ContextMenuActionItem => ({
    id,
    group,
    label,
    icon,
    testid: `folder-menu-${id}`,
    disabled,
    ...(disabled ? { disabledReason: t('webui.folder.runningShort', {}) } : {}),
    ...(danger ? { danger: true } : {}),
  })
  const items: ContextMenuActionItem[] = []
  const isSub = !opts.isRoot && Boolean(opts.folderRel)
  const busyKey = opts.busyKey || ''
  const scanBusy = busyKey === `scan:${opts.folderRel || ''}`
  const updatesBusy = busyKey === `updates:${opts.folderRel || ''}`
  // F07 M1 / board 16 groups: scan/template, new/rename, then danger delete in its own group.
  if (capabilities.scan) {
    items.push(make('folder-scan', t('sidebar.scanFolder', {}), 0, FolderSearch, false, scanBusy))
  }
  if (isSub) {
    if (capabilities.updateCheck) {
      items.push(make('folder-check-updates', t('sidebar.folderUpdateCheck.label', {}), 0, RefreshCw, false, updatesBusy))
    }
    if (capabilities.filenameTemplate) {
      items.push(make('apply-template', t('sidebar.applyFilenameTemplate', {}), 0, FileText))
    }
  }
  items.push(make('folder-new-sub', t('sidebar.newSubfolder', {}), 1, FolderPlus))
  if (isSub) {
    items.push(make('folder-rename', t('sidebar.renameFolder', {}), 1, Pencil))
    if (capabilities.delete) {
      items.push(make('delete-folder', t('sidebar.deleteFolder', {}), 2, Trash2, true))
    }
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

// Reuse Collator instances: passing options to localeCompare on every comparison
// constructs/re-initializes collation state inside the JS engines.
const folderNameBaseCollator = new Intl.Collator(undefined, { sensitivity: 'base' })
const folderNameTieCollator = new Intl.Collator(undefined)

function compareFolderNames(a: string, b: string): number {
  return folderNameBaseCollator.compare(a, b) || folderNameTieCollator.compare(a, b)
}

function compareFolderNodes(a: FolderNode, b: FolderNode): number {
  return compareFolderNames(a.name, b.name)
}

export function compareFolderPaths(a: string, b: string): number {
  return compareFolderNames(a, b)
}

/**
 * Merge extra folder paths (incl. empty folders absent from model-count index) into a sorted FolderNode tree.
 * Indexed by path per sibling level and sorted once per level at the end, never re-sorted per insertion (#1317).
 */
export function mergeExtraFoldersIntoTree(
  nodes: FolderNode[],
  extraPaths: Iterable<string> | null | undefined,
): FolderNode[] {
  const mapsByList = new WeakMap<FolderNode[], Map<string, FolderNode>>()
  const siblingLists: FolderNode[][] = []

  const cloneLevel = (list: FolderNode[]): FolderNode[] => {
    const cloned = (list || []).map((node) => {
      const children = cloneLevel(node.children || [])
      return { ...node, children }
    })
    const byPath = new Map<string, FolderNode>()
    for (const node of cloned) {
      if (!byPath.has(node.path)) byPath.set(node.path, node)
    }
    mapsByList.set(cloned, byPath)
    siblingLists.push(cloned)
    return cloned
  }

  const root = cloneLevel(nodes || [])
  const seenExtra = new Set<string>()
  for (const raw of extraPaths || []) {
    if (!raw || seenExtra.has(raw)) continue
    seenExtra.add(raw)
    const segs = raw.split('/').filter(Boolean)
    if (!segs.length) continue
    let list = root
    let curPath = ''
    for (const seg of segs) {
      curPath = curPath ? `${curPath}/${seg}` : seg
      const byPath = mapsByList.get(list)!
      let found = byPath.get(curPath)
      if (!found) {
        found = { name: seg, path: curPath, count: 0, children: [] }
        list.push(found)
        byPath.set(curPath, found)
        mapsByList.set(found.children, new Map())
        siblingLists.push(found.children)
      }
      list = found.children
    }
  }

  for (const list of siblingLists) {
    if (list.length > 1) list.sort(compareFolderNodes)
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
