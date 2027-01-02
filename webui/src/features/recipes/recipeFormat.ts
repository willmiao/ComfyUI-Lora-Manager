import type { FolderNode } from '@/api/types'
import type { RecipeCheckpointEntry, RecipeGenParams, RecipeLoraEntry, RecipeSummary } from './recipeTypes'

const WEIGHT_EXT_RE = /\.(safetensors|ckpt|pt|bin|gguf|sft)$/i

export function stripWeightExtension(name: string): string {
  return String(name || '').replace(WEIGHT_EXT_RE, '')
}

export function loraDisplayName(lora: RecipeLoraEntry): string {
  const candidate = lora.name || lora.modelName || lora.file_name || lora.localPath || ''
  const base = String(candidate).split(/[/\\]/).pop() || String(candidate)
  return stripWeightExtension(base) || 'LoRA'
}

export function checkpointDisplayName(cp: RecipeCheckpointEntry | null | undefined): string {
  if (!cp) return ''
  const candidate = cp.name || String(cp.modelName || '') || cp.file_name || cp.localPath || 'Checkpoint'
  const base = String(candidate).split(/[/\\]/).pop() || String(candidate)
  return stripWeightExtension(base) || 'Checkpoint'
}

export function loraStrength(lora: RecipeLoraEntry): number {
  const raw = lora.strength ?? lora.weight ?? 1
  const value = Number(raw)
  return Number.isFinite(value) ? value : 1
}

export function formatStrength(value: number): string {
  return String(Math.round(value * 1000) / 1000)
}

export interface RecipeLoraStats {
  total: number
  ready: number
  missing: number
  deleted: number
  nonExcluded: number
  downloadableMissingCount: number
}

export function isLoraInLibrary(lora: RecipeLoraEntry): boolean {
  if (lora.inLibrary !== undefined) return Boolean(lora.inLibrary)
  return Boolean((lora as Record<string, unknown>).existsLocally)
}

export function loraVersionId(lora: RecipeLoraEntry): string | number | null {
  const raw = lora.modelVersionId ?? (lora as Record<string, unknown>).id
  return raw !== undefined && raw !== null && raw !== '' && Number(raw) !== 0 ? (raw as string | number) : null
}

export function isLoraDeleted(lora: RecipeLoraEntry): boolean {
  return Boolean(lora.isDeleted)
}

export function isLoraDownloadableMissing(lora: RecipeLoraEntry): boolean {
  return !isLoraInLibrary(lora) && !isLoraDeleted(lora)
}

/**
 * Entry-level eligibility for direct default-path downloads in recipe detail
 * (LoRA or checkpoint). Broken entries (deleted, unresolvable hash, or lacking
 * both a version id and a hash) are not downloadable and must offer Reconnect.
 */
export function isRecipeResourceDownloadable(entry: {
  name?: string
  inLibrary?: boolean
  isDeleted?: boolean
  hashInvalid?: boolean
  modelVersionId?: unknown
  id?: unknown
  hash?: string
} | null | undefined): boolean {
  if (!entry || entry.inLibrary || entry.isDeleted || entry.hashInvalid) return false
  const rawVersion = entry.modelVersionId ?? entry.id
  const hasVersion = rawVersion !== undefined && rawVersion !== null && String(rawVersion).trim() !== '' && Number(rawVersion) !== 0
  const hasHash = typeof entry.hash === 'string' && Boolean(entry.hash.trim())
  return hasVersion || hasHash
}

export function recipeLoraStats(recipe: Pick<RecipeSummary, 'loras'>): RecipeLoraStats {
  const all = Array.isArray(recipe.loras) ? recipe.loras : []
  const active = all.filter((l) => l && !l.exclude)
  let readyCount = 0
  let missing = 0
  let deleted = 0
  let downloadableMissingCount = 0
  for (const lora of active) {
    if (isLoraInLibrary(lora)) {
      readyCount++
    } else if (isLoraDeleted(lora)) {
      deleted++
    } else {
      missing++
      if (isRecipeResourceDownloadable(lora)) downloadableMissingCount++
    }
  }
  return {
    total: all.length,
    ready: readyCount,
    missing,
    deleted,
    nonExcluded: active.length,
    downloadableMissingCount,
  }
}

export interface ParameterItem {
  key: string
  labelKey: string
  labelFallback: string
  value: string
}

