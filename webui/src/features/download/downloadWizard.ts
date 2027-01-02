import { t } from '@/i18n'

export type DownloadSourceFamily = 'civitai' | 'external'

export interface ParsedDownloadUrl {
  rawUrl: string
  family: DownloadSourceFamily
  modelId?: string
  modelVersionId?: string | null
  fileId?: string | null
  source?: 'civarchive'
  platform?: string
  repo?: string
  revision?: string
  preselectFilename?: string
}

export interface ParsedDownloadBatch {
  items: ParsedDownloadUrl[]
  errors: Array<{ line: string; error: string }>
}

export type DownloadWizardPrefix = 'loras' | 'checkpoints' | 'embeddings' | 'other'

/** Restrict a page/resource kind to a model library prefix that has a download modal endpoint. */
export function normalizeDownloadWizardPrefix(value: unknown): DownloadWizardPrefix {
  const s = String(value || '').trim()
  if (s === 'checkpoints' || s === 'embeddings' || s === 'other') return s
  return 'loras'
}

/** Map a Civitai model-level `type` to its target library prefix (null if unsupported by download). */
export function libraryPrefixForCivitaiType(civitaiType: unknown): DownloadWizardPrefix | null {
  const tVal = String(civitaiType || '').trim().toLowerCase()
  if (!tVal) return null
  if (tVal === 'lora' || tVal === 'locon' || tVal === 'dora') return 'loras'
  if (tVal === 'checkpoint' || tVal === 'unet') return 'checkpoints'
  if (tVal === 'textualinversion') return 'embeddings'
  if (['vae', 'upscaler', 'textencoder', 'clip', 'clipvision', 'controlnet', 'other'].includes(tVal)) return 'other'
  return null
}

/** `model_type` sent to `/api/lm/download/routing`, matching classic DownloadManager page semantics. */
export function downloadWizardRoutingModelType(prefix: DownloadWizardPrefix): string {
  switch (prefix) {
    case 'checkpoints':
      return 'checkpoint'
    case 'embeddings':
      return 'embedding'
    case 'other':
      return 'other'
    default:
      return 'lora'
  }
}

/** Settings key for the default download root of a library prefix (classic DownloadManager rule). */
export function downloadWizardDefaultRootKey(prefix: DownloadWizardPrefix, isDiffusion: boolean): string {
  const singular = isDiffusion ? 'unet' : prefix.replace(/s$/, '')
  return `default_${singular}_root`
}

function normalizeRootIdentity(path: string): string {
  if (typeof path !== 'string') return ''
  const candidate = path.trim()
  if (!candidate) return ''
  const normalized = candidate.replace(/\\/g, '/').split('/').reduce<string[]>((acc, seg) => {
    if (!seg || seg === '.') return acc
    if (seg === '..' && acc.length && acc[acc.length - 1] !== '..') acc.pop()
    else acc.push(seg)
    return acc
  }, []).join('/')
  return normalized.length >= 2 && normalized[1] === ':' ? normalized.toLowerCase() : normalized
}

/** Port of classic `utils/rootPaths.js` findRootOption. */
export function findDownloadRootOption(roots: string[], wanted: unknown): string | null {
  if (!Array.isArray(roots) || typeof wanted !== 'string' || !wanted.trim()) return null
  if (roots.includes(wanted)) return wanted
  const identity = normalizeRootIdentity(wanted)
  return roots.find((root) => normalizeRootIdentity(root) === identity) ?? null
}

/** Port of classic `utils/rootPaths.js` resolveRootSelection. */
export function resolveDownloadRootSelection(roots: string[], preferredRoot: unknown): string {
  const options = Array.isArray(roots) ? roots : []
  const match = findDownloadRootOption(options, preferredRoot)
  if (match !== null) return match
  return typeof preferredRoot === 'string' && preferredRoot.trim() ? '' : options[0] || ''
}

