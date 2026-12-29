import { reactive } from 'vue'

/**
 * Drag selected/single model cards from the library grid onto FolderRail to
 * move the underlying files on disk. Mirrors the classic SidebarManager drag
 * contract (`MODEL_CARD_DRAG_MIME_TYPE`, compact drag chip, Explorer-style
 * "drag a selected card -> drag the whole selection" rule).
 *
 * Kept as a module-level reactive singleton (no Pinia) so `ModelCard` stays
 * mountable in tests without an active Pinia instance.
 */

export const MODEL_CARD_DRAG_MIME_TYPE = 'application/x-lora-manager-model-card'

export const cardDragSession = reactive({
  active: false,
  paths: [] as string[],
  fromBulk: false,
  allMatching: false,
  count: 0,
})

let chipEl: HTMLElement | null = null

function removeChip(): void {
  if (chipEl) {
    chipEl.remove()
    chipEl = null
  }
}

function onWindowDragEnd(): void {
  endCardDragSession()
}

export function endCardDragSession(): void {
  cardDragSession.active = false
  cardDragSession.paths = []
  cardDragSession.fromBulk = false
  cardDragSession.allMatching = false
  cardDragSession.count = 0
  removeChip()
  if (typeof window !== 'undefined') {
    window.removeEventListener('dragend', onWindowDragEnd)
  }
}

export function beginCardDragSession(
  paths: string[],
  fromBulk: boolean,
  options?: { allMatching?: boolean; count?: number },
): void {
  const unique = Array.from(new Set(paths.filter(Boolean)))
  cardDragSession.paths = unique
  cardDragSession.fromBulk = fromBulk
  cardDragSession.allMatching = Boolean(options?.allMatching)
  cardDragSession.count = options?.count ?? unique.length
  cardDragSession.active = unique.length > 0 || cardDragSession.allMatching
  if (typeof window !== 'undefined') {
    window.removeEventListener('dragend', onWindowDragEnd)
    window.addEventListener('dragend', onWindowDragEnd)
  }
}

/* ---------------------------------------------------------------------------
 * Pure path & drag payload helpers
 * ------------------------------------------------------------------------- */

export function normalizePosixPath(value: string): string {
  const posix = String(value || '').replace(/\\/g, '/')
  const stripped = posix.replace(/\/+$/, '')
  return stripped || (posix.startsWith('/') ? '/' : '')
}

