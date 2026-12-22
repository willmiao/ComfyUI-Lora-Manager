import type {
  CivitaiVersion,
  CollectionOverviewResponse,
  ExampleImageFile,
  ExampleImageFilesResponse,
  ExampleMediaMutationResponse,
  ExamplePreviewUpdateResponse,
  FolderIndexResponse,
  FolderNode,
  ImportExampleImagesResponse,
  InitStatusResponse,
  LoraDetailMetadata,
  LoraDetailsResponse,
  LoraListParams,
  LoraMetadataResponse,
  LoraModel,
  ModelListResponse,
  PreviewSource,
  SaveMetadataResponse,
  ScanResponse,
  SettingsResponse,
  SortValue,
  VersionInfoResponse,
} from './types'
import type { HttpClient } from './http'
import { http as defaultHttp } from './http'
import { runtime } from '../runtime/adapter'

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
  if (params.tag_include?.length && params.tag_logic) query.set('tag_logic', params.tag_logic)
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
): Promise<ModelListResponse> {
  const query = buildLoraListQuery(params)
  return client.get<ModelListResponse>(LORA_ENDPOINTS.list, { query, signal })
}

export async function fetchFolderIndex(client: HttpClient = defaultHttp): Promise<FolderIndexResponse> {
  return client.get<FolderIndexResponse>(LORA_ENDPOINTS.folderIndex)
}

export async function fetchLoraDetails(
  nameOrPath: string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
): Promise<LoraDetailsResponse> {
  const query = new URLSearchParams({ name: nameOrPath })
  return client.get<LoraDetailsResponse>(LORA_ENDPOINTS.details, { query, signal })
}

/** Full CivitAI metadata for one file; used when the cache entry needs a refresh. */
export async function fetchLoraMetadata(
  filePath: string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
): Promise<LoraMetadataResponse> {
  const query = new URLSearchParams({ file_path: filePath })
  return client.get<LoraMetadataResponse>(LORA_ENDPOINTS.metadata, { query, signal })
}

/** CivitAI versions for a model. The legacy endpoint returns a bare array. */
export async function fetchCivitaiVersions(
  modelId: number | string,
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
): Promise<CivitaiVersion[]> {
  const data = await client.get<CivitaiVersion[] | { success?: boolean; error?: string }>(
    `${LORA_ENDPOINTS.civitaiVersions}/${encodeURIComponent(String(modelId))}`,
    { signal },
  )
  if (!Array.isArray(data)) {
    throw new Error((data && typeof data === 'object' && data.error) || 'Could not load CivitAI versions')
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
): Promise<ExamplePreviewUpdateResponse> {
  const body: Record<string, unknown> = { model_path: modelPath, image_url: imageUrl, nsfw_level: nsfwLevel }
  if (previewSource) body.preview_source = previewSource
  const data = await client.post<ExamplePreviewUpdateResponse>(LORA_ENDPOINTS.setPreviewFromUrl, { body })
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
): Promise<ExamplePreviewUpdateResponse> {
  const form = new FormData()
  form.append('preview_file', file, filename)
  form.append('model_path', modelPath)
  form.append('nsfw_level', String(nsfwLevel))
  if (previewSource) form.append('preview_source', JSON.stringify(previewSource))
  const data = await client.postForm<ExamplePreviewUpdateResponse>(LORA_ENDPOINTS.replacePreview, form)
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

/** Delete one custom example (file + sidecar entry) by its short id. */
export async function deleteExampleImage(
  modelHash: string,
  shortId: string,
  client: HttpClient = defaultHttp,
): Promise<ExampleMediaMutationResponse> {
  const data = await client.post<ExampleMediaMutationResponse>(LORA_ENDPOINTS.deleteExampleImage, {
    body: { model_hash: modelHash, short_id: shortId },
  })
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

export async function fetchCollectionOverview(client: HttpClient = defaultHttp): Promise<CollectionOverviewResponse> {
  return client.get<CollectionOverviewResponse>(GENERAL_ENDPOINTS.statsOverview)
}

export async function fetchVersionInfo(client: HttpClient = defaultHttp): Promise<VersionInfoResponse> {
  return client.get<VersionInfoResponse>(GENERAL_ENDPOINTS.versionInfo)
}

export async function fetchInitStatus(client: HttpClient = defaultHttp): Promise<InitStatusResponse> {
  return client.get<InitStatusResponse>(GENERAL_ENDPOINTS.initStatus)
}

export async function scanLoras(
  options: { fullRebuild?: boolean; roots?: string[]; folder?: string | null } = {},
  client: HttpClient = defaultHttp,
  signal?: AbortSignal,
): Promise<ScanResponse> {
  const query = new URLSearchParams()
  query.set('full_rebuild', options.fullRebuild ? 'true' : 'false')
  for (const root of options.roots || []) query.append('roots', root)
  if (options.folder) query.set('folder', options.folder)
  return client.get<ScanResponse>(LORA_ENDPOINTS.scan, { query, signal })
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
  client: HttpClient = defaultHttp,
): Promise<SaveMetadataResponse> {
  return client.post<SaveMetadataResponse>(LORA_ENDPOINTS.saveMetadata, {
    body: { file_path: filePath, ...patch },
  })
}

/** Refresh one model's CivitAI metadata by hash/path (`fetch-civitai`). */
export async function fetchModelMetadataRefresh(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<{ success?: boolean; error?: string; [key: string]: unknown }> {
  const data = await client.post<{ success?: boolean; error?: string }>(LORA_ENDPOINTS.fetchCivitai, {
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

export interface ActiveFiltersMirror {
  activeFolder: string | null
  recursiveSearch: boolean
  filters: Record<string, unknown> | null
}

/** Mirror active filters so ComfyUI LoRA autocomplete follows SPA browsing. */
export async function pushLoraActiveFilters(
  payload: ActiveFiltersMirror,
  client: HttpClient = defaultHttp,
): Promise<void> {
  await client.put(LORA_ENDPOINTS.activeFilters, { body: payload })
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