const CIVITAI_DOWNLOAD_HOSTS = new Set(['civitai.com', 'civitai.red', 'civitai.green'])
const CIVARCHIVE_HOSTS = new Set(['civitaiarchive.com', 'civarchive.com'])
const HF_HOSTS = new Set(['huggingface.co', 'www.huggingface.co', 'hf.co'])
const MODELSCOPE_CN_HOSTS = new Set(['modelscope.cn', 'modelscope.com'])
const MODELSCOPE_AI_HOSTS = new Set(['modelscope.ai'])
const OPENMODELDB_HOSTS = new Set(['openmodeldb.info', 'www.openmodeldb.info'])

/** Legacy bare `owner/repo` shorthand (Hugging Face only), matching backend source id rules. */
function parseBareHuggingFaceRepo(trimmed: string): string | null {
  if (trimmed.includes('://') || trimmed.includes('\\') || /\s/.test(trimmed)) return null
  const match = trimmed.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/)
  if (!match) return null
  const parts = match[1]!.split('/')
  const validPart = (part: string): boolean => part !== '.' && part !== '..' && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part)
  if (!parts.every(validPart)) return null
  return match[1]!
}

export function classifyAndParseDownloadUrl(rawUrl: string): { ok: true; value: ParsedDownloadUrl } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
  const bareRepo = parseBareHuggingFaceRepo(trimmed)
  if (bareRepo) {
    return {
      ok: true,
      value: { rawUrl: trimmed, family: 'external', platform: 'huggingface', repo: bareRepo, revision: '' },
    }
  }
  let u: URL
  try {
    u = new URL(trimmed)
  } catch {
    return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
  const host = u.hostname.toLowerCase().replace(/^www\./, '')

  // Civitai direct download links /api/download/models/<versionId> (classic parseDownloadUrl).
  if (CIVITAI_DOWNLOAD_HOSTS.has(host)) {
    const dlMatch = u.pathname.match(/^\/api\/download\/models\/(\d+)\/?$/)
    if (dlMatch) {
      const fileId = u.searchParams.get('fileId')
      if (fileId !== null && !/^\d+$/.test(fileId)) return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
      return {
        ok: true,
        value: { rawUrl: trimmed, family: 'civitai', modelVersionId: dlMatch[1]!, fileId: fileId || null },
      }
    }
    const modelMatch = u.pathname.match(/^\/models\/(\d+)(?:\/|$)/)
    if (modelMatch) {
      const versionRaw = u.searchParams.get('modelVersionId')
      if (versionRaw !== null && !/^\d+$/.test(versionRaw)) {
        return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
      }
      const fileIdRaw = u.searchParams.get('fileId')
      if (fileIdRaw !== null && !/^\d+$/.test(fileIdRaw)) {
        return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
      }
      return {
        ok: true,
        value: { rawUrl: trimmed, family: 'civitai', modelId: modelMatch[1]!, modelVersionId: versionRaw, fileId: fileIdRaw || null },
      }
    }
    return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
  }

  if (CIVARCHIVE_HOSTS.has(host)) {
    const match = u.pathname.match(/^\/models\/(\d+)(?:\/|$)/)
    if (!match) return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
    const versionRaw = u.searchParams.get('modelVersionId')
    if (versionRaw !== null && !/^\d+$/.test(versionRaw)) {
      return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
    }
    return {
      ok: true,
      value: {
        rawUrl: trimmed,
        family: 'civitai',
        modelId: match[1]!,
        modelVersionId: versionRaw,
        source: 'civarchive',
      },
    }
  }

  if (HF_HOSTS.has(host)) {
    const segs = u.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s))
    if (segs.length < 2 || ['datasets', 'spaces', 'models'].includes(segs[0]!.toLowerCase()) && segs[0]!.toLowerCase() !== 'models') {
      return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
    }
    const ownerRepo = segs[0]!.toLowerCase() === 'models' ? segs.slice(1, 3) : segs.slice(0, 2)
    if (ownerRepo.length < 2) return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
    const rest = segs[0]!.toLowerCase() === 'models' ? segs.slice(3) : segs.slice(2)
    let revision = ''
    let preselectFilename: string | undefined
    if (rest[0] && ['tree', 'blob', 'resolve'].includes(rest[0])) {
      revision = rest[1] || ''
      if (rest[0] !== 'tree') preselectFilename = rest.slice(2).join('/') || undefined
    }
    return {
      ok: true,
      value: {
        rawUrl: trimmed,
        family: 'external',
        platform: 'huggingface',
        repo: ownerRepo.join('/'),
        revision,
        ...(preselectFilename ? { preselectFilename } : {}),
      },
    }
  }

  if (MODELSCOPE_CN_HOSTS.has(host) || MODELSCOPE_AI_HOSTS.has(host)) {
    const platform = MODELSCOPE_AI_HOSTS.has(host) ? 'modelscope-ai' : 'modelscope'
    const segs = u.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s))
    let rest = segs[0]?.toLowerCase() === 'models' ? segs.slice(1) : segs
    if (rest.length < 2) return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
    const repo = `${rest[0]}/${rest[1]}`
    rest = rest.slice(2)
    let revision = 'master'
    let preselectFilename: string | undefined
    if (rest[0] && ['tree', 'blob', 'resolve'].includes(rest[0])) {
      revision = rest[1] || 'master'
      if (rest.slice(2).length > 0) preselectFilename = rest.slice(2).join('/')
    }
    return {
      ok: true,
      value: {
        rawUrl: trimmed,
        family: 'external',
        platform,
        repo,
        revision,
        ...(preselectFilename ? { preselectFilename } : {}),
      },
    }
  }

  if (OPENMODELDB_HOSTS.has(host)) {
    const match = u.pathname.match(/^\/models\/([A-Za-z0-9_][A-Za-z0-9_.-]*)\/?$/)
    if (!match) return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
    return {
      ok: true,
      value: {
        rawUrl: trimmed,
        family: 'external',
        platform: 'openmodeldb',
        repo: match[1]!,
        revision: '',
      },
    }
  }

  return { ok: false, error: t('modals.download.errors.invalidUrl', {}) }
}

