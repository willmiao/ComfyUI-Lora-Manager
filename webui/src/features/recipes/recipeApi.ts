import { http } from '@/api/http'
import { recipeListQueryParams } from './recipeQuery'
import type {
  BaseModelFacetOption,
  DeleteRecipesResult,
  RecipeBrowseResult,
  RecipeDetail,
  RecipeImportAnalysis,
  RecipeListResponse,
  RecipePageQuery,
  RecipeTagFacetOption,
  RecipeUpdatePatch,
  ReconnectSuggestion,
} from './recipeTypes'

export async function fetchRecipesPage(q: RecipePageQuery, page: number, pageSize = 60, signal?: AbortSignal): Promise<RecipeListResponse> {
  const res = await http.get<RecipeListResponse>('/api/lm/recipes', {
    query: recipeListQueryParams(q, page, pageSize),
    signal,
  })
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    total: Number(res?.total ?? 0),
    page: Number(res?.page ?? page),
    page_size: Number(res?.page_size ?? pageSize),
    total_pages: Number(res?.total_pages ?? 1),
  }
}

export async function fetchRecipeDetail(id: string, signal?: AbortSignal): Promise<RecipeDetail> {
  return http.get<RecipeDetail>(`/api/lm/recipe/${encodeURIComponent(id)}`, { signal })
}

export async function updateRecipe(id: string, patch: RecipeUpdatePatch): Promise<void> {
  await http.put(`/api/lm/recipe/${encodeURIComponent(id)}/update`, { body: patch })
}

export async function recordRecipeOpen(id: string): Promise<void> {
  await http.post(`/api/lm/recipe/${encodeURIComponent(id)}/opened`, { body: {} })
}

export async function fetchRecipeSyntax(id: string, index?: number): Promise<string> {
  const data = await http.get<{ success?: boolean; syntax?: string; error?: string }>(
    `/api/lm/recipe/${encodeURIComponent(id)}/syntax`,
    index !== undefined ? { query: { index } } : undefined,
  )
  if (!data?.syntax) throw new Error(data?.error || 'No syntax returned')
  return data.syntax
}

export async function shareRecipeFile(id: string): Promise<{ download_url: string; filename?: string }> {
  return http.get<{ download_url: string; filename?: string }>(`/api/lm/recipe/${encodeURIComponent(id)}/share`)
}

export async function sendEmbeddedWorkflow(id: string): Promise<void> {
  const res = await http.post<{ success?: boolean; error?: string }>(
    `/api/lm/recipe/${encodeURIComponent(id)}/send-workflow`,
    { body: {} },
  )
  if (res && res.success === false) throw new Error(res.error || 'Could not send workflow')
}

export async function moveRecipeTo(id: string, targetPath: string): Promise<void> {
  const res = await http.post<{ success?: boolean; error?: string }>('/api/lm/recipe/move', {
    body: { recipe_id: id, target_path: targetPath },
  })
  if (res && res.success === false) throw new Error(res.error || 'Move failed')
}

export async function moveRecipesBulkTo(ids: string[], targetPath: string): Promise<{ success_count?: number; failure_count?: number }> {
  const res = await http.post<{ success?: boolean; success_count?: number; failure_count?: number; error?: string }>(
    '/api/lm/recipes/move-bulk',
    { body: { recipe_ids: ids, target_path: targetPath } },
  )
  if (res && res.success === false) throw new Error(res.error || 'Move failed')
  return res
}

export async function deleteRecipesByIds(ids: string[]): Promise<DeleteRecipesResult> {
  return http.post<DeleteRecipesResult>('/api/lm/recipes/bulk-delete', { body: { recipe_ids: ids } })
}

export async function scanRecipeLibrary(fullRebuild = false): Promise<void> {
  await http.get('/api/lm/recipes/scan', { query: { full_rebuild: fullRebuild ? 'true' : 'false' } })
}

export async function rematchSingleRecipe(id: string): Promise<Record<string, unknown>> {
  return http.post<Record<string, unknown>>(`/api/lm/recipe/${encodeURIComponent(id)}/rematch`, { body: {} })
}

export interface RematchL4Match {
  recipe_id: string
  type?: string
  entry: string
  file_name: string
  lora_index?: number
}

export interface RematchBulkResponse {
  success?: boolean
  error?: string
  total?: number
  rematched?: number
  skipped?: number
  errors?: number
  matched_recipes?: number
  matched_entries?: number
  unresolved_recipes?: number
  unresolved_entries?: number
  l4_matches?: RematchL4Match[]
  [key: string]: unknown
}

export async function rematchRecipesBulk(ids: string[], relaxed = false): Promise<RematchBulkResponse> {
  return http.post<RematchBulkResponse>('/api/lm/recipes/rematch-bulk', { body: { recipe_ids: ids, relaxed } })
}

