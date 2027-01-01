import { describe, expect, it } from 'vitest'
import type { AppUpdateCheckResult } from '@/api/updater'
import { buildReleaseNoteGroups } from '@/lib/updateReleaseNotes'

function result(overrides: Partial<AppUpdateCheckResult> = {}): AppUpdateCheckResult {
  return {
    success: true,
    current_version: 'v1.3.4',
    latest_version: 'v1.4.0',
    update_available: true,
    ...overrides,
  }
}

describe('buildReleaseNoteGroups', () => {
  it('returns the latest five releases as raw release-note groups', () => {
    const releases = Array.from({ length: 7 }, (_, i) => ({
      version: `v2.0.${6 - i}`,
      is_latest: i === 0,
      published_at: '2026-12-20T10:00:00Z',
      changelog: [`**Item** ${i}`],
    }))
    const groups = buildReleaseNoteGroups(result({ releases, latest_version: 'v2.0.6' }), false)

    expect(groups).toHaveLength(5)
    expect(groups[0]).toEqual({
      version: 'v2.0.6',
      isLatest: true,
      nightly: false,
      dateText: '2026-12-20',
      items: ['**Item** 0'],
    })
    expect(groups[4].version).toBe('v2.0.2')
  })

  it('falls back to the single changelog when releases are unavailable', () => {
    const groups = buildReleaseNoteGroups(result({ changelog: '## v1.4.0\n- New feature' }), false)

    expect(groups).toEqual([{
      version: 'v1.4.0',
      isLatest: false,
      nightly: false,
      dateText: '',
      items: ['## v1.4.0\n- New feature'],
    }])
  })

  it('returns no groups for an up-to-date nightly result', () => {
    expect(buildReleaseNoteGroups(result({
      nightly: true,
      latest_version: 'main-8888888',
      update_available: false,
      changelog: ['latest commit'],
      releases: [{ version: 'v3.0.0', changelog: ['Feature A'] }],
    }), true)).toEqual([])
  })

  it('returns pending nightly commits with a stripped main- version', () => {
    const groups = buildReleaseNoteGroups(result({
      nightly: true,
      latest_version: 'main-9999999',
      update_available: true,
      behind_by: 2,
      commit_date: '2026-07-29',
      changelog: ['fix: latest', 'feat: earlier'],
    }), true)

    expect(groups).toEqual([{
      version: '9999999',
      isLatest: false,
      nightly: true,
      dateText: '2026-07-29',
      items: ['fix: latest', 'feat: earlier'],
    }])
  })

  it('hides an artifact-only nightly update with pending commits but no items', () => {
    expect(buildReleaseNoteGroups(result({
      nightly: true,
      latest_version: 'main-9999999',
      update_available: true,
      behind_by: 1,
      changelog: [],
    }), true)).toEqual([])
  })

  it('falls back to stable notes when the nightly compare delta is unavailable', () => {
    const groups = buildReleaseNoteGroups(result({
      nightly: true,
      latest_version: 'main-9999999',
      update_available: true,
      behind_by: 0,
      changelog: [],
      releases: [{ version: 'v3.0.0', is_latest: true, changelog: ['Feature A'] }],
    }), true)

    expect(groups).toHaveLength(1)
    expect(groups[0].version).toBe('v3.0.0')
    expect(groups[0].nightly).toBe(false)
  })
})
