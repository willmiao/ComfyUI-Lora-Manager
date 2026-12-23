import { describe, expect, it } from 'vitest'
import { buildMoveViewRows, commonBaseDir, fileNameOf, filenameTokens, relativeDirLabel } from '@/features/library/autoOrganizePreview'

describe('autoOrganizePreview helpers', () => {
  it('computes common directory prefix by whole segment, not character substring', () => {
    expect(commonBaseDir([
      '/models/loras/Flux.2 Klein 9B/character/a.safetensors',
      '/models/loras/Flux.2 Klein 9B/character/b.safetensors',
      '/models/loras/Flux.2 Klein 9B/style/c.safetensors',
    ])).toBe('/models/loras/Flux.2 Klein 9B')

    // Segment differs ('Flux.2' vs 'Flux.2 Klein') -> must stop before that segment
    expect(commonBaseDir([
      '/models/loras/Flux.2/a.safetensors',
      '/models/loras/Flux.2 Klein/b.safetensors',
    ])).toBe('/models/loras')

    expect(commonBaseDir([])).toBe('')
    expect(relativeDirLabel('/models/loras', '/models/loras')).toBe('./')
    expect(relativeDirLabel('/models/loras/Pony/anime', '/models/loras')).toBe('Pony/anime')
  })

  it('builds filename-first rows so identical model titles are still distinguishable', () => {
    const { baseDir, rows } = buildMoveViewRows([
      {
        model: 'Afrobull (Artist Style) [MOSS | ANI | IL]',
        from: '/home/u/models/loras/Flux.2 Klein 9B/character/Afrobull_PDXL_v4.safetensors',
        to: '/home/u/models/loras/Pony/anime/Afrobull_PDXL_v4.safetensors',
      },
      {
        model: 'Afrobull (Artist Style) [MOSS | ANI | IL]',
        from: '/home/u/models/loras/Flux.2 Klein 9B/character/Afrobull_PDXL_v5.safetensors',
        to: '/home/u/models/loras/Pony/anime/Afrobull_PDXL_v5.safetensors',
      },
    ])
    expect(baseDir).toBe('/home/u/models/loras')
    expect(rows.map((r) => r.fileName)).toEqual(['Afrobull_PDXL_v4', 'Afrobull_PDXL_v5'])
    expect(rows[0].fullFileName).toBe('Afrobull_PDXL_v4.safetensors')
    expect(rows[0].currentDir).toBe('Flux.2 Klein 9B/character')
    expect(rows[0].targetDir).toBe('Pony/anime')
    expect(rows[0].currentSegs).toEqual(['Flux.2 Klein 9B', 'character'])
    expect(rows[0].modelSubtitle).toBe('Afrobull (Artist Style) [MOSS | ANI | IL]')
    // Full path preserved for tooltip
    expect(rows[1].fullTo).toContain('Afrobull_PDXL_v5.safetensors')
    const partial = buildMoveViewRows([{ from: '/r/loras/Flux.2/character/a.safetensors', to: '/r/loras/Anima/character/a.safetensors' }]).rows[0]!
    expect(partial.fromDisplaySegs.map((s) => [s.label, s.changed])).toEqual([['Flux.2', true], ['character', false]])
    expect(partial.toDisplaySegs.map((s) => [s.label, s.changed])).toEqual([['Anima', true], ['character', false]])
    expect(partial.sharedPrefix).toBe('…/loras/')
    expect(filenameTokens('moss_base_v2.safetensors')).toEqual(['moss_', 'base_', 'v2.', 'safetensors'])
    expect(fileNameOf('C:\\models\\loras\\foo.safetensors')).toBe('foo.safetensors')
    // LCS marks only the changed directory segment, leaving shared folders neutral.
    expect(rows[0].fromDisplaySegs.map((s) => s.changed)).toEqual([true, true])
    expect(rows[0].toDisplaySegs.map((s) => s.changed)).toEqual([true, true])
  })
})
