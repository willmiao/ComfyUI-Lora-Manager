import type { HttpClient } from './http'
import { http as defaultHttp } from './http'
import type { CivitaiVersion } from './types'

export const WORKFLOW_API_BASE = '/api/lm/workflows'

export type WorkflowFormat = 'ui' | 'api' | string
export type WorkflowSortBy =
  | 'name:asc'
  | 'name:desc'
  | 'date:asc'
  | 'date:desc'
  | 'published:desc'
  | 'size:desc'

export interface WorkflowItem {
  model_name: string
  file_name: string
  preview_url?: string | null
  preview_nsfw_level?: number | null
  base_model?: string | null
  folder?: string
  sha256?: string
  file_path: string
  file_size?: number
  modified?: number
  tags?: string[]
  notes?: string
  favorite?: boolean
  workflow_format?: WorkflowFormat
  node_count?: number
  node_classes?: string[]
  model_refs?: string[]
  civitai_refs?: Array<Record<string, unknown> | string>
  civitai?: Record<string, unknown> | null
  update_available?: boolean
  [key: string]: unknown
}

export interface WorkflowListParams {
  page?: number
  pageSize?: number
  sortBy?: WorkflowSortBy | string
  search?: string
  folder?: string
  tagInclude?: string[]
  tagExclude?: string[]
  baseModel?: string[]
  favoritesOnly?: boolean
  recursive?: boolean
  excluded?: boolean
}

export interface WorkflowListResponse {
  items: WorkflowItem[]
  total: number
  page: number
  page_size: number
  total_pages: number
}

export type WorkflowMetadata = Record<string, unknown>
export type WorkflowDocument = Record<string, unknown>

export interface WorkflowDownloadFileParams {
  id?: number | string
  type?: string
  format?: string
  size?: number
  fp?: string
  isPrimary?: boolean
}

export interface WorkflowDownloadPayload {
  model_id?: number | string
  model_version_id: number | string
  model_root: string
  relative_path: string
  use_default_paths: false
  use_save_dir_as_root: false
  download_id: string
  file_params?: WorkflowDownloadFileParams
}

export interface WorkflowDownloadResult {
  success?: boolean
  download_id?: string
  error?: string
  cancelled?: boolean
  [key: string]: unknown
}

export interface WorkflowDownloadProgress {
  success?: boolean
  progress?: number
  status?: string
  message?: string
  bytes_downloaded?: number | null
  total_bytes?: number | null
  bytes_per_second?: number
  [key: string]: unknown
}

function assertOk<T extends { success?: boolean; error?: string }>(
  data: T | null | undefined,
  fallback: string,
): T {
  if (!data || data.success === false) {
    throw new Error((data && data.error) || fallback)
  }
  return data
}

export function buildWorkflowListQuery(params: WorkflowListParams = {}): URLSearchParams {
  const query = new URLSearchParams()
  query.set('page', String(params.page ?? 1))
  query.set('page_size', String(params.pageSize ?? 36))
  query.set('sort_by', params.sortBy || 'name:asc')
  query.set('recursive', params.recursive === false ? 'false' : 'true')
  if (params.search && params.search.trim()) query.set('search', params.search.trim())
  if (params.folder) query.set('folder', params.folder)
  for (const tag of params.tagInclude || []) {
    if (tag) query.append('tag_include', tag)
  }
  for (const tag of params.tagExclude || []) {
    if (tag) query.append('tag_exclude', tag)
  }
  for (const model of params.baseModel || []) {
    if (model) query.append('base_model', model)
  }
  if (params.favoritesOnly) query.set('favorites_only', 'true')
  return query
}

export async function fetchWorkflows(
  params: WorkflowListParams = {},
  client: HttpClient = defaultHttp,
): Promise<WorkflowListResponse> {
  const path = params.excluded ? `${WORKFLOW_API_BASE}/excluded` : `${WORKFLOW_API_BASE}/list`
  const data = await client.get<WorkflowListResponse>(path, {
    query: buildWorkflowListQuery(params),
  })
  const items = Array.isArray(data?.items) ? data.items : []
  const total = Number(data?.total ?? items.length) || 0
  const page = Number(data?.page ?? params.page ?? 1) || 1
  const pageSize = Number(data?.page_size ?? params.pageSize ?? 36) || 36
  const totalPages =
    Number(data?.total_pages) || Math.max(1, Math.ceil(total / pageSize))
  return { items, total, page, page_size: pageSize, total_pages: totalPages }
}

export async function fetchExcludedWorkflows(
  params: Omit<WorkflowListParams, 'excluded'> = {},
  client: HttpClient = defaultHttp,
): Promise<WorkflowListResponse> {
  return fetchWorkflows({ ...params, excluded: true }, client)
}

export async function fetchWorkflowRoots(
  client: HttpClient = defaultHttp,
): Promise<string[]> {
  const data = await client.get<{ roots?: string[] }>(`${WORKFLOW_API_BASE}/roots`)
  return Array.isArray(data?.roots) ? data.roots : []
}

