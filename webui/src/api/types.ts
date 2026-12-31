/** API contract types for the LoRA Library slice. See docs/webui-rewrite/contracts.md. */

export type LoraSubtype = 'lora' | 'locon' | 'dora' | (string & {})

export interface LoraModel {
  model_name: string
  file_name: string
  preview_url?: string | null
  preview_nsfw_level?: number | null
  width?: number | null
  height?: number | null
  recipe_data?: Record<string, unknown> | null
  base_model?: string | null
  folder?: string
  sha256?: string
  hash_status?: string
  file_path: string
  file_size?: number
  modified?: number
  active?: boolean
  activation_namespace?: string
  activation_aliases?: Record<string, string>
  entries?: Array<{
    key: string
    effective_key?: string
    values_count?: number
    source_path?: string
    reference_problem?: string | null
    [key: string]: unknown
  }>
  entry_count?: number
  value_count?: number
  errors?: string[]
  unsupported_files?: string[]
  wildcard_format?: string
  workflow_format?: string
  node_count?: number
  node_classes?: string[]
  model_refs?: string[]
  tags?: string[]
  from_civitai?: boolean
  usage_count?: number
  usage_tips?: string
  notes?: string
  favorite?: boolean
  exclude?: boolean
  update_available?: boolean
  skip_metadata_refresh?: boolean
  sub_type?: LoraSubtype
  civitai?: CivitaiInfo | null
  auto_tags?: string[]
  version_count?: number | null
  quantization?: string | null
  quantization_source?: string | null
  /** True when the legacy-format badge applies: a pre-1.6 torch checkpoint in ComfyUI plugin mode on PyTorch 2.16+. */
  legacy_format?: boolean
  source_platform?: string
  source_url?: string
  source_model_id?: string
  source_version_id?: string
  hf_url?: string
  civitai_host?: string
  download_backend?: string
  aria2c_path?: string
  proxy_enabled?: boolean
  proxy_type?: string
  proxy_host?: string
  proxy_port?: string | number
  proxy_username?: string
  proxy_password_set?: boolean
  backup_auto_enabled?: boolean
  backup_retention_count?: number | string
  send_to_workflow_exclusions?: { node_classes?: string[]; title_patterns?: string[] } | string
  [key: string]: unknown
}

export interface ModelListResponse {
  items: LoraModel[]
  total: number
  page: number
  page_size: number
  total_pages: number
}

export interface ModelListPathsResponse {
  paths: string[]
  total: number
}

export interface FolderIndexItem {
  relative_path: string
  model_name: string
}

export interface FolderIndexNode {
  count: number
  folders: Record<string, FolderIndexNode>
  items?: FolderIndexItem[]
}

export interface FolderIndexResponse {
  success: boolean
  root: FolderIndexNode
}

export interface FolderNode {
  name: string
  path: string
  count: number
  children: FolderNode[]
}

export interface SettingsResponse {
  success: boolean
  settings: AppSettings
  messages?: unknown[]
}

export interface LlmProviderProfile {
  id: string
  name: string
  api_base: string
  model_list_url?: string
  model_list_auth?: boolean
}

export interface AppSettings {
  language?: string
  dismissed_banners?: string[]
  model_name_display?: 'model_name' | 'file_name' | string
  display_density?: 'default' | 'medium' | 'compact' | string
  show_quantization_on_card?: boolean
  blur_mature_content?: boolean
  strip_lora_on_copy?: boolean
  mature_blur_level?: 'PG13' | 'R' | 'X' | 'XXX' | string
  card_blur_amount?: number
  autoplay_video_previews?: boolean
  card_preview_cycle?: boolean
  card_preview_cycle_interval?: number
  group_by_model?: boolean
  show_only_sfw?: boolean
  standalone_mode?: boolean
  sidecar_storage_mode?: 'alongside' | 'centralized' | string
  example_images_path?: string
  example_images_open_uri_template?: string
  llm_configured?: boolean
  llm_provider?: string
  llm_model?: string
  llm_api_base?: string
  llm_api_key_set?: boolean
  llm_provider_profiles?: LlmProviderProfile[]
  civitai_api_key_set?: boolean
  huggingface_api_key_set?: boolean
  settings_file?: string
  auto_download_example_images?: boolean
  optimize_example_images?: boolean
  example_images_open_mode?: string
  example_images_local_root?: string
  unsorted_fallback_enabled?: boolean
  unsorted_fallback_folder?: string
  backup_path?: string
  download_filename_templates?: Record<string, unknown> | string
  download_path_templates?: Record<string, unknown> | string
  [key: string]: unknown
}

