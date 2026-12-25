import { http, ApiError } from './http'
import { runtime } from '@/runtime/adapter'

export interface RecipeLora {
  file_name?: string
  name?: string
  weight?: number | string
  hash?: string
  modelVersionId?: number | string | null
  inLibrary?: boolean
  isDeleted?: boolean
  preview_url?: string | null
  [key: string]: unknown
}

export interface RecipeGenParams {
  prompt?: string
  negative_prompt?: string
  steps?: number | string
  sampler?: string
  cfg_scale?: number | string
  cfg?: number | string
  seed?: number | string
  size?: string
  width?: number | string
  height?: number | string
  [key: string]: unknown
}

export interface RecipeSummary {
  id: string
  file_path?: string
  file_url?: string
  title: string
  base_model?: string
  loras: RecipeLora[]
  gen_params: RecipeGenParams
  tags: string[]
  favorite?: boolean
  folder?: string
  has_workflow?: boolean
  preview_nsfw_level?: number
  source_path?: string
  checkpoint?: unknown
  [key: string]: unknown
}

export interface RecipeDetail extends RecipeSummary {
  workflow?: unknown
  recipe_json_path?: string
  is_video?: boolean
}

export interface RecipeListQuery {
  page?: number
  page_size?: number
  sort_by?: string
  search?: string
  base_models?: string
  favorite?: boolean
  tag_include?: string[]
  tag_exclude?: string[]
  lora_availability?: string
  has_workflow?: boolean
  folder?: string
}

export interface RecipeListResponse {
  items: RecipeSummary[]
  total: number
  page: number
  page_size: number
  total_pages: number
}

export interface TopTagItem {
  tag: string
  count: number
}

export interface BaseModelOption {
  name: string
  count: number
  value?: string
}

export type RecipeSortBy =
  | 'date:desc'
  | 'date:asc'
  | 'name:asc'
  | 'name:desc'
  | 'loras_count:desc'
  | 'loras_count:asc'
  | 'opened:desc'

export interface RecipeUpdatePayload {
  title?: string
  tags?: string[]
  source_path?: string
  preview_nsfw_level?: number
  favorite?: boolean
  gen_params?: RecipeGenParams
  base_model?: string
}

export interface RecipeUpdateResponse {
  success?: boolean
  recipe_id?: string
  updates?: Record<string, unknown>
  [key: string]: unknown
}

export interface RecipeDeleteResponse {
  success?: boolean
  batch_id?: string
  error?: string
  [key: string]: unknown
}

export interface RecipeAnalysis {
  gen_params?: RecipeGenParams
  loras?: RecipeLora[]
  base_model?: string
  model?: string
  checkpoint?: unknown
  fingerprint?: string
  image_base64?: string
  is_video?: boolean
  extension?: string
  matching_recipes?: unknown[]
  workflow?: unknown
  preview_nsfw_level?: number
  error?: string
  [key: string]: unknown
}

export interface RecipeSaveMetadata {
  base_model?: string
  loras?: RecipeLora[]
  gen_params?: RecipeGenParams
  checkpoint?: unknown
  workflow?: unknown
  preview_nsfw_level?: number
}

export interface RecipeSaveInput {
  image?: Blob
  imageBase64?: string
  name: string
  metadata: RecipeSaveMetadata
  tags: string[]
  extension?: string
}

export interface RecipeSaveResponse {
  success?: boolean
  recipe_id?: string
  image_path?: string
  [key: string]: unknown
}

export interface RecipeShareResponse {
  download_url: string
  filename: string
}

export interface RecipeSyntaxResponse {
  success?: boolean
  syntax: string
}

function encodeId(id: string): string {
  return encodeURIComponent(id)
}

export async function fetchRecipes(query: RecipeListQuery = {}): Promise<RecipeListResponse> {
  const params: Record<string, string | number | string[]> = {
    page: query.page ?? 1,
    page_size: query.page_size ?? 40,
    sort_by: query.sort_by || 'date:desc',
  }
  if (query.search) params.search = query.search
  if (query.base_models) params.base_models = query.base_models
  if (query.favorite) params.favorite = 'true'
  if (query.tag_include && query.tag_include.length) params.tag_include = [...query.tag_include]
  if (query.tag_exclude && query.tag_exclude.length) params.tag_exclude = [...query.tag_exclude]
  if (query.lora_availability) params.lora_availability = query.lora_availability
  if (query.has_workflow) params.has_workflow = 'true'
  if (query.folder !== undefined && query.folder !== '') params.folder = query.folder

  const result = await http.get<RecipeListResponse>('/api/lm/recipes', { query: params })
  return {
    items: Array.isArray(result?.items) ? result.items : [],
    total: Number(result?.total ?? 0),
    page: Number(result?.page ?? query.page ?? 1),
    page_size: Number(result?.page_size ?? query.page_size ?? 40),
    total_pages: Number(result?.total_pages ?? 1),
  }
}

export async function fetchTopTags(limit = 30): Promise<TopTagItem[]> {
  const res = await http.get<{ tags?: TopTagItem[] }>('/api/lm/recipes/top-tags', {
    query: { limit },
  })
  return Array.isArray(res?.tags) ? res.tags : []
}

