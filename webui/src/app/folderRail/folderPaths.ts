import type { ResolveFolderCandidate } from '@/api/lora'

/** Normalize a configured root path for candidate comparison. */
export function normalizeRootPath(p: string): string {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
}

/** Prefer a non-symlink candidate under the configured default root. */
export function preferredFolderCandidate(
  candidates: ResolveFolderCandidate[],
  defaultRoot: string,
): ResolveFolderCandidate | undefined {
  // Symlinked directories cannot be renamed or deleted from here.
  const nonSymlinks = candidates.filter((c) => c && !c.is_symlink && Boolean(c.folder_path))
  if (!nonSymlinks.length) return undefined
  const normalizedDefault = normalizeRootPath(defaultRoot)
  if (normalizedDefault) {
    const match = nonSymlinks.find((c) => c.root && normalizeRootPath(c.root) === normalizedDefault)
    if (match) return match
  }
  return nonSymlinks[0]
}

export function isAbsoluteFsPath(p: string): boolean {
  return p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)
}