export interface CollectionOverview {
  total_models: number
  lora_count: number
  checkpoint_count: number
  embedding_count: number
  total_size: number
  lora_size?: number
  checkpoint_size?: number
  embedding_size?: number
  total_generations?: number
  unused_loras?: number
  unused_checkpoints?: number
  unused_embeddings?: number
  [key: string]: unknown
}

export interface CollectionOverviewResponse {
  success: boolean
  data: CollectionOverview
}

export interface VersionInfoResponse {
  success: boolean
  version: string
  has_git?: boolean
}

export interface InitScannerState {
  pageType: string
  ready: boolean
  state: 'ready' | 'initializing' | 'error' | 'pending' | string
  initializing?: boolean
  error?: string
  stage?: string
  progress?: number
  processed?: number
  total?: number
  bytes_done?: number
  bytes_total?: number
}

export interface InitStatusResponse {
  status: 'complete' | 'initializing' | 'error' | string
  progress?: number
  details?: string
  awaiting_first_scan?: boolean
  initial_scan_completed?: boolean
  scanners?: Record<string, InitScannerState>
}

export interface FirstRunRootInfo {
  path: string
  exists: boolean
}

export interface FirstRunLibraryInfo {
  roots: FirstRunRootInfo[]
  file_count: number
  total_bytes: number
}

export interface FirstRunInfoResponse {
  status: string
  loras?: FirstRunLibraryInfo
  checkpoints?: FirstRunLibraryInfo
  embeddings?: FirstRunLibraryInfo
  other?: FirstRunLibraryInfo
  workflows?: FirstRunLibraryInfo
  wildcards?: FirstRunLibraryInfo
  file_count?: number
  total_bytes?: number
  estimated_seconds?: number
  sidecar_storage_mode?: string
  sidecar_storage_path?: string
  standalone?: boolean
}

export interface FirstScanStartResult {
  status: 'scanning' | 'already_running' | 'completed' | 'deferred' | string
  tasks?: number
}

export interface ResumeInitialScanResult {
  status: 'scanning' | 'already_running' | 'completed' | string
  started: string[]
}

export interface MetadataFetchCandidatesResponse {
  success?: boolean
  counts?: Record<string, number>
}

export interface ScanResponse {
  status?: string
  message?: string
  [key: string]: unknown
}

export interface SaveMetadataResponse {
  success?: boolean
  auto_tags?: string[]
  [key: string]: unknown
}

export type SortValue =
  | 'name:asc'
  | 'name:desc'
  | 'date:desc'
  | 'date:asc'
  | 'published:desc'
  | 'published:asc'
  | 'size:desc'
  | 'size:asc'
  | 'usage:desc'
  | 'usage:asc'
  | 'tag_order:asc'
  | 'tag_order:desc'
  | 'versions_count:desc'
  | 'versions_count:asc'
  | 'loras_count:desc'
  | 'loras_count:asc'
  | 'opened:desc'
  | 'random'
  | `random:${string}`

export interface LoraListParams {
  page?: number
  page_size?: number
  sort_by?: SortValue | string
  folder?: string | null
  recursive?: boolean
  search?: string
  fuzzy?: boolean
  favorites_only?: boolean
  update_available_only?: boolean
  group_by_model?: boolean
  search_filename?: boolean
  search_modelname?: boolean
  search_tags?: boolean
  search_creator?: boolean
  search_trigger_words?: boolean
  base_model?: string[]
  model_type?: string[]
  tag_include?: string[]
  tag_exclude?: string[]
  tag_logic?: 'any' | 'all'
  auto_tag_include?: string[]
  auto_tag_exclude?: string[]
  credit_required?: boolean
  allow_selling_generated_content?: boolean
  license_permission?: string[]
  civitai_model_id?: string | number
  lora_availability?: string[]
  has_workflow?: boolean
}

