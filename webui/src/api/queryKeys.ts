/**
 * Folder tree structure and count queries live outside the `['loras']` model-list
 * prefix so list invalidations (favorite, tags, metadata) never refetch trees.
 */
export const FOLDER_TREE_QUERY_KEY = ['loras-folder-tree']

/** Query-key root for a model library list (`'loras'` preserves legacy cache keys). */
export function modelListRootKey(prefix: string): string {
  return prefix || 'loras'
}

/** Query-key prefix for all list caches of one model library. */
export function modelListPrefixKey(prefix: string): unknown[] {
  return [modelListRootKey(prefix), 'list']
}

/** Folder-tree query key scoped to one model library. */
export function modelFolderTreeKey(prefix: string): readonly unknown[] {
  return !prefix || prefix === 'loras' ? FOLDER_TREE_QUERY_KEY : (['folder-tree', prefix] as const)
}

/** Detail query key scoped to one model library (`loras` keeps its legacy key shape). */
export function modelDetailQueryKey(prefix: string, filePath: string | null): readonly unknown[] {
  return !prefix || prefix === 'loras'
    ? (['lora', 'detail', filePath] as const)
    : (['model-detail', prefix, filePath] as const)
}

export function modelDetailPrefixKey(prefix: string): readonly unknown[] {
  return !prefix || prefix === 'loras' ? (['lora', 'detail'] as const) : (['model-detail', prefix] as const)
}
