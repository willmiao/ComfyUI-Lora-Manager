import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@/api/workflow'
import {
  buildNodeGenParamUpdates,
  extractSendableGenParams,
  findMatchingWidgets,
  getWidgetNames,
  parseCombinedSamplerName,
  resolveGenParamsSendTargetKeys,
  resolveSamplerScheduler,
} from '@/features/detail/genParams'

describe('resolveSamplerScheduler', () => {
  it('resolves direct display names and lowercase aliases present in the classic table', () => {
    expect(resolveSamplerScheduler('Euler a')).toEqual({ sampler: 'euler_ancestral', scheduler: null })
    expect(resolveSamplerScheduler('DPM++ 2M')).toEqual({ sampler: 'dpmpp_2m', scheduler: null })
    expect(resolveSamplerScheduler('dpmpp_2m')).toEqual({ sampler: 'dpmpp_2m', scheduler: null })
  })

  it('handles scheduler-only values before internal-name regex', () => {
    expect(resolveSamplerScheduler('Karras')).toEqual({ sampler: null, scheduler: 'karras' })
    expect(resolveSamplerScheduler('sgm_uniform')).toEqual({ sampler: null, scheduler: 'sgm_uniform' })
  })

  it('passes through internal names and parses combined space names (classic step order)', () => {
    expect(resolveSamplerScheduler('dpmpp_2m_sde')).toEqual({ sampler: 'dpmpp_2m_sde', scheduler: null })
    expect(resolveSamplerScheduler('DPM++ 2M Karras')).toEqual({ sampler: 'dpmpp_2m', scheduler: 'karras' })
    // Classic step 4 internal-name regex runs before underscore combined parsing:
    expect(resolveSamplerScheduler('er_sde_beta')).toEqual({ sampler: 'er_sde_beta', scheduler: null })
    // parseCombinedSamplerName itself still handles underscore-separated values:
    expect(parseCombinedSamplerName('er_sde_beta')).toEqual({ sampler: 'er_sde', scheduler: 'beta' })
    expect(parseCombinedSamplerName('Euler a simple')).toEqual({ sampler: 'euler_ancestral', scheduler: 'simple' })
    expect(parseCombinedSamplerName('not a combo')).toBeNull()
  })

  it('extracts last path segment for custom formats and skips unknown values', () => {
    expect(resolveSamplerScheduler('multistep/dpmpp_2m Karras')).toEqual({
      sampler: 'dpmpp_2m',
      scheduler: 'karras',
    })
    expect(resolveSamplerScheduler('CompletelyUnknownSamplerName')).toEqual({
      sampler: null,
      scheduler: null,
    })
    expect(resolveSamplerScheduler(undefined)).toEqual({ sampler: null, scheduler: null })
    expect(resolveSamplerScheduler(123)).toEqual({ sampler: null, scheduler: null })
  })
})

