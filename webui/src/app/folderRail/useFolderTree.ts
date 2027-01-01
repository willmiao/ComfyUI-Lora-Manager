import { computed, ref, watch, type ComputedRef } from 'vue'
import { keepPreviousData, useQuery } from '@tanstack/vue-query'
import { buildFolderTree, findFolder, folderAncestors } from '@/api/lora'
import type { ModelApi } from '@/api/modelApi'
import type { FolderNode } from '@/api/types'
import {
  collectFolderPaths,
  compareFolderPaths,
  filterNonEmptyFolderTree,
  mergeExtraFoldersIntoTree,
  rekeyExpandedFolders,
  rekeyFolderPath,
} from '@/features/library/folderActions'
import type { ModelLibraryProfile } from '@/features/library/modelLibraryProfile'
import type { pageStorageKeys } from '@/lib/storageKeys'
import { readStorage, writeStorage } from '@/runtime/theme'

export interface FlatFolder {
  node: FolderNode
  depth: number
  hasChildren: boolean
  isExpanded: boolean
  isEmpty: boolean
}

export interface UseFolderTreeOptions {
  modelApi: ModelApi
  profile: ModelLibraryProfile
  storageKeys: ReturnType<typeof pageStorageKeys>
  folderTreeKey: readonly unknown[]
  selectedFolder: ComputedRef<string>
  viewMode: ComputedRef<'tree' | 'list'>
}

/**
 * Shared folder-tree state for the library sidebar. Model libraries combine a
 * filtered folder-count index with a separate unified tree of empty on-disk
 * folders; libraries whose folder-tree payload already includes empty folders
 * (recipes) skip the second query.
 */