/** Splits whitespace/newlines, dedupes, and enforces single source-family per batch. */
export function parseDownloadBatchUrls(text: string): ParsedDownloadBatch {
  const tokens = (text || '')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const seen = new Set<string>()
  const items: ParsedDownloadUrl[] = []
  const errors: Array<{ line: string; error: string }> = []
  for (const token of tokens) {
    const parsed = classifyAndParseDownloadUrl(token)
    if (parsed.ok) {
      const v = parsed.value
      const key = v.family === 'civitai'
        ? `civ:${v.modelId || ''}:${v.modelVersionId || ''}:${v.fileId || ''}:${v.source || ''}`
        : `ext:${v.platform}:${v.repo}:${v.revision || ''}:${v.preselectFilename || ''}`
      if (seen.has(key)) continue
      seen.add(key)
      items.push(v)
    } else {
      if (seen.has(`err:${token}`)) continue
      seen.add(`err:${token}`)
      errors.push({ line: token, error: parsed.error })
    }
  }
  const families = new Set(items.map((i) => i.family))
  if (families.size > 1) {
    return {
      items: [],
      errors: [
        ...errors,
        { line: '', error: t('modals.download.errors.mixedSources', {}) },
      ],
    }
  }
  return { items, errors }
}

/* ---------- Version & file helpers (exact classic rules) ---------- */

export const MODEL_WEIGHT_FILE_TYPES = [
  'Model',
  'Pruned Model',
  'Negative',
  'UNet',
  'Diffusion Model',
  'Enhancement LoRA',
] as const

export function isModelWeightFile(type: unknown): boolean {
  return typeof type === 'string' && (MODEL_WEIGHT_FILE_TYPES as readonly string[]).includes(type)
}

export interface VersionFile {
  id?: number | string
  name?: string
  type?: string
  sizeKB?: number
  format?: string
  primary?: boolean
  metadata?: Record<string, unknown>
  [key: string]: unknown
}

