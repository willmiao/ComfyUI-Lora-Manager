import { ApiError, http } from '@/api/http'
import type { HttpClient } from '@/api/http'
import { saveAppSettings } from '@/api/lora'
import type { QueryInput } from '@/runtime/adapter'

export interface WildcardEntrySummary {
  key: string
  source_path?: string
  values_count?: number
  reference_problem?: string | null
  effective_key?: string
}

export interface WildcardResource {
  model_name?: string
  file_name?: string
  preview_url?: string
  preview_nsfw_level?: number
  base_model?: string
  folder?: string
  file_path: string
  file_size?: number
  modified?: string | number
  tags?: string[]
  notes?: string
  favorite?: boolean
  entry_count?: number
  value_count?: number
  wildcard_format?: string
  active?: boolean
  activation_namespace?: string
  activation_aliases?: Record<string, string>
  entries?: WildcardEntrySummary[]
  files?: string[]
  exclude?: boolean
  [key: string]: unknown
}

export interface WildcardListParams {
  page?: number
  page_size?: number
  sort_by?: string
  search?: string
  folder?: string
  folder_include?: string[]
  search_wildcard_keys?: boolean
}

export interface WildcardListResponse {
  items: WildcardResource[]
  total: number
  page: number
  page_size: number
  total_pages: number
  success?: boolean
  error?: string
}

export interface WildcardConflictOwner {
  resource_id?: string
  source?: string
  [key: string]: unknown
}

export interface WildcardConflict {
  key: string
  owners?: WildcardConflictOwner[]
}

export interface WildcardUnreferenceableKey {
  key: string
  reason?: string
}

export interface WildcardActivateResponse {
  success?: boolean
  resource?: WildcardResource
  keys?: string[]
  unreferenceable_keys?: WildcardUnreferenceableKey[]
  conflicts?: WildcardConflict[]
  error?: string
}

export interface WildcardDeactivateResponse {
  success?: boolean
  resource?: WildcardResource
  error?: string
}

export interface WildcardBulkResultItem {
  file_path: string
  success: boolean
  active?: boolean
  error?: string
  conflicts?: WildcardConflict[]
}

export interface WildcardBulkResponse {
  success?: boolean
  action?: string
  total: number
  success_count: number
  failure_count: number
  results: WildcardBulkResultItem[]
  error?: string
}

export interface WildcardEntryValuesResponse {
  success?: boolean
  key: string
  source_key?: string
  source_path?: string
  values: string[]
  total: number
  offset: number
  error?: string
}

export interface WildcardContentResponse {
  success?: boolean
  source_path?: string
  content: string
  size?: number
  error?: string
}

export interface WildcardManualEntry {
  key: string
  values_count?: number
  source_path?: string
  sample_values?: string[]
  reference_problem?: string | null
}

export interface WildcardActiveResponse {
  success?: boolean
  resources?: WildcardResource[]
  manual?: {
    entries?: WildcardManualEntry[]
  }
  runtime_conflicts?: Array<Record<string, unknown>>
  error?: string
}

export interface WildcardImportResponse {
  success?: boolean
  resources?: WildcardResource[]
  error?: string
}

export interface WildcardFoldersResponse {
  folders: string[]
  success?: boolean
  error?: string
}

export interface WildcardRootsResponse {
  success?: boolean
  roots?: string[]
}

export interface WildcardScanResponse {
  status?: string
  message?: string
  success?: boolean
  error?: string
  [key: string]: unknown
}

function assertSuccess<T extends { success?: boolean; error?: string }>(data: T): T {
  if (data && data.success === false) {
    throw new Error(data.error || 'Wildcard request failed')
  }
  return data
}

export async function fetchWildcards(
  params: WildcardListParams = {},
  client: HttpClient = http,
): Promise<WildcardListResponse> {
  const query: QueryInput = {
    page: params.page ?? 1,
    page_size: Math.min(100, Math.max(1, params.page_size ?? 36)),
    sort_by: params.sort_by || 'name',
  }
  if (params.search) query.search = params.search
  if (params.folder) query.folder = params.folder
  if (params.folder_include && params.folder_include.length) {
    query.folder_include = params.folder_include
  }
  if (params.search_wildcard_keys !== undefined) {
    query.search_wildcard_keys = params.search_wildcard_keys
  }
  const data = await client.get<WildcardListResponse>('/api/lm/wildcards/list', { query })
  return assertSuccess(data)
}

export async function activateWildcard(
  filePath: string,
  namespace = '',
  aliases: Record<string, string> = {},
  client: HttpClient = http,
): Promise<WildcardActivateResponse> {
  const data = await client.post<WildcardActivateResponse>('/api/lm/wildcards/activate', {
    body: { file_path: filePath, namespace, aliases },
  })
  return assertSuccess(data)
}

