import { http, type HttpClient } from '@/api/http'
import type { CivitaiVersion, LoraModel } from '@/api/types'

export type ModelModulePrefix = 'checkpoints' | 'embeddings' | 'other'

export type ModelItem = LoraModel

export interface ModelListQuery {
  page?: number
  pageSize?: number
  sortBy?: string
  folder?: string
  recursive?: boolean
  search?: string
  fuzzySearch?: boolean
  searchTags?: boolean
  baseModels?: string[]
  modelTypes?: string[]
  tagInclude?: string[]
  tagExclude?: string[]
  tagLogic?: 'any' | 'all'
  favoritesOnly?: boolean
  updateAvailableOnly?: boolean
}

export interface ModelListResult {
  items: ModelItem[]
  total: number
  page: number
  page_size: number
  total_pages: number
}

export interface BaseModelFacet {
  name: string
  count?: number
}

export interface ModelTypeFacet {
  type: string
  count?: number
}

export interface TagFacet {
  tag: string
  count?: number
}

export interface ModelDeleteResult {
  success?: boolean
  error?: string
  batch_id?: string
  batch_ids?: string[]
  [key: string]: unknown
}

export interface ModelDownloadPayload {
  model_id?: number | string
  model_version_id?: number | string
  model_root: string
  relative_path?: string
}

export interface ModelDownloadResult {
  success?: boolean
  error?: string
  message?: string
  download_id?: string
  [key: string]: unknown
}

const BASE = (prefix: ModelModulePrefix): string => `/api/lm/${encodeURIComponent(prefix)}`

function assertOk<T extends { success?: boolean; error?: string; message?: string }>(
  data: T,
  fallback: string,
): T {
  if (!data || data.success === false) {
    throw new Error(data?.error || data?.message || fallback)
  }
  return data
}

export function buildModelListQuery(query: ModelListQuery): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {
    page: query.page ?? 1,
    page_size: Math.min(100, Math.max(1, query.pageSize ?? 40)),
    sort_by: query.sortBy || 'name:asc',
    recursive: query.recursive ? 'true' : 'false',
    fuzzy_search: query.fuzzySearch ? 'true' : 'false',
  }
  if (query.folder) out.folder = query.folder
  if (query.search && query.search.trim()) out.search = query.search.trim()
  if (query.searchTags) out.search_tags = true
  if (query.baseModels && query.baseModels.length) out.base_model = [...query.baseModels]
  if (query.modelTypes && query.modelTypes.length) out.model_type = [...query.modelTypes]
  if (query.tagInclude && query.tagInclude.length) out.tag_include = [...query.tagInclude]
  if (query.tagExclude && query.tagExclude.length) out.tag_exclude = [...query.tagExclude]
  if (query.tagLogic) out.tag_logic = query.tagLogic
  if (query.favoritesOnly) out.favorites_only = true
  if (query.updateAvailableOnly) out.update_available_only = true
  return out
}

export async function fetchModelList(
  prefix: ModelModulePrefix,
  query: ModelListQuery = {},
  excluded = false,
  client: HttpClient = http,
): Promise<ModelListResult> {
  const path = excluded ? `${BASE(prefix)}/excluded` : `${BASE(prefix)}/list`
  const data = await client.get<Partial<ModelListResult>>(path, { query: buildModelListQuery(query) })
  const items = Array.isArray(data?.items) ? data.items : []
  return {
    items,
    total: Number(data?.total ?? items.length) || 0,
    page: Number(data?.page ?? query.page ?? 1) || 1,
    page_size: Number(data?.page_size ?? query.pageSize ?? 40) || 40,
    total_pages: Number(data?.total_pages ?? 0) || 0,
  }
}

export async function fetchModelRoots(
  prefix: ModelModulePrefix,
  client: HttpClient = http,
): Promise<string[]> {
  const data = await client.get<{ success?: boolean; roots?: string[] }>(`${BASE(prefix)}/roots`)
  return Array.isArray(data?.roots) ? data.roots.filter(Boolean) : []
}

export async function fetchModelFolders(
  prefix: ModelModulePrefix,
  client: HttpClient = http,
): Promise<string[]> {
  const data = await client.get<{ folders?: string[] }>(`${BASE(prefix)}/folders`, {
    query: { include_empty: 1 },
  })
  return Array.isArray(data?.folders) ? data.folders.filter(Boolean) : []
}

