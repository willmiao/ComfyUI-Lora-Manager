import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildFolderMenuItems,
  joinRelativeSubfolder,
  rekeyExpandedFolders,
  rekeyFolderPath,
  validateFolderLeafName,
} from '@/features/library/folderActions'
import {
  acknowledgeCheckUpdatesAll,
  filterRichVersions,
  formatEaCountdown,
  formatGateEventsText,
  hasAcknowledgedCheckUpdatesAll,
  richVersionBadges,
  summarizeGateEvents,
} from '@/features/library/updateChecks'
import type { UpdateVersionItem } from '@/api/lora'

beforeEach(() => localStorage.clear())

describe('S6 folder ops pure helpers', () => {
  it('validates single-segment folder names', () => {
    expect(validateFolderLeafName('New Folder')).toBe('')
    expect(validateFolderLeafName('a/b')).not.toBe('')
    expect(validateFolderLeafName('..')).not.toBe('')
    expect(validateFolderLeafName('')).not.toBe('')
  })

  it('builds folder menu items and rekeys URL/LS expanded paths under renamed subtree', () => {
    const items = buildFolderMenuItems({ folderRel: 'Flux.1 D', isRoot: false })
    expect(items.map((i) => i.id)).toEqual([
      'folder-scan',
      'folder-check-updates',
      'apply-template',
      'folder-new-sub',
      'folder-rename',
      'delete-folder',
    ])
    expect(items.every((i) => Boolean(i.icon))).toBe(true)
    const byId = (id: string) => items.find((i) => i.id === id)
    expect(byId('delete-folder')?.danger).toBe(true)
    expect(byId('delete-folder')!.group!).toBeGreaterThan(byId('folder-rename')!.group!)
    expect(byId('folder-new-sub')?.group).toBe(byId('folder-rename')?.group)
    expect(byId('folder-scan')?.group).not.toBe(byId('folder-new-sub')?.group)
    const rootItems = buildFolderMenuItems({ folderRel: '', isRoot: true })
    expect(rootItems.map((i) => i.id)).toEqual(['folder-scan', 'folder-new-sub'])
    expect(rekeyFolderPath('Flux.1 D/style/dark', 'Flux.1 D', 'Flux.1 Dv2')).toBe('Flux.1 Dv2/style/dark')
    expect(rekeyFolderPath('Other', 'Flux.1 D', 'Flux.1 Dv2')).toBe('Other')
    expect(rekeyExpandedFolders(['Flux.1 D', 'Flux.1 D/style'], 'Flux.1 D', 'Flux.1 Dv2')).toEqual(['Flux.1 Dv2', 'Flux.1 Dv2/style'])
    expect(joinRelativeSubfolder('Flux.1 D', 'concept')).toBe('Flux.1 D/concept')
  })
})

describe('S6 update check helpers', () => {
  it('reads/writes the classic prefixed ack key and summarizes gate events', () => {
    expect(hasAcknowledgedCheckUpdatesAll()).toBe(false)
    acknowledgeCheckUpdatesAll()
    expect(localStorage.getItem('lora_manager_ack_check_updates_for_all_models')).toBe('true')
    expect(hasAcknowledgedCheckUpdatesAll()).toBe(true)
    const events = [{ kind: 'became_free' }, { kind: 'new_gate' }, { kind: 'new_gate' }, { kind: 'other' }]
    expect(summarizeGateEvents(events)).toEqual({ becameFree: 1, newGate: 2, total: 4 })
    expect(formatGateEventsText(events)).toContain('1 version(s) became free')
  })

  it('filters rich versions by base model case-insensitively and trimmed', () => {
    const mk = (id: number, base: string, over: Partial<UpdateVersionItem> = {}): UpdateVersionItem => ({
      versionId: id, name: `V${id}`, baseModel: base, isInLibrary: false, shouldIgnore: false, ...over,
    })
    const list = [mk(1, 'FLUX.1 D'), mk(2, 'Pony'), mk(3, 'flux.1 d', { isEarlyAccess: true, shouldIgnore: true }), mk(4, '  Flux.1 D ')]
    expect(filterRichVersions(list, 'same-base', 'FLUX.1 D').map((v) => v.versionId)).toEqual([4, 3, 1])
    expect(filterRichVersions(list, 'same-base', '  FlUx.1 d ').map((v) => v.versionId)).toEqual([4, 3, 1])
    expect(filterRichVersions(list, 'same-base', '   ')).toHaveLength(4)
    expect(filterRichVersions(list, 'all', 'FLUX.1 D')).toHaveLength(4)
  })

  it('computes EA countdown rounded up in days/hours and drops expired/invalid dates', () => {
    const now = Date.parse('2026-12-23T12:00:00Z')
    expect(formatEaCountdown('2026-12-23T11:00:00Z', now)).toBe('')
    expect(formatEaCountdown('not-a-date', now)).toBe('')
    expect(formatEaCountdown(null, now)).toBe('')
    expect(formatEaCountdown('2026-12-24T12:00:00Z', now)).toBe('1d')
    expect(formatEaCountdown('2027-01-04T15:00:00Z', now)).toBe('13d')
    expect(formatEaCountdown('2026-12-23T17:10:00Z', now)).toBe('6h')
    expect(formatEaCountdown('2026-12-23T12:20:00Z', now)).toBe('1h')
  })

  it('builds rich version badges with library/EA exclusion, free success kind, onsite label and t() labels', () => {
    const inLibEa: UpdateVersionItem = {
      versionId: 1, name: 'v1', baseModel: 'X', isInLibrary: true, shouldIgnore: false, isEarlyAccess: true,
    }
    expect(richVersionBadges(inLibEa).map((b) => b.kind)).toEqual(['library'])

    const remoteEa: UpdateVersionItem = {
      versionId: 2, name: 'v2', baseModel: 'X', isInLibrary: false, shouldIgnore: true,
      isEarlyAccess: true, earlyAccessEndsAt: new Date(Date.now() + 3 * 86400000).toISOString(),
      usageControl: 'DownloadOnSiteOnly',
    }
    const plain = richVersionBadges(remoteEa)
    expect(plain.map((b) => b.kind)).toEqual(['ignored', 'ea', 'onsite'])
    expect(plain.find((b) => b.kind === 'ea')?.label).toBe('EA · 3d')
    expect(plain.find((b) => b.kind === 'onsite')?.label).toBe('On-site only')

    const freeBadges = richVersionBadges({ ...remoteEa, isEarlyAccess: false, usageControl: 'Download', gateLapsedAt: '2026-12-01' })
    expect(freeBadges.find((b) => b.kind === 'free')?.label).toBe('Free now')

    const calls: string[] = []
    const translated = richVersionBadges(remoteEa, (key, params, fb) => {
      calls.push(key)
      expect(params).toBeDefined()
      return `T:${fb}`
    })
    expect(translated.map((b) => b.label)).toEqual(['T:Ignored', 'T:EA · 3d', 'T:On-site only'])
    expect(calls).toContain('modals.model.versions.badges.ignored')
    expect(calls).toContain('modals.model.versions.badges.onSiteOnly')
  })
})
