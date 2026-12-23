export interface MoveLike {
  model?: string
  from?: string
  to?: string
}

export interface MoveViewRow {
  key: string
  /** Display filename stem without `.safetensors` (matches filename management in the UI). */
  fileName: string
  fileExtension: string
  fullFileName: string
  /** Model display title (subtitle); empty when identical to the filename stem. */
  modelSubtitle: string
  currentDir: string
  currentSegs: string[]
  targetDir: string
  targetSegs: string[]
  sharedPrefix: string
  fromDisplaySegs: PathSegmentView[]
  toDisplaySegs: PathSegmentView[]
  fullFrom: string
  fullTo: string
}

export interface PathSegmentView {
  label: string
  changed: boolean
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

function extensionOf(fileName: string): string {
  const stem = stemOf(fileName)
  return stem === fileName ? '' : fileName.slice(stem.length)
}

/** LCS keeps unchanged folder segments neutral and highlights only actual changes. */
function diffDirSegments(fromSegs: string[], toSegs: string[]): {
  from: PathSegmentView[]
  to: PathSegmentView[]
} {
  const rows = fromSegs.length + 1
  const cols = toSegs.length + 1
  const dp = Array.from({ length: rows }, () => Array<number>(cols).fill(0))
  for (let i = fromSegs.length - 1; i >= 0; i--) {
    for (let j = toSegs.length - 1; j >= 0; j--) {
      dp[i]![j] = fromSegs[i] === toSegs[j]
        ? dp[i + 1]![j + 1]! + 1
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }
  const matchedFrom = new Set<number>()
  const matchedTo = new Set<number>()
  let i = 0
  let j = 0
  while (i < fromSegs.length && j < toSegs.length) {
    if (fromSegs[i] === toSegs[j]) {
      matchedFrom.add(i)
      matchedTo.add(j)
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i++
    } else {
      j++
    }
  }
  return {
    from: fromSegs.map((label, idx) => ({ label, changed: !matchedFrom.has(idx) })),
    to: toSegs.map((label, idx) => ({ label, changed: !matchedTo.has(idx) })),
  }
}

/** Convert planned_moves into a filename-first 3-column comparison view model with deduplicated root prefix. */
export function buildMoveViewRows(moves: MoveLike[]): { baseDir: string; rows: MoveViewRow[] } {
  const baseDir = commonBaseDir(moves.flatMap((m) => [m.from || '', m.to || '']).filter(Boolean))
  const baseParts = baseDir.replace(/\\/g, '/').split('/').filter(Boolean)
  const sharedPrefix = baseParts.length ? `…/${baseParts[baseParts.length - 1]}/` : ''
  const rows = moves.map((m, idx) => {
    const fullFrom = m.from || ''
    const fullTo = m.to || ''
    const fullFileName = fileNameOf(fullFrom || fullTo) || m.model || 'file'
    const fileName = stemOf(fullFileName)
    const fileExtension = extensionOf(fullFileName)
    const rawModel = (m.model || '').trim()
    const modelSubtitle =
      rawModel && rawModel !== fileName && rawModel !== fullFileName ? rawModel : ''
    const currentDir = relativeDirLabel(dirOf(fullFrom), baseDir)
    const targetDir = relativeDirLabel(dirOf(fullTo), baseDir)
    const rawCurrentSegs = segmentsOfRel(currentDir).filter((seg) => seg !== '.' && seg !== './')
    const rawTargetSegs = segmentsOfRel(targetDir).filter((seg) => seg !== '.' && seg !== './')
    const diff = diffDirSegments(rawCurrentSegs, rawTargetSegs)
    return {
      key: `${idx}-${fileName}-${fullTo}`,
      fileName,
      fileExtension,
      fullFileName,
      modelSubtitle,
      currentDir,
      currentSegs: segmentsOfRel(currentDir),
      targetDir,
      targetSegs: segmentsOfRel(targetDir),
      sharedPrefix,
      fromDisplaySegs: diff.from.length ? diff.from : (!sharedPrefix ? [{ label: './', changed: false }] : []),
      toDisplaySegs: diff.to.length ? diff.to : (!sharedPrefix ? [{ label: './', changed: false }] : []),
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