export function useFolderTree(options: UseFolderTreeOptions) {
  const { modelApi, profile, storageKeys, folderTreeKey, selectedFolder, viewMode } = options

  // Folder membership and emptiness stay unfiltered by facet filters (classic
  // parity): facet changes never collapse the tree to a skeleton or mark folders
  // whose models fall outside the filter as count-0 "empty".
  const folderQuery = useQuery({
    queryKey: [...folderTreeKey, 'index'],
    queryFn: () => modelApi.folderIndex(),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })

  const sessionValidFolders = new Set<string>()
  const localExtraFolders = ref<string[]>([])
  const EXPANDED_STORAGE_KEY = storageKeys.expandedNodes
  const SHOW_EMPTY_STORAGE_KEY = storageKeys.showEmptyFolders
  const storedShowEmpty = readStorage(SHOW_EMPTY_STORAGE_KEY)
  const showEmptyFolders = ref(
    storedShowEmpty === null || storedShowEmpty === '' ? true : storedShowEmpty === 'true' || storedShowEmpty === '1',
  )

  const unifiedTreeQuery = useQuery({
    queryKey: [...folderTreeKey, 'unified'],
    queryFn: () => modelApi.unifiedTree(),
    // Recipes' folder-tree already walks empty on-disk directories, so running
    // both queries would fetch the same tree twice under different cache keys.
    enabled: !profile.folderTreeIncludesEmpty,
    staleTime: 60_000,
  })

  const serverFolderPaths = computed<Set<string>>(() => {
    const paths = collectFolderPaths(unifiedTreeQuery.data.value || [])
    const walkIndex = (folders: Record<string, unknown> | undefined, prefix: string) => {
      for (const [name, raw] of Object.entries(folders || {})) {
        const rel = prefix ? `${prefix}/${name}` : name
        paths.add(rel)
        const childFolders = (raw as { folders?: Record<string, unknown> } | undefined)?.folders
        walkIndex(childFolders, rel)
      }
    }
    walkIndex(folderQuery.data.value?.root?.folders as Record<string, unknown> | undefined, '')
    return paths
  })

  // Optimistic created folders only bridge the refetch window; once server
  // folder lists contain them they are dropped so later deletes can't leave ghosts.
  watch(
    serverFolderPaths,
    (paths) => {
      if (!localExtraFolders.value.length) return
      const next = localExtraFolders.value.filter((p) => !paths.has(p))
      if (next.length !== localExtraFolders.value.length) localExtraFolders.value = next
    },
    { immediate: true },
  )

  const tree = computed<FolderNode[]>(() => {
    const extraPaths = new Set(localExtraFolders.value)
    if (Array.isArray(unifiedTreeQuery.data.value)) {
      for (const p of collectFolderPaths(unifiedTreeQuery.data.value)) extraPaths.add(p)
    }
    const merged = mergeExtraFoldersIntoTree(buildFolderTree(folderQuery.data.value?.root), extraPaths)
    return showEmptyFolders.value ? merged : filterNonEmptyFolderTree(merged)
  })
  const rootCount = computed(() => Number(folderQuery.data.value?.root?.count) || 0)

  function readStoredExpanded(): Set<string> {
    const raw = readStorage(EXPANDED_STORAGE_KEY)
    if (!raw) return new Set<string>()
    try {
      const parsed = JSON.parse(raw) as unknown
      return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [])
    } catch {
      return new Set<string>()
    }
  }

  const expanded = ref<Set<string>>(readStoredExpanded())

  watch(
    expanded,
    (value) => writeStorage(EXPANDED_STORAGE_KEY, JSON.stringify([...value])),
    { deep: true },
  )

  const flatFolders = computed<FlatFolder[]>(() => {
    if (viewMode.value === 'list') {
      const all: FlatFolder[] = []
      const walkAll = (nodes: FolderNode[]) => {
        for (const node of nodes) {
          all.push({ node, depth: 0, hasChildren: false, isExpanded: false, isEmpty: node.count === 0 })
          if (node.children.length) walkAll(node.children)
        }
      }
      walkAll(tree.value)
      return all.sort((a, b) => compareFolderPaths(a.node.path, b.node.path))
    }
    const out: FlatFolder[] = []
    const walk = (nodes: FolderNode[], depth: number) => {
      for (const node of nodes) {
        const isExpanded = expanded.value.has(node.path)
        out.push({ node, depth, hasChildren: node.children.length > 0, isExpanded, isEmpty: node.count === 0 })
        if (isExpanded && node.children.length) walk(node.children, depth + 1)
      }
    }
    walk(tree.value, 0)
    return out
  })

  function expandAncestors(path: string): void {
    if (!path) return
    const next = new Set(expanded.value)
    for (const ancestor of folderAncestors(path)) next.add(ancestor)
    expanded.value = next
  }

  watch(
    [selectedFolder, tree],
    ([folder, nodes]) => {
      if (!folder) return
      expandAncestors(folder)
      if (sessionValidFolders.has(folder) && findFolder(nodes, folder)) sessionValidFolders.delete(folder)
      // Never force-reset the route folder when it is absent from folder-index:
      // empty folders and folders whose models were all moved out stay selected.
    },
    { immediate: true },
  )

  function toggleExpanded(path: string): void {
    const next = new Set(expanded.value)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    expanded.value = next
  }

  function expandForCreateParent(parentRel: string): void {
    if (!parentRel) return
    const next = new Set(expanded.value)
    next.add(parentRel)
    for (const ancestor of folderAncestors(parentRel)) next.add(ancestor)
    expanded.value = next
  }

  function collapseAll(): void {
    expanded.value = new Set()
  }

  function registerCreatedFolder(newRel: string): void {
    sessionValidFolders.add(newRel)
    localExtraFolders.value = [...new Set([...localExtraFolders.value, newRel])]
    showEmptyFolders.value = true
    writeStorage(SHOW_EMPTY_STORAGE_KEY, 'true')
    expandAncestors(newRel)
  }

  function applyRenamedFolder(oldRel: string, newRel: string): void {
    sessionValidFolders.add(newRel)
    localExtraFolders.value = localExtraFolders.value.map((p) => rekeyFolderPath(p, oldRel, newRel))
    const nextExpanded = new Set(rekeyExpandedFolders(expanded.value, oldRel, newRel))
    expanded.value = nextExpanded
    writeStorage(EXPANDED_STORAGE_KEY, JSON.stringify([...nextExpanded]))
    expandAncestors(newRel)
  }

  function removeDeletedFolder(folderRel: string, removedAll: boolean): void {
    if (!removedAll || !folderRel) return
    const isInSubtree = (p: string) => p === folderRel || p.startsWith(`${folderRel}/`)
    localExtraFolders.value = localExtraFolders.value.filter((p) => !isInSubtree(p))
    expanded.value = new Set([...expanded.value].filter((p) => !isInSubtree(p)))
  }

  function toggleShowEmptyFolders(): void {
    showEmptyFolders.value = !showEmptyFolders.value
    writeStorage(SHOW_EMPTY_STORAGE_KEY, String(showEmptyFolders.value))
    if (showEmptyFolders.value && !profile.folderTreeIncludesEmpty) void unifiedTreeQuery.refetch()
  }

  return {
    folderQuery,
    unifiedTreeQuery,
    sessionValidFolders,
    localExtraFolders,
    showEmptyFolders,
    expanded,
    tree,
    rootCount,
    flatFolders,
    expandAncestors,
    expandForCreateParent,
    toggleExpanded,
    collapseAll,
    toggleShowEmptyFolders,
    registerCreatedFolder,
    applyRenamedFolder,
    removeDeletedFolder,
  }
}
