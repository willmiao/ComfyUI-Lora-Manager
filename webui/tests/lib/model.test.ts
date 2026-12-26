import { describe, expect, it } from 'vitest'
import type { AppSettings, LoraModel } from '@/api/types'
import {
  getCivitaiTarget,
  getDisplayName,
  getModelMeta,
  getModelMetaParts,
  getWanVideoBaseLabel,
  stripRedundantVersionPrefix,
  stripRedundantBaseBracketSuffix,
  getSubtypeBadge,
  hasCivitaiData,
  loraPath,
} from '@/lib/model'
import { formatCount, formatFileSize } from '@/lib/format'
import { buildLoraCopyText, buildLoraSyntax, parseUsageTips } from '@/lib/syntax'

function makeModel(overrides: Partial<LoraModel> = {}): LoraModel {
  return {
    model_name: 'Friendly Model',
    file_name: 'friendly_model_v1',
    folder: 'Flux.1 D/style',
    base_model: 'Flux.1 D',
    file_path: '/models/loras/Flux.1 D/style/friendly_model_v1.safetensors',
    file_size: 19256832,
    civitai: { id: 11, modelId: 22, name: 'V1' },
    sub_type: 'lora',
    favorite: false,
    ...overrides,
  }
}

describe('display name and meta', () => {
  it('honours the legacy model_name_display preference', () => {
    const model = makeModel()
    expect(getDisplayName(model, { model_name_display: 'model_name' })).toBe('Friendly Model')
    expect(getDisplayName(model, { model_name_display: 'file_name' })).toBe('friendly_model_v1')
    expect(getDisplayName(model, {})).toBe('Friendly Model')
    expect(getDisplayName({ model_name: '', file_name: 'only_file' }, { model_name_display: 'model_name' })).toBe('only_file')
  })

  it('builds a fixed single-line BASE · VERSION · SIZE meta', () => {
    expect(getModelMeta(makeModel(), {})).toBe('FLUX.1 D · V1 · 18.4 MB')
    expect(getModelMeta(makeModel({ civitai: {} }), {})).toBe('FLUX.1 D · 18.4 MB')
    expect(getModelMeta(makeModel(), { show_version_on_card: false })).toBe('FLUX.1 D · 18.4 MB')
    expect(getModelMeta(makeModel({ civitai: {}, base_model: null, file_size: 0 }), {})).toBe('UNKNOWN')
  })

  it('always includes the base model even when the version is hidden by settings', () => {
    expect(getModelMeta(makeModel({ civitai: { name: 'long version name' } }), { show_version_on_card: false })).toBe(
      'FLUX.1 D · 18.4 MB',
    )
  })
})

describe('subtypes and sources', () => {
  it('maps API subtypes to canonical badge labels and full names', () => {
    expect(getSubtypeBadge('lora')).toEqual({ badge: 'LORA', full: 'LoRA' })
    expect(getSubtypeBadge('locon')).toEqual({ badge: 'LYCORIS', full: 'LyCORIS' })
    expect(getSubtypeBadge('dora')).toEqual({ badge: 'DORA', full: 'DoRA' })
    expect(getSubtypeBadge('checkpoint')).toEqual({ badge: 'CHECKPOINT', full: 'Checkpoint' })
    expect(getSubtypeBadge('diffusion_model')).toEqual({ badge: 'DIFFUSION', full: 'Diffusion Model' })
    expect(getSubtypeBadge('unknown_kind')).toEqual({ badge: 'UNKNOWN_KIND', full: 'unknown_kind' })
    expect(getSubtypeBadge(undefined)).toEqual({ badge: 'LORA', full: 'LoRA' })
  })

  it('builds CivitAI links and falls back to source/HF URLs', () => {
    expect(getCivitaiTarget(makeModel())).toEqual({ url: 'https://civitai.com/models/22?modelVersionId=11', label: 'CivitAI' })
    expect(getCivitaiTarget(makeModel({ civitai: {}, source_platform: 'huggingface', source_url: 'https://hf.co/x' }))).toEqual({
      url: 'https://hf.co/x',
      label: 'huggingface',
    })
    expect(getCivitaiTarget(makeModel({ civitai: {}, hf_url: 'https://hf.co/y' }))).toEqual({
      url: 'https://hf.co/y',
      label: 'Hugging Face',
    })
    expect(getCivitaiTarget(makeModel({ civitai: {} }))).toBeNull()
    expect(hasCivitaiData(makeModel())).toBe(true)
    expect(hasCivitaiData(makeModel({ civitai: {} }))).toBe(false)
  })

  it('builds folder-aware lora paths', () => {
    expect(loraPath(makeModel())).toBe('Flux.1 D/style/friendly_model_v1')
    expect(loraPath(makeModel({ folder: '' }))).toBe('friendly_model_v1')
    expect(loraPath(makeModel({ folder: 'anime\\soft\\' }))).toBe('anime/soft/friendly_model_v1')
  })
})