/** Extract displayable non-empty generation parameters with stable ordering. */
export function recipeParameterItems(genParams: RecipeGenParams | undefined): ParameterItem[] {
  if (!genParams || typeof genParams !== 'object') return []
  const defs: Array<{ key: string; labelKey: string; labelFallback: string; raw: unknown }> = [
    { key: 'steps', labelKey: 'webui.detail.paramSteps', labelFallback: 'Steps', raw: genParams.steps },
    { key: 'cfg_scale', labelKey: 'webui.recipes.paramCfg', labelFallback: 'CFG', raw: genParams.cfg_scale ?? (genParams as Record<string, unknown>).cfg },
    { key: 'sampler', labelKey: 'webui.detail.paramSampler', labelFallback: 'Sampler', raw: genParams.sampler ?? (genParams as Record<string, unknown>).sampler_name },
    { key: 'size', labelKey: 'webui.detail.paramSize', labelFallback: 'Size', raw: genParams.size },
    { key: 'seed', labelKey: 'webui.detail.paramSeed', labelFallback: 'Seed', raw: genParams.seed },
  ]
  const out: ParameterItem[] = []
  for (const def of defs) {
    if (def.raw === undefined || def.raw === null || def.raw === '') continue
    const text = String(def.raw).replace('x', ' × ')
    out.push({ key: def.key, labelKey: def.labelKey, labelFallback: def.labelFallback, value: text })
  }
  return out
}

const GEN_PARAM_ALIASES: Record<string, string> = {
  cfg: 'cfg_scale',
  cfgScale: 'cfg_scale',
  Cfg: 'cfg_scale',
  'Cfg scale': 'cfg_scale',
  sampler_name: 'sampler',
  Sampler: 'sampler',
  scheduler: 'sampler',
  clipSkip: 'clip_skip',
  negativePrompt: 'negative_prompt',
  'Negative prompt': 'negative_prompt',
  Steps: 'steps',
  Seed: 'seed',
  Prompt: 'prompt',
  Size: 'size',
}

const SAVE_GEN_KEYS = new Set([
  'prompt',
  'negative_prompt',
  'steps',
  'sampler',
  'cfg_scale',
  'seed',
  'size',
  'clip_skip',
  'denoising_strength',
])

/** Map analysis gen_params aliases to canonical keys persisted by save_recipe. */
export function normalizeGenParamsForSave(raw: RecipeGenParams | undefined): RecipeGenParams {
  if (!raw || typeof raw !== 'object') return {}
  const out: RecipeGenParams = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null || value === '') continue
    const mapped = GEN_PARAM_ALIASES[key] || key
    if (!SAVE_GEN_KEYS.has(mapped)) continue
    if (out[mapped] === undefined || out[mapped] === '') out[mapped] = value
  }
  return out
}

/** Build metadata payload for POST /recipes/save from analysis + edited tags/exclusions. */
export function buildSaveMetadata(
  analysis: Record<string, unknown>,
  loras: RecipeLoraEntry[],
  sourcePath: string,
): Record<string, unknown> {
  // Whitelist persisted fields (Classic parity): never spread raw analysis, which carries
  // image_base64 and any transient `error` / `matching_recipes` fields into metadata JSON.
  const metadata: Record<string, unknown> = {
    base_model: typeof analysis.base_model === 'string' ? analysis.base_model : '',
    loras,
    gen_params: normalizeGenParamsForSave(analysis.gen_params as RecipeGenParams),
    raw_metadata:
      analysis.raw_metadata && typeof analysis.raw_metadata === 'object'
        ? analysis.raw_metadata
        : {},
  }
  if (sourcePath) metadata.source_path = sourcePath
  if (analysis.diagnostics && typeof analysis.diagnostics === 'object') {
    metadata.diagnostics = analysis.diagnostics
  }
  if (analysis.import_info && typeof analysis.import_info === 'object') {
    metadata.import_info = analysis.import_info
  }
  if (analysis.workflow) metadata.workflow = analysis.workflow
  if (analysis.preview_nsfw_level !== undefined && analysis.preview_nsfw_level !== null) {
    metadata.preview_nsfw_level = analysis.preview_nsfw_level
  }
  const genCheckpoint = (analysis.gen_params as Record<string, unknown> | undefined)?.checkpoint
  const checkpoint = analysis.checkpoint || analysis.model || genCheckpoint
  if (checkpoint && typeof checkpoint === 'object') metadata.checkpoint = checkpoint
  return metadata
}

