import { describe, expect, it } from 'vitest'
import { listParamsFor } from '@/features/library/useLibraryData'
import { buildLoraListQuery } from '@/api/lora'
import type { LibraryFilters } from '@/features/library/libraryQuery'

const base: LibraryFilters = {
  folder: 'Flux.1 D/style', search: '', sort: 'name:asc', favoritesOnly: false, updatesOnly: false,
  recursive: true, baseModels: [], modelTypes: [], tagInclude: [], tagExclude: [], tagLogic: 'any',
  autoTagInclude: [], autoTagExclude: [], license: {}, vlmModelId: '', vlmBaseModel: '', vlmLabel: '',
}

describe('S3 listParamsFor filters & VLM', () => {
  it('maps tri-state tags, auto tags, model types, logic and license params', () => {
    const params = listParamsFor(
      {
        ...base,
        tagInclude: ['anime', '__no_tags__'],
        tagExclude: ['nsfw'],
        tagLogic: 'all',
        autoTagInclude: ['I2V'],
        autoTagExclude: ['Turbo'],
        modelTypes: ['lora', 'locon'],
        license: { noCredit: 'include', allowSelling: 'exclude', merges: 'exclude' },
      },
      1,
    )
    const q = buildLoraListQuery(params)
    expect(q.getAll('tag_include')).toEqual(['anime', '__no_tags__'])
    expect(q.getAll('tag_exclude')).toEqual(['nsfw'])
    expect(q.get('tag_logic')).toBe('all')
    expect(q.getAll('auto_tag_include')).toEqual(['I2V'])
    expect(q.getAll('auto_tag_exclude')).toEqual(['Turbo'])
    expect(q.getAll('model_type')).toEqual(['lora', 'locon'])
    expect(q.get('credit_required')).toBe('false')
    expect(q.get('allow_selling_generated_content')).toBe('false')
    expect(q.getAll('license_permission')).toEqual(['merges:exclude'])
  })

  it('suspends folder, group_by_model and sort during View Local Versions (VLM)', () => {
    const params = listParamsFor(
      { ...base },
      1,
      { group_by_model: true },
    )
    expect(params.group_by_model).toBe(true)

    const vlmParams = listParamsFor(
      { ...base, vlmModelId: '667004', vlmBaseModel: 'FLUX.1 D', vlmLabel: 'Test' },
      1,
      { group_by_model: true },
    )
    expect(vlmParams.civitai_model_id).toBe('667004')
    expect(vlmParams.folder).toBe('')
    expect(vlmParams.sort_by).toBe('version_id:desc')
    expect(vlmParams.group_by_model).toBe(false)
    expect(vlmParams.base_model).toEqual(['FLUX.1 D'])
  })

  it('passes empty-wildcard marker to list so zero models match', () => {
    const params = listParamsFor({ ...base, baseModels: ['__EMPTY_WILDCARD_RESULT__'] }, 1)
    expect(buildLoraListQuery(params).get('base_model')).toBe('__EMPTY_WILDCARD_RESULT__')
  })
})