export async function fetchUnifiedFolderTree(
  prefix: ModelModulePrefix,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  const data = await client.get<{ success?: boolean; tree?: Record<string, unknown> }>(
    `${BASE(prefix)}/unified-folder-tree`,
    { query: { include_empty: 1 } },
  )
  return data && data.tree && typeof data.tree === 'object' ? data.tree : {}
}

export async function fetchBaseModels(
  prefix: ModelModulePrefix,
  client: HttpClient = http,
): Promise<BaseModelFacet[]> {
  const data = await client.get<{ base_models?: BaseModelFacet[] }>(`${BASE(prefix)}/base-models`, {
    query: { limit: 0 },
  })
  return Array.isArray(data?.base_models) ? data.base_models : []
}

export async function fetchModelTypes(
  prefix: ModelModulePrefix,
  client: HttpClient = http,
): Promise<ModelTypeFacet[]> {
  const data = await client.get<{ model_types?: ModelTypeFacet[] }>(`${BASE(prefix)}/model-types`, {
    query: { limit: 100 },
  })
  return Array.isArray(data?.model_types) ? data.model_types : []
}

export async function fetchTopTags(
  prefix: ModelModulePrefix,
  limit = 30,
  client: HttpClient = http,
): Promise<TagFacet[]> {
  const data = await client.get<{ tags?: TagFacet[] }>(`${BASE(prefix)}/top-tags`, {
    query: { limit },
  })
  return Array.isArray(data?.tags) ? data.tags : []
}

export async function scanModelLibrary(
  prefix: ModelModulePrefix,
  fullRebuild = false,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  return client.get<Record<string, unknown>>(`${BASE(prefix)}/scan`, {
    query: { full_rebuild: fullRebuild ? 'true' : 'false' },
  })
}

export async function cancelModelScan(
  prefix: ModelModulePrefix,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  return client.post<Record<string, unknown>>(`${BASE(prefix)}/cancel-task`, { body: {} })
}

export async function fetchModelMetadata(
  prefix: ModelModulePrefix,
  filePath: string,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  const data = await client.get<{ success?: boolean; error?: string; metadata?: Record<string, unknown> }>(
    `${BASE(prefix)}/metadata`,
    { query: { file_path: filePath } },
  )
  if (data && data.success === false) throw new Error(data.error || 'Could not load model metadata')
  return data?.metadata && typeof data.metadata === 'object' ? data.metadata : {}
}

export async function fetchModelDescription(
  prefix: ModelModulePrefix,
  filePath: string,
  client: HttpClient = http,
): Promise<string> {
  const data = await client.get<{ success?: boolean; description?: string }>(
    `${BASE(prefix)}/model-description`,
    { query: { file_path: filePath } },
  )
  return typeof data?.description === 'string' ? data.description : ''
}

export async function fetchCivitaiVersionsForModel(
  prefix: ModelModulePrefix,
  modelId: number | string,
  client: HttpClient = http,
): Promise<CivitaiVersion[]> {
  const data = await client.get<CivitaiVersion[] | { success?: boolean; error?: string; versions?: CivitaiVersion[] }>(
    `${BASE(prefix)}/civitai/versions/${encodeURIComponent(String(modelId))}`,
  )
  if (Array.isArray(data)) return data
  if (data && Array.isArray(data.versions)) return data.versions
  throw new Error((data && data.error) || 'Could not load CivitAI versions')
}

export async function fetchCivitaiModelByVersionId(
  prefix: ModelModulePrefix,
  versionId: number | string,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  return client.get<Record<string, unknown>>(
    `${BASE(prefix)}/civitai/model/version/${encodeURIComponent(String(versionId))}`,
  )
}

export async function fetchCivitaiForFile(
  prefix: ModelModulePrefix,
  filePath: string,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  const data = await client.post<{ success?: boolean; error?: string } & Record<string, unknown>>(
    `${BASE(prefix)}/fetch-civitai`,
    { body: { file_path: filePath } },
  )
  return assertOk(data, 'Could not fetch metadata from CivitAI')
}