export async function restoreRematchMatch(match: RematchL4Match): Promise<void> {
  const isCheckpoint = match.type === 'checkpoint'
  const url = isCheckpoint ? '/api/lm/recipe/checkpoint/restore' : '/api/lm/recipe/lora/restore'
  const body = isCheckpoint
    ? { recipe_id: match.recipe_id }
    : { recipe_id: match.recipe_id, lora_index: match.lora_index }
  const res = await http.post<{ success?: boolean; error?: string }>(url, { body })
  if (!res?.success) throw new Error(res?.error || 'Restore failed')
}

export async function startRematchAllRecipes(): Promise<void> {
  await http.post('/api/lm/recipes/rematch', { body: {} })
}

export async function cancelRematchAllRecipes(): Promise<void> {
  await http.post('/api/lm/recipes/cancel-rematch', { body: {} })
}

export async function fetchRematchProgress(): Promise<Record<string, unknown> | null> {
  try {
    const res = await http.get<{ success?: boolean; progress?: Record<string, unknown> }>('/api/lm/recipes/rematch-progress')
    return res?.progress || null
  } catch {
    return null
  }
}

export async function fetchRecipeFolders(): Promise<string[]> {
  const res = await http.get<{ success?: boolean; folders?: string[] }>('/api/lm/recipes/folders')
  return Array.isArray(res?.folders) ? res.folders : []
}

export async function fetchRecipeRawFolderTree(): Promise<unknown> {
  const res = await http.get<{ success?: boolean; tree?: unknown }>('/api/lm/recipes/unified-folder-tree')
  return res?.tree || {}
}

export async function fetchRecipeRootPath(): Promise<string> {
  const res = await http.get<{ success?: boolean; roots?: string[] }>('/api/lm/recipes/roots')
  return Array.isArray(res?.roots) && res.roots.length ? String(res.roots[0]) : ''
}

export async function createRecipeSubfolder(absParentDir: string, name: string): Promise<string> {
  const res = await http.post<{ success?: boolean; path?: string; error?: string }>('/api/lm/create-directory', {
    body: { path: absParentDir, name },
  })
  if (!res?.success || !res.path) throw new Error(res?.error || 'Could not create folder')
  return res.path
}

export async function fetchRecipeBaseModelOptions(signal?: AbortSignal): Promise<BaseModelFacetOption[]> {
  const res = await http.get<{ success?: boolean; base_models?: Array<{ name?: string; value?: string; count?: number }> }>(
    '/api/lm/recipes/base-models',
    { query: { limit: 100 }, signal },
  )
  const list = Array.isArray(res?.base_models) ? res.base_models : []
  return list
    .filter((item) => item.name)
    .map((item) => ({ label: String(item.name), value: String(item.value || item.name), count: Number(item.count ?? 0) }))
}

export async function fetchRecipeTopTags(limit = 40, signal?: AbortSignal): Promise<RecipeTagFacetOption[]> {
  const res = await http.get<{ success?: boolean; tags?: RecipeTagFacetOption[] }>('/api/lm/recipes/top-tags', {
    query: { limit },
    signal,
  })
  return Array.isArray(res?.tags) ? res.tags : []
}

export async function searchRecipeTagsApi(query: string, limit = 30, signal?: AbortSignal): Promise<RecipeTagFacetOption[]> {
  const res = await http.get<{ success?: boolean; tags?: RecipeTagFacetOption[] }>('/api/lm/recipes/search-tags', {
    query: { q: query, limit },
    signal,
  })
  return Array.isArray(res?.tags) ? res.tags : []
}

export async function reconnectLoraEntry(recipeId: string, loraIndex: number, targetName: string) {
  return http.post<{
    success?: boolean
    updated_lora?: Record<string, unknown>
    base_model_mismatch?: { recipe_base_model?: string; lora_base_model?: string }
    error?: string
  }>('/api/lm/recipe/lora/reconnect', {
    body: { recipe_id: recipeId, lora_index: loraIndex, target_name: targetName },
  })
}

export async function restoreLoraEntry(recipeId: string, loraIndex: number): Promise<void> {
  await http.post('/api/lm/recipe/lora/restore', { body: { recipe_id: recipeId, lora_index: loraIndex } })
}

export async function fetchLoraReconnectSuggestions(recipeId: string, loraIndex: number, query = '', signal?: AbortSignal): Promise<ReconnectSuggestion[]> {
  const data = await http.get<{ suggestions?: ReconnectSuggestion[] }>(
    `/api/lm/recipe/${encodeURIComponent(recipeId)}/lora/${loraIndex}/reconnect-suggestions`,
    { query: query ? { query } : undefined, signal },
  )
  return Array.isArray(data?.suggestions) ? data.suggestions : []
}

