import type {
  CivitaiVersion,
  CollectionOverviewResponse,
  ExampleImageFile,
  ExampleImageFilesResponse,
  ExampleMediaMutationResponse,
  ExamplePreviewUpdateResponse,
  FirstRunInfoResponse,
  FirstScanStartResult,
  FolderIndexResponse,
  FolderNode,
  ImportExampleImagesResponse,
  InitStatusResponse,
  LoraDetailMetadata,
  LoraDetailsResponse,
  LoraListParams,
  LoraMetadataResponse,
  LoraModel,
  MetadataFetchCandidatesResponse,
  ModelListResponse,
  ModelListPathsResponse,
  PreviewSource,
  ResumeInitialScanResult,
  SaveMetadataResponse,
  ScanResponse,
  SettingsResponse,
  SortValue,
  VersionInfoResponse,
} from './types'
import { ApiError, type HttpClient } from './http'
import { http as defaultHttp } from './http'
import { runtime } from '../runtime/adapter'
import { buildMetadataFailureCsvText, normalizeFetchSummary } from '../features/library/metadataFetchReport'

/** Build a model-scoped API URL for any resource prefix (loras, checkpoints, other, ...). */
export function modelApiUrl(prefix: string, suffix: string): string {
  const cleanPrefix = encodeURIComponent((prefix || 'loras').trim().replace(/^\/+|\/+$/g, ''))
  return `/api/lm/${cleanPrefix}/${suffix.replace(/^\/+/, '')}`
}

export const LORA_ENDPOINTS = {
  list: '/api/lm/loras/list',
  excluded: '/api/lm/loras/excluded',
  folderIndex: '/api/lm/loras/folder-index',
  scan: '/api/lm/loras/scan',
  saveMetadata: '/api/lm/loras/save-metadata',
  details: '/api/lm/loras/details',
  metadata: '/api/lm/loras/metadata',
  civitaiVersions: '/api/lm/loras/civitai/versions',
  setPreviewFromUrl: '/api/lm/loras/set-preview-from-url',
  replacePreview: '/api/lm/loras/replace-preview',
  exampleImageFiles: '/api/lm/example-image-files',
  importExampleImages: '/api/lm/import-example-images',
  deleteExampleImage: '/api/lm/delete-example-image',
  exampleNsfwLevel: '/api/lm/example-images/set-nsfw-level',
  fetchCivitai: '/api/lm/loras/fetch-civitai',
  activeFilters: '/api/lm/loras/active-filters',
  openExampleImagesFolder: '/api/lm/open-example-images-folder',
} as const

export const GENERAL_ENDPOINTS = {
  settings: '/api/lm/settings',
  statsOverview: '/api/lm/stats/collection-overview',
  versionInfo: '/api/lm/version-info',
  initStatus: '/api/lm/init-status',
  firstRunInfo: '/api/lm/first-run-info',
  firstScanStart: '/api/lm/first-scan/start',
  initialScanResume: '/api/lm/initial-scan/resume',
  metadataFetchCandidates: '/api/lm/metadata-fetch-candidates',
} as const

const SEARCH_FLAGS = {
  search_filename: true,
  search_modelname: true,
  search_tags: true,
  search_creator: false,
  search_trigger_words: false,
} as const

/** Translate UI list state into the legacy `/list` query contract. */
export function buildLoraListQuery(params: LoraListParams): URLSearchParams {
  const query = new URLSearchParams()
  query.set('page', String(params.page ?? 1))
  query.set('page_size', String(Math.min(Math.max(params.page_size ?? 60, 1), 100)))
  query.set('sort_by', (params.sort_by as string) || 'date:desc')
  const recursive = params.recursive !== false
  query.set('recursive', recursive ? 'true' : 'false')

  // An empty `folder` is meaningful when recursive is off (root-level models
  // only); omitting it would return the whole library instead.
  if (params.folder || !recursive) query.set('folder', params.folder || '')
  if (params.favorites_only) query.set('favorites_only', 'true')
  if (params.update_available_only) query.set('update_available_only', 'true')
  if (params.group_by_model) query.set('group_by_model', 'true')

  const search = (params.search || '').trim()
  if (search) {
    query.set('search', search)
    if (params.fuzzy !== false) query.set('fuzzy', 'true')
    query.set('search_filename', String(params.search_filename ?? SEARCH_FLAGS.search_filename))
    query.set('search_modelname', String(params.search_modelname ?? SEARCH_FLAGS.search_modelname))
    query.set('search_tags', String(params.search_tags ?? SEARCH_FLAGS.search_tags))
    query.set('search_creator', String(params.search_creator ?? SEARCH_FLAGS.search_creator))
    query.set('search_trigger_words', String(params.search_trigger_words ?? SEARCH_FLAGS.search_trigger_words))
  }

  const appendAll = (key: string, values?: string[]) => {
    if (!Array.isArray(values)) return
    for (const value of values) {
      if (typeof value === 'string' && value.trim()) query.append(key, value.trim())
    }
  }
  appendAll('base_model', params.base_model)
  appendAll('model_type', params.model_type)
  appendAll('tag_include', params.tag_include)
  appendAll('tag_exclude', params.tag_exclude)
  if (params.tag_logic) query.set('tag_logic', params.tag_logic)
  appendAll('auto_tag_include', params.auto_tag_include)
  appendAll('auto_tag_exclude', params.auto_tag_exclude)
  appendAll('license_permission', params.license_permission)
  if (typeof params.credit_required === 'boolean') query.set('credit_required', String(params.credit_required))
  if (typeof params.allow_selling_generated_content === 'boolean') {
    query.set('allow_selling_generated_content', String(params.allow_selling_generated_content))
  }
  if (params.civitai_model_id !== undefined && params.civitai_model_id !== null && params.civitai_model_id !== '') {
    query.set('civitai_model_id', String(params.civitai_model_id))
  }
  return query
}