export async function setModelPreviewFromUrl(
  prefix: ModelModulePrefix,
  modelPath: string,
  imageUrl: string,
  nsfwLevel?: number,
  client: HttpClient = http,
): Promise<{ success?: boolean; preview_url?: string; error?: string }> {
  const body: Record<string, unknown> = { model_path: modelPath, image_url: imageUrl }
  if (nsfwLevel !== undefined) body.nsfw_level = nsfwLevel
  const data = await client.post<{ success?: boolean; preview_url?: string; error?: string }>(
    `${BASE(prefix)}/set-preview-from-url`,
    { body },
  )
  return assertOk(data, 'Could not set preview image')
}

export async function replaceModelPreview(
  prefix: ModelModulePrefix,
  modelPath: string,
  file: Blob,
  nsfwLevel?: number,
  client: HttpClient = http,
): Promise<{ success?: boolean; preview_url?: string; error?: string }> {
  const form = new FormData()
  const name = file instanceof File && file.name ? file.name : 'preview.jpg'
  form.append('preview_file', file, name)
  form.append('model_path', modelPath)
  if (nsfwLevel !== undefined) form.append('nsfw_level', String(nsfwLevel))
  const data = await client.postForm<{ success?: boolean; preview_url?: string; error?: string }>(
    `${BASE(prefix)}/replace-preview`,
    form,
  )
  return assertOk(data, 'Could not replace preview image')
}

export async function renameModelFile(
  prefix: ModelModulePrefix,
  filePath: string,
  newFileName: string,
  client: HttpClient = http,
): Promise<{ new_file_path?: string; success?: boolean; error?: string }> {
  const data = await client.post<{ new_file_path?: string; success?: boolean; error?: string; message?: string }>(
    `${BASE(prefix)}/rename`,
    { body: { file_path: filePath, new_file_name: newFileName } },
  )
  assertOk(data, 'Could not rename model')
  return data
}

export async function moveModelToPath(
  prefix: ModelModulePrefix,
  filePath: string,
  targetPath: string,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  const data = await client.post<Record<string, unknown>>(`${BASE(prefix)}/move_model`, {
    body: { file_path: filePath, target_path: targetPath, use_default_paths: false },
  })
  return assertOk(data, 'Could not move model')
}

export async function moveModelsToPathBulk(
  prefix: ModelModulePrefix,
  filePaths: string[],
  targetPath: string,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  const data = await client.post<Record<string, unknown>>(`${BASE(prefix)}/move_models_bulk`, {
    body: { file_paths: filePaths, target_path: targetPath, use_default_paths: false },
  })
  return assertOk(data, 'Could not move selected models')
}

export async function setModelExcludedState(
  prefix: ModelModulePrefix,
  filePath: string,
  excluded: boolean,
  client: HttpClient = http,
): Promise<Record<string, unknown>> {
  const data = await client.post<Record<string, unknown>>(
    `${BASE(prefix)}/${excluded ? 'exclude' : 'unexclude'}`,
    { body: { file_path: filePath } },
  )
  return assertOk(data, excluded ? 'Could not exclude model' : 'Could not restore model')
}

export async function deleteModelByPathForModule(
  prefix: ModelModulePrefix,
  filePath: string,
  client: HttpClient = http,
): Promise<ModelDeleteResult> {
  const data = await client.post<ModelDeleteResult>(`${BASE(prefix)}/delete`, {
    body: { file_path: filePath },
  })
  return assertOk(data, 'Could not delete model')
}

export async function bulkDeleteModelsForModule(
  prefix: ModelModulePrefix,
  filePaths: string[],
  client: HttpClient = http,
): Promise<ModelDeleteResult> {
  const data = await client.post<ModelDeleteResult>(`${BASE(prefix)}/bulk-delete`, {
    body: { file_paths: filePaths },
  })
  return assertOk(data, 'Could not delete selected models')
}

export async function downloadModelVersion(
  payload: ModelDownloadPayload,
  client: HttpClient = http,
): Promise<ModelDownloadResult> {
  const body: Record<string, unknown> = {
    model_root: payload.model_root,
    relative_path: payload.relative_path ?? '',
    use_default_paths: false,
    use_save_dir_as_root: false,
  }
  if (payload.model_id !== undefined && payload.model_id !== '') body.model_id = payload.model_id
  if (payload.model_version_id !== undefined && payload.model_version_id !== '') {
    body.model_version_id = payload.model_version_id
  }
  const data = await client.post<ModelDownloadResult>('/api/lm/download-model', { body })
  return assertOk(data, 'Could not start download')
}