export async function deactivateWildcard(
  filePath: string,
  client: HttpClient = http,
): Promise<WildcardDeactivateResponse> {
  const data = await client.post<WildcardDeactivateResponse>('/api/lm/wildcards/deactivate', {
    body: { file_path: filePath },
  })
  return assertSuccess(data)
}

export async function bulkActivateWildcards(
  filePaths: string[],
  client: HttpClient = http,
): Promise<WildcardBulkResponse> {
  const data = await client.post<WildcardBulkResponse>('/api/lm/wildcards/bulk-activate', {
    body: { file_paths: filePaths },
  })
  return assertSuccess(data)
}

export async function bulkDeactivateWildcards(
  filePaths: string[],
  client: HttpClient = http,
): Promise<WildcardBulkResponse> {
  const data = await client.post<WildcardBulkResponse>('/api/lm/wildcards/bulk-deactivate', {
    body: { file_paths: filePaths },
  })
  return assertSuccess(data)
}

export async function fetchWildcardEntries(
  filePath: string,
  key: string,
  offset = 0,
  limit = 100,
  client: HttpClient = http,
): Promise<WildcardEntryValuesResponse> {
  const data = await client.get<WildcardEntryValuesResponse>('/api/lm/wildcards/entries', {
    query: {
      file_path: filePath,
      key,
      offset: Math.max(0, offset),
      limit: Math.min(500, Math.max(1, limit)),
    },
  })
  return assertSuccess(data)
}

export async function fetchWildcardContent(
  filePath: string,
  sourcePath: string,
  client: HttpClient = http,
): Promise<WildcardContentResponse> {
  const data = await client.get<WildcardContentResponse>('/api/lm/wildcards/content', {
    query: { file_path: filePath, source_path: sourcePath },
  })
  return assertSuccess(data)
}

export async function fetchActiveWildcards(
  search?: string,
  client: HttpClient = http,
): Promise<WildcardActiveResponse> {
  const data = await client.get<WildcardActiveResponse>('/api/lm/wildcards/active', {
    query: search ? { search } : undefined,
  })
  return assertSuccess(data)
}

export async function importWildcardFiles(
  files: File[] | FileList,
  client: HttpClient = http,
): Promise<WildcardImportResponse> {
  const form = new FormData()
  for (const file of Array.from(files)) {
    form.append('file', file)
  }
  const data = await client.postForm<WildcardImportResponse>('/api/lm/wildcards/import', form)
  return assertSuccess(data)
}

export async function fetchWildcardFolders(
  includeEmpty = false,
  client: HttpClient = http,
): Promise<WildcardFoldersResponse> {
  const data = await client.get<WildcardFoldersResponse>('/api/lm/wildcards/folders', {
    query: includeEmpty ? { include_empty: true } : undefined,
  })
  return assertSuccess(data)
}

export async function fetchWildcardRoots(
  client: HttpClient = http,
): Promise<WildcardRootsResponse> {
  const data = await client.get<WildcardRootsResponse>('/api/lm/wildcards/roots')
  return assertSuccess(data)
}

export async function scanWildcards(
  client: HttpClient = http,
): Promise<WildcardScanResponse> {
  // The shared model route registrar binds /api/lm/{prefix}/scan for GET. Try POST
  // first for forward compatibility and fall back to GET when POST is not bound.
  try {
    const data = await client.post<WildcardScanResponse>('/api/lm/wildcards/scan', { body: {} })
    return assertSuccess(data)
  } catch (error) {
    if (error instanceof ApiError && error.status === 405) {
      const data = await client.get<WildcardScanResponse>('/api/lm/wildcards/scan')
      return assertSuccess(data)
    }
    throw error
  }
}

export async function openWildcardLocation(
  client: HttpClient = http,
): Promise<{ success?: boolean; error?: string; [key: string]: unknown }> {
  const data = await client.post<{ success?: boolean; error?: string }>(
    '/api/lm/wildcards/open-location',
    { body: {} },
  )
  return assertSuccess(data)
}

export async function deleteWildcard(
  filePath: string,
  client: HttpClient = http,
): Promise<{ success?: boolean; error?: string; [key: string]: unknown }> {
  const data = await client.post<{ success?: boolean; error?: string }>(
    '/api/lm/wildcards/delete',
    { body: { file_path: filePath } },
  )
  return assertSuccess(data)
}

export async function excludeWildcard(
  filePath: string,
  client: HttpClient = http,
): Promise<{ success?: boolean; error?: string; [key: string]: unknown }> {
  const data = await client.post<{ success?: boolean; error?: string }>(
    '/api/lm/wildcards/exclude',
    { body: { file_path: filePath } },
  )
  return assertSuccess(data)
}

export async function updateWildcardSettings(
  patch: Record<string, unknown>,
): Promise<{ success?: boolean; error?: string; [key: string]: unknown }> {
  return saveAppSettings(patch)
}
