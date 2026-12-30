import { describe, expect, it } from 'vitest'
import { buildBulkMenuItems } from '@/features/library/bulkActions'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

function withLibraryKeys(): Record<string, unknown> {
  return enCatalog as Record<string, unknown>
}

describe('bulk menu items', () => {
  it('disables count-dependent items at 0 selected and includes danger delete', () => {
    const items = buildBulkMenuItems({ count: 0, standalone: false })
    expect(items.find((i) => i.id === 'bulk-tags')?.disabled).toBe(true)
    const del = items.find((i) => i.id === 'bulk-delete')!
    expect(del.danger).toBe(true)
    expect(del.testid).toBe('bulk-menu-bulk-delete')
  })

  it('follows classic bulk group order (Metadata -> Workflow -> Attributes -> Download -> Organize -> Delete)', () => {
    const items = buildBulkMenuItems({ count: 3, standalone: false })
    const byId = (id: string) => items.find((i) => i.id === id)!
    const orderedGroupIds = ['bulk-refresh', 'bulk-send', 'bulk-tags', 'bulk-examples', 'bulk-apply-template', 'bulk-delete']
    const groupNums = orderedGroupIds.map((id) => byId(id).group!)
    expect(groupNums).toEqual([0, 1, 2, 3, 4, 6])
    expect(byId('bulk-send').group).toBe(byId('bulk-copy-all').group)
    expect(byId('bulk-tags').group).toBe(byId('bulk-rating').group)
    expect(byId('bulk-auto-organize').group).toBe(byId('bulk-move').group)
    expect(byId('bulk-clear-selection')).toBeUndefined()
    for (const item of items) expect(item.icon).toBeTruthy()
    expect(byId('bulk-move').label).toBe('Move to folder')
    const examples = byId('bulk-examples')
    expect(examples.children?.map((c) => c.id)).toEqual(['bulk-examples-missing', 'bulk-examples-force'])
    expect(examples.children?.map((c) => c.label)).toEqual(['Download missing', 'Re-process all'])
  })

  it('adapts skip/resume visibility to selected skip flags', () => {
    const noneSkipped = buildBulkMenuItems({ count: 3, standalone: false, skipCount: 0, knownSkipCount: 3 }).map((i) => i.id)
    expect(noneSkipped).toContain('bulk-skip-refresh')
    expect(noneSkipped).not.toContain('bulk-resume-refresh')

    const allSkipped = buildBulkMenuItems({ count: 3, standalone: false, skipCount: 3, knownSkipCount: 3 }).map((i) => i.id)
    expect(allSkipped).toContain('bulk-resume-refresh')
    expect(allSkipped).not.toContain('bulk-skip-refresh')

    const mixed = buildBulkMenuItems({ count: 3, standalone: false, skipCount: 1, knownSkipCount: 3 }).map((i) => i.id)
    expect(mixed).toContain('bulk-skip-refresh')
    expect(mixed).toContain('bulk-resume-refresh')
  })
})

describe('bulk menu favorite parity (replaces removed floating BulkActionBar Favorite button)', () => {
  it('includes bulk-favorite item with custom label and disabled while busy', () => {
    const items = buildBulkMenuItems({ count: 2, standalone: false, favoriteLabel: 'Remove from Favorites', favoriteBusy: false })
    const fav = items.find((i) => i.id === 'bulk-favorite')!
    expect(fav.label).toBe('Remove from Favorites')
    expect(fav.testid).toBe('bulk-menu-bulk-favorite')
    expect(fav.disabled).toBe(false)

    const busyItems = buildBulkMenuItems({ count: 2, standalone: false, favoriteBusy: true })
    expect(busyItems.find((i) => i.id === 'bulk-favorite')?.disabled).toBe(true)
    expect(buildBulkMenuItems({ count: 0, standalone: false }).find((i) => i.id === 'bulk-favorite')?.disabled).toBe(true)
  })
})