export interface WizardVersion {
  id: number
  name?: string
  baseModel?: string
  availability?: string
  existsLocally?: boolean
  hasBeenDownloaded?: boolean
  localPath?: string
  isPaid?: boolean
  isEarlyAccess?: boolean
  earlyAccessEndsAt?: string | null
  usageControl?: string
  canDownload?: boolean
  files?: VersionFile[]
  downloadedFiles?: Array<{ fileId?: string | number; fileName?: string; filePath?: string }>
  modelTags?: string[]
  type?: string
  [key: string]: unknown
}

export function filterWeightFiles(version: WizardVersion): VersionFile[] {
  const files = version.files
  if (!Array.isArray(files)) return EMPTY_WEIGHT_FILES
  const cached = weightFilesCache.get(files)
  if (cached) return cached
  const weights = files.filter((f) => isModelWeightFile(f.type))
  weightFilesCache.set(files, weights)
  return weights
}

const EMPTY_WEIGHT_FILES: VersionFile[] = []
const EMPTY_DOWNLOADED_IDS = new Set<string>()
const weightFilesCache = new WeakMap<object, VersionFile[]>()
const downloadedIdsCache = new WeakMap<object, Set<string>>()

export function fileRoutingGroup(file: VersionFile): 'model' | 'diffusion' {
  const type = String(file.type || '')
  if (type === 'UNet' || type === 'Diffusion Model') return 'diffusion'
  return 'model'
}

export function isEarlyAccessVersion(version: WizardVersion, nowMs = Date.now()): boolean {
  if (version.availability === 'EarlyAccess') return true
  if (typeof version.isEarlyAccess === 'boolean') return version.isEarlyAccess
  if (!version.earlyAccessEndsAt) return false
  const t = new Date(version.earlyAccessEndsAt).getTime()
  return Number.isFinite(t) && t > nowMs
}

export function isDownloadAllowedVersion(version: WizardVersion): boolean {
  if (version.canDownload === true) return true
  if (!version.usageControl) return true
  return version.usageControl === 'Download'
}

export interface VersionBadge {
  kind: 'library' | 'downloaded' | 'ea' | 'paid' | 'onsite'
  label: string
}

export function versionBadges(version: WizardVersion): VersionBadge[] {
  const badges: VersionBadge[] = []
  if (version.existsLocally) {
    badges.push({ kind: 'library', label: t('modals.model.versions.badges.inLibrary') })
  } else if (version.hasBeenDownloaded) {
    badges.push({ kind: 'downloaded', label: t('modals.model.versions.badges.downloaded') })
  }
  if (isEarlyAccessVersion(version)) {
    const priceBuzz = Number(version.priceBuzz)
    const eaLabel = t('modals.model.versions.badges.earlyAccess')
    badges.push({
      kind: 'ea',
      label: Number.isFinite(priceBuzz) && priceBuzz > 0 ? `${eaLabel} · ${priceBuzz} Buzz` : eaLabel,
    })
  }
  if (version.isPaid === true) badges.push({ kind: 'paid', label: t('modals.model.versions.badges.paid') })
  if (!isDownloadAllowedVersion(version)) {
    badges.push({ kind: 'onsite', label: t('modals.model.versions.badges.onSiteOnly') })
  }
  return badges
}

export function needsFileStepForVersion(version: WizardVersion, linkedFileId?: string | null): boolean {
  const files = filterWeightFiles(version)
  if (!files.length) return false
  if (linkedFileId) {
    const linked = files.find((f) => String(f.id) === String(linkedFileId))
    return Boolean(linked && isFileAlreadyInLibrary(version, linked))
  }
  return files.length > 1
}

