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
  formatGateEventsText,
  hasAcknowledgedCheckUpdatesAll,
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
    const ids = buildFolderMenuItems({ folderRel: 'Flux.1 D', isRoot: false }).map((i) => i.id)
    expect(ids).toEqual(['folder-open', 'folder-new-sub', 'folder-rename', 'folder-scan', 'folder-check-updates'])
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

  it('filters rich versions by base model and renders badges', () => {
    const mk = (id: number, base: string, over: Partial<UpdateVersionItem> = {}): UpdateVersionItem => ({
      versionId: id, name: `V${id}`, baseModel: base, isInLibrary: false, shouldIgnore: false, ...over,
    })
    const list = [mk(1, 'FLUX.1 D'), mk(2, 'Pony'), mk(3, 'FLUX.1 D', { isEarlyAccess: true, shouldIgnore: true })]
    expect(filterRichVersions(list, 'same-base', 'FLUX.1 D').map((v) => v.versionId)).toEqual([1, 3])
    expect(filterRichVersions(list, 'all', 'FLUX.1 D')).toHaveLength(3)
  })
})
