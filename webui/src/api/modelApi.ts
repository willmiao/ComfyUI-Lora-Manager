import * as loraApi from './lora'
import { http as defaultHttp, type HttpClient } from './http'
import { bindRecipeModelApi } from './recipeModelApi'
import type {
  CivitaiVersion,
  ExamplePreviewUpdateResponse,
  FolderIndexResponse,
  FolderNode,
  LoraDetailsResponse,
  LoraListParams,
  LoraMetadataResponse,
  LoraModel,
  ModelListPathsResponse,
  ModelListResponse,
  PreviewSource,
  ScanResponse,
  SortValue,
} from './types'

/**
 * API prefix of a model collection under `/api/lm/<prefix>/...`
 * (`loras`, `checkpoints`, `embeddings`, and future `other` / ...).
 * Kept as an open string so future model pages do not require editing a union type.
 */
export type ModelApiPrefix = string

/** Backend `model_types` value used for example-image download jobs. */
export function defaultModelTypeForPrefix(prefix: string): string {
  switch (prefix) {
    case 'loras':
      return 'lora'
    case 'checkpoints':
      return 'checkpoint'
    case 'embeddings':
      return 'embedding'
    default: {
      const clean = (prefix || 'lora').replace(/s$/, '')
      return clean || 'lora'
    }
  }
}

type AnyFn = (...args: never[]) => unknown

/**
 * Invoke a lora.ts wrapper bound to this client's prefix.
 *
 * For the default `'loras'` prefix the legacy argument list is preserved verbatim
 * (so existing unit-test call-arity assertions keep holding). For other prefixes
 * the trailing routing arguments are appended.
 */
function trimTrailingUndefined(args: unknown[]): unknown[] {
  let end = args.length
  while (end > 0 && args[end - 1] === undefined) end--
  return args.slice(0, end)
}

function callBound<R>(
  prefix: string,
  fn: (...args: never[]) => R,
  legacyArgs: unknown[],
  routedSuffix: unknown[],
): R {
  const args = (prefix === 'loras' ? trimTrailingUndefined(legacyArgs) : [...legacyArgs, ...routedSuffix]) as never[]
  return fn(...args)
}

export interface ModelApi {
  readonly prefix: ModelApiPrefix
  readonly modelType: string

  list(params: LoraListParams, signal?: AbortSignal): Promise<ModelListResponse>
  /** Every matching item key (file path, or recipe id for recipes) without card payloads. */
  listPaths(params: LoraListParams, signal?: AbortSignal): Promise<ModelListPathsResponse>
  excludedList(
    opts?: { page?: number; pageSize?: number; search?: string; sortBy?: SortValue },
  ): Promise<{ items: LoraModel[]; total: number; total_pages: number; page: number }>
  folderIndex(options?: { useActiveFilters?: boolean; includeItems?: boolean }): Promise<FolderIndexResponse>
  details(name: string, signal?: AbortSignal): Promise<LoraDetailsResponse>
  metadata(filePath: string, signal?: AbortSignal): Promise<LoraMetadataResponse>
  scan(
    options?: { fullRebuild?: boolean; roots?: string[]; folder?: string | null },
    signal?: AbortSignal,
  ): Promise<ScanResponse>

  saveMetadata(
    filePath: string,
    patch: Parameters<typeof loraApi.saveModelMetadata>[1],
  ): ReturnType<typeof loraApi.saveModelMetadata>
  calculateHash(filePath: string): ReturnType<typeof loraApi.calculateModelHash>
  renameFile(filePath: string, newFileNameStem: string): ReturnType<typeof loraApi.renameModelFile>
  deleteModel(filePath: string): Promise<loraApi.DeleteResponse>
  bulkDelete(filePaths: string[]): Promise<loraApi.DeleteResponse>
  undoDelete(batchId: string): Promise<Record<string, unknown>>
  setExcluded(filePath: string, excluded: boolean): Promise<Record<string, unknown>>

