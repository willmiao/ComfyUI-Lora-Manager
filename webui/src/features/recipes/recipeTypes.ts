export type RecipeAvailabilityFilter = 'ready' | 'missing' | 'deleted'

export interface RecipeLoraEntry {
  name?: string
  modelName?: string
  file_name?: string
  localPath?: string
  strength?: number | string
  weight?: number | string
  hash?: string
  modelId?: number | string | null
  modelVersionId?: number | string | null
  inLibrary?: boolean
  isDeleted?: boolean
  isEarlyAccess?: boolean
  hashInvalid?: boolean
  exclude?: boolean
  preview_url?: string
  size?: number
  base_model?: string
  [key: string]: unknown
}

export interface RecipeCheckpointEntry {
  name?: string
  file_name?: string
  localPath?: string
  hash?: string
  modelId?: number | string | null
  modelVersionId?: number | string | null
  inLibrary?: boolean
  isDeleted?: boolean
  hashInvalid?: boolean
  preview_url?: string
  [key: string]: unknown
}

export interface RecipeGenParams {
  prompt?: string
  negative_prompt?: string
  steps?: number | string
  cfg_scale?: number | string
  sampler?: string
  seed?: number | string
  size?: string
  clip_skip?: number | string
  denoising_strength?: number | string
  [key: string]: unknown
}

export interface RecipeSummary {
  id: string
  title: string
  base_model: string
  tags?: string[]
  loras: RecipeLoraEntry[]
  checkpoint?: RecipeCheckpointEntry | null
  gen_params?: RecipeGenParams
  favorite?: boolean
  preview_nsfw_level?: number
  has_workflow?: boolean
  file_path?: string
  file_url?: string
  folder?: string
  source_path?: string
  width?: number
  height?: number
  modified?: number
  created_date?: number
  modified_formatted?: string
  [key: string]: unknown
}

export interface RecipeDetail extends RecipeSummary {
  workflow?: unknown
  recipe_json_path?: string
  created_date_formatted?: string
}

export interface RecipeListResponse {
  items: RecipeSummary[]
  total: number
  page: number
  page_size: number
  total_pages: number
}

export interface RecipeUpdatePatch {
  title?: string
  tags?: string[]
  base_model?: string
  favorite?: boolean
  preview_nsfw_level?: number
  source_path?: string
  gen_params?: RecipeGenParams
}

export interface RecipePageQuery {
  search: string
  folder: string
  recursive: boolean
  sort: string
  favoritesOnly: boolean
  baseModels: string[]
  tagInclude: string[]
  avail: RecipeAvailabilityFilter[]
  hasWorkflow: boolean
}

export interface ReconnectSuggestion {
  target_name?: string
  file_name?: string
  file_path?: string
  model_name?: string
  base_model?: string
  preview_url?: string
  match_reason?: string
  score?: number
}

export interface RecipeMatchingRecipe {
  id?: string
  title?: string
  file_url?: string
  modified?: number
  created_date?: number
  lora_count?: number
}

export interface RecipeImportAnalysis {
  gen_params?: RecipeGenParams
  loras?: RecipeLoraEntry[]
  checkpoint?: RecipeCheckpointEntry | null
  base_model?: string
  tags?: string[]
  image_base64?: string
  workflow?: unknown
  matching_recipes?: Array<RecipeMatchingRecipe | string>
  preview_nsfw_level?: number
  diagnostics?: Record<string, unknown>
  [key: string]: unknown
}

export interface RecipeImportCandidate {
  key: string
  sourceKey: string
  sourceType: 'url' | 'path' | 'upload'
  source: string
  uploadFile?: File
  previewUrl: string
  analysis: RecipeImportAnalysis
  title: string
  tags: string[]
  baseModel: string
  enabled: boolean
  duplicate: boolean
  matchingRecipes: RecipeMatchingRecipe[]
}

export interface RecipeImportJobSpec {
  candidateKey: string
  sourceType: 'url' | 'path' | 'upload'
  source: string
  uploadFile?: File
  title: string
  tags: string[]
  analysis: RecipeImportAnalysis
  downloadSelectedLoras: RecipeLoraEntry[]
  loraRoot: string
  loraRelativePath: string
  loraUseDefaultPath?: boolean
}

export interface RecipeImportResultItem {
  key: string
  label: string
  ok: boolean
  cancelled: boolean
  skipped: boolean
  error?: string
  sourceUrl?: string
  recipeId?: string
  retryJob?: RecipeImportJobSpec
}

export interface RecipeImportSummary {
  total: number
  succeeded: number
  failed: number
  skipped: number
  cancelled: number
  results: RecipeImportResultItem[]
}

export interface RecipeDirectoryEntry {
  name: string
  path: string
  is_parent?: boolean
}

export interface RecipeBrowseResult {
  success: boolean
  path?: string
  current_path?: string
  parent_path?: string | null
  directories?: RecipeDirectoryEntry[]
  image_files?: Array<{ name: string; path: string; size?: number }>
  error?: string
}

export interface BaseModelFacetOption {
  label: string
  value: string
  count: number
}

export interface RecipeTagFacetOption {
  tag: string
  count: number
}

export interface DeleteRecipesResult {
  success?: boolean
  deleted?: string[]
  failed?: Array<{ id: string; reason?: string }>
  total_deleted?: number
  total_failed?: number
  batch_id?: string | null
  batch_ids?: string[]
  undo_expires_in_ms?: number
}
