export interface MoveLike {
  model?: string
  from?: string
  to?: string
}

export interface MoveViewRow {
  key: string
  fileName: string
  /** Model display title (subtitle); empty when identical to the filename stem. */
  modelSubtitle: string
  currentDir: string
  currentSegs: string[]
  targetDir: string
  targetSegs: string[]
  fullFrom: string
  fullTo: string
}

export function normalizeSlashes(path: string): string {
  return String(path || '').replace(/\\/g, '/')
}

export function fileNameOf(path: string): string {
  const norm = normalizeSlashes(path)
  const idx = norm.lastIndexOf('/')
  return idx >= 0 ? norm.slice(idx + 1) : norm
}

export function dirOf(path: string): string {
  const norm = normalizeSlashes(path).replace(/\/+$/, '')
  const idx = norm.lastIndexOf('/')
  if (idx < 0) return '/'
  if (idx === 0) return '/'
  return norm.slice(0, idx)
}

function splitDirSegments(dir: string): string[] {
  return normalizeSlashes(dir)
    .split('/')
    .map((seg) => seg.trim())
    .filter(Boolean)
}

/**
 * Longest common directory prefix across full file paths, compared by whole
 * directory segment (`Flux.2` never matches prefix of `Flux.2 Klein`).
 * Returns the prefix WITHOUT trailing slash (or '' when none beyond root).
 */
export function commonBaseDir(filePaths: string[]): string {
  if (!filePaths.length) return ''
  const segLists = filePaths.map((p) => splitDirSegments(dirOf(p)))
  const first = segLists[0]
  let commonLen = first.length
  for (const segs of segLists.slice(1)) {
    let i = 0
    while (i < commonLen && i < segs.length && segs[i] === first[i]) i++
    commonLen = i
    if (commonLen === 0) break
  }
  if (commonLen === 0) return ''
  // Preserve Windows drive root if present in original
  const normFirst = normalizeSlashes(dirOf(filePaths[0]))
  const isWindows = /^[A-Za-z]:\//.test(normFirst)
  return (isWindows ? '' : '/') + first.slice(0, commonLen).join('/')
}

/** Directory relative to the shared base (or per-row common dir of from/to if outside shared base). */
export function relativeDirLabel(fullDir: string, baseDir: string): string {
  const normDir = normalizeSlashes(fullDir).replace(/\/+$/, '') || '/'
  const normBase = normalizeSlashes(baseDir).replace(/\/+$/, '')
  if (normBase && (normDir === normBase || normDir.startsWith(normBase + '/'))) {
    const rel = normDir.slice(normBase.length).replace(/^\/+/, '')
    return rel || './'
  }
  return normDir
}

function segmentsOfRel(rel: string): string[] {
  if (rel === './') return ['./']
  if (rel === '/' || !rel) return ['/']
  return splitDirSegments(rel)
}

function stemOf(fileName: string): string {
  const idx = fileName.lastIndexOf('.')
  return idx > 0 ? fileName.slice(0, idx) : fileName
}

/** Convert planned_moves into a filename-first 3-column comparison view model with deduplicated root prefix. */
export function buildMoveViewRows(moves: MoveLike[]): { baseDir: string; rows: MoveViewRow[] } {
  const baseDir = commonBaseDir(moves.flatMap((m) => [m.from || '', m.to || '']).filter(Boolean))
  const rows = moves.map((m, idx) => {
    const fullFrom = m.from || ''
    const fullTo = m.to || ''
    const fileName = fileNameOf(fullFrom || fullTo) || m.model || 'file'
    const rawModel = (m.model || '').trim()
    const modelSubtitle =
      rawModel && rawModel !== fileName && rawModel !== stemOf(fileName) ? rawModel : ''
    const currentDir = relativeDirLabel(dirOf(fullFrom), baseDir)
    const targetDir = relativeDirLabel(dirOf(fullTo), baseDir)
    return {
      key: `${idx}-${fileName}-${fullTo}`,
      fileName,
      modelSubtitle,
      currentDir,
      currentSegs: segmentsOfRel(currentDir),
      targetDir,
      targetSegs: segmentsOfRel(targetDir),
      fullFrom,
      fullTo,
    }
  })
  return { baseDir, rows }
}

/** Insert <wbr> after snake/kebab separators so long filenames wrap at natural boundaries. */
export function filenameTokens(name: string): string[] {
  const parts = name.split(/(?<=[_\-.])/g)
  return parts.filter(Boolean)
}