export async function fetchWorkflowFolders(
  client: HttpClient = defaultHttp,
): Promise<string[]> {
  const data = await client.get<{ folders?: string[] }>(`${WORKFLOW_API_BASE}/folders`, {
    query: { include_empty: true },
  })
  return Array.isArray(data?.folders) ? data.folders.filter((f): f is string => typeof f === 'string') : []
}

export async function fetchWorkflowBaseModels(
  limit = 50,
  client: HttpClient = defaultHttp,
): Promise<string[]> {
  const data = await client.get<{ base_models?: string[] }>(`${WORKFLOW_API_BASE}/base-models`, {
    query: { limit },
  })
  return Array.isArray(data?.base_models) ? data.base_models : []
}

export async function fetchWorkflowTopTags(
  limit = 30,
  client: HttpClient = defaultHttp,
): Promise<string[]> {
  const data = await client.get<{ tags?: string[] }>(`${WORKFLOW_API_BASE}/top-tags`, {
    query: { limit },
  })
  return Array.isArray(data?.tags) ? data.tags : []
}

export async function scanWorkflows(
  fullRebuild = false,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  return client.get<Record<string, unknown>>(`${WORKFLOW_API_BASE}/scan`, {
    query: { full_rebuild: fullRebuild ? 'true' : 'false' },
  })
}

export async function fetchWorkflowMetadata(
  filePath: string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
): Promise<WorkflowMetadata> {
  const data = await client.get<{ success?: boolean; metadata?: WorkflowMetadata; error?: string }>(
    `${WORKFLOW_API_BASE}/metadata`,
    { query: new URLSearchParams({ file_path: filePath }), signal },
  )
  assertOk(data, 'Failed to load workflow metadata')
  return (data.metadata || {}) as WorkflowMetadata
}

export type WorkflowMetadataPatch = Partial<{
  model_name: string
  tags: string[]
  notes: string
  favorite: boolean
  base_model: string
  modelDescription: string
  preview_nsfw_level: number
}> & Record<string, unknown>

export async function saveWorkflowMetadata(
  filePath: string,
  patch: WorkflowMetadataPatch,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const data = await client.post<{ success?: boolean; error?: string; [key: string]: unknown }>(
    `${WORKFLOW_API_BASE}/save-metadata`,
    { body: { file_path: filePath, ...patch } },
  )
  return assertOk(data, 'Failed to save workflow metadata')
}