describe('bulk menu Copy all syntax fallback', () => {
  it('lifts bulk-copy-all to a top-level item right after bulk-send and keeps it enabled in standalone', () => {
    const items = buildBulkMenuItems({ count: 4, standalone: true })
    const ids = items.map((i) => i.id)
    const sendIdx = ids.indexOf('bulk-send')
    expect(sendIdx).toBeGreaterThan(-1)
    expect(ids[sendIdx + 1]).toBe('bulk-copy-all')

    const send = items[sendIdx]!
    expect(send.disabled).toBe(true)
    expect(send.children?.map((c) => c.id)).toEqual(['bulk-send-append', 'bulk-send-replace'])

    const copyAll = items[sendIdx + 1]!
    expect(copyAll.label).toBe('Copy LoRA syntax')
    expect(copyAll.testid).toBe('bulk-menu-copy-all')
    expect(copyAll.group).toBe(send.group)
    expect(copyAll.disabled).toBe(false)
    expect(copyAll.children).toBeUndefined()
    expect(ids).toContain('bulk-favorite')
  })

  it('disables bulk-copy-all only when selection is empty', () => {
    expect(buildBulkMenuItems({ count: 0, standalone: true }).find((i) => i.id === 'bulk-copy-all')?.disabled).toBe(true)
    expect(buildBulkMenuItems({ count: 2, standalone: false }).find((i) => i.id === 'bulk-copy-all')?.disabled).toBe(false)
  })

  it('uses Copy embedding syntax label for embedding libraries and keeps testid', () => {
    setI18nMessagesForTests('en', withLibraryKeys())
    for (const state of [
      { count: 2, standalone: false, libraryKind: 'embeddings', sendKind: 'prompt-append' as const },
      { count: 2, standalone: false, libraryKind: 'embeddings' },
    ]) {
      const copyAll = buildBulkMenuItems(state).find((i) => i.id === 'bulk-copy-all')!
      expect(copyAll.label).toBe('Copy embedding syntax')
      expect(copyAll.testid).toBe('bulk-menu-copy-all')
    }
    const ckptCopy = buildBulkMenuItems({ count: 2, standalone: false, libraryKind: 'checkpoints', sendKind: 'model-widget' })
      .find((i) => i.id === 'bulk-copy-all')!
    expect(ckptCopy.label).toBe('Copy model filename')
  })
})

describe('bulk menu reuses scope-free action labels', () => {
  it('matches single-card labels for shared actions without repeating scope words', () => {
    setI18nMessagesForTests('en', withLibraryKeys())
    const byId = (id: string) => buildBulkMenuItems({ count: 5, standalone: false }).find((i) => i.id === id)!
    expect(byId('bulk-refresh').label).toBe('Refresh Civitai data')
    expect(byId('bulk-check-updates').label).toBe('Check updates')
    expect(byId('bulk-rating').label).toBe('Set content rating')
    expect(byId('bulk-move').label).toBe('Move to folder')
    expect(byId('bulk-tags').label).toBe('Add tags…')
    expect(byId('bulk-base-model').label).toBe('Set base model…')
    expect(byId('bulk-apply-template').label).toBe('Apply filename template…')
    expect(byId('bulk-auto-organize').label).toBe('Auto-organize…')
  })
})

describe('bulk menu noun-aware delete label', () => {
  it('keeps default LoRA/model delete labels when libraryKind is omitted or loras', () => {
    expect(buildBulkMenuItems({ count: 1, standalone: false }).find((i) => i.id === 'bulk-delete')?.label).toBe('Delete 1 model…')
    expect(buildBulkMenuItems({ count: 3, standalone: false }).find((i) => i.id === 'bulk-delete')?.label).toBe('Delete 3 models…')
    expect(
      buildBulkMenuItems({ count: 3, standalone: false, libraryKind: 'loras' }).find((i) => i.id === 'bulk-delete')?.label,
    ).toBe('Delete 3 models…')
  })

  it('uses singular/plural library noun for non-loras libraryKind', () => {
    setI18nMessagesForTests('en', withLibraryKeys())
    expect(
      buildBulkMenuItems({ count: 1, standalone: false, libraryKind: 'checkpoints' }).find((i) => i.id === 'bulk-delete')?.label,
    ).toBe('Delete 1 checkpoint…')
    expect(
      buildBulkMenuItems({ count: 4, standalone: false, libraryKind: 'checkpoints' }).find((i) => i.id === 'bulk-delete')?.label,
    ).toBe('Delete 4 checkpoints…')
  })
})