  addTags(filePath: string, tags: string[]): Promise<Record<string, unknown>>
  moveModel(filePath: string, targetPath: string, useDefaultPaths?: boolean): Promise<loraApi.MoveResult>
  moveModelsBulk(filePaths: string[], targetPath: string, useDefaultPaths?: boolean): Promise<loraApi.BulkMoveSummary>

  createFolder(absFolderPath: string): Promise<Record<string, unknown>>
  renameFolder(absFolderPath: string, newName: string): Promise<loraApi.RenameFolderResponse>
  deleteFolder(folderPath: string, dryRun: boolean): Promise<loraApi.DeleteFolderResultDto>
  forgetFolder(relFolder: string): Promise<{ success?: boolean; code?: string; error?: string; folder?: string }>
  resolveFolder(relFolder: string): ReturnType<typeof loraApi.resolveFolderOnDisk>

  roots(): Promise<loraApi.LoraRootsResponse>
  unifiedTree(): Promise<FolderNode[]>
  allFolders(): Promise<string[]>
  baseModels(): Promise<loraApi.BaseModelOption[]>
  modelTypes(limit?: number): Promise<loraApi.ModelTypeFacetOption[]>
  topTags(limit?: number, signal?: AbortSignal): Promise<loraApi.TagFacetOption[]>
  searchTags(query: string, limit?: number, signal?: AbortSignal): Promise<loraApi.TagFacetOption[]>

  setPreviewFromUrl(
    modelPath: string,
    imageUrl: string,
    nsfwLevel: number,
    previewSource?: PreviewSource,
  ): Promise<ExamplePreviewUpdateResponse>
  replacePreview(
    modelPath: string,
    file: Blob,
    nsfwLevel: number,
    filename?: string,
    previewSource?: PreviewSource,
  ): Promise<ExamplePreviewUpdateResponse>

  fetchMetadataRefresh(filePath: string): ReturnType<typeof loraApi.fetchModelMetadataRefresh>
  fetchAllCivitaiMetadata(): Promise<loraApi.FetchAllMetadataResult>
  relinkCivitai(
    filePath: string,
    input: { modelId: number; modelVersionId?: number | null; source?: 'civarchive' },
  ): Promise<Record<string, unknown>>

  refreshUpdates(
    body?: {
      model_ids?: Array<string | number>
      folder_path?: string
      force?: boolean
      task_id?: string
    },
  ): ReturnType<typeof loraApi.refreshLoraUpdates>
  fetchMissingLicenses(): ReturnType<typeof loraApi.fetchMissingLoraLicenses>
  updateVersionsRecord(modelId: number, refresh?: boolean): Promise<loraApi.UpdateVersionRecord>
  setModelUpdateIgnored(modelId: number, shouldIgnore: boolean): Promise<loraApi.UpdateVersionRecord | null>
  setVersionUpdateIgnored(
    modelId: number,
    versionId: number,
    shouldIgnore: boolean,
  ): Promise<loraApi.UpdateVersionRecord | null>

  civitaiVersions(modelId: number | string, signal?: AbortSignal): Promise<CivitaiVersion[]>
  civitaiVersionsWithSource(modelId: number | string, source?: 'civarchive'): Promise<CivitaiVersion[]>
  civitaiVersionById(versionId: number | string): Promise<Record<string, unknown>>

  pushActiveFilters(payload: loraApi.ActiveFiltersMirror): Promise<void>
  findDuplicates(
    opts?: Parameters<typeof loraApi.fetchDuplicateGroups>[0],
    signal?: AbortSignal,
  ): Promise<{ groups: loraApi.DuplicateGroup[]; count: number }>
  verifyDuplicates(filePaths: string[]): Promise<loraApi.VerifyDuplicatesResult>
  autoOrganize(opts: {
    dryRun: boolean
    filePaths?: string[]
    exclusionPatterns?: string[]
  }): Promise<loraApi.AutoOrganizeResultDto>
  cancelTask(): Promise<void>
  runFilenameTemplate(opts: {
    filePaths?: string[]
    folderPaths?: string[]
    dryRun: boolean
  }): Promise<loraApi.FilenameTemplateRunDto>