export async function reconnectCheckpointEntry(recipeId: string, targetName: string) {
  return http.post<{
    success?: boolean
    checkpoint?: Record<string, unknown>
    updated_checkpoint?: Record<string, unknown>
    base_model_mismatch?: { recipe_base_model?: string; checkpoint_base_model?: string }
    error?: string
  }>('/api/lm/recipe/checkpoint/reconnect', { body: { recipe_id: recipeId, target_name: targetName } })
}

export async function restoreCheckpointEntry(recipeId: string): Promise<void> {
  await http.post('/api/lm/recipe/checkpoint/restore', { body: { recipe_id: recipeId } })
}

export async function fetchCheckpointReconnectSuggestions(recipeId: string, query = '', signal?: AbortSignal): Promise<ReconnectSuggestion[]> {
  const data = await http.get<{ suggestions?: ReconnectSuggestion[] }>(
    `/api/lm/recipe/${encodeURIComponent(recipeId)}/checkpoint/reconnect-suggestions`,
    { query: query ? { query } : undefined, signal },
  )
  return Array.isArray(data?.suggestions) ? data.suggestions : []
}

/** Resolve a Civitai model version (incl. owning modelId) from a file SHA256 hash. Throws ApiError(404) when unknown. */
export async function fetchCivitaiModelByHash(hash: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return http.get<Record<string, unknown>>(
    `/api/lm/loras/civitai/model/hash/${encodeURIComponent(hash)}`,
    signal ? { signal } : undefined,
  )
}

export async function markLoraHashInvalid(recipeId: string, loraIndex: number, hashInvalid = true): Promise<void> {
  await http.post('/api/lm/recipe/lora/mark-hash-invalid', {
    body: { recipe_id: recipeId, lora_index: loraIndex, hash_invalid: hashInvalid },
  })
}

export async function markCheckpointHashInvalid(recipeId: string, hashInvalid = true): Promise<void> {
  await http.post('/api/lm/recipe/checkpoint/mark-hash-invalid', {
    body: { recipe_id: recipeId, hash_invalid: hashInvalid },
  })
}

export async function analyzeImageFromUrl(url: string, signal?: AbortSignal): Promise<RecipeImportAnalysis> {
  return http.post<RecipeImportAnalysis>('/api/lm/recipes/analyze-image', { body: { url }, signal })
}

export async function analyzeUploadedImageFile(file: File, signal?: AbortSignal): Promise<RecipeImportAnalysis> {
  const form = new FormData()
  form.append('image', file)
  return http.postForm<RecipeImportAnalysis>('/api/lm/recipes/analyze-image', form, { signal })
}

export async function analyzeLocalImagePath(path: string, signal?: AbortSignal): Promise<RecipeImportAnalysis> {
  return http.post<RecipeImportAnalysis>('/api/lm/recipes/analyze-local-image', { body: { path }, signal })
}

export async function browseRecipeDirectory(path = ''): Promise<RecipeBrowseResult> {
  return http.post<RecipeBrowseResult>('/api/lm/recipes/browse-directory', { body: { path } })
}

/** Collect image file paths inside a server folder (BFS for optional subfolders). */
export async function listImageFilesInDirectory(rootDir: string, includeSubfolders = true, maxFiles = 2000): Promise<string[]> {
  const out: string[] = []
  const queue: string[] = [rootDir]
  const seenDirs = new Set<string>()
  while (queue.length && out.length < maxFiles) {
    const current = queue.shift()!
    if (seenDirs.has(current)) continue
    seenDirs.add(current)
    const res = await browseRecipeDirectory(current)
    for (const f of res?.image_files || []) {
      if (f?.path && out.length < maxFiles) out.push(f.path)
    }
    if (includeSubfolders) {
      for (const d of res?.directories || []) {
        if (d?.path && !d.is_parent && !seenDirs.has(d.path)) queue.push(d.path)
      }
    }
  }
  return out
}

export async function saveRecipeFromImport(params: {
  name: string
  tags: string[]
  metadata: Record<string, unknown>
  imageBase64?: string
  imageFile?: File
  extension?: string
}, signal?: AbortSignal): Promise<string> {
  const form = new FormData()
  if (params.imageFile) form.append('image', params.imageFile)
  else if (params.imageBase64) form.append('image_base64', params.imageBase64)
  form.append('name', params.name)
  form.append('tags', JSON.stringify(params.tags))
  form.append('metadata', JSON.stringify(params.metadata))
  if (params.extension) form.append('extension', params.extension)
  const res = await http.postForm<{ success?: boolean; recipe_id?: string; error?: string }>(
    '/api/lm/recipes/save',
    form,
    { signal },
  )
  if (!res?.success || !res.recipe_id) throw new Error(res?.error || 'Save failed')
  return res.recipe_id
}