export function resolveLinkedFile(
  version: WizardVersion,
  fileId?: string | null,
): { file: VersionFile | null; error?: string } {
  const weights = filterWeightFiles(version)
  if (!fileId) {
    const primary = weights.find((f) => f.primary) || weights[0] || null
    return { file: primary }
  }
  const match = weights.find((f) => String(f.id) === String(fileId))
  if (match) return { file: match }
  const all = version.files || []
  if (all.some((f) => String(f.id) === String(fileId))) {
    return { file: null, error: t('modals.download.errors.linkedFileNotWeightFile', { fileId }) }
  }
  return { file: null, error: t('modals.download.errors.linkedFileNotFound', { fileId }) }
}

export function defaultFileForVersion(version: WizardVersion): VersionFile | null {
  const weights = filterWeightFiles(version)
  return weights.find((f) => f.primary) || weights[0] || null
}

/* ---------- Multi-file & multi-version pure selection helpers (classic #1058 rules) ---------- */

export function downloadedFileIdsForVersion(version: WizardVersion): Set<string> {
  const raw = version.downloadedFiles
  if (!Array.isArray(raw)) return EMPTY_DOWNLOADED_IDS
  const cached = downloadedIdsCache.get(raw)
  if (cached) return cached
  const list = raw as Array<{ fileId?: string | number } | string | number>
  const out = new Set<string>()
  for (const entry of list) {
    if (entry !== null && typeof entry === 'object') {
      if (entry.fileId !== undefined && entry.fileId !== null) out.add(String(entry.fileId))
    } else if (entry !== undefined && entry !== null) {
      out.add(String(entry))
    }
  }
  downloadedIdsCache.set(raw, out)
  return out
}

export function isFileAlreadyInLibrary(version: WizardVersion, file: VersionFile): boolean {
  return downloadedFileIdsForVersion(version).has(String(file.id))
}

/** Weight files not yet downloaded on this machine (classic _getRemainingFiles). */
export function remainingWeightFiles(version: WizardVersion): VersionFile[] {
  const ids = downloadedFileIdsForVersion(version)
  return filterWeightFiles(version).filter((f) => !ids.has(String(f.id)))
}

/** Default primary remaining file (prefers not-downloaded primary file). */
export function defaultPrimaryRemainingFile(version: WizardVersion): VersionFile | null {
  const rem = remainingWeightFiles(version)
  return rem.find((f) => f.primary) || rem[0] || defaultFileForVersion(version)
}

/** Primary remaining file preselected on entering File step (always in one routing group). */
export function defaultSelectedFileIdsForVersion(version: WizardVersion): Array<string | number> {
  const primary = defaultPrimaryRemainingFile(version)
  if (!primary) return []
  return primary.id !== undefined && primary.id !== null ? [primary.id] : []
}

/** Active routing group locked by current checked files (null when selection empty). */
export function activeRoutingGroupForSelection(
  version: WizardVersion,
  selectedFileIds: Array<string | number>,
): 'model' | 'diffusion' | null {
  const selected = new Set(selectedFileIds.map((x) => String(x)))
  for (const f of filterWeightFiles(version)) {
    if (selected.has(String(f.id))) return fileRoutingGroup(f)
  }
  return null
}

/** Classic checkbox disabled rule: downloaded files disabled; unchecked files of other routing group disabled. */
export function isFileCheckboxDisabled(
  version: WizardVersion,
  file: VersionFile,
  selectedFileIds: Array<string | number>,
): boolean {
  if (isFileAlreadyInLibrary(version, file)) return true
  const activeGroup = activeRoutingGroupForSelection(version, selectedFileIds)
  if (!activeGroup) return false
  const alreadySelected = selectedFileIds.some((id) => String(id) === String(file.id))
  if (alreadySelected) return false
  return fileRoutingGroup(file) !== activeGroup
}

/** Toggle one file checkbox; returns IDs ordered by version.files so download order is deterministic. */
export function toggleFileSelectionIds(
  version: WizardVersion,
  currentIds: Array<string | number>,
  file: VersionFile,
): Array<string | number> {
  if (file.id === undefined || file.id === null) return currentIds
  const key = String(file.id)
  const already = currentIds.some((id) => String(id) === key)
  if (already) {
    return currentIds.filter((id) => String(id) !== key)
  }
  if (isFileCheckboxDisabled(version, file, currentIds)) return currentIds
  const nextSet = new Set([...currentIds.map(String), key])
  return filterWeightFiles(version)
    .filter((f) => nextSet.has(String(f.id)))
    .map((f) => f.id as string | number)
}