export async function fetchLoras(
  params: LoraListParams,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<ModelListResponse> {
  const query = buildLoraListQuery(params)
  return client.get<ModelListResponse>(modelApiUrl(prefix, 'list'), { query, signal })
}

export async function fetchModelListPaths(
  params: LoraListParams,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<ModelListPathsResponse> {
  const query = buildLoraListQuery(params)
  const data = await client.get<{ paths?: unknown; total?: unknown }>(
    modelApiUrl(prefix, 'list-paths'),
    { query, signal },
  )
  const paths = Array.isArray(data?.paths)
    ? data.paths.filter((path): path is string => typeof path === 'string' && Boolean(path))
    : []
  return {
    paths,
    total: typeof data?.total === 'number' ? data.total : paths.length,
  }
}

export async function fetchFolderIndex(
  client: HttpClient = defaultHttp,
  options?: { useActiveFilters?: boolean; includeItems?: boolean },
  prefix: string = 'loras',
): Promise<FolderIndexResponse> {
  const query = new URLSearchParams()
  if (options?.useActiveFilters) query.set('use_active_filters', 'true')
  // Sidebar/breadcrumb only consume folder counts and names; skip heavy per-model items.
  if (!options?.includeItems) query.set('include_items', 'false')
  if (query.size === 0) return client.get<FolderIndexResponse>(modelApiUrl(prefix, 'folder-index'))
  return client.get<FolderIndexResponse>(modelApiUrl(prefix, 'folder-index'), { query })
}

export async function fetchLoraDetails(
  nameOrPath: string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<LoraDetailsResponse> {
  const query = new URLSearchParams({ name: nameOrPath })
  return client.get<LoraDetailsResponse>(modelApiUrl(prefix, 'details'), { query, signal })
}

/** Full Civitai metadata for one file; used when the cache entry needs a refresh. */
export async function fetchLoraMetadata(
  filePath: string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<LoraMetadataResponse> {
  const query = new URLSearchParams({ file_path: filePath })
  return client.get<LoraMetadataResponse>(modelApiUrl(prefix, 'metadata'), { query, signal })
}

/** Civitai versions for a model. The legacy endpoint returns a bare array. */
export async function fetchCivitaiVersions(
  modelId: number | string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<CivitaiVersion[]> {
  const data = await client.get<CivitaiVersion[] | { success?: boolean; error?: string }>(
    `${modelApiUrl(prefix, 'civitai/versions')}/${encodeURIComponent(String(modelId))}`,
    { signal },
  )
  if (!Array.isArray(data)) {
    throw new Error((data && typeof data === 'object' && data.error) || 'Could not load Civitai versions')
  }
  return data
}

/* ---------------------------------------------------------------------------
 * Showcase / example-media management
 * ------------------------------------------------------------------------- */

function assertSuccess<T extends { success?: boolean; error?: string }>(
  data: T | null | undefined,
  fallback: string,
): T {
  if (!data || data.success === false) throw new Error(data?.error || fallback)
  return data
}

/** Local example files under `example_images_path` for one model hash. */
export async function fetchExampleImageFiles(
  modelHash: string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
): Promise<ExampleImageFile[]> {
  const query = new URLSearchParams({ model_hash: modelHash })
  const data = await client.get<ExampleImageFilesResponse>(
    LORA_ENDPOINTS.exampleImageFiles,
    { query, signal },
  )
  if (!data || data.success === false || !Array.isArray(data.files)) {
    throw new Error(data?.error || 'Could not load example image files')
  }
  return data.files
}

/** Read a local example/preview asset as a Blob so it can be re-uploaded. */
export async function fetchMediaBlob(url: string): Promise<Blob> {
  const response = await fetch(runtime.mediaUrl(url), { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`Could not read media (${response.status})`)
  return response.blob()
}

/** Use a remote example URL as the model's local card preview. */
export async function setPreviewFromUrl(
  modelPath: string,
  imageUrl: string,
  nsfwLevel: number,
  client: HttpClient = defaultHttp,
  previewSource?: PreviewSource,
  prefix: string = 'loras',
): Promise<ExamplePreviewUpdateResponse> {
  const body: Record<string, unknown> = { model_path: modelPath, image_url: imageUrl, nsfw_level: nsfwLevel }
  if (previewSource) body.preview_source = previewSource
  const data = await client.post<ExamplePreviewUpdateResponse>(modelApiUrl(prefix, 'set-preview-from-url'), { body })
  return assertSuccess(data, 'Could not set the preview image')
}

/** Upload local bytes (downloaded or custom example) as the model's preview. */
export async function replacePreview(
  modelPath: string,
  file: Blob,
  nsfwLevel: number,
  filename = 'preview.jpg',
  client: HttpClient = defaultHttp,
  previewSource?: PreviewSource,
  prefix: string = 'loras',
): Promise<ExamplePreviewUpdateResponse> {
  const form = new FormData()
  form.append('preview_file', file, filename)
  form.append('model_path', modelPath)
  form.append('nsfw_level', String(nsfwLevel))
  if (previewSource) form.append('preview_source', JSON.stringify(previewSource))
  const data = await client.postForm<ExamplePreviewUpdateResponse>(modelApiUrl(prefix, 'replace-preview'), form)
  return assertSuccess(data, 'Could not upload the preview image')
}

export interface SetExampleNsfwInput {
  modelHash: string
  nsfwLevel: number
  source: 'civitai' | 'custom'
  index?: number
  id?: string
}

/** Update one example's content rating in the model sidecar. */
export async function setExampleNsfwLevel(
  input: SetExampleNsfwInput,
  client: HttpClient = defaultHttp,
): Promise<ExampleMediaMutationResponse> {
  const body: Record<string, unknown> = {
    model_hash: input.modelHash,
    nsfw_level: input.nsfwLevel,
    source: input.source,
  }
  if (input.source === 'custom') body.id = input.id
  else body.index = input.index
  const data = await client.post<ExampleMediaMutationResponse>(LORA_ENDPOINTS.exampleNsfwLevel, { body })
  return assertSuccess(data, 'Could not update the content rating')
}

/**
 * Delete one custom example (file + sidecar entry) by its short id, or an
 * archived historical example by `options.localFile` when `shortId` is null.
 */
export async function deleteExampleImage(
  modelHash: string,
  shortId: string | null,
  client: HttpClient = defaultHttp,
  options?: { localFile?: string; url?: string },
): Promise<ExampleMediaMutationResponse> {
  const body: Record<string, unknown> = { model_hash: modelHash }
  if (shortId) body.short_id = shortId
  if (options?.localFile) body.local_file = options.localFile
  if (options?.url) body.url = options.url
  const data = await client.post<ExampleMediaMutationResponse>(LORA_ENDPOINTS.deleteExampleImage, { body })
  return assertSuccess(data, 'Could not delete the example')
}

export interface ImportExampleImagesInput {
  modelHash?: string | null
  modelPath?: string | null
  files: File[]
}

/** Upload one or more local files into the model's custom examples. */
export async function importExampleImages(
  input: ImportExampleImagesInput,
  client: HttpClient = defaultHttp,
): Promise<ImportExampleImagesResponse> {
  const form = new FormData()
  if (input.modelHash) form.append('model_hash', input.modelHash)
  if (input.modelPath) form.append('model_path', input.modelPath)
  for (const file of input.files) form.append('files', file, file.name)
  const data = await client.postForm<ImportExampleImagesResponse>(LORA_ENDPOINTS.importExampleImages, form)
  return assertSuccess(data, 'Could not import the examples')
}

export async function fetchSettings(client: HttpClient = defaultHttp): Promise<SettingsResponse> {
  return client.get<SettingsResponse>(GENERAL_ENDPOINTS.settings)
}

export async function executeAgentSkill(
  skillName: string,
  modelPaths: string[],
  client: HttpClient = defaultHttp,
): Promise<{ status?: string; skill?: string; model_count?: number }> {
  return client.post(`/api/lm/agent/execute/${encodeURIComponent(skillName)}`, {
    body: { model_paths: modelPaths, options: {} },
  })
}

export async function cancelAgentSkill(
  skillName: string,
  client: HttpClient = defaultHttp,
): Promise<{ status?: string; cancel_requested?: boolean }> {
  return client.post('/api/lm/agent/cancel', { body: { skill_name: skillName } })
}

export async function fetchCollectionOverview(client: HttpClient = defaultHttp): Promise<CollectionOverviewResponse> {
  return client.get<CollectionOverviewResponse>(GENERAL_ENDPOINTS.statsOverview)
}

export async function fetchVersionInfo(client: HttpClient = defaultHttp): Promise<VersionInfoResponse> {
  return client.get<VersionInfoResponse>(GENERAL_ENDPOINTS.versionInfo)
}

export async function fetchInitStatus(client: HttpClient = defaultHttp): Promise<InitStatusResponse> {
  return client.get<InitStatusResponse>(GENERAL_ENDPOINTS.initStatus)
}

export async function fetchFirstRunInfo(client: HttpClient = defaultHttp): Promise<FirstRunInfoResponse> {
  return client.get<FirstRunInfoResponse>(GENERAL_ENDPOINTS.firstRunInfo)
}

export async function startFirstScan(
  options: { sidecar_storage_mode?: string; sidecar_storage_path?: string; defer?: boolean },
  client: HttpClient = defaultHttp,
): Promise<FirstScanStartResult> {
  return client.post<FirstScanStartResult>(GENERAL_ENDPOINTS.firstScanStart, { body: options })
}

export async function resumeInitialScan(
  scanners?: string[],
  client: HttpClient = defaultHttp,
): Promise<ResumeInitialScanResult> {
  return client.post<ResumeInitialScanResult>(GENERAL_ENDPOINTS.initialScanResume, {
    body: scanners ? { scanners } : {},
  })
}

export async function fetchMetadataFetchCandidates(
  client: HttpClient = defaultHttp,
): Promise<MetadataFetchCandidatesResponse> {
  return client.get<MetadataFetchCandidatesResponse>(GENERAL_ENDPOINTS.metadataFetchCandidates)
}

export async function scanLoras(
  options: { fullRebuild?: boolean; roots?: string[]; folder?: string | null } = {},
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<ScanResponse> {
  const query = new URLSearchParams()
  query.set('full_rebuild', options.fullRebuild ? 'true' : 'false')
  for (const root of options.roots || []) query.append('roots', root)
  if (options.folder) query.set('folder', options.folder)
  return client.get<ScanResponse>(modelApiUrl(prefix, 'scan'), { query, signal })
}

/** Refresh license metadata for models missing license info (legacy global context action). */
export async function fetchMissingLoraLicenses(
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<{ success?: boolean; updated?: unknown[]; error?: string }> {
  const data = await client.post<{ success?: boolean; updated?: unknown[]; error?: string }>(
    modelApiUrl(prefix, 'updates/fetch-missing-license'),
    { body: {} },
  )
  if (!data || data.success === false) {
    throw new Error(data?.error || 'Could not refresh missing license metadata')
  }
  return data
}

export async function saveModelMetadata(
  filePath: string,
  patch:
    Partial<
      Pick<
        LoraModel,
        | 'favorite'
        | 'notes'
        | 'tags'
        | 'usage_tips'
        | 'base_model'
        | 'model_name'
        | 'preview_nsfw_level'
        | 'quantization'
        | 'skip_metadata_refresh'
      >
    > & Record<string, unknown>,
  prefix = 'loras',
  client: HttpClient = defaultHttp,
): Promise<SaveMetadataResponse> {
  return client.post<SaveMetadataResponse>(modelApiUrl(prefix, 'save-metadata'), {
    body: { file_path: filePath, ...patch },
  })
}

/** Refresh one model's Civitai metadata by hash/path (`fetch-civitai`). */
export async function fetchModelMetadataRefresh(
  filePath: string,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<{ success?: boolean; error?: string; [key: string]: unknown }> {
  const data = await client.post<{ success?: boolean; error?: string }>(modelApiUrl(prefix, 'fetch-civitai'), {
    body: { file_path: filePath },
  })
  if (!data || data.success === false) throw new Error(data?.error || 'Could not refresh model metadata')
  return data
}

export interface OpenExampleFolderResponse {
  success?: boolean
  mode?: string
  path?: string
  uri?: string
  error?: string
}

/** Open example-images folder per classic `example_images_open_mode`. */
export async function openExampleImagesFolder(
  modelHash: string,
  client: HttpClient = defaultHttp,
): Promise<OpenExampleFolderResponse> {
  const data = await client.post<OpenExampleFolderResponse>(LORA_ENDPOINTS.openExampleImagesFolder, {
    body: { model_hash: modelHash },
  })
  if (!data || data.success === false) throw new Error(data?.error || 'Example images folder could not be opened')
  return data
}

export interface OpenFileLocationResponse {
  success?: boolean
  mode?: string
  path?: string
  message?: string
  error?: string
}

/** Open a model's folder in the OS file manager (`/api/lm/open-file-location`). */
export async function openModelFileLocation(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<OpenFileLocationResponse> {
  const data = await client.post<OpenFileLocationResponse>('/api/lm/open-file-location', {
    body: { file_path: filePath },
  })
  if (!data || data.success === false) {
    throw new Error(data?.error || 'Failed to open file location')
  }
  return data
}

/** Reveal a model's `.metadata.json` sidecar (`/api/lm/models/open-sidecar-location`). */
export async function openModelSidecarLocation(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<OpenFileLocationResponse> {
  const data = await client.post<OpenFileLocationResponse>('/api/lm/models/open-sidecar-location', {
    body: { file_path: filePath },
  })
  if (!data || data.success === false) {
    throw new Error(data?.error || 'Failed to open sidecar location')
  }
  return data
}

export interface CalculateModelHashResponse {
  success?: boolean
  sha256?: string
  hash_status?: string
  error?: string
}

/** On-demand SHA256 calculation for lazily hashed files (checkpoints, etc.). */
export async function calculateModelHash(
  filePath: string,
  prefix = 'loras',
  client: HttpClient = defaultHttp,
): Promise<CalculateModelHashResponse> {
  const data = await client.post<CalculateModelHashResponse>(
    modelApiUrl(prefix, 'calculate-hash'),
    { body: { file_path: filePath } },
  )
  if (!data || data.success === false || !data.sha256) {
    throw new Error(data?.error || 'Failed to calculate model hash')
  }
  return data
}

export interface ConvertLegacyModelResponse {
  success?: boolean
  new_file_path?: string
  backup_path?: string
  error?: string
}

/** Convert a legacy torch checkpoint to safetensors; the original is kept as a backup. */
export async function convertLegacyModel(
  filePath: string,
  prefix = 'loras',
  client: HttpClient = defaultHttp,
): Promise<ConvertLegacyModelResponse & { new_file_path: string }> {
  const data = await client.post<ConvertLegacyModelResponse>(
    modelApiUrl(prefix, 'convert-legacy'),
    { body: { file_path: filePath } },
  )
  if (!data || data.success === false || !data.new_file_path) {
    throw new Error(data?.error || 'Failed to convert model')
  }
  return { ...data, new_file_path: data.new_file_path }
}

export interface ActiveFiltersMirror {
  activeFolder: string | null
  recursiveSearch: boolean
  filters: Record<string, unknown> | null
}

/** Mirror active filters so ComfyUI LoRA autocomplete follows SPA browsing. */
export async function pushLoraActiveFilters(
  payload: ActiveFiltersMirror,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<void> {
  await client.put(modelApiUrl(prefix, 'active-filters'), { body: payload })
}

/** Partial settings update (`POST /api/lm/settings`). */
export async function saveAppSettings(
  patch: Record<string, unknown>,
  client: HttpClient = defaultHttp,
): Promise<{ success?: boolean; error?: string; [key: string]: unknown }> {
  const data = await client.post<{ success?: boolean; error?: string }>(GENERAL_ENDPOINTS.settings, { body: patch })
  if (!data || data.success === false) throw new Error(data?.error || 'Could not save setting')
  return data
}


export interface OpenSettingsLocationResult {
  success?: boolean
  message?: string
  path?: string
  mode?: string
  error?: string
}

export async function fetchLlmModels(
  provider: string,
  apiBase?: string,
  client: HttpClient = defaultHttp,
): Promise<{ success?: boolean; models?: string[]; error?: string }> {
  let url = `/api/lm/llm/models?provider=${encodeURIComponent(provider)}`
  if (apiBase && apiBase.trim()) url += `&api_base=${encodeURIComponent(apiBase.trim())}`
  return client.get<{ success?: boolean; models?: string[]; error?: string }>(url)
}

export async function openSettingsLocation(
  client: HttpClient = defaultHttp,
): Promise<OpenSettingsLocationResult> {
  return client.post<OpenSettingsLocationResult>('/api/lm/settings/open-location', { body: {} })
}

/** Build the folder tree with counts from the LoRA folder index. */
export function buildFolderTree(root: FolderIndexResponse['root'] | undefined | null): FolderNode[] {
  if (!root || typeof root.folders !== 'object') return []
  const walk = (folders: Record<string, { count: number; folders?: Record<string, unknown> }>, parent: string): FolderNode[] =>
    Object.entries(folders).map(([name, node]) => {
      const path = parent ? `${parent}/${name}` : name
      const childFolders = (node.folders || {}) as Record<string, { count: number; folders?: Record<string, unknown> }>
      const children = walk(childFolders, path)
      return { name, path, count: Number(node.count) || 0, children }
    })
  return walk((root.folders || {}) as Record<string, { count: number; folders?: Record<string, unknown> }>, '')
}

/** Flat path lookup for validating a persisted folder or expanding its ancestors. */
export function findFolder(nodes: FolderNode[], path: string): FolderNode | null {
  for (const node of nodes) {
    if (node.path === path) return node
    const child = findFolder(node.children, path)
    if (child) return child
  }
  return null
}

export function folderAncestors(path: string): string[] {
  const parts = path.split('/').filter(Boolean)
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'))
}

export const DEFAULT_SORT: SortValue = 'name:asc'

const SORT_VALUES: SortValue[] = [
  'name:asc',
  'name:desc',
  'date:desc',
  'date:asc',
  'published:desc',
  'published:asc',
  'size:desc',
  'size:asc',
  'usage:desc',
  'usage:asc',
  'tag_order:asc',
  'tag_order:desc',
  'versions_count:desc',
  'versions_count:asc',
  'loras_count:desc',
  'loras_count:asc',
  'opened:desc',
  'random',
]

/** Normalize legacy sort strings ("name", "date") and reject unknown values. */
export function normalizeSort(raw: string | null | undefined): SortValue {
  if (!raw) return DEFAULT_SORT
  if (raw === 'random' || raw.startsWith('random:')) return raw as SortValue
  const mapped =
    raw === 'name'
      ? 'name:asc'
      : raw === 'date'
        ? 'date:desc'
        : raw === 'size'
          ? 'size:desc'
          : raw
  return (SORT_VALUES as string[]).includes(mapped) ? (mapped as SortValue) : DEFAULT_SORT
}

/* ---------------------------------------------------------------------------
 * Bulk / folder / lifecycle operations (parity S2+)
 * ------------------------------------------------------------------------- */

export const LIFECYCLE_ENDPOINTS = {
  addTags: '/api/lm/loras/add-tags',
  priorityTags: '/api/lm/priority-tags',
  baseModels: '/api/lm/loras/base-models',
  roots: '/api/lm/loras/roots',
  unifiedTree: '/api/lm/loras/unified-folder-tree',
  createFolder: '/api/lm/loras/create-folder',
  moveModel: '/api/lm/loras/move_model',
  moveModelsBulk: '/api/lm/loras/move_models_bulk',
  deleteModel: '/api/lm/loras/delete',
  bulkDelete: '/api/lm/loras/bulk-delete',
  undoDelete: '/api/lm/undo-delete',
  exclude: '/api/lm/loras/exclude',
  unexclude: '/api/lm/loras/unexclude',
  cancelTask: '/api/lm/loras/cancel-task',
  updatesRefresh: '/api/lm/loras/updates/refresh',
  excludedList: '/api/lm/loras/excluded',
} as const

function assertOk<T extends { success?: boolean; error?: string }>(data: T | null | undefined, fallback: string): T {
  if (!data || data.success === false) throw new Error(data?.error || fallback)
  return data
}

export async function addModelTags(
  filePath: string,
  tags: string[],
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<Record<string, unknown>> {
  return assertOk(
    await client.post<Record<string, unknown>>(modelApiUrl(prefix, 'add-tags'), { body: { file_path: filePath, tags } }),
    'Could not add tags',
  )
}

export async function fetchPriorityTags(
  client: HttpClient = defaultHttp,
  modelType = 'lora',
): Promise<string[]> {
  const data = await client.get<{ tags?: Record<string, string[]> }>(LIFECYCLE_ENDPOINTS.priorityTags)
  const list = data?.tags?.[modelType]
  return Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string') : []
}

export interface BaseModelOption {
  name: string
  count?: number
}

export async function fetchBaseModels(client: HttpClient = defaultHttp, prefix: string = 'loras'): Promise<BaseModelOption[]> {
  const data = await client.get<{ base_models?: Array<{ name?: unknown; count?: unknown }> }>(
    modelApiUrl(prefix, 'base-models'),
    { query: new URLSearchParams({ limit: '0' }) },
  )
  return Array.isArray(data?.base_models)
    ? data.base_models
        .filter((item): item is { name: string; count?: number } => typeof item.name === 'string' && Boolean(item.name))
        .map((item) => ({ name: item.name, count: Number(item.count) || undefined }))
    : []
}

export interface LoraRootsResponse {
  roots: string[]
  root_details?: Array<{ path: string; label?: string; reachable?: boolean; models?: number }>
}

export async function fetchLoraRoots(client: HttpClient = defaultHttp, prefix: string = 'loras'): Promise<LoraRootsResponse> {
  const data = await client.get<LoraRootsResponse>(modelApiUrl(prefix, 'roots'))
  return { roots: Array.isArray(data?.roots) ? data.roots : [], root_details: data?.root_details }
}

/** Nested dict `tree` from `/unified-folder-tree` converted to FolderNode[] (relative paths). */
export async function fetchUnifiedFolderNodes(client: HttpClient = defaultHttp, prefix: string = 'loras'): Promise<FolderNode[]> {
  const data = await client.get<{ tree?: Record<string, unknown> }>(modelApiUrl(prefix, 'unified-folder-tree'), {
    query: new URLSearchParams({ include_empty: '1' }),
  })
  const convert = (raw: Record<string, unknown>, parent: string): FolderNode[] =>
    Object.entries(raw || {}).map(([name, childRaw]) => {
      const rel = parent ? `${parent}/${name}` : name
      const children = childRaw && typeof childRaw === 'object' ? convert(childRaw as Record<string, unknown>, rel) : []
      return { name, path: rel, count: 0, children }
    })
  return data?.tree && typeof data.tree === 'object' ? convert(data.tree, '') : []
}

/** Flat relative folder paths from `/folders?include_empty=1` without nested tree conversion. */
export async function fetchAllFolderPaths(client: HttpClient = defaultHttp, prefix: string = 'loras'): Promise<string[]> {
  const data = await client.get<{ folders?: unknown }>(modelApiUrl(prefix, 'folders'), {
    query: new URLSearchParams({ include_empty: '1' }),
  })
  return Array.isArray(data?.folders)
    ? data.folders.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
}

export async function createModelFolder(
  absFolderPath: string,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<Record<string, unknown>> {
  return assertOk(
    await client.post<Record<string, unknown>>(modelApiUrl(prefix, 'create-folder'), {
      body: { folder_path: absFolderPath },
    }),
    'Could not create folder',
  )
}

export interface MoveResult {
  success?: boolean
  original_file_path?: string
  new_file_path?: string
  message?: string
  [key: string]: unknown
}

export interface BulkMoveSummary {
  results: MoveResult[]
  success_count: number
  failure_count: number
}

export async function moveModelToFolder(
  filePath: string,
  targetPath: string,
  useDefaultPaths = false,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<MoveResult> {
  const data = await client.post<MoveResult>(modelApiUrl(prefix, 'move_model'), {
    body: { file_path: filePath, target_path: targetPath, use_default_paths: useDefaultPaths },
  })
  if (!data || data.success === false || !data.new_file_path) {
    const rawError = data ? (data as Record<string, unknown>).error : undefined
    throw new Error(data?.message || (typeof rawError === 'string' ? rawError : '') || 'Could not move model')
  }
  return data
}

export async function moveModelsToFolderBulk(
  filePaths: string[],
  targetPath: string,
  useDefaultPaths = false,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<BulkMoveSummary> {
  const data = await client.post<unknown>(modelApiUrl(prefix, 'move_models_bulk'), {
    body: { file_paths: filePaths, target_path: targetPath, use_default_paths: useDefaultPaths },
  })
  if (Array.isArray(data)) {
    const results = data as MoveResult[]
    const success_count = results.filter((r) => r.success).length
    return { results, success_count, failure_count: results.length - success_count }
  }
  const obj = (data || {}) as Record<string, unknown>
  const results = Array.isArray(obj.results) ? (obj.results as MoveResult[]) : []
  const success_count =
    typeof obj.success_count === 'number' ? obj.success_count : results.filter((r) => r.success).length
  const failure_count =
    typeof obj.failure_count === 'number' ? obj.failure_count : results.length - success_count
  if (obj.success === false && !results.length) {
    throw new Error(typeof obj.error === 'string' ? obj.error : 'Bulk move failed')
  }
  return { results, success_count, failure_count }
}

export interface DeleteResponse {
  success?: boolean
  error?: string
  batch_id?: string
  batch_ids?: string[]
  deleted_count?: number
  total_deleted?: number
  total_attempted?: number
  results?: Array<{ file_path?: string; success?: boolean; error?: string; already_missing?: boolean }>
  undo_expires_in_ms?: number
  freed_bytes?: number
  [key: string]: unknown
}

export function collectBatchIds(data: DeleteResponse | null | undefined): string[] {
  if (!data) return []
  const ids: string[] = []
  if (typeof data.batch_id === 'string' && data.batch_id) ids.push(data.batch_id)
  if (Array.isArray(data.batch_ids)) {
    for (const id of data.batch_ids) if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id)
  }
  return ids
}

export async function deleteModelByPath(
  filePath: string,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<DeleteResponse> {
  const data = await client.post<DeleteResponse>(modelApiUrl(prefix, 'delete'), { body: { file_path: filePath } })
  return assertOk(data, 'Could not delete model')
}

export async function bulkDeleteModelsByPath(
  filePaths: string[],
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<DeleteResponse> {
  const data = await client.post<DeleteResponse>(modelApiUrl(prefix, 'bulk-delete'), {
    body: { file_paths: filePaths },
  })
  return assertOk(data, 'Could not delete selected models')
}

export async function undoDeleteBatch(
  batchId: string,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  return assertOk(
    await client.post<Record<string, unknown>>(LIFECYCLE_ENDPOINTS.undoDelete, { body: { batch_id: batchId } }),
    'Undo window has expired',
  )
}

export async function setModelExcluded(
  filePath: string,
  excluded: boolean,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<Record<string, unknown>> {
  return assertOk(
    await client.post<Record<string, unknown>>(
      excluded ? modelApiUrl(prefix, 'exclude') : modelApiUrl(prefix, 'unexclude'),
      { body: { file_path: filePath } },
    ),
    excluded ? 'Could not exclude model' : 'Could not restore model',
  )
}

export async function cancelCurrentLoraTask(client: HttpClient = defaultHttp, prefix: string = 'loras'): Promise<void> {
  await client.post(modelApiUrl(prefix, 'cancel-task'), { body: {} })
}

export async function refreshLoraUpdates(
  body: {
    model_ids?: Array<string | number>
    folder_path?: string
    force?: boolean
    task_id?: string
  } = {},
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<{ success?: boolean; records?: unknown[]; events?: unknown[]; status?: string; error?: string }> {
  return client.post(modelApiUrl(prefix, 'updates/refresh'), { body: { force: false, ...body } })
}

/** Stop active global example-images download/sync (`stop-example-images`). */
export async function stopExampleImagesSync(client: HttpClient = defaultHttp): Promise<void> {
  await client.post('/api/lm/stop-example-images', { body: {} })
}

/** Start Civitai example-images download for model hashes (progress via WS / task dock). */
export async function startExampleImagesDownload(
  modelHashes: string[],
  force = false,
  client: HttpClient = defaultHttp,
  modelType: string | string[] = 'lora',
): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = {
    force,
    model_types: Array.isArray(modelType) ? modelType : [modelType],
  }
  if (modelHashes.length) body.model_hashes = modelHashes
  return assertOk(
    await client.post<Record<string, unknown>>('/api/lm/download-example-images', { body }),
    'Could not start example images download',
  )
}

export interface TagFacetOption {
  tag: string
  count?: number
}

export async function fetchLoraTopTags(
  limit = 20,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<TagFacetOption[]> {
  const data = await client.get<{ tags?: TagFacetOption[] }>(modelApiUrl(prefix, 'top-tags'), {
    query: new URLSearchParams({ limit: String(limit) }),
    signal,
  })
  return Array.isArray(data?.tags) ? data.tags.filter((t) => t && typeof t.tag === 'string') : []
}

export async function searchLoraTags(
  queryText: string,
  limit = 20,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<TagFacetOption[]> {
  const data = await client.get<{ tags?: TagFacetOption[] }>(modelApiUrl(prefix, 'search-tags'), {
    query: new URLSearchParams({ q: queryText, limit: String(limit) }),
    signal,
  })
  return Array.isArray(data?.tags) ? data.tags.filter((t) => t && typeof t.tag === 'string') : []
}

export interface ModelTypeFacetOption {
  type: string
  count?: number
}

export async function fetchLoraModelTypes(
  limit = 20,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<ModelTypeFacetOption[]> {
  const data = await client.get<{ model_types?: ModelTypeFacetOption[] }>(modelApiUrl(prefix, 'model-types'), {
    query: new URLSearchParams({ limit: String(limit) }),
  })
  return Array.isArray(data?.model_types) ? data.model_types.filter((t) => t && typeof t.type === 'string') : []
}

export async function renameModelFile(
  filePath: string,
  newFileNameStem: string,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<{ success?: boolean; new_file_path?: string; new_preview_path?: string; error?: string }> {
  const data = await client.post<{ success?: boolean; new_file_path?: string; new_preview_path?: string; error?: string }>(
    modelApiUrl(prefix, 'rename'),
    { body: { file_path: filePath, new_file_name: newFileNameStem } },
  )
  assertOk(data, 'Could not rename model file')
  if (!data.new_file_path) throw new Error('Rename response did not include new_file_path')
  return data
}

export async function relinkModelCivitai(
  filePath: string,
  input: { modelId: number; modelVersionId?: number | null; source?: 'civarchive' },
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = {
    file_path: filePath,
    model_id: input.modelId,
    model_version_id: input.modelVersionId ?? null,
  }
  if (input.source === 'civarchive') body.source = 'civarchive'
  return assertOk(
    await client.post<Record<string, unknown>>(modelApiUrl(prefix, 'relink-civitai'), { body }),
    'Could not relink model to Civitai',
  )
}

export async function setModelSourceUrl(
  filePath: string,
  sourceUrl: string,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  return assertOk(
    await client.post<Record<string, unknown>>('/api/lm/set-hf-url', {
      body: { file_path: filePath, source_url: sourceUrl },
    }),
    'Could not link model source URL',
  )
}

/* S5 Download wizard & sync endpoints */
export async function fetchCivitaiVersionsWithSource(
  modelId: number | string,
  source?: 'civarchive',
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<CivitaiVersion[]> {
  const query = source ? new URLSearchParams({ source }) : undefined
  const data = await client.get<CivitaiVersion[] | { error?: string }>(
    `${modelApiUrl(prefix, 'civitai/versions')}/${encodeURIComponent(String(modelId))}`,
    { query },
  )
  if (!Array.isArray(data)) throw new Error((data && data.error) || 'Could not load model versions')
  return data
}

export interface CivitaiDownloadVersionsResponse {
  success?: boolean
  library?: string
  modelType?: string
  versions: CivitaiVersion[]
}

/** Library-agnostic Civitai version lookup: backend resolves the target model library from Civitai's type. */
export async function fetchCivitaiDownloadVersions(
  modelId: number | string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
): Promise<CivitaiDownloadVersionsResponse> {
  const data = await client.get<Partial<CivitaiDownloadVersionsResponse> | { error?: string }>(
    `/api/lm/download/civitai/versions/${encodeURIComponent(String(modelId))}`,
    { signal },
  )
  const list = data && 'versions' in data && Array.isArray(data.versions) ? data.versions : null
  if (!list) {
    throw new Error((data && 'error' in data && data.error) || 'Could not load model versions')
  }
  const record = data as Partial<CivitaiDownloadVersionsResponse>
  return { success: record.success, library: record.library, modelType: record.modelType, versions: list }
}

export async function fetchCivitaiVersionById(
  versionId: number | string,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<Record<string, unknown>> {
  return client.get<Record<string, unknown>>(
    `${modelApiUrl(prefix, 'civitai/model/version')}/${encodeURIComponent(String(versionId))}`,
  )
}

export interface ExternalSourceFile {
  filename: string
  size?: number | null
  [key: string]: unknown
}

export async function fetchModelSourceFiles(
  platform: string,
  repo: string,
  revision = '',
  client: HttpClient = defaultHttp,
): Promise<ExternalSourceFile[]> {
  const query = new URLSearchParams({ platform, repo })
  if (revision) query.set('revision', revision)
  const data = await client.get<ExternalSourceFile[] | { files?: ExternalSourceFile[] }>(
    '/api/lm/model-source-files',
    { query },
  )
  if (Array.isArray(data)) return data
  return Array.isArray(data?.files) ? data.files : []
}

export interface DownloadRoutingDecision {
  success: boolean
  is_diffusion_model?: boolean
  root_kind?: string
  sub_type?: string | null
  disabled?: boolean
  reason?: string
  resolved_root?: string
  resolved_subfolder?: string
  matched_rule?: { match_type?: string; match?: string[] } | null
}

export async function fetchDownloadRouting(
  payload: {
    model_type: string
    base_model: string
    file_types: string[]
    tags?: string[]
    selected_file_type?: string | null
    version_info?: Record<string, unknown>
  },
  client: HttpClient = defaultHttp,
): Promise<DownloadRoutingDecision> {
  return client.post<DownloadRoutingDecision>('/api/lm/download/routing', { body: payload })
}

export async function startCivitaiDownload(
  payload: Record<string, unknown>,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  return client.post<Record<string, unknown>>('/api/lm/download-model', { body: payload })
}

export async function startExternalSourceDownload(
  payload: Record<string, unknown>,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  const res = await client.post<{ success?: boolean; error?: string } & Record<string, unknown>>(
    '/api/lm/download-model-source',
    { body: payload },
  )
  if (res && res.success === false) throw new Error(res.error || 'External source download failed')
  return res
}

export async function cancelDownloadById(
  downloadId: string,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  return client.get<Record<string, unknown>>('/api/lm/cancel-download-get', {
    query: new URLSearchParams({ download_id: downloadId }),
  })
}

export async function pauseExampleImagesSync(client: HttpClient = defaultHttp): Promise<void> {
  await client.post('/api/lm/pause-example-images', { body: {} })
}

export async function resumeExampleImagesSync(client: HttpClient = defaultHttp): Promise<void> {
  await client.post('/api/lm/resume-example-images', { body: {} })
}

export async function fetchExampleImagesStatus(
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  return client.get<Record<string, unknown>>('/api/lm/example-images-status', {
    query: new URLSearchParams({ compact: '1' }),
  })
}

export interface FetchAllMetadataResult {
  success?: boolean
  message?: string
  processed?: number
  updated?: number
  total?: number
  failures?: Array<{ name?: string; error?: string }>
  failure_count?: number
  error?: string
}

export async function fetchAllCivitaiMetadata(
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<FetchAllMetadataResult> {
  return client.post<FetchAllMetadataResult>(modelApiUrl(prefix, 'fetch-all-civitai'), { body: {} })
}

export function buildMetadataFailureCsv(failures: Array<{ name?: string; error?: string }>): string {
  const list = Array.isArray(failures) ? failures : []
  return buildMetadataFailureCsvText(
    normalizeFetchSummary({
      success: true,
      failures: list,
      failure_count: list.length,
    }),
  )
}

/* S6 Updates versions, ignore flags, excluded view, folder ops and auto-organize */
export interface UpdateVersionItem {
  versionId: number
  name: string
  baseModel: string
  releasedAt?: string | null
  sizeBytes?: number | null
  previewUrl?: string | null
  isInLibrary: boolean
  hasBeenDownloaded?: boolean
  shouldIgnore: boolean
  earlyAccessEndsAt?: string | null
  isEarlyAccess?: boolean
  usageControl?: string
  isPaid?: boolean
  gateLapsedAt?: string | null
  filePath?: string | null
  fileName?: string | null
  fileCount?: number | null
}

export interface UpdateVersionRecord {
  modelType?: string
  modelId: number
  largestVersionId?: number
  versionIds?: number[]
  inLibraryVersionIds?: number[]
  lastCheckedAt?: string | null
  shouldIgnore: boolean
  hasUpdate: boolean
  versions: UpdateVersionItem[]
}

export async function fetchLoraUpdateVersionsRecord(
  modelId: number,
  refresh = false,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<UpdateVersionRecord> {
  const data = await client.get<{
    success?: boolean
    record?: UpdateVersionRecord
    error?: string
  }>(`${modelApiUrl(prefix, 'updates/versions')}/${encodeURIComponent(String(modelId))}`, {
    query: new URLSearchParams({ refresh: refresh ? 'true' : 'false' }),
  })
  if (!data || data.success === false || !data.record) {
    throw new Error(data?.error || 'Could not load versions for this model')
  }
  return data.record
}

export async function setModelUpdateIgnored(
  modelId: number,
  shouldIgnore: boolean,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<UpdateVersionRecord | null> {
  const res = await assertOk(
    await client.post<{ success?: boolean; record?: UpdateVersionRecord; error?: string }>(
      modelApiUrl(prefix, 'updates/ignore'),
      { body: { modelId, shouldIgnore } },
    ),
    'Could not update model ignore setting',
  )
  return res.record || null
}

export async function setVersionUpdateIgnored(
  modelId: number,
  versionId: number,
  shouldIgnore: boolean,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<UpdateVersionRecord | null> {
  const res = await assertOk(
    await client.post<{ success?: boolean; record?: UpdateVersionRecord; error?: string }>(
      modelApiUrl(prefix, 'updates/ignore-version'),
      { body: { modelId, versionId, shouldIgnore } },
    ),
    'Could not update version ignore setting',
  )
  return res.record || null
}

export async function fetchExcludedLoras(
  page = 1,
  pageSize = 100,
  search = '',
  sortBy: SortValue = 'name:asc',
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<{ items: LoraModel[]; total: number; total_pages: number; page: number }> {
  const query = new URLSearchParams({
    page: String(Math.max(1, page)),
    page_size: String(Math.min(100, Math.max(1, pageSize))),
    sort_by: sortBy || 'name:asc',
  })
  if (search.trim()) query.set('search', search.trim())
  const data = await client.get<{ items?: LoraModel[]; models?: LoraModel[]; total?: number; total_pages?: number; page?: number } | LoraModel[]>(
    modelApiUrl(prefix, 'excluded'),
    { query },
  )
  if (Array.isArray(data)) return { items: data, total: data.length, total_pages: 1, page: 1 }
  const items = data.items || data.models || []
  return {
    items,
    total: typeof data.total === 'number' ? data.total : items.length,
    total_pages: typeof data.total_pages === 'number' && data.total_pages > 0 ? data.total_pages : 1,
    page: data.page || page,
  }
}

export interface ResolveFolderCandidate {
  folder_path: string
  root?: string
  is_symlink?: boolean
}

export async function resolveFolderOnDisk(
  relFolder: string,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<{ success?: boolean; candidates?: ResolveFolderCandidate[]; folder?: string; error?: string }> {
  return client.get(modelApiUrl(prefix, 'resolve-folder'), {
    query: new URLSearchParams({ folder: relFolder }),
  })
}

export interface RenameFolderResponse {
  success?: boolean
  renamed?: boolean
  folder?: string
  previous_folder?: string
  folder_path?: string
  code?: string
  error?: string
}

export async function renameModelFolder(
  absFolderPath: string,
  newName: string,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<RenameFolderResponse> {
  return client.post<RenameFolderResponse>(modelApiUrl(prefix, 'rename-folder'), {
    body: { folder_path: absFolderPath, new_name: newName },
  })
}

export interface AutoOrganizePlannedMove {
  model: string
  from: string
  to: string
}

export interface AutoOrganizeResultDto {
  success?: boolean
  status?: string
  dry_run?: boolean
  /** Canonical backend summary counters (`result.to_dict().summary`). */
  summary?: {
    total?: number
    success?: number
    skipped?: number
    failures?: number
    organization_type?: string
    operation_type?: string
  }
  /** Legacy top-level keys (kept optional for compatibility; prefer summary.*). */
  total?: number
  success_count?: number
  failure_count?: number
  skipped_count?: number
  message?: string
  planned_moves?: AutoOrganizePlannedMove[]
  results?: Array<Record<string, unknown>>
  results_truncated?: boolean
  error?: string
}

export async function autoOrganizeLoras(
  opts: { dryRun: boolean; filePaths?: string[]; exclusionPatterns?: string[] },
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<AutoOrganizeResultDto> {
  const body: Record<string, unknown> = { dry_run: opts.dryRun }
  if (opts.filePaths?.length) body.file_paths = opts.filePaths
  if (opts.exclusionPatterns) body.exclusion_patterns = opts.exclusionPatterns
  const res = await client.post<AutoOrganizeResultDto>(modelApiUrl(prefix, 'auto-organize'), { body })
  if (!res) throw new Error('Auto-organize failed')
  if (res.success === false && !res.summary && !res.planned_moves) throw new Error(res.error || res.message || 'Auto-organize failed')
  return res
}

export async function cancelAutoOrganizeTask(client: HttpClient = defaultHttp, prefix: string = 'loras'): Promise<void> {
  await client.post(modelApiUrl(prefix, 'cancel-task'), { body: {} })
}

/** Poll fallback snapshot for an in-flight download (`/download-progress/{download_id}`); null when unknown. */
export async function fetchDownloadProgressSnapshot(
  downloadId: string,
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown> | null> {
  try {
    return await client.get<Record<string, unknown>>(
      `/api/lm/download-progress/${encodeURIComponent(downloadId)}`,
    )
  } catch {
    return null
  }
}

/* S7 Native Duplicates endpoints */
export interface DuplicateGroup {
  hash: string
  models: LoraModel[]
}

export async function fetchDuplicateGroups(
  opts: {
    folder?: string
    baseModels?: string[]
    modelTypes?: string[]
    favoritesOnly?: boolean
    tagInclude?: string[]
    tagExclude?: string[]
  } = {},
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
  prefix: string = 'loras',
): Promise<{ groups: DuplicateGroup[]; count: number }> {
  const query = new URLSearchParams()
  if (opts.folder) query.set('folder', opts.folder)
  for (const b of opts.baseModels || []) query.append('base_model', b)
  for (const t of opts.modelTypes || []) query.append('model_type', t)
  for (const t of opts.tagInclude || []) query.append('tag_include', t)
  for (const t of opts.tagExclude || []) query.append('tag_exclude', t)
  if (opts.favoritesOnly) query.set('favorites_only', 'true')
  const data = await client.get<{ success?: boolean; duplicates?: DuplicateGroup[]; count?: number; error?: string }>(
    modelApiUrl(prefix, 'find-duplicates'),
    { query, signal },
  )
  if (!data || data.success === false) throw new Error(data?.error || 'Could not find duplicates')
  const groups = Array.isArray(data.duplicates) ? data.duplicates.filter((g) => g && g.hash && Array.isArray(g.models) && g.models.length >= 2) : []
  return { groups, count: typeof data.count === 'number' ? data.count : groups.length }
}

export interface VerifyDuplicatesResult {
  success?: boolean
  verified_as_duplicates?: boolean
  mismatched_files?: string[]
  new_hash_map?: Record<string, string>
  error?: string
}

export async function verifyDuplicateHashes(
  filePaths: string[],
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<VerifyDuplicatesResult> {
  const data = await client.post<VerifyDuplicatesResult>(modelApiUrl(prefix, 'verify-duplicates'), {
    body: { file_paths: filePaths },
  })
  if (!data || data.success === false) throw new Error(data?.error || 'Hash verification failed')
  return data
}

export async function cleanupExampleImageFolders(
  client: HttpClient = defaultHttp,
): Promise<Record<string, unknown>> {
  return client.post<Record<string, unknown>>('/api/lm/cleanup-example-image-folders', { body: {} })
}

export interface CreatorSearchItem {
  username: string
  model_count: number
  image?: string | null
}

export async function fetchCreators(
  query = '',
  limit = 20,
  client: HttpClient = defaultHttp,
): Promise<{ creators: CreatorSearchItem[]; total: number; libraryTotal: number }> {
  const data = await client.get<{
    creators?: CreatorSearchItem[]
    total?: number
    library_total?: number
  }>('/api/lm/creators', {
    query: new URLSearchParams({ query, limit: String(limit) }),
  })
  return {
    creators: Array.isArray(data?.creators) ? data.creators : [],
    total: Number(data?.total) || 0,
    libraryTotal: Number(data?.library_total) || 0,
  }
}

export async function fetchTrainedWords(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<{ trainedWords: Array<[string, number]>; classTokens: string[] }> {
  const data = await client.get<{
    success?: boolean
    trained_words?: unknown
    class_tokens?: unknown
    error?: string
  }>('/api/lm/trained-words', {
    query: new URLSearchParams({ file_path: filePath }),
  })
  const trainedWords: Array<[string, number]> = []
  if (Array.isArray(data?.trained_words)) {
    for (const entry of data.trained_words) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].trim()) {
        trainedWords.push([entry[0].trim(), Number(entry[1]) || 0])
      } else if (typeof entry === 'string' && entry.trim()) {
        trainedWords.push([entry.trim(), 1])
      }
    }
  }
  const rawClass = data?.class_tokens
  const classTokens = (Array.isArray(rawClass) ? rawClass : typeof rawClass === 'string' ? [rawClass] : [])
    .map((v) => String(v || '').trim())
    .filter(Boolean)
  return { trainedWords, classTokens }
}

export interface ModelSourceInfo {
  platform: string
  label: string
  supports_enrichment?: boolean
  supports_download?: boolean
  default_revision?: string
  example_url?: string
}

export async function fetchModelSources(client: HttpClient = defaultHttp): Promise<ModelSourceInfo[]> {
  const data = await client.get<ModelSourceInfo[]>('/api/lm/model-sources')
  return Array.isArray(data) ? data : []
}

export interface DeleteFolderResultDto {
  success?: boolean
  code?: string
  error?: string
  already_missing?: boolean
  model_count?: number
  excluded_model_count?: number
  file_count?: number
  dir_count?: number
  symlink_count?: number
  total_bytes?: number
  [key: string]: unknown
}

/** POST delete-folder; returns structured refusal bodies (`code`, manifest counts) instead of dropping them on HTTP 400/409. */
export async function deleteFolderByPath(
  folderPath: string,
  dryRun: boolean,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<DeleteFolderResultDto> {
  try {
    return await client.post<DeleteFolderResultDto>(modelApiUrl(prefix, 'delete-folder'), {
      body: { folder_path: folderPath, dry_run: dryRun },
    })
  } catch (err) {
    if (err instanceof ApiError && err.body && typeof err.body === 'object') {
      return err.body as DeleteFolderResultDto
    }
    throw err
  }
}

/** POST forget-folder; drops recorded folder/cache entries for a folder absent on disk. */
export async function forgetModelFolder(
  relFolder: string,
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<{ success?: boolean; code?: string; error?: string; folder?: string }> {
  try {
    return await client.post<{ success?: boolean; code?: string; error?: string; folder?: string }>(
      modelApiUrl(prefix, 'forget-folder'),
      { body: { folder: relFolder } },
    )
  } catch (err) {
    if (err instanceof ApiError && err.body && typeof err.body === 'object') {
      return err.body as { success?: boolean; code?: string; error?: string }
    }
    throw err
  }
}

export interface FilenameTemplateRunDto {
  success?: boolean
  dry_run?: boolean
  summary?: { total?: number; success?: number; skipped?: number; failures?: number; [key: string]: unknown }
  planned_moves?: Array<{ model?: string; from?: string; to?: string; [key: string]: unknown }>
  results?: Array<Record<string, unknown>>
  error?: string
  message?: string
  [key: string]: unknown
}

export async function runFilenameTemplate(
  opts: { filePaths?: string[]; folderPaths?: string[]; dryRun: boolean },
  client: HttpClient = defaultHttp,
  prefix: string = 'loras',
): Promise<FilenameTemplateRunDto> {
  const body: Record<string, unknown> = { dry_run: opts.dryRun }
  if (opts.filePaths?.length) body.file_paths = opts.filePaths
  if (opts.folderPaths?.length) body.folder_paths = opts.folderPaths
  try {
    return await client.post<FilenameTemplateRunDto>(modelApiUrl(prefix, 'apply-filename-template'), { body })
  } catch (err) {
    if (err instanceof ApiError && err.body && typeof err.body === 'object') {
      return err.body as FilenameTemplateRunDto
    }
    throw err
  }
}