export function normalizeRelativeFolder(value: string): string {
  return String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

export function parentDirOfFile(filePath: string): string {
  const posix = String(filePath || '').replace(/\\/g, '/')
  const idx = posix.lastIndexOf('/')
  return idx <= 0 ? '' : posix.slice(0, idx)
}

/**
 * Classic rule: dragging an already-selected card in Bulk Mode drags all
 * selected cards; otherwise it drags just this card (no bulk mode required).
 */
export function resolveCardDragPaths(
  filePath: string,
  bulkMode: boolean,
  selectedPaths: string[],
): { paths: string[]; fromBulk: boolean } {
  if (bulkMode && selectedPaths.includes(filePath) && selectedPaths.length > 0) {
    return { paths: Array.from(new Set(selectedPaths.filter(Boolean))), fromBulk: true }
  }
  return { paths: [filePath], fromBulk: false }
}

/** Longest library root prefixing `filePath` (case-insensitive for Windows/macOS). */
export function resolveMoveRootFromPaths(filePath: string, roots: string[]): string {
  const normalizedFile = normalizePosixPath(filePath).toLowerCase()
  let best = ''
  for (const rawRoot of roots || []) {
    const root = normalizePosixPath(rawRoot || '')
    if (!root) continue
    const key = root.toLowerCase()
    if (normalizedFile === key || normalizedFile.startsWith(`${key}/`)) {
      if (root.length > best.length) best = root
    }
  }
  return best
}

export function combineRootAndRelativePath(root: string, relative: string): string {
  const cleanRoot = normalizePosixPath(root)
  const cleanRel = normalizeRelativeFolder(relative)
  if (!cleanRoot) return cleanRel
  if (!cleanRel) return cleanRoot
  return `${cleanRoot === '/' ? '' : cleanRoot}/${cleanRel}`
}

export function partitionPathsForTargetDir(
  paths: string[],
  targetDirAbs: string,
): { toMove: string[]; alreadyThere: string[] } {
  const target = normalizePosixPath(targetDirAbs).toLowerCase()
  const toMove: string[] = []
  const alreadyThere: string[] = []
  for (const path of paths) {
    if (normalizePosixPath(parentDirOfFile(path)).toLowerCase() === target) alreadyThere.push(path)
    else toMove.push(path)
  }
  return { toMove, alreadyThere }
}

export interface FolderPathCandidate {
  folder_path?: string
  root?: string
}

/**
 * Compute the absolute destination directory for a relative sidebar folder.
 * Prefers the resolved on-disk candidate that belongs to the source root;
 * falls back to `longestMatchingRoot + relativeFolder` like classic.
 */
export function resolveDropDestinationAbs(
  targetRel: string,
  sampleFilePath: string,
  roots: string[],
  candidates?: FolderPathCandidate[],
): string {
  const rel = normalizeRelativeFolder(targetRel)
  const matchedRoot = resolveMoveRootFromPaths(sampleFilePath, roots)

  if (rel && candidates && candidates.length > 0) {
    const matching = candidates.find((cand) => {
      if (!cand) return false
      if (matchedRoot && cand.root && normalizePosixPath(cand.root) === matchedRoot) return true
      if (matchedRoot && cand.folder_path) {
        const fp = normalizePosixPath(cand.folder_path)
        return fp.startsWith(`${matchedRoot}/`)
      }
      return false
    }) || candidates[0]
    if (matching?.folder_path) return normalizePosixPath(matching.folder_path)
  }

  const root = matchedRoot || normalizePosixPath((roots || [])[0] || '')
  return combineRootAndRelativePath(root, rel)
}

/* ---------------------------------------------------------------------------
 * Compact drag chip (thumbnail + name + count) for `setDragImage`
 * ------------------------------------------------------------------------- */

export function applyCardDragImage(
  dataTransfer: DataTransfer,
  options: { name: string; thumbUrl?: string; count: number },
): void {
  removeChip()
  if (typeof dataTransfer.setDragImage !== 'function' || typeof document === 'undefined') return

  const chip = document.createElement('div')
  chip.className = 'lm-card-drag-chip'
  chip.setAttribute('data-testid', 'card-drag-chip')
  chip.style.cssText = [
    'position:fixed',
    'top:-9999px',
    'left:-9999px',
    'z-index:-1',
    'pointer-events:none',
    'display:flex',
    'align-items:center',
    'gap:8px',
    'max-width:260px',
    'padding:6px 10px',
    'border-radius:10px',
    'border:1px solid rgba(136,171,255,0.45)',
    'background:rgba(18,23,33,0.94)',
    'color:#f3f6fb',
    'font:600 12px/1.3 system-ui,sans-serif',
    'box-shadow:0 8px 24px rgba(0,0,0,0.45)',
  ].join(';')

  if (options.thumbUrl) {
    const img = document.createElement('img')
    img.src = options.thumbUrl
    img.alt = ''
    img.draggable = false
    img.style.cssText = 'width:32px;height:32px;object-fit:cover;border-radius:5px;flex:none'
    chip.appendChild(img)
  }

  const label = document.createElement('span')
  label.textContent = options.name || ''
  label.style.cssText = 'max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
  chip.appendChild(label)

  if (options.count > 1) {
    const badge = document.createElement('span')
    badge.className = 'lm-card-drag-chip-count'
    badge.textContent = `×${options.count}`
    badge.style.cssText =
      'flex:none;padding:1px 7px;border-radius:9px;background:#88abff;color:#101828;font-size:11px;font-weight:700'
    chip.appendChild(badge)
  }

  document.body.appendChild(chip)
  chipEl = chip
  try {
    // Negative offsets place the chip below-right of the cursor.
    dataTransfer.setDragImage(chip, -12, -12)
  } catch {
    // A failed setDragImage keeps the browser's default image.
  }
}
