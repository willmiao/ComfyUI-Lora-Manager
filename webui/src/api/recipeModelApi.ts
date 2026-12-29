import { ApiError, http } from './http'
import type { ModelApi } from './modelApi'
import type { DeleteFolderResultDto } from './lora'
import type {
  FolderIndexNode,
  FolderIndexResponse,
  FolderNode,
  LoraModel,
  ModelListResponse,
  ScanResponse,
} from './types'
import type { RecipeSummary } from '@/features/recipes/recipeTypes'

const UNKNOWN_BASE_MODEL = '__unknown__'

/** Map a Recipe summary onto LoraModel so LibraryView / FolderRail / ModelCard can share item plumbing. */
export function recipeToLoraModel(recipe: RecipeSummary): LoraModel {
  return {
    file_path: String(recipe.id),
    model_name: recipe.title || 'Untitled',
    file_name: recipe.title || String(recipe.id),
    preview_url: recipe.file_url || null,
    preview_nsfw_level: recipe.preview_nsfw_level ?? null,
    base_model: recipe.base_model || '',
    folder: recipe.folder || '',
    tags: Array.isArray(recipe.tags) ? recipe.tags : [],
    favorite: Boolean(recipe.favorite),
    width: typeof recipe.width === 'number' && recipe.width > 0 ? recipe.width : null,
    height: typeof recipe.height === 'number' && recipe.height > 0 ? recipe.height : null,
    recipe_data: recipe as Record<string, unknown>,
  }
}

export function recipeFromModel(model: LoraModel | undefined | null): RecipeSummary | null {
  const raw = model?.recipe_data
  if (!raw || typeof raw !== 'object') return null
  return raw as unknown as RecipeSummary
}

function buildIndexFolders(tree: Record<string, unknown>, counts: Record<string, number>, prefix = ''): Record<string, FolderIndexNode> {
  const out: Record<string, FolderIndexNode> = {}
  for (const [name, child] of Object.entries(tree || {})) {
    const path = prefix ? `${prefix}/${name}` : name
    const childObj = child && typeof child === 'object' ? (child as Record<string, unknown>) : {}
    out[name] = {
      count: Number(counts[path] ?? 0),
      folders: buildIndexFolders(childObj, counts, path),
    }
  }
  return out
}

function buildNodesFromTree(tree: Record<string, unknown>, counts: Record<string, number>, prefix = ''): FolderNode[] {
  return Object.entries(tree || {})
    .map(([name, child]) => {
      const path = prefix ? `${prefix}/${name}` : name
      const childObj = child && typeof child === 'object' ? (child as Record<string, unknown>) : {}
      return {
        name,
        path,
        count: Number(counts[path] ?? 0),
        children: buildNodesFromTree(childObj, counts, path),
      }
    })
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
}

function filePathsOrSingle(filePath: string): string[] {
  return [filePath]
}

async function bulkDeleteRecipes(filePaths: string[]): Promise<Awaited<ReturnType<ModelApi['bulkDelete']>>> {
  const res = await http.post<{
    success?: boolean
    deleted?: string[]
    failed?: Array<{ id: string; reason?: string }>
    total_deleted?: number
    batch_id?: string | null
    batch_ids?: string[]
  }>('/api/lm/recipes/bulk-delete', { body: { recipe_ids: filePaths } })
  const deleted = Array.isArray(res.deleted) ? res.deleted : filePaths
  const results = deleted.map((id) => ({ file_path: id, success: true }))
  return {
    success: res.success !== false,
    results,
    total_deleted: typeof res.total_deleted === 'number' ? res.total_deleted : results.length,
    batch_id: res.batch_id || undefined,
    batch_ids: Array.isArray(res.batch_ids) ? res.batch_ids : undefined,
  } as unknown as Awaited<ReturnType<ModelApi['bulkDelete']>>
}

