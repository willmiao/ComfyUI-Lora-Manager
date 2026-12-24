/**
 * Folder tree structure and count queries live outside the `['loras']` model-list
 * prefix so list invalidations (favorites, tags, metadata) never refetch trees.
 */
export const FOLDER_TREE_QUERY_KEY = ['loras-folder-tree']