describe('formatting', () => {
  it('formats binary file sizes the way the library summarizes totals', () => {
    expect(formatFileSize(19256832)).toBe('18.4 MB')
    expect(formatFileSize(486 * 1024 * 1024)).toBe('486 MB')
    expect(formatFileSize(642465644592)).toBe('598 GB')
    expect(formatFileSize(0)).toBe('—')
    expect(formatFileSize(null)).toBe('—')
    expect(formatCount(939)).toBe('939')
    expect(formatCount(1000)).toBe('1,000')
  })
})

describe('LoRA syntax', () => {
  it('defaults to folder path unless lora_syntax_format is explicitly legacy (D1)', () => {
    expect(buildLoraSyntax(makeModel(), {})).toBe('<lora:Flux.1 D/style/friendly_model_v1:1>')
    expect(buildLoraSyntax(makeModel(), { lora_syntax_format: 'path' })).toBe(
      '<lora:Flux.1 D/style/friendly_model_v1:1>',
    )
    expect(buildLoraSyntax(makeModel(), { lora_syntax_format: 'legacy' })).toBe('<lora:friendly_model_v1:1>')
  })

  it('uses usage tips for strength and clip strength', () => {
    const model = makeModel({ usage_tips: JSON.stringify({ strength: 0.8, clip_strength: 0.5 }) })
    expect(buildLoraSyntax(model, {})).toBe('<lora:Flux.1 D/style/friendly_model_v1:0.8:0.5>')
    expect(buildLoraSyntax(makeModel({ usage_tips: '{"strength":"0.7"}' }), {})).toBe('<lora:Flux.1 D/style/friendly_model_v1:0.7>')
  })

  it('appends single or multiple trigger-word groups with legacy separators when enabled', () => {
    const single = buildLoraCopyText(
      makeModel({ civitai: { trainedWords: [' elden ring, fantasy , ' ] } } as never),
      { include_trigger_words: true },
    )
    expect(single.text).toBe('<lora:Flux.1 D/style/friendly_model_v1:1>, elden ring, fantasy')
    expect(single.messageKey).toBe('uiHelpers.lora.syntaxCopiedWithTriggerWords')

    const multi = buildLoraCopyText(
      makeModel({ civitai: { trainedWords: ['elden ring, gold', 'painting, oil', ''] } } as never),
      { include_trigger_words: true },
    )
    expect(multi.text).toBe(
      `<lora:Flux.1 D/style/friendly_model_v1:1>, elden ring, gold\n${'-'.repeat(17)}\npainting, oil`,
    )
    expect(multi.messageKey).toBe('uiHelpers.lora.syntaxCopiedWithTriggerWordGroups')

    const off = buildLoraCopyText(makeModel({ civitai: { trainedWords: ['a'] } } as never), { include_trigger_words: false })
    expect(off.text).not.toContain('a,')
    const none = buildLoraCopyText(makeModel({ civitai: { trainedWords: [] } } as never), { include_trigger_words: true })
    expect(none.messageKey).toBe('uiHelpers.lora.syntaxCopiedNoTriggerWords')
  })

  it('parses usage tips defensively', () => {
    expect(parseUsageTips('{bad json')).toEqual({})
    expect(parseUsageTips('')).toEqual({})
    expect(parseUsageTips({ strength: 1 })).toEqual({ strength: 1 })
  })
})