export async function fetchBaseModels(limit = 50): Promise<BaseModelOption[]> {
  const res = await http.get<{ base_models?: BaseModelOption[] }>('/api/lm/recipes/base-models', {
    query: { limit },
  })
  return Array.isArray(res?.base_models) ? res.base_models : []
}

export async function fetchFolders(): Promise<string[]> {
  const res = await http.get<{ folders?: unknown[] }>('/api/lm/recipes/folders')
  if (!Array.isArray(res?.folders)) return []
  return res.folders
    .map((entry) => {
      if (typeof entry === 'string') return entry
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>
        if (typeof rec.path === 'string') return rec.path
        if (typeof rec.folder === 'string') return rec.folder
        if (typeof rec.name === 'string') return rec.name
      }
      return ''
    })
    .filter(Boolean)
}

export async function scanRecipes(fullRebuild = false): Promise<Record<string, unknown>> {
  return http.get<Record<string, unknown>>('/api/lm/recipes/scan', {
    query: { full_rebuild: fullRebuild ? 'true' : 'false' },
  })
}

export async function fetchRecipe(id: string): Promise<RecipeDetail> {
  const res = await http.get<unknown>(`/api/lm/recipe/${encodeId(id)}`)
  if (res && typeof res === 'object' && 'recipe' in res) {
    const nested = (res as { recipe?: unknown }).recipe
    if (nested && typeof nested === 'object') return nested as RecipeDetail
  }
  return res as RecipeDetail
}

export function recordRecipeOpened(id: string): Promise<unknown> {
  return http.post(`/api/lm/recipe/${encodeId(id)}/opened`)
}

export function updateRecipe(id: string, updates: RecipeUpdatePayload): Promise<RecipeUpdateResponse> {
  return http.put<RecipeUpdateResponse>(`/api/lm/recipe/${encodeId(id)}/update`, { body: updates })
}

export async function deleteRecipe(id: string): Promise<RecipeDeleteResponse> {
  const res = await fetch(runtime.url(`/api/lm/recipe/${encodeId(id)}`), {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  let data: RecipeDeleteResponse | null = null
  try {
    data = (await res.json()) as RecipeDeleteResponse
  } catch {
    data = null
  }
  if (!res.ok || data?.success === false || (data && typeof data.error === 'string' && data.error)) {
    const message = data?.error || `Delete failed (${res.status})`
    throw new ApiError(message, res.status, data)
  }
  return data || { success: true }
}

export function undoDelete(batchId: string): Promise<{ success?: boolean; [key: string]: unknown }> {
  return http.post('/api/lm/undo-delete', { body: { batch_id: batchId } })
}

export function bulkDeleteRecipes(
  recipeIds: string[],
): Promise<{ success?: boolean; batch_id?: string; [key: string]: unknown }> {
  return http.post('/api/lm/recipes/bulk-delete', { body: { recipe_ids: recipeIds } })
}

export async function fetchRecipeSyntax(id: string, index?: number): Promise<string> {
  const query = index !== undefined ? { index } : undefined
  const res = await http.get<RecipeSyntaxResponse>(`/api/lm/recipe/${encodeId(id)}/syntax`, {
    query,
  })
  return res?.syntax || ''
}

export async function sendRecipeWorkflow(
  id: string,
): Promise<{ success?: boolean; sent?: boolean; [key: string]: unknown }> {
  const res = await http.post<{ success?: boolean; sent?: boolean; error?: string; message?: string }>(
    `/api/lm/recipe/${encodeId(id)}/send-workflow`,
  )
  if (!res || res.success === false || res.sent === false) {
    throw new Error(res?.message || res?.error || 'Failed to send workflow')
  }
  return res
}

export function shareRecipe(id: string): Promise<RecipeShareResponse> {
  return http.get<RecipeShareResponse>(`/api/lm/recipe/${encodeId(id)}/share`)
}

export function analyzeRecipeImageFile(file: Blob, filename?: string): Promise<RecipeAnalysis> {
  const form = new FormData()
  if (filename && file instanceof File) form.append('image', file, filename)
  else form.append('image', file)
  return http.postForm<RecipeAnalysis>('/api/lm/recipes/analyze-image', form)
}

export function analyzeRecipeImageUrl(url: string): Promise<RecipeAnalysis> {
  return http.post<RecipeAnalysis>('/api/lm/recipes/analyze-image', { body: { url } })
}

export function analyzeLocalRecipeImage(path: string): Promise<RecipeAnalysis> {
  return http.post<RecipeAnalysis>('/api/lm/recipes/analyze-local-image', { body: { path } })
}

export function saveRecipe(input: RecipeSaveInput): Promise<RecipeSaveResponse> {
  const form = new FormData()
  if (input.image) form.append('image', input.image)
  else if (input.imageBase64 !== undefined) form.append('image_base64', input.imageBase64)
  form.append('name', input.name)
  form.append('metadata', JSON.stringify(input.metadata || {}))
  form.append('tags', JSON.stringify(Array.isArray(input.tags) ? input.tags : []))
  if (input.extension) form.append('extension', input.extension)
  return http.postForm<RecipeSaveResponse>('/api/lm/recipes/save', form)
}