export function createRecipeModelApiOverrides(): Partial<ModelApi> {
  function buildRecipeListQuery(params: Parameters<ModelApi['list']>[0]): URLSearchParams {
    const query = new URLSearchParams()
    const page = Math.max(1, Number(params.page || 1))
    const pageSize = Math.max(1, Number(params.page_size || 100))
    query.set('page', String(page))
    query.set('page_size', String(pageSize))
    query.set('sort_by', String(params.sort_by || 'date:desc'))
    query.set('recursive', String(params.recursive !== false))
    if (params.search && params.search.trim()) {
      query.set('search', params.search.trim())
      if (params.search_tags !== undefined) query.set('search_tags', String(params.search_tags))
    }
    if (params.folder && params.folder.trim()) query.set('folder', params.folder.trim())
    if (params.favorites_only) query.set('favorite', 'true')
    if (params.base_model?.length) query.set('base_models', params.base_model.join(','))
    for (const tag of params.tag_include || []) if (tag) query.append('tag_include', tag)
    for (const tag of params.tag_exclude || []) if (tag) query.append('tag_exclude', tag)
    if (params.lora_availability?.length) query.set('lora_availability', params.lora_availability.join(','))
    if (params.has_workflow) query.set('has_workflow', 'true')
    return query
  }

  async function fetchFolderTreeData() {
    const data = await http.get<{ success?: boolean; tree?: Record<string, unknown>; folder_counts?: Record<string, number> }>(
      '/api/lm/recipes/folder-tree',
    )
    return {
      tree: data?.tree || {},
      counts: data?.folder_counts || {},
    }
  }

  async function fetchRecipeRoots() {
    const res = await http.get<{ success?: boolean; roots?: string[] }>('/api/lm/recipes/roots')
    return Array.isArray(res?.roots) ? res.roots : []
  }

  return {
    modelType: 'recipe',

    list: async (params, signal) => {
      const query = buildRecipeListQuery(params)
      const page = Number(query.get('page') || 1)
      const pageSize = Number(query.get('page_size') || 100)

      const data = await http.get<{
        items?: RecipeSummary[]
        total?: number
        page?: number
        page_size?: number
        total_pages?: number
      }>('/api/lm/recipes', { query, signal })

      const items = Array.isArray(data?.items) ? data.items.map(recipeToLoraModel) : []
      return {
        items,
        total: Number(data?.total || 0),
        page: Number(data?.page || page),
        page_size: Number(data?.page_size || pageSize),
        total_pages: Number(data?.total_pages || 1),
      } satisfies ModelListResponse
    },

    listPaths: async (params, signal) => {
      const data = await http.get<{ paths?: unknown; total?: unknown }>('/api/lm/recipes/list-paths', {
        query: buildRecipeListQuery(params),
        signal,
      })
      const paths = Array.isArray(data?.paths)
        ? data.paths.filter((id): id is string => typeof id === 'string' && Boolean(id))
        : []
      return {
        paths,
        total: typeof data?.total === 'number' ? data.total : paths.length,
      }
    },

    folderIndex: async (): Promise<FolderIndexResponse> => {
      const { tree, counts } = await fetchFolderTreeData()
      return {
        success: true,
        root: { count: Number(counts[''] ?? 0), folders: buildIndexFolders(tree, counts) },
      }
    },

    unifiedTree: async (): Promise<FolderNode[]> => {
      const { tree, counts } = await fetchFolderTreeData()
      return buildNodesFromTree(tree, counts)
    },

    roots: async () => {
      const roots = await fetchRecipeRoots()
      return {
        roots,
        root_details: roots.map((path) => ({ path, label: 'Recipe root', reachable: true })),
      }
    },

    scan: async (options = {}): Promise<ScanResponse> => {
      await http.get('/api/lm/recipes/scan', {
        query: new URLSearchParams({ full_rebuild: String(Boolean(options.fullRebuild)) }),
      })
      return { success: true } as ScanResponse
    },

    baseModels: async () => {
      const data = await http.get<{ base_models?: Array<{ name?: string; value?: string; count?: number }> }>(
        '/api/lm/recipes/base-models',
        { query: new URLSearchParams({ limit: '100' }) },
      )
      return (data?.base_models || []).map((b) => ({
        name: String(b.value || b.name || ''),
        count: Number(b.count || 0),
      }))
    },

    modelTypes: async () => [],

    topTags: async (limit = 20, signal) => {
      const data = await http.get<{ tags?: Array<{ tag: string; count?: number }> }>(
        '/api/lm/recipes/top-tags',
        { query: new URLSearchParams({ limit: String(limit) }), signal },
      )
      return (data?.tags || []).map((t) => ({ tag: t.tag, count: Number(t.count || 0) }))
    },

    searchTags: async (q, limit = 20, signal) => {
      const data = await http.get<{ tags?: Array<{ tag: string; count?: number }> }>(
        '/api/lm/recipes/search-tags',
        { query: new URLSearchParams({ q, limit: String(limit) }), signal },
      )
      return (data?.tags || []).map((t) => ({ tag: t.tag, count: Number(t.count || 0) }))
    },

    saveMetadata: async (filePath, patch) => {
      const body: Record<string, unknown> = {}
      if (patch.favorite !== undefined) body.favorite = Boolean(patch.favorite)
      if (Array.isArray(patch.tags)) body.tags = patch.tags
      if (patch.base_model !== undefined) body.base_model = String(patch.base_model)
      if (patch.preview_nsfw_level !== undefined && Number.isFinite(Number(patch.preview_nsfw_level))) {
        body.preview_nsfw_level = Number(patch.preview_nsfw_level)
      }
      if (Object.keys(body).length) {
        await http.put(`/api/lm/recipe/${encodeURIComponent(filePath)}/update`, { body })
      }
      return { success: true }
    },

    addTags: async (filePath, tags) => {
      const detail = await http.get<{ tags?: string[] }>(`/api/lm/recipe/${encodeURIComponent(filePath)}`)
      const existing = Array.isArray(detail?.tags) ? detail.tags : []
      const merged = [...new Set([...existing, ...tags])]
      await http.put(`/api/lm/recipe/${encodeURIComponent(filePath)}/update`, { body: { tags: merged } })
      return { success: true }
    },

    deleteModel: async (filePath) => bulkDeleteRecipes(filePathsOrSingle(filePath)),

    bulkDelete: async (filePaths) => bulkDeleteRecipes(filePaths),

    moveModel: async (filePath, targetPath) => {
      await http.post('/api/lm/recipe/move', { body: { recipe_id: filePath, target_path: targetPath } })
      return { success: true }
    },

    moveModelsBulk: async (filePaths, targetPath) => {
      const res = await http.post<{
        results?: Array<{ recipe_id?: string; success?: boolean; message?: string }>
        success_count?: number
        failure_count?: number
      }>('/api/lm/recipes/move-bulk', {
        body: { recipe_ids: filePaths, target_path: targetPath },
      })
      // Frontend model identity for recipes is recipe.id (LoraModel.file_path).
      // Map per-item results onto that key so partial-failure retry and drag-move selection bookkeeping work.
      const results = (Array.isArray(res?.results) ? res.results : []).map((item, idx) => {
        const key = String(item.recipe_id || filePaths[idx] || '')
        return {
          original_file_path: key,
          new_file_path: key,
          success: item.success === true,
          message: typeof item.message === 'string' ? item.message : '',
        }
      })
      const ok = typeof res?.success_count === 'number' ? res.success_count : results.filter((r) => r.success).length
      const failed = typeof res?.failure_count === 'number' ? res.failure_count : results.length - ok
      return { results, success_count: ok, failure_count: failed }
    },

    createFolder: async (absFolderPath) => {
      const clean = absFolderPath.replace(/[\\/]+$/, '')
      const parts = clean.split(/[\\/]/)
      const name = parts.pop() || ''
      const parent = parts.join(clean.includes('\\') ? '\\' : '/') || '/'
      try {
        await http.post('/api/lm/create-directory', { body: { path: parent, name } })
        return { created: true, success: true }
      } catch (err) {
        const status = (err as { status?: number })?.status
        if (status === 400 || status === 409) return { created: false, success: false }
        throw err
      }
    },

    renameFolder: async (absFolderPath, newName) => {
      const res = await http.post<{ success?: boolean; folder_path?: string; folder?: string; previous_folder?: string }>(
        '/api/lm/recipes/rename-folder',
        { body: { folder_path: absFolderPath, name: newName } },
      )
      return {
        success: true,
        renamed: true,
        folder: res.folder,
        previous_folder: res.previous_folder,
        folder_path: res.folder_path,
      }
    },

    deleteFolder: async (folderPath, dryRun) => {
      try {
        return await http.post<DeleteFolderResultDto>('/api/lm/recipes/delete-folder', {
          body: { folder_path: folderPath, dry_run: dryRun },
        })
      } catch (err) {
        // The dialog renders structured refusals (not_empty / missing / protected).
        if (err instanceof ApiError && err.body && typeof err.body === 'object') {
          return err.body as DeleteFolderResultDto
        }
        throw err
      }
    },

    forgetFolder: async (relFolder) => {
      try {
        return await http.post<{ success?: boolean; code?: string; error?: string; folder?: string }>(
          '/api/lm/recipes/forget-folder',
          { body: { folder: relFolder } },
        )
      } catch (err) {
        if (err instanceof ApiError && err.body && typeof err.body === 'object') {
          return err.body as { success?: boolean; code?: string; error?: string; folder?: string }
        }
        throw err
      }
    },

    resolveFolder: async (relFolder) => {
      const roots = await fetchRecipeRoots()
      const root = roots[0] || ''
      const rel = (relFolder || '').replace(/^\/+|\/+$/g, '')
      const abs = rel ? `${root.replace(/\/+$/, '')}/${rel}` : root
      return {
        success: Boolean(root),
        candidates: root ? [{ folder_path: abs, root, is_symlink: false }] : [],
      }
    },

    pushActiveFilters: async () => {},

    cancelTask: async () => {
      await http.post('/api/lm/recipes/cancel-rematch', { body: {} }).catch(() => undefined)
    },
  }
}

export function bindRecipeModelApi(base: ModelApi): ModelApi {
  const overrides = createRecipeModelApiOverrides()
  return { ...base, ...overrides }
}

export { UNKNOWN_BASE_MODEL }