  startExampleImagesDownload(hashes: string[], force?: boolean): Promise<Record<string, unknown>>

  /** ComfyUI-relative path(s) for a file name stem, resolved via `/{prefix}/relative-paths`. */
  relativePaths(search: string, limit?: number, client?: HttpClient): Promise<string[]>
}

const clientCache = new Map<string, ModelApi>()

/** Create (or reuse) a model API client bound to `/api/lm/<prefix>`. */
export function createModelApi(prefix: string): ModelApi {
  const clean = (prefix || 'loras').trim().replace(/^\/+|\/+$/g, '') || 'loras'
  const cached = clientCache.get(clean)
  if (cached) return cached
  const api = buildModelApi(clean)
  clientCache.set(clean, api)
  return api
}

function buildModelApi(prefix: string): ModelApi {
  const route = (fn: AnyFn, legacyArgs: unknown[], suffixArgs: unknown[]): unknown =>
    callBound(prefix, fn, legacyArgs, suffixArgs)

  const baseApi: ModelApi = {
    prefix,
    modelType: defaultModelTypeForPrefix(prefix),

    list: (params, signal) =>
      route(loraApi.fetchLoras, [params, undefined, signal], [prefix]) as Promise<ModelListResponse>,
    listPaths: (params, signal) =>
      route(loraApi.fetchModelListPaths, [params, undefined, signal], [prefix]) as Promise<ModelListPathsResponse>,
    excludedList: (opts = {}) =>
      route(
        loraApi.fetchExcludedLoras,
        [opts.page ?? 1, opts.pageSize ?? 100, opts.search ?? '', opts.sortBy ?? 'name:asc', undefined],
        [prefix],
      ) as ReturnType<ModelApi['excludedList']>,
    folderIndex: (options) =>
      route(loraApi.fetchFolderIndex, [undefined, options], [prefix]) as Promise<FolderIndexResponse>,
    details: (name, signal) =>
      route(loraApi.fetchLoraDetails, [name, undefined, signal], [prefix]) as Promise<LoraDetailsResponse>,
    metadata: (filePath, signal) =>
      route(loraApi.fetchLoraMetadata, [filePath, undefined, signal], [prefix]) as Promise<
        LoraMetadataResponse
      >,
    scan: (options = {}, signal) =>
      route(loraApi.scanLoras, [options, undefined, signal], [prefix]) as Promise<ScanResponse>,

    saveMetadata: (filePath, patch) =>
      (prefix === 'loras'
        ? loraApi.saveModelMetadata(filePath, patch)
        : loraApi.saveModelMetadata(filePath, patch, prefix)) as ReturnType<typeof loraApi.saveModelMetadata>,
    calculateHash: (filePath) => loraApi.calculateModelHash(filePath, prefix),
    renameFile: (filePath, newFileNameStem) =>
      route(loraApi.renameModelFile, [filePath, newFileNameStem, undefined], [prefix]) as ReturnType<
        typeof loraApi.renameModelFile
      >,
    deleteModel: (filePath) =>
      route(loraApi.deleteModelByPath, [filePath, undefined], [prefix]) as Promise<loraApi.DeleteResponse>,
    bulkDelete: (filePaths) =>
      route(loraApi.bulkDeleteModelsByPath, [filePaths, undefined], [prefix]) as Promise<loraApi.DeleteResponse>,
    undoDelete: (batchId) => loraApi.undoDeleteBatch(batchId),
    setExcluded: (filePath, excluded) =>
      route(loraApi.setModelExcluded, [filePath, excluded, undefined], [prefix]) as Promise<
        Record<string, unknown>
      >,

    addTags: (filePath, tags) =>
      route(loraApi.addModelTags, [filePath, tags, undefined], [prefix]) as Promise<Record<string, unknown>>,
    moveModel: (filePath, targetPath, useDefaultPaths = false) =>
      route(loraApi.moveModelToFolder, [filePath, targetPath, useDefaultPaths, undefined], [prefix]) as Promise<
        loraApi.MoveResult
      >,
    moveModelsBulk: (filePaths, targetPath, useDefaultPaths = false) =>
      route(loraApi.moveModelsToFolderBulk, [filePaths, targetPath, useDefaultPaths, undefined], [
        prefix,
      ]) as Promise<loraApi.BulkMoveSummary>,

    createFolder: (absFolderPath) =>
      route(loraApi.createModelFolder, [absFolderPath, undefined], [prefix]) as Promise<Record<string, unknown>>,
    renameFolder: (absFolderPath, newName) =>
      route(loraApi.renameModelFolder, [absFolderPath, newName, undefined], [prefix]) as Promise<
        loraApi.RenameFolderResponse
      >,
    deleteFolder: (folderPath, dryRun) =>
      route(loraApi.deleteFolderByPath, [folderPath, dryRun, undefined], [prefix]) as Promise<
        loraApi.DeleteFolderResultDto
      >,
    forgetFolder: (relFolder) =>
      route(loraApi.forgetModelFolder, [relFolder, undefined], [prefix]) as ReturnType<
        ModelApi['forgetFolder']
      >,
    resolveFolder: (relFolder) =>
      route(loraApi.resolveFolderOnDisk, [relFolder, undefined], [prefix]) as ReturnType<
        typeof loraApi.resolveFolderOnDisk
      >,

    roots: () => route(loraApi.fetchLoraRoots, [undefined], [prefix]) as Promise<loraApi.LoraRootsResponse>,
    unifiedTree: () =>
      route(loraApi.fetchUnifiedFolderNodes, [undefined], [prefix]) as Promise<FolderNode[]>,
    allFolders: () => route(loraApi.fetchAllFolderPaths, [undefined], [prefix]) as Promise<string[]>,
    baseModels: () =>
      route(loraApi.fetchBaseModels, [undefined], [prefix]) as Promise<loraApi.BaseModelOption[]>,
    modelTypes: (limit = 20) =>
      route(loraApi.fetchLoraModelTypes, [limit, undefined], [prefix]) as Promise<
        loraApi.ModelTypeFacetOption[]
      >,
    topTags: (limit = 20, signal) =>
      route(loraApi.fetchLoraTopTags, [limit, undefined, signal], [prefix]) as Promise<
        loraApi.TagFacetOption[]
      >,
    searchTags: (query, limit = 20, signal) =>
      route(loraApi.searchLoraTags, [query, limit, undefined, signal], [prefix]) as Promise<
        loraApi.TagFacetOption[]
      >,

    setPreviewFromUrl: (modelPath, imageUrl, nsfwLevel, previewSource) =>
      route(loraApi.setPreviewFromUrl, [modelPath, imageUrl, nsfwLevel, undefined, previewSource], [
        prefix,
      ]) as Promise<ExamplePreviewUpdateResponse>,
    replacePreview: (modelPath, file, nsfwLevel, filename = 'preview.jpg', previewSource) =>
      route(loraApi.replacePreview, [modelPath, file, nsfwLevel, filename, undefined, previewSource], [
        prefix,
      ]) as Promise<ExamplePreviewUpdateResponse>,

    fetchMetadataRefresh: (filePath) =>
      route(loraApi.fetchModelMetadataRefresh, [filePath, undefined], [prefix]) as ReturnType<
        typeof loraApi.fetchModelMetadataRefresh
      >,
    fetchAllCivitaiMetadata: () =>
      route(loraApi.fetchAllCivitaiMetadata, [undefined], [prefix]) as Promise<loraApi.FetchAllMetadataResult>,
    relinkCivitai: (filePath, input) =>
      route(loraApi.relinkModelCivitai, [filePath, input, undefined], [prefix]) as Promise<
        Record<string, unknown>
      >,

    refreshUpdates: (body = {}) =>
      route(loraApi.refreshLoraUpdates, [body, undefined], [prefix]) as ReturnType<
        typeof loraApi.refreshLoraUpdates
      >,
    fetchMissingLicenses: () =>
      route(loraApi.fetchMissingLoraLicenses, [undefined], [prefix]) as ReturnType<
        typeof loraApi.fetchMissingLoraLicenses
      >,
    updateVersionsRecord: (modelId, refresh = false) =>
      route(loraApi.fetchLoraUpdateVersionsRecord, [modelId, refresh, undefined], [prefix]) as Promise<
        loraApi.UpdateVersionRecord
      >,
    setModelUpdateIgnored: (modelId, shouldIgnore) =>
      route(loraApi.setModelUpdateIgnored, [modelId, shouldIgnore, undefined], [prefix]) as Promise<
        loraApi.UpdateVersionRecord | null
      >,
    setVersionUpdateIgnored: (modelId, versionId, shouldIgnore) =>
      route(loraApi.setVersionUpdateIgnored, [modelId, versionId, shouldIgnore, undefined], [
        prefix,
      ]) as Promise<loraApi.UpdateVersionRecord | null>,

    civitaiVersions: (modelId, signal) =>
      route(loraApi.fetchCivitaiVersions, [modelId, undefined, signal], [prefix]) as Promise<
        CivitaiVersion[]
      >,
    civitaiVersionsWithSource: (modelId, source) =>
      route(loraApi.fetchCivitaiVersionsWithSource, [modelId, source, undefined], [
        prefix,
      ]) as Promise<CivitaiVersion[]>,
    civitaiVersionById: (versionId) =>
      route(loraApi.fetchCivitaiVersionById, [versionId, undefined], [prefix]) as Promise<
        Record<string, unknown>
      >,

    pushActiveFilters: (payload) =>
      route(loraApi.pushLoraActiveFilters, [payload, undefined], [prefix]) as Promise<void>,
    findDuplicates: (opts = {}, signal) =>
      route(loraApi.fetchDuplicateGroups, [opts, undefined, signal], [prefix]) as Promise<{
        groups: loraApi.DuplicateGroup[]
        count: number
      }>,
    verifyDuplicates: (filePaths) =>
      route(loraApi.verifyDuplicateHashes, [filePaths, undefined], [prefix]) as Promise<
        loraApi.VerifyDuplicatesResult
      >,
    autoOrganize: (opts) =>
      route(loraApi.autoOrganizeLoras, [opts, undefined], [prefix]) as Promise<loraApi.AutoOrganizeResultDto>,
    cancelTask: () => route(loraApi.cancelCurrentLoraTask, [undefined], [prefix]) as Promise<void>,
    runFilenameTemplate: (opts) =>
      route(loraApi.runFilenameTemplate, [opts, undefined], [prefix]) as Promise<loraApi.FilenameTemplateRunDto>,

    startExampleImagesDownload: (hashes, force = false) =>
      prefix === 'loras'
        ? loraApi.startExampleImagesDownload(hashes, force)
        : loraApi.startExampleImagesDownload(hashes, force, undefined, defaultModelTypeForPrefix(prefix)),

    relativePaths: async (search, limit = 10, client = defaultHttp) => {
      const data = await client.get<{ relative_paths?: unknown }>(
        `/api/lm/${encodeURIComponent(prefix)}/relative-paths`,
        { query: new URLSearchParams({ search, limit: String(limit) }) },
      )
      return Array.isArray(data?.relative_paths)
        ? data.relative_paths.filter((p): p is string => typeof p === 'string' && Boolean(p))
        : []
    },
  }
  return prefix === 'recipes' ? bindRecipeModelApi(baseApi) : baseApi
}

/** Convenience alias for optional chaining on an optional client. */
export function resolveModelApi(apiOrPrefix: ModelApi | string | undefined): ModelApi {
  if (apiOrPrefix && typeof apiOrPrefix === 'object') return apiOrPrefix
  return createModelApi(typeof apiOrPrefix === 'string' ? apiOrPrefix : 'loras')
}

export type ModelApiModel = LoraModel