describe('stripRedundantVersionPrefix & getModelMetaParts', () => {
  it('strips repeated base leading tokens cleanly without cutting mid-word', () => {
    expect(stripRedundantVersionPrefix('MOSS IMAGE', 'MOSS-Base-Distill-4step')).toBe('Base-Distill-4step')
    expect(stripRedundantVersionPrefix('Flux.1 D', 'Flux.1 D v5.0')).toBe('v5.0')
    expect(stripRedundantVersionPrefix('Illustrious', 'Illustrious')).toBe('')
    expect(stripRedundantVersionPrefix('Pony', 'PonyDiffusionXL')).toBe('PonyDiffusionXL')
    expect(stripRedundantVersionPrefix('SDXL 1.0', 'V2')).toBe('V2')
  })

  it('strips trailing [Base] bracket tag only when it duplicates the Base label', () => {
    expect(stripRedundantBaseBracketSuffix('ILLUSTRIOUS', 'v1.0 [Illustrious]')).toBe('v1.0')
    expect(stripRedundantBaseBracketSuffix('FLUX.1 D', 'v2.1 [Flux.1 D]')).toBe('v2.1')
    expect(stripRedundantBaseBracketSuffix('ILLUSTRIOUS', 'v1.0 [Pruned]')).toBe('v1.0 [Pruned]')
    expect(getModelMetaParts(makeModel({ base_model: 'Illustrious', civitai: { name: 'v1.0 [Illustrious]' } }), {}).version).toBe('v1.0')
  })

  it('getModelMetaParts always exposes size and keeps full original version in tooltip fields', () => {
    const mixedCase = getModelMetaParts(makeModel({ base_model: 'Illustrious', civitai: { name: 'v1.0' } }), {})
    expect(mixedCase.base).toBe('Illustrious')

    const parts = getModelMetaParts(makeModel({ base_model: 'MOSS IMAGE', file_size: 218 * 1048576, civitai: { name: 'MOSS-Base-Distill-4step-long-name' } }), {})
    expect(parts.base).toBe('MOSS IMAGE')
    expect(parts.version).toBe('Base-Distill-4step-long-name')
    expect(parts.versionFull).toBe('MOSS-Base-Distill-4step-long-name')
    expect(parts.size).toBe('218 MB')
    expect(parts.fullText).toContain('MOSS-Base-Distill-4step-long-name')

    const off = getModelMetaParts(makeModel(), { show_version_on_card: false })
    expect(off.version).toBe('')
    expect(off.size).not.toBe('')
  })
})

