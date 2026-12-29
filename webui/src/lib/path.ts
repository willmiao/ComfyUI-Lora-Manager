/**
 * Classic `isAbsolutePath` (`static/js/utils/uiHelpers.js`): POSIX roots,
 * Windows drive paths (`C:/...` or `C:\...`), and backslash/UNC roots
 * (`\...` or `\\server\share\...`). Never treat URLs like `http://...` as paths.
 */
export function isAbsoluteFsPath(p: string): boolean {
  if (typeof p !== 'string' || !p) return false
  return p.startsWith('/') || p.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(p)
}