/** Version selectable in batch multi-version pickers (On-site Only excluded; in-library with 0 remaining files excluded). */
export function isVersionSelectableForBatch(version: WizardVersion): boolean {
  if (!isDownloadAllowedVersion(version)) return false
  const weights = filterWeightFiles(version)
  if (version.existsLocally) {
    const hasDownloadedMeta = Array.isArray(version.downloadedFiles)
    if (hasDownloadedMeta && weights.length > 0) return remainingWeightFiles(version).length > 0
    // In-library and no per-file metadata -> not selectable for batch
    return false
  }
  return weights.length > 0 || Array.isArray(version.files) === false
}

/** Versions selected on an item (multi-select order follows version list order). */
export function selectedVersionsForItem(item: {
  versions: WizardVersion[]
  selectedVersionIds?: number[]
  selectedVersionId: number | null
}): WizardVersion[] {
  const ids = item.selectedVersionIds
  if (Array.isArray(ids)) {
    const set = new Set(ids.map(Number))
    return item.versions.filter((v) => set.has(Number(v.id)))
  }
  const one = item.versions.find((v) => Number(v.id) === Number(item.selectedVersionId)) || item.versions[0]
  return one ? [one] : []
}

/** Selected external repository filenames (migrates legacy single-string state). */
export function selectedExternalFilenamesFor(item: {
  selectedExternalFilenames?: string[]
  selectedExternalFilename?: string
}): string[] {
  if (Array.isArray(item.selectedExternalFilenames)) {
    return item.selectedExternalFilenames.filter((name) => typeof name === 'string' && Boolean(name))
  }
  return item.selectedExternalFilename ? [item.selectedExternalFilename] : []
}

/** Toggle a version checkbox in multi-version mode; 0 selected is allowed (Next is blocked with a hint). */
export function toggleVersionSelectionIds(
  versions: WizardVersion[],
  currentIds: number[],
  version: WizardVersion,
): number[] {
  if (!isVersionSelectableForBatch(version)) return currentIds
  const exists = currentIds.some((id) => Number(id) === Number(version.id))
  if (exists) {
    return currentIds.filter((id) => Number(id) !== Number(version.id))
  }
  const next = new Set([...currentIds.map(Number), Number(version.id)])
  return versions.map((v) => Number(v.id)).filter((id) => next.has(id))
}

/* ---------- Destination & payload builders ---------- */

export interface DownloadDestinationChoice {
  useDefaultPath: boolean
  rootPath: string
  subfolder: string
}

/** Mirror of backend DEFAULT_DOWNLOAD_PATH_TEMPLATES (py/utils/constants.py). */
export const DEFAULT_DOWNLOAD_PATH_TEMPLATES: Record<string, string> = {
  lora: '{base_model}/{first_tag}',
  checkpoint: '{base_model}/{first_tag}',
  embedding: '{base_model}/{first_tag}',
  workflow: '{base_model}',
  wildcard: '',
  other: '',
}

/**
 * Raw (unexpanded) download path template for preview. An explicit empty string
 * in settings means a flat layout; only missing keys fall back to defaults,
 * matching settings_manager.get_download_path_template.
 */
export function downloadPathTemplateFor(modelType: string, rawTemplates: unknown): string {
  let map: Record<string, unknown> = {}
  if (typeof rawTemplates === 'string') {
    try {
      const parsed: unknown = JSON.parse(rawTemplates)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map = parsed as Record<string, unknown>
      }
    } catch {
      // Fall back to defaults when stored JSON is malformed.
    }
  } else if (rawTemplates && typeof rawTemplates === 'object' && !Array.isArray(rawTemplates)) {
    map = rawTemplates as Record<string, unknown>
  }
  const configured = map[modelType]
  const raw = typeof configured === 'string'
    ? configured
    : (DEFAULT_DOWNLOAD_PATH_TEMPLATES[modelType] ?? '')
  return raw.trim().replace(/^\/+/, '').replace(/\/+$/, '')
}