/** Convert Recipe scanner's nested `{ [name]: childMap }` tree into shared FolderNode[]. */
export function recipeFolderTreeToNodes(tree: unknown, countMap?: Map<string, number>): FolderNode[] {
  if (!tree || typeof tree !== 'object' || Array.isArray(tree)) return []
  const build = (level: Record<string, unknown>, prefix: string): FolderNode[] =>
    Object.entries(level || {})
      .sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()))
      .map(([name, children]) => {
        const path = prefix ? `${prefix}/${name}` : name
        return {
          name,
          path,
          count: countMap?.get(path) ?? 0,
          children: build((children && typeof children === 'object' ? children : {}) as Record<string, unknown>, path),
        }
      })
  return build(tree as Record<string, unknown>, '')
}

/** Compute recursive folder counts (each folder includes recipes in its subfolders). */
export function computeFolderCounts(folders: Iterable<string>, recipeFolders: Iterable<string>): Map<string, number> {
  const set = new Set<string>()
  for (const f of folders) {
    const clean = cleanRel(f)
    if (clean) set.add(clean)
  }
  for (const rf of recipeFolders) {
    const clean = cleanRel(rf)
    if (!clean) continue
    const parts = clean.split('/')
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      set.add(acc)
    }
  }
  const counts = new Map<string, number>()
  for (const folder of set) counts.set(folder, 0)
  for (const rf of recipeFolders) {
    const clean = cleanRel(rf)
    for (const folder of set) {
      if (folder === clean || clean.startsWith(`${folder}/`)) counts.set(folder, (counts.get(folder) || 0) + 1)
    }
  }
  return counts
}

export function foldersListToNestedMap(paths: Iterable<string>): Record<string, unknown> {
  const root: Record<string, unknown> = {}
  for (const raw of paths) {
    const clean = cleanRel(raw)
    if (!clean) continue
    let level = root
    for (const part of clean.split('/').filter(Boolean)) {
      if (!level[part] || typeof level[part] !== 'object') level[part] = {}
      level = level[part] as Record<string, unknown>
    }
  }
  return root
}

export function insertFolderNodeIntoTree(nodes: FolderNode[], relPath: string): FolderNode[] {
  const clean = cleanRel(relPath)
  if (!clean) return nodes
  const parts = clean.split('/').filter(Boolean)
  const mergeLevel = (level: FolderNode[], index: number, prefix: string): FolderNode[] => {
    const name = parts[index]!
    const path = prefix ? `${prefix}/${name}` : name
    const idx = level.findIndex((n) => n.path === path)
    if (index === parts.length - 1) {
      if (idx >= 0) return level.map((n, i) => (i === idx ? { ...n } : n))
      return [...level, { name, path, count: 0, children: [] }].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    }
    if (idx >= 0) {
      return level.map((n, i) => (i === idx ? { ...n, children: mergeLevel(n.children || [], index + 1, path) } : n))
    }
    return [
      ...level,
      { name, path, count: 0, children: mergeLevel([], index + 1, path) },
    ].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
  }
  return mergeLevel(nodes, 0, '')
}

export function filterNonEmptyFolderNodes(nodes: FolderNode[]): FolderNode[] {
  const out: FolderNode[] = []
  for (const node of nodes) {
    const children = filterNonEmptyFolderNodes(node.children || [])
    if (node.count > 0 || children.length) {
      out.push({ ...node, children })
    }
  }
  return out
}

export function cleanRel(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : ''
}

/** Distribute items into the currently shortest columns for Masonry layout. */
export function distributeMasonryColumns<T>(
  items: T[],
  columnCount: number,
  weightOf: (item: T) => number,
): T[][] {
  const cols = Math.max(1, Math.floor(columnCount) || 1)
  const buckets: T[][] = Array.from({ length: cols }, () => [])
  const heights = new Array<number>(cols).fill(0)
  for (const item of items) {
    let best = 0
    for (let i = 1; i < cols; i++) {
      if (heights[i]! < heights[best]!) best = i
    }
    buckets[best]!.push(item)
    heights[best] = heights[best]! + Math.max(0.4, weightOf(item))
  }
  return buckets
}

export function masonryAspectRatio(width?: number, height?: number): number {
  if (width && height && width > 0 && height > 0) return width / height
  return 0.8
}

export function joinLoRaRootAndRelative(root: string, rel: string): string {
  const base = String(root || '').replace(/[\\/]+$/, '')
  const sub = cleanRel(rel)
  return sub ? `${base}/${sub}` : base
}

export function mergeTagLists(...lists: Array<string[] | undefined>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const list of lists) {
    for (const raw of list || []) {
      const tag = String(raw || '').trim()
      const key = tag.toLowerCase()
      if (!tag || seen.has(key)) continue
      seen.add(key)
      out.push(tag)
    }
  }
  return out
}