describe('getWidgetNames / findMatchingWidgets / buildNodeGenParamUpdates', () => {
  it('reads top-level widget_names or capabilities.widget_names', () => {
    expect(getWidgetNames({ widget_names: ['seed', 'steps'] })).toEqual(['seed', 'steps'])
    expect(getWidgetNames({ capabilities: { widget_names: ['noise_seed'] } })).toEqual(['noise_seed'])
    expect(getWidgetNames({})).toEqual([])
    expect(getWidgetNames(null)).toEqual([])
  })

  it('matches candidates case-insensitively and emits canonical candidate names', () => {
    const updates = findMatchingWidgets(
      ['Noise_Seed', 'Steps', 'CFG', 'Sampler', 'Scheduler'],
      { seed: 42, steps: 28, cfg: 4.5, sampler: 'dpmpp_2m', scheduler: 'karras' },
      'KSampler',
    )
    expect(updates).toEqual([
      { widgetName: 'noise_seed', value: 42 },
      { widgetName: 'steps', value: 28 },
      { widgetName: 'cfg', value: 4.5 },
      { widgetName: 'sampler', value: 'dpmpp_2m' },
      { widgetName: 'scheduler', value: 'karras' },
    ])
  })

  it('skips empty values and applies node-type-specific overrides first', () => {
    expect(findMatchingWidgets(['seed', 'value'], { seed: '' }, 'GlobalSeed //Inspire')).toEqual([])
    expect(findMatchingWidgets(['seed', 'value'], { seed: 7 }, 'GlobalSeed //Inspire')).toEqual([
      { widgetName: 'value', value: 7 },
    ])
    expect(findMatchingWidgets([], { seed: 7 })).toEqual([])
    expect(findMatchingWidgets(['seed'], { seed: 0, cfg: null, steps: undefined })).toEqual([
      { widgetName: 'seed', value: 0 },
    ])
  })

  it('buildNodeGenParamUpdates uses WorkflowNode widget_names/capabilities and type_name', () => {
    const node: WorkflowNode = {
      id: 10,
      type_name: 'GlobalSeed //Inspire',
      capabilities: { widget_names: ['Value', 'steps'] },
    }
    expect(buildNodeGenParamUpdates(node, { seed: 123, steps: 20, cfg: 5 })).toEqual([
      { widgetName: 'value', value: 123 },
      { widgetName: 'steps', value: 20 },
    ])
    expect(buildNodeGenParamUpdates(null, { seed: 1 })).toEqual([])
  })
})

describe('extractSendableGenParams', () => {
  it('extracts seed/steps/cfg and resolves sampler+scheduler from sampler display string', () => {
    const out = extractSendableGenParams({
      seed: '42',
      steps: '28',
      cfgScale: '4.5',
      sampler: 'DPM++ 2M Karras',
      raw: { cfg_scale: '5.0' },
    })
    // raw.cfg_scale wins over cfgScale when both present
    expect(out).toEqual({
      seed: '42',
      steps: '28',
      cfg: '5.0',
      sampler: 'dpmpp_2m',
      scheduler: 'karras',
    })
  })

  it('honors explicit scheduler from meta or raw over resolved scheduler', () => {
    const out = extractSendableGenParams({
      seed: 0,
      sampler: 'Euler a Karras',
      raw: { cfg: 7, scheduler: 'beta' },
    })
    expect(out).toEqual({ seed: 0, cfg: 7, sampler: 'euler_ancestral', scheduler: 'beta' })
  })

  it('supports raw-style fields directly and returns {} when nothing sendable', () => {
    expect(extractSendableGenParams({ cfg_scale: '6', sampler: 'karras' })).toEqual({
      cfg: '6',
      scheduler: 'karras',
    })
    expect(extractSendableGenParams(null)).toEqual({})
    expect(extractSendableGenParams(undefined)).toEqual({})
    expect(extractSendableGenParams({ seed: '', steps: null, sampler: '??? unknown ???' })).toEqual({})
    // Scheduler-only explicit string with unrecognized sampler still sends scheduler
    expect(extractSendableGenParams({ sampler: 'Unknown', scheduler: 'simple' })).toEqual({
      scheduler: 'simple',
    })
  })
})

describe('resolveGenParamsSendTargetKeys', () => {
  it('returns enabled nodes marked send_gen_params only', () => {
    const nodes: Record<string, WorkflowNode> = {
      a: { id: 1, marker_role: 'send_gen_params' },
      disabled: { id: 2, marker_role: 'send_gen_params', mode: 4 },
      other: { id: 3, marker_role: 'send_prompt_target' },
      excluded: { id: 4, marker_role: 'send_gen_params', exclude_send: true },
    }
    expect(resolveGenParamsSendTargetKeys(nodes)).toEqual({ keys: ['a'] })
  })

  it('returns error when no marked node is enabled', () => {
    const empty = resolveGenParamsSendTargetKeys({})
    expect(empty.keys).toEqual([])
    expect(empty.error).toContain('Send Gen Params Target')
  })
})