export async function fetchWorkflowContent(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<WorkflowDocument> {
  const data = await client.get<{ success?: boolean; workflow?: WorkflowDocument; error?: string }>(
    `${WORKFLOW_API_BASE}/content`,
    { query: new URLSearchParams({ file_path: filePath }) },
  )
  assertOk(data, 'Failed to load workflow JSON')
  return (data.workflow || {}) as WorkflowDocument
}

export async function saveWorkflowContent(
  filePath: string,
  workflow: WorkflowDocument,
  baseSha256?: string,
  client: HttpClient = defaultHttp,
): Promise<{ success: boolean; sha256?: string }> {
  const body: Record<string, unknown> = { file_path: filePath, workflow }
  if (baseSha256) body.base_sha256 = baseSha256
  const data = await client.put<{ success?: boolean; sha256?: string; error?: string }>(
    `${WORKFLOW_API_BASE}/content`,
    { body },
  )
  return assertOk(data, 'Failed to save workflow JSON') as { success: boolean; sha256?: string }
}

export async function sendWorkflowToComfy(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<{ success: boolean; sent?: boolean }> {
  const data = await client.post<{ success?: boolean; sent?: boolean; error?: string }>(
    `${WORKFLOW_API_BASE}/send-to-comfy`,
    { body: { file_path: filePath } },
  )
  return assertOk(data, 'Failed to send workflow to ComfyUI') as { success: boolean; sent?: boolean }
}

export async function createWorkflow(
  name: string,
  workflow: WorkflowDocument,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const data = await client.post<{ success?: boolean; error?: string; [key: string]: unknown }>(
    `${WORKFLOW_API_BASE}/create`,
    { body: { name, workflow } },
  )
  return assertOk(data, 'Failed to create workflow')
}

export function buildReplacePreviewFormData(
  filePath: string,
  file: File,
  nsfwLevel?: number | null,
): FormData {
  const formData = new FormData()
  formData.append('preview_file', file)
  formData.append('model_path', filePath)
  if (nsfwLevel !== undefined && nsfwLevel !== null) {
    formData.append('nsfw_level', String(nsfwLevel))
  }
  return formData
}

export async function replaceWorkflowPreview(
  filePath: string,
  file: File,
  nsfwLevel?: number | null,
  client: HttpClient = defaultHttp,
): Promise<{ success?: boolean; preview_url?: string }> {
  const formData = buildReplacePreviewFormData(filePath, file, nsfwLevel)
  const data = await client.postForm<{ success?: boolean; preview_url?: string; error?: string }>(
    `${WORKFLOW_API_BASE}/replace-preview`,
    formData,
  )
  return assertOk(data, 'Failed to replace preview')
}

export function cleanWorkflowStem(raw: string): string {
  let value = (raw || '').trim()
  while (/\.json$/i.test(value)) {
    value = value.slice(0, -5).trim()
  }
  return value
}

export async function renameWorkflow(
  filePath: string,
  newFileName: string,
  client: HttpClient = defaultHttp,
): Promise<{ success?: boolean; new_file_path?: string; error?: string; [key: string]: unknown }> {
  const stem = cleanWorkflowStem(newFileName)
  const data = await client.post<{ success?: boolean; new_file_path?: string; error?: string; [key: string]: unknown }>(
    `${WORKFLOW_API_BASE}/rename`,
    { body: { file_path: filePath, new_file_name: stem } },
  )
  return assertOk(data, 'Failed to rename workflow')
}

export async function moveWorkflow(
  filePath: string,
  targetPath: string,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const data = await client.post<{ success?: boolean; error?: string; [key: string]: unknown }>(
    `${WORKFLOW_API_BASE}/move_model`,
    { body: { file_path: filePath, target_path: targetPath } },
  )
  return assertOk(data, 'Failed to move workflow')
}

export async function excludeWorkflow(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const data = await client.post<{ success?: boolean; error?: string; [key: string]: unknown }>(
    `${WORKFLOW_API_BASE}/exclude`,
    { body: { file_path: filePath } },
  )
  return assertOk(data, 'Failed to exclude workflow')
}

export async function unexcludeWorkflow(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const data = await client.post<{ success?: boolean; error?: string; [key: string]: unknown }>(
    `${WORKFLOW_API_BASE}/unexclude`,
    { body: { file_path: filePath } },
  )
  return assertOk(data, 'Failed to unexclude workflow')
}

export async function deleteWorkflow(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const data = await client.post<{ success?: boolean; error?: string; [key: string]: unknown }>(
    `${WORKFLOW_API_BASE}/delete`,
    { body: { file_path: filePath } },
  )
  return assertOk(data, 'Failed to delete workflow')
}

export async function bulkDeleteWorkflows(
  filePaths: string[],
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const data = await client.post<{ success?: boolean; error?: string; [key: string]: unknown }>(
    `${WORKFLOW_API_BASE}/bulk-delete`,
    { body: { file_paths: filePaths } },
  )
  return assertOk(data, 'Failed to delete workflows')
}

/**
 * Verified route: COMMON_ROUTE_DEFINITIONS registers
 * `GET /api/lm/{prefix}/civitai/versions/{model_id}` for prefix `workflows`, and
 * WorkflowRoutes validates CivitAI types Workflows / ComfyWorkflows. Returns a bare array.
 */
export async function fetchCivitaiWorkflowVersions(
  modelId: number | string,
  client: HttpClient = defaultHttp,
): Promise<CivitaiVersion[]> {
  const data = await client.get<CivitaiVersion[] | { error?: string }>(
    `${WORKFLOW_API_BASE}/civitai/versions/${encodeURIComponent(String(modelId))}`,
  )
  if (!Array.isArray(data)) {
    throw new Error((data && typeof data === 'object' && data.error) || 'Failed to load CivitAI versions')
  }
  return data
}

/**
 * Verified route: `GET /api/lm/workflows/civitai/model/version/{modelVersionId}`
 * returns the CivitAI model-version payload directly.
 */
export async function fetchCivitaiWorkflowVersionById(
  versionId: number | string,
  client: HttpClient = defaultHttp,
): Promise<CivitaiVersion> {
  const data = await client.get<CivitaiVersion & { success?: boolean; error?: string }>(
    `${WORKFLOW_API_BASE}/civitai/model/version/${encodeURIComponent(String(versionId))}`,
  )
  if (!data || data.success === false || !data.id) {
    throw new Error(data?.error || 'Failed to load CivitAI version')
  }
  return data
}

/**
 * Verified route: `POST /api/lm/download-model`. The handler awaits the download
 * task before responding, so `success: true` means the transfer completed.
 */
export async function downloadWorkflowFromCivitai(
  payload: WorkflowDownloadPayload,
  client: HttpClient = defaultHttp,
): Promise<WorkflowDownloadResult> {
  const data = await client.post<WorkflowDownloadResult>('/api/lm/download-model', { body: payload })
  return assertOk(data, 'Workflow download failed')
}

/** Verified route: `GET /api/lm/download-progress/{download_id}`. */
export async function fetchWorkflowDownloadProgress(
  downloadId: string,
  client: HttpClient = defaultHttp,
): Promise<WorkflowDownloadProgress | null> {
  try {
    return await client.get<WorkflowDownloadProgress>(
      `/api/lm/download-progress/${encodeURIComponent(downloadId)}`,
    )
  } catch {
    return null
  }
}
