/** API contract types for the LoRA Library slice. See docs/webui-rewrite/contracts.md. */

export type LoraSubtype = 'lora' | 'locon' | 'dora' | (string & {})

export interface CivitaiCreator {
  username?: string
  [key: string]: unknown
}

export interface CivitaiInfo {
  id?: number
  modelId?: number
  model_id?: number
  name?: string
  creator?: CivitaiCreator
  [key: string]: unknown
}

export interface LoraModel {
  model_name: string
  file_name: string
  preview_url?: string | null
  preview_nsfw_level?: number | null
  base_model?: string | null
  folder?: string
  sha256?: string
  hash_status?: string
  file_path: string
  file_size?: number
  modified?: number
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
  quantization?: string
  quantization_source?: string | null
  source_platform?: string
  source_url?: string
  source_model_id?: string
  source_version_id?: string
  hf_url?: string
  [key: string]: unknown
}

export interface ModelListResponse {
  items: LoraModel[]
  total: number
  page: number
  page_size: number
  total_pages: number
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

export interface AppSettings {
  language?: string
  model_name_display?: 'model_name' | 'file_name' | string
  display_density?: 'default' | 'medium' | 'compact' | string
  card_info_display?: string
  show_version_on_card?: boolean
  show_quantization_on_card?: boolean
  blur_mature_content?: boolean
  mature_blur_level?: 'PG13' | 'R' | 'X' | 'XXX' | string
  card_blur_amount?: number
  autoplay_video_previews?: boolean
  card_preview_cycle?: boolean
  card_preview_cycle_interval?: number
  group_by_model?: boolean
  model_card_footer_action?: string
  show_only_sfw?: boolean
  standalone_mode?: boolean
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

export interface InitStatusResponse {
  status: 'complete' | 'initializing' | 'error' | string
  progress?: number
  details?: string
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
  | 'random'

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
}