describe('Wan Video compact base and version labels', () => {
  it('formats Wan Video base variants with recognizable brand + distinguishing tokens only', () => {
    expect(getWanVideoBaseLabel('Wan Video 2.2 I2V-A14B')).toBe('Wan2.2 I2V')
    expect(getWanVideoBaseLabel('Wan Video 2.2 T2V-A14B')).toBe('Wan2.2 T2V')
    expect(getWanVideoBaseLabel('Wan Video 2.2 TI2V-5B')).toBe('Wan2.2 TI2V')
    expect(getWanVideoBaseLabel('Wan Video 14B T2V')).toBe('Wan14B T2V')
    expect(getWanVideoBaseLabel('Wan Video 14B i2v 480p')).toBe('Wan14B I2V 480p')
    expect(getWanVideoBaseLabel('Wan Video 14B i2v 720p')).toBe('Wan14B I2V 720p')
    expect(getWanVideoBaseLabel('Wan Video 1.3B t2v')).toBe('Wan1.3B T2V')
    expect(getWanVideoBaseLabel('Wan Video 2.5 T2V')).toBe('Wan2.5 T2V')
    expect(getWanVideoBaseLabel('Wan Video 2.7')).toBe('Wan2.7')
    expect(getWanVideoBaseLabel('Wan Video')).toBe('Wan Video')
  })

  it('only applies Wan Video labels to the Wan Video family', () => {
    expect(getWanVideoBaseLabel('Wan Image 2.7')).toBeNull()
    expect(getWanVideoBaseLabel('WanVideo 2.2 I2V')).toBeNull()
    expect(getWanVideoBaseLabel('Flux.1 D')).toBeNull()

    const nonWan = getModelMetaParts(makeModel({ base_model: 'Flux.1 D', civitai: { name: 'Flux.1 D v5.0' } }), {})
    expect(nonWan.base).toBe('Flux.1 D')
    expect(nonWan.baseFull).toBe('Flux.1 D')
    expect(nonWan.version).toBe('v5.0')
  })

  it('strips repeated Wan header tokens including compact Wan2.2 and version-first forms', () => {
    const base = 'Wan Video 2.2 I2V-A14B'
    const cases: Array<[string, string]> = [
      ['Wan2.2 v1.0', 'v1.0'],
      ['WAN 2.2 I2V V3.0HighNoise', 'V3.0HighNoise'],
      ['Wan Video 2.2 I2V-A14B v1.0', 'v1.0'],
      ['2.2 I2V v1.2', 'v1.2'],
      ['wan22-video8-drone-16-sel-2', 'wan22-video8-drone-16-sel-2'],
      ['Wan2.2 I2V', ''],
    ]
    for (const [versionName, expected] of cases) {
      const parts = getModelMetaParts(makeModel({ base_model: base, civitai: { name: versionName } }), {})
      expect(parts.version, versionName).toBe(expected)
      expect(parts.base).toBe('Wan2.2 I2V')
      expect(parts.baseFull).toBe(base)
      expect(parts.versionFull).toBe(versionName)
    }
  })

  it('dedupes HighNoise/LowNoise against HIGH/LOW auto_tags and drops redundant trailing task tags', () => {
    const parts = getModelMetaParts(
      makeModel({
        base_model: 'Wan Video 2.2 I2V-A14B',
        auto_tags: ['HIGH'],
        civitai: { name: 'WAN 2.2 I2V V3.0HighNoise' },
      }),
      {},
    )
    expect(parts.base).toBe('Wan2.2 I2V')
    expect(parts.version).toBe('V3.0')
    expect(parts.versionFull).toBe('WAN 2.2 I2V V3.0HighNoise')

    const low = getModelMetaParts(
      makeModel({
        base_model: 'Wan Video 2.2 T2V-A14B',
        auto_tags: ['LOW'],
        civitai: { name: 'Wan2.2 T2V V2.1 Low Noise' },
      }),
      {},
    )
    expect(low.base).toBe('Wan2.2 T2V')
    expect(low.version).toBe('V2.1')

    const trailingTask = getModelMetaParts(
      makeModel({
        base_model: 'Wan Video 14B I2V 720p',
        civitai: { name: 'bounceV_01I2V' },
      }),
      {},
    )
    expect(trailingTask.base).toBe('Wan14B I2V 720p')
    expect(trailingTask.version).toBe('bounceV_01')
    expect(trailingTask.fullText).toBe('Wan Video 14B I2V 720p · bounceV_01I2V · 18.4 MB')

    const trailingMode = getModelMetaParts(
      makeModel({
        base_model: 'Wan Video 2.2 I2V-A14B',
        auto_tags: ['HIGH'],
        civitai: { name: 'Wan2.2 V3.0 High' },
      }),
      {},
    )
    expect(trailingMode.version).toBe('V3.0')

    // A trailing task tag that disagrees with Base (e.g. I2V on a T2V base) is kept.
    const mismatchedTask = getModelMetaParts(
      makeModel({ base_model: 'Wan Video 14B T2V', civitai: { name: 'v2.0-alpha-I2V' } }),
      {},
    )
    expect(mismatchedTask.version).toBe('v2.0-alpha-I2V')
  })

  it('strips leading standalone HIGH/LOW when the badge carries it and trailing resolution in Base', () => {
    const lead = getModelMetaParts(
      makeModel({ base_model: 'Wan Video 2.2 I2V-A14B', auto_tags: ['HIGH'], civitai: { name: 'HIGH v1.0' } }),
      {},
    )
    expect(lead.version).toBe('v1.0')

    const tailRes = getModelMetaParts(
      makeModel({ base_model: 'Wan Video 14B I2V 720p', civitai: { name: 'bounceV_01I2V_720p' } }),
      {},
    )
    expect(tailRes.version).toBe('bounceV_01')

    // Accepted edge case: a version that only repeats base + HighNoise stays empty (badge still shows).
    const empty = getModelMetaParts(
      makeModel({ base_model: 'Wan Video 2.2 I2V-A14B', auto_tags: ['HIGH'], civitai: { name: 'Wan2.2-HighNoise' } }),
      {},
    )
    expect(empty.version).toBe('')
    expect(empty.versionFull).toBe('Wan2.2-HighNoise')
  })
})
