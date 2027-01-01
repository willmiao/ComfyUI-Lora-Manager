import type { AppUpdateCheckResult } from '@/api/updater'

/** One changelog section as returned by the updater, before markdown rendering. */
export interface ReleaseNoteGroup {
  version: string
  isLatest: boolean
  nightly: boolean
  dateText: string
  items: string[]
}

function rawItems(list: unknown): string[] {
  const arr = Array.isArray(list) ? list : list ? [list] : []
  return arr
    .map((item) => (item === null || item === undefined ? '' : String(item)).trim())
    .filter((item) => item.length > 0)
}

/**
 * Build the release-note groups the update dialog shows.
 *
 * Release channel: the latest five GitHub releases, or the single changelog
 * fallback when the release list is unavailable.
 * Nightly channel: only pending commits when behind; when up to date there is
 * nothing to show here (the dialog surfaces recent main commits instead).
 */
export function buildReleaseNoteGroups(
  result: AppUpdateCheckResult | null | undefined,
  nightly: boolean,
): ReleaseNoteGroup[] {
  if (!result || result.success === false) return []

  const stableGroups = (): ReleaseNoteGroup[] => {
    const rawReleases = result.releases
    if (Array.isArray(rawReleases) && rawReleases.length) {
      return rawReleases.slice(0, 5).map((release) => {
        const dateRaw = String(release.published_at || '')
        return {
          version: String(release.version || ''),
          isLatest: Boolean(release.is_latest),
          nightly: false,
          dateText: /^\d{4}-\d{2}-\d{2}/.test(dateRaw) ? dateRaw.slice(0, 10) : '',
          items: rawItems(release.changelog),
        }
      })
    }
    const items = rawItems(result.changelog)
    if (!items.length) return []
    return [{
      version: String(result.latest_version || ''),
      isLatest: false,
      nightly: false,
      dateText: '',
      items,
    }]
  }

  if (nightly) {
    // Nightly shows the pending commits on main. When the checkout is already
    // up to date there is no pending changelog here; never repeat the tip
    // commit (often a bundle rebuild) as release notes.
    if (result.update_available === false) return []
    const rawVersion = String(result.latest_version || '')
    const version = rawVersion.startsWith('main-') ? rawVersion.slice('main-'.length) : rawVersion
    const items = rawItems(result.changelog)
    if (items.length) {
      return [{
        version,
        isLatest: false,
        nightly: true,
        dateText: result.commit_date || '',
        items,
      }]
    }
    // Compare succeeded but every pending commit was an artifact rebuild:
    // there is no user-facing changelog, so hide the card.
    if (Number(result.behind_by || 0) > 0) return []
    // No commit delta available (ZIP install, unknown local hash, compare
    // failure): keep the legacy fallback of showing the latest stable notes.
    return stableGroups()
  }
  return stableGroups()
}
