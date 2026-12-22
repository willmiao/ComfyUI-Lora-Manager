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

const CIVITAI_DOWNLOAD_HOSTS = new Set(['civitai.com', 'civitai.red', 'civitai.green'])
const CIVARCHIVE_HOSTS = new Set(['civitaiarchive.com', 'civarchive.com'])
const HF_HOSTS = new Set(['huggingface.co', 'www.huggingface.co', 'hf.co'])
const MS_HOSTS = new Set(['modelscope.cn', 'www.modelscope.cn', 'modelscope.ai', 'www.modelscope.ai'])

export function classifyAndParseDownloadUrl(rawUrl: string): { ok: true; value: ParsedDownloadUrl } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) return { ok: false, error: 'Empty URL' }
  let u: URL
  try {
    u = new URL(trimmed)
  } catch {
    return { ok: false, error: 'Not a valid URL' }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'URL must use http(s)' }
  const host = u.hostname.toLowerCase()

  // CivitAI direct download links /api/download/models/<versionId> (classic parseDownloadUrl).
  if (CIVITAI_DOWNLOAD_HOSTS.has(host)) {
    const dlMatch = u.pathname.match(/^\/api\/download\/models\/(\d+)\/?$/)
    if (dlMatch) {
      const fileId = u.searchParams.get('fileId')
      if (fileId !== null && !/^\d+$/.test(fileId)) return { ok: false, error: 'fileId must be numeric' }
      return {
        ok: true,
        value: { rawUrl: trimmed, family: 'civitai', modelVersionId: dlMatch[1]!, fileId: fileId || null },
      }
    }
    const modelMatch = u.pathname.match(/^\/models\/(\d+)(?:\/|$)/)
    if (modelMatch) {
      const versionRaw = u.searchParams.get('modelVersionId')
      const versionId = versionRaw && /^\d+$/.test(versionRaw) ? versionRaw : null
      return {
        ok: true,
        value: { rawUrl: trimmed, family: 'civitai', modelId: modelMatch[1]!, modelVersionId: versionId },
      }
    }
    return { ok: false, error: 'Expected a CivitAI model page or /api/download/models URL' }
  }

  if (CIVARCHIVE_HOSTS.has(host)) {
    const match = u.pathname.match(/^\/models\/(\d+)(?:\/|$)/)
    if (!match) return { ok: false, error: 'Expected a CivArchive /models/<id> URL' }
    const versionRaw = u.searchParams.get('modelVersionId')
    return {
      ok: true,
      value: {
        rawUrl: trimmed,
        family: 'civitai',
        modelId: match[1]!,
        modelVersionId: versionRaw && /^\d+$/.test(versionRaw) ? versionRaw : null,
        source: 'civarchive',
      },
    }
  }

  if (HF_HOSTS.has(host)) {
    const segs = u.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s))
    if (segs.length < 2 || ['datasets', 'spaces', 'models'].includes(segs[0]!.toLowerCase()) && segs[0]!.toLowerCase() !== 'models') {
      return { ok: false, error: 'Expected Hugging Face repository URL like https://huggingface.co/owner/repo' }
    }
    const ownerRepo = segs[0]!.toLowerCase() === 'models' ? segs.slice(1, 3) : segs.slice(0, 2)
    if (ownerRepo.length < 2) return { ok: false, error: 'Invalid Hugging Face repo path' }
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

  if (MS_HOSTS.has(host)) {
    const segs = u.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s))
    const start = segs[0] === 'models' ? 1 : 0
    if (segs.length - start < 2) return { ok: false, error: 'Expected ModelScope URL like https://modelscope.cn/models/owner/repo' }
    return {
      ok: true,
      value: {
        rawUrl: trimmed,
        family: 'external',
        platform: 'modelscope',
        repo: `${segs[start]}/${segs[start + 1]}`,
        revision: '',
      },
    }
  }

  return { ok: false, error: 'Supported: CivitAI, CivArchive, Hugging Face or ModelScope URLs' }
}

/** Splits whitespace/newlines, dedupes, and enforces single source-family per batch. */
export function parseDownloadBatchUrls(text: string): ParsedDownloadBatch {
  const tokens = (text || '')
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const seen = new Set<string>()
  const items: ParsedDownloadUrl[] = []
  const errors: Array<{ line: string; error: string }> = []
  for (const token of tokens) {
    if (seen.has(token)) continue
    seen.add(token)
    const parsed = classifyAndParseDownloadUrl(token)
    if (parsed.ok) items.push(parsed.value)
    else errors.push({ line: token, error: parsed.error })
  }
  const families = new Set(items.map((i) => i.family))
  if (families.size > 1) {
    return {
      items: [],
      errors: [
        ...errors,
        { line: '', error: 'Mixed source families: submit CivitAI and external repository URLs in separate batches.' },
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
  files?: VersionFile[]
  modelTags?: string[]
  type?: string
  [key: string]: unknown
}

export function filterWeightFiles(version: WizardVersion): VersionFile[] {
  return (version.files || []).filter((f) => isModelWeightFile(f.type))
}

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
  if (!version.usageControl) return true
  return version.usageControl === 'Download'
}

export interface VersionBadge {
  kind: 'library' | 'downloaded' | 'ea' | 'paid' | 'onsite'
  label: string
}

export function versionBadges(version: WizardVersion): VersionBadge[] {
  const badges: VersionBadge[] = []
  if (version.existsLocally) badges.push({ kind: 'library', label: 'In library' })
  else if (version.hasBeenDownloaded) badges.push({ kind: 'downloaded', label: 'Downloaded' })
  if (isEarlyAccessVersion(version)) badges.push({ kind: 'ea', label: 'EA' })
  if (version.isPaid === true) badges.push({ kind: 'paid', label: 'Paid' })
  if (!isDownloadAllowedVersion(version)) badges.push({ kind: 'onsite', label: 'On-site' })
  return badges
}

export function needsFileStepForVersion(version: WizardVersion, linkedFileId?: string | null): boolean {
  const files = filterWeightFiles(version)
  if (linkedFileId) return false
  return files.length > 1 || files.some((f) => fileRoutingGroup(f) === 'diffusion')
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
    return { file: null, error: `Linked file ${fileId} is not a downloadable model file.` }
  }
  return { file: null, error: `File ${fileId} was not found in this version.` }
}

export function defaultFileForVersion(version: WizardVersion): VersionFile | null {
  const weights = filterWeightFiles(version)
  return weights.find((f) => f.primary) || weights[0] || null
}

/* ---------- Destination & payload builders ---------- */

export interface DownloadDestinationChoice {
  useDefaultPath: boolean
  rootPath: string
  subfolder: string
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
    const fp: Record<string, unknown> = {
      id: opts.file.id,
      type: opts.file.type || 'Model',
      isPrimary: Boolean(opts.file.primary),
    }
    if (opts.file.format) fp.format = opts.file.format
    body.file_params = fp
  }
  body.use_default_paths = Boolean(opts.destination.useDefaultPath)
  if (!opts.destination.useDefaultPath) {
    body.model_root = opts.destination.rootPath
    body.relative_path = sanitizeRelativeSubfolder(opts.destination.subfolder)
  } else if (opts.destination.rootPath) {
    body.model_root = opts.destination.rootPath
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