export function sanitizeRelativeSubfolder(value: string): string {
  return (value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/')
}

export function buildCivitaiDownloadBody(opts: {
  modelId?: string | number | null
  modelVersionId?: string | number | null
  file?: VersionFile | null
  destination: DownloadDestinationChoice
  downloadId: string
  source?: 'civarchive'
}): Record<string, unknown> {
  const body: Record<string, unknown> = { download_id: opts.downloadId }
  if (opts.modelId !== undefined && opts.modelId !== null && opts.modelId !== '') {
    body.model_id = Number(opts.modelId)
  }
  if (opts.modelVersionId !== undefined && opts.modelVersionId !== null && opts.modelVersionId !== '') {
    body.model_version_id = Number(opts.modelVersionId)
  }
  if (opts.file) {
    const meta = (opts.file.metadata || {}) as Record<string, unknown>
    const fp: Record<string, unknown> = {
      id: opts.file.id,
      type: opts.file.type || 'Model',
      isPrimary: Boolean(opts.file.primary),
    }
    const name = opts.file.name || (meta.name as string | undefined)
    const format = opts.file.format || (meta.format as string | undefined)
    const size = meta.size as string | undefined
    const precision = meta.fp as string | undefined
    if (name) fp.name = name
    if (format) fp.format = format
    if (size) fp.size = size
    if (precision) fp.fp = precision
    body.file_params = fp
  }
  body.use_default_paths = Boolean(opts.destination.useDefaultPath)
  if (!opts.destination.useDefaultPath) {
    body.model_root = opts.destination.rootPath
    body.relative_path = sanitizeRelativeSubfolder(opts.destination.subfolder)
  } else if (opts.destination.rootPath) {
    // Default-path downloads under the selected root resolve the path template beneath it.
    body.model_root = opts.destination.rootPath
    body.use_save_dir_as_root = true
  }
  if (opts.source === 'civarchive') body.source = 'civarchive'
  return body
}

export function buildExternalDownloadBody(opts: {
  platform: string
  repo: string
  filename: string
  revision?: string
  destination: DownloadDestinationChoice
  downloadId: string
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    platform: opts.platform || 'huggingface',
    repo: opts.repo,
    filename: opts.filename,
    use_default_paths: Boolean(opts.destination.useDefaultPath),
    model_root: opts.destination.rootPath,
    download_id: opts.downloadId,
  }
  if (opts.revision) body.revision = opts.revision
  if (!opts.destination.useDefaultPath) {
    body.relative_path = sanitizeRelativeSubfolder(opts.destination.subfolder)
  }
  return body
}

/** Split pasted blob into trimmed URLs, one per line (classic consecutive-paste ergonomics). */
export function formatPastedUrlsChunk(text: string): string {
  return (text || '')
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n')
}

/** Insert pasted URL(s) at caret, terminating with newline so caret lands on the next line. */
export function insertPastedUrls(
  currentValue: string,
  selectionStart: number,
  selectionEnd: number,
  pastedText: string,
): { value: string; caret: number } {
  const chunk = formatPastedUrlsChunk(pastedText)
  if (!chunk) return { value: currentValue, caret: selectionStart }
  const rawStart = Math.max(0, Math.min(selectionStart, currentValue.length))
  const rawEnd = Math.max(rawStart, Math.min(selectionEnd, currentValue.length))
  const before = currentValue.slice(0, rawStart)
  const after = currentValue.slice(rawEnd)
  const prefix = before && !before.endsWith('\n') ? before + '\n' : before
  const insertBlock = chunk + '\n'
  return {
    value: prefix + insertBlock + after.replace(/^\n/, ''),
    caret: prefix.length + insertBlock.length,
  }
}
