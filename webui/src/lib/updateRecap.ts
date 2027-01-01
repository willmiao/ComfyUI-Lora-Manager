import { STORAGE_KEYS } from '@/lib/storageKeys'
import type { ReleaseNoteGroup } from '@/lib/updateReleaseNotes'
import { STORAGE_PREFIX, readStorage, writeStorage } from '@/runtime/theme'

export interface UpdateRecap {
  channel: 'release' | 'nightly'
  fromVersion: string
  toVersion: string
  githubUrl: string
  groups: ReleaseNoteGroup[]
  createdAt: number
}

function removeStoredRecap(): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(`${STORAGE_PREFIX}${STORAGE_KEYS.updateRecap}`)
    localStorage.removeItem(STORAGE_KEYS.updateRecap)
  } catch {
    /* storage unavailable — nothing to clear */
  }
}

function normalizeGroup(value: unknown): ReleaseNoteGroup[] {
  if (!value || typeof value !== 'object') return []
  const group = value as Record<string, unknown>
  const items = Array.isArray(group.items)
    ? group.items.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : []
  return [{
    version: typeof group.version === 'string' ? group.version : '',
    isLatest: Boolean(group.isLatest),
    nightly: Boolean(group.nightly),
    dateText: typeof group.dateText === 'string' ? group.dateText : '',
    items,
  }]
}

function normalizeRecap(value: unknown): UpdateRecap | null {
  if (!value || typeof value !== 'object') return null
  const recap = value as Record<string, unknown>
  if (recap.channel !== 'release' && recap.channel !== 'nightly') return null
  if (typeof recap.toVersion !== 'string' || !recap.toVersion.trim()) return null
  return {
    channel: recap.channel,
    fromVersion: typeof recap.fromVersion === 'string' ? recap.fromVersion : '',
    toVersion: recap.toVersion,
    githubUrl: typeof recap.githubUrl === 'string' ? recap.githubUrl : '',
    groups: Array.isArray(recap.groups) ? recap.groups.flatMap(normalizeGroup) : [],
    createdAt: typeof recap.createdAt === 'number' && Number.isFinite(recap.createdAt) ? recap.createdAt : 0,
  }
}

/** Persist the recap for the next page load, which consumes it once. */
export function saveUpdateRecap(recap: UpdateRecap): void {
  try {
    writeStorage(STORAGE_KEYS.updateRecap, JSON.stringify(recap))
  } catch {
    /* quota / private mode — the recap is best-effort */
  }
}

/**
 * Read and immediately clear the pending recap so it is shown exactly once,
 * even if the user reloads before dismissing it or opens another tab.
 */
export function consumeUpdateRecap(): UpdateRecap | null {
  const raw = readStorage(STORAGE_KEYS.updateRecap)
  removeStoredRecap()
  if (!raw) return null
  try {
    return normalizeRecap(JSON.parse(raw))
  } catch {
    return null
  }
}

function parseSemver(value: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(value.trim())
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/**
 * Keep only release groups newer than the version that was installed before
 * the update. Falls back to every group when the baseline or tags are not
 * semantic versions (for example a channel switch from a nightly checkout).
 */
export function filterReleaseGroupsAfter(
  groups: ReleaseNoteGroup[],
  fromVersion: string,
): ReleaseNoteGroup[] {
  const baseline = parseSemver(fromVersion)
  if (!baseline) return groups
  const newer = groups.filter((group) => {
    if (group.nightly) return true
    const version = parseSemver(group.version)
    if (!version) return true
    for (let i = 0; i < 3; i += 1) {
      if (version[i] !== baseline[i]) return version[i] > baseline[i]
    }
    return false
  })
  return newer.length ? newer : groups
}