/** Classic-compatible default recipe title: shared recipe title, prompt snippet, then filename stem. */
export function deriveRecipeTitleFromAnalysis(
  analysis: Record<string, unknown>,
  source: string,
  uploadName = '',
): string {
  for (const key of ['title', 'name', 'recipe_name', 'model_name']) {
    const v = analysis[key]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  const genParams = analysis.gen_params as Record<string, unknown> | undefined
  const prompt = typeof genParams?.prompt === 'string' ? genParams.prompt.trim() : ''
  if (prompt) {
    const words = prompt.split(/\s+/).filter(Boolean).slice(0, 10).join(' ')
    // Guard CJK prompts without spaces from dumping the whole prompt into the name.
    const capped = words.length > 80 ? words.slice(0, 80).trimEnd() : words
    if (capped) return capped
  }
  const baseFromPath = (p: string): string => {
    const clean = p.split('?')[0] || p
    const file = clean.split(/[/\\]/).pop() || ''
    return stripWeightExtension(file).replace(/\.(png|jpe?g|webp|avif|mp4|webm)$/i, '').trim()
  }
  if (uploadName) {
    const clean = baseFromPath(uploadName)
    if (clean) return clean
  }
  const fromSource = baseFromPath(source)
  if (fromSource && fromSource.length < 160) return fromSource
  return 'Recipe'
}

export function loraDedupeKey(lora: RecipeLoraEntry): string {
  return String(loraVersionId(lora) || lora.hash || lora.name || lora.file_name || lora.localPath || '')
}

/**
 * Map LoRA entries (raw parser shape with weight/id or enriched shape with strength/modelVersionId)
 * to keys read by persistence_service._normalise_lora_entry.
 */
export function prepareLorasForSave(loras: RecipeLoraEntry[]): RecipeLoraEntry[] {
  return (loras || []).map((lora) => {
    const weight = loraStrength(lora)
    const versionId = loraVersionId(lora) ?? 0
    return {
      ...lora,
      file_name: lora.file_name || (lora.localPath ? String(lora.localPath).split(/[/\\]/).pop() : '') || lora.name || '',
      name: lora.name || lora.modelName || '',
      weight,
      strength: weight,
      id: versionId,
      modelVersionId: versionId,
      isDeleted: Boolean(lora.isDeleted),
      exclude: lora.isDeleted ? true : Boolean(lora.exclude),
    }
  })
}

export interface MissingLoraGroupRow {
  key: string
  sample: RecipeLoraEntry
  name: string
  recipeTitles: string[]
  sizeBytes: number
  earlyAccess: boolean
  deleted: boolean
  /** True when a Civitai download job can be built (versionId or modelId present, not deleted). */
  downloadable: boolean
}

/** Mirror buildMissingLoraDownloadJobs eligibility so UI counts match actual download jobs. */
export function isMissingLoraDirectlyDownloadable(lora: RecipeLoraEntry): boolean {
  if (!isLoraDownloadableMissing(lora)) return false
  return Boolean(loraVersionId(lora) || lora.modelId)
}

/** Aggregate missing non-library LoRAs across enabled recipes, deduped for one download each. */
export function aggregateMissingLoraRows(
  items: Array<{ title: string; analysis: { loras?: RecipeLoraEntry[] } }>,
): MissingLoraGroupRow[] {
  const groups = new Map<string, MissingLoraGroupRow>()
  for (const item of items) {
    for (const lora of item.analysis.loras || []) {
      if (!lora || isLoraInLibrary(lora) || lora.exclude) continue
      const key = loraDedupeKey(lora)
      if (!key) continue
      const directlyDownloadable = isMissingLoraDirectlyDownloadable(lora)
      let row = groups.get(key)
      if (!row) {
        row = {
          key,
          sample: lora,
          name: loraDisplayName(lora),
          recipeTitles: [],
          sizeBytes: Number(lora.size || 0) || 0,
          earlyAccess: Boolean(lora.isEarlyAccess),
          deleted: Boolean(lora.isDeleted),
          downloadable: directlyDownloadable,
        }
        groups.set(key, row)
      } else if (directlyDownloadable) {
        row.downloadable = true
      }
      if (!row.recipeTitles.includes(item.title)) row.recipeTitles.push(item.title)
      if (!lora.isDeleted) row.deleted = false
      if (!row.sizeBytes && Number(lora.size)) row.sizeBytes = Number(lora.size)
      if (lora.isEarlyAccess) row.earlyAccess = true
    }
  }
  const rows = Array.from(groups.values())
  rows.sort((a, b) => (a.deleted === b.deleted ? a.name.localeCompare(b.name) : a.deleted ? 1 : -1))
  return rows
}