export interface CivitaiImage {
  url: string
  /** Present on custom imports: the short id used by `custom_<id>.<ext>`. */
  id?: string
  /** Explicit local basename inside the model's example folder (decoupled from index). */
  localFile?: string
  /** True for locally retained example images that disappeared from remote `images`. */
  archivedFromCivitai?: boolean
  nsfwLevel?: number
  width?: number
  height?: number
  type?: string
  hash?: string
  meta?: Record<string, unknown> | null
  metadata?: unknown
  hasMeta?: boolean
  hasPositivePrompt?: boolean
  [key: string]: unknown
}

export interface CivitaiCreator {
  username?: string
  image?: string
  [key: string]: unknown
}

export interface CivitaiInfo {
  id?: number
  modelId?: number
  model_id?: number
  name?: string
  baseModel?: string
  description?: string
  trainedWords?: string[]
  images?: CivitaiImage[]
  customImages?: CivitaiImage[]
  creator?: CivitaiCreator
  createdAt?: string
  updatedAt?: string
  publishedAt?: string
  model?: {
    name?: string
    type?: string
    description?: string
    tags?: string[]
    [key: string]: unknown
  }
  [key: string]: unknown
}

/** Persisted provenance of the local preview file in `.metadata.json`. */
export interface PreviewSource {
  type: 'civitai' | 'custom' | 'upload' | 'external'
  /** Position in `civitai.images` when `type` is `civitai`. */
  index?: number
  /** Custom example id when `type` is `custom`. */
  id?: string
  url?: string
}

export interface LoraDetailMetadata {
  model_name?: string
  file_name?: string
  file_path?: string
  folder?: string
  base_model?: string | null
  tags?: string[]
  sha256?: string
  hash_status?: string
  preview_url?: string | null
  preview_nsfw_level?: number | null
  preview_source?: PreviewSource | null
  favorite?: boolean
  update_available?: boolean
  notes?: string
  usage_tips?: string | Record<string, unknown>
  size?: number
  modified?: number
  sub_type?: LoraSubtype | null
  quantization?: string
  source_platform?: string
  source_url?: string
  source_model_id?: string
  source_version_id?: string
  hf_url?: string
  autov3?: string
  exclude?: boolean
  skip_metadata_refresh?: boolean
  description?: string
  modelDescription?: string
  license_flags?: number
  civitai?: CivitaiInfo | null
  [key: string]: unknown
}

export interface LoraDetailsResponse {
  success: boolean
  metadata: LoraDetailMetadata
  use_new_license_icons?: boolean
}

export interface LoraMetadataResponse {
  success: boolean
  metadata: Record<string, unknown> | null
  partial?: boolean
  offline?: boolean
}

export interface CivitaiVersion {
  id: number
  modelId?: number
  name?: string
  baseModel?: string
  createdAt?: string
  publishedAt?: string
  updatedAt?: string
  description?: string
  trainedWords?: string[]
  nsfwLevel?: number
  stats?: {
    downloadCount?: number
    thumbsUpCount?: number
    [key: string]: unknown
  }
  files?: Array<Record<string, unknown>>
  [key: string]: unknown
}

export interface ExampleImageFile {
  name: string
  path: string
  extension: string
  is_video: boolean
}

export interface ExampleImageFilesResponse {
  success: boolean
  files: ExampleImageFile[]
  error?: string
}

export interface ExamplePreviewUpdateResponse {
  success: boolean
  preview_url?: string
  preview_nsfw_level?: number
  preview_source?: PreviewSource | null
  error?: string
}

export interface ExampleMediaMutationResponse {
  success: boolean
  error?: string
  regular_images?: CivitaiImage[]
  custom_images?: CivitaiImage[]
  model_hash?: string
  model_file_path?: string
}

export interface ImportExampleImagesResponse extends ExampleMediaMutationResponse {
  message?: string
  files?: ExampleImageFile[]
  errors?: string[]
}
