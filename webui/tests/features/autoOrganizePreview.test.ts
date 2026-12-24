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
    expect(rows[0].currentDir).toBe('Flux.2 Klein 9B/character')
    expect(rows[0].targetDir).toBe('Pony/anime')
    expect(rows[0].currentSegs).toEqual(['Flux.2 Klein 9B', 'character'])
    expect(rows[0].currentHighlight).toEqual([true, true])
    expect(rows[0].targetHighlight).toEqual([true, true])
    expect(rows[0].modelSubtitle).toBe('Afrobull (Artist Style) [MOSS | ANI | IL]')
    // Full path preserved for tooltip
    expect(rows[1].fullTo).toContain('Afrobull_PDXL_v5.safetensors')
    expect(filenameTokens('moss_base_v2.safetensors')).toEqual(['moss_', 'base_', 'v2.', 'safetensors'])
    expect(fileNameOf('C:\\models\\loras\\foo.safetensors')).toBe('foo.safetensors')
  })
})

describe('computeDirSegmentHighlights partial unchanged segments', () => {
  it('keeps shared trailing directory segment unhighlighted', () => {
    const { rows } = buildMoveViewRows([
      { model: 'A', from: '/m/loras/Flux.2 Klein 9B/character/a.safetensors', to: '/m/loras/Anima/character/a.safetensors' },
    ])
    expect(rows[0]!.fileName).toBe('a')
    expect(rows[0]!.currentHighlight).toEqual([true, false])
    expect(rows[0]!.targetHighlight).toEqual([true, false])
  })
})
