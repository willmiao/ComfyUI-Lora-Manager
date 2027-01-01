import { beforeEach, describe, expect, it } from 'vitest'
import type { ReleaseNoteGroup } from '@/lib/updateReleaseNotes'
import {
  consumeUpdateRecap,
  filterReleaseGroupsAfter,
  saveUpdateRecap,
  type UpdateRecap,
} from '@/lib/updateRecap'

const STORAGE_KEY = 'lora_manager_pending_update_recap'

function group(version: string, nightly = false): ReleaseNoteGroup {
  return { version, isLatest: false, nightly, dateText: '', items: ['x'] }
}

const recap: UpdateRecap = {
  channel: 'release',
  fromVersion: 'v1.3.4',
  toVersion: 'v1.4.0',
  githubUrl: 'https://github.com/willmiao/ComfyUI-Lora-Manager/releases/tag/v1.4.0',
  groups: [{
    version: 'v1.4.0',
    isLatest: true,
    nightly: false,
    dateText: '2026-12-20',
    items: ['Feature A'],
  }],
  createdAt: 123,
}

beforeEach(() => {
  localStorage.clear()
})

describe('update recap storage', () => {
  it('round-trips and consumes the recap exactly once', () => {
    saveUpdateRecap(recap)

    expect(localStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(recap))
    expect(consumeUpdateRecap()).toEqual(recap)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(consumeUpdateRecap()).toBeNull()
  })

  it('removes corrupt storage and returns null', () => {
    localStorage.setItem(STORAGE_KEY, '{not json')

    expect(consumeUpdateRecap()).toBeNull()
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('drops invalid entries and non-string items while normalizing', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      channel: 'nightly',
      toVersion: 'main-abc1234',
      groups: [
        { version: 'abc1234', nightly: true, items: ['keep', 42, '  '] },
        'bad',
      ],
    }))

    expect(consumeUpdateRecap()).toEqual({
      channel: 'nightly',
      fromVersion: '',
      toVersion: 'main-abc1234',
      githubUrl: '',
      groups: [{
        version: 'abc1234',
        isLatest: false,
        nightly: true,
        dateText: '',
        items: ['keep'],
      }],
      createdAt: 0,
    })
  })

  it('rejects unknown channels', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...recap, channel: 'beta' }))

    expect(consumeUpdateRecap()).toBeNull()
  })
})

describe('filterReleaseGroupsAfter', () => {
  it('keeps only releases newer than the installed version', () => {
    const groups = [group('v1.5.0'), group('v1.4.0'), group('v1.3.4'), group('v1.3.3')]

    expect(filterReleaseGroupsAfter(groups, 'v1.3.4').map((g) => g.version)).toEqual(['v1.5.0', 'v1.4.0'])
  })

  it('keeps every group when the baseline is not a semantic version', () => {
    const groups = [group('v1.5.0'), group('v1.4.0')]

    expect(filterReleaseGroupsAfter(groups, 'main-abc1234')).toHaveLength(2)
  })

  it('keeps every group when nothing compares newer', () => {
    const groups = [group('v1.3.4')]

    expect(filterReleaseGroupsAfter(groups, 'v1.3.4')).toHaveLength(1)
  })
})
