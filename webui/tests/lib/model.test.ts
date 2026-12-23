import { describe, expect, it } from 'vitest'
import type { AppSettings, LoraModel } from '@/api/types'
import {
  getCivitaiTarget,
  getDisplayName,
  getModelMeta,
  getModelMetaParts,
  stripRedundantVersionPrefix,
  stripRedundantVersionSuffix,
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

  it('strips trailing bracketed base tags only when they repeat BASE', () => {
    expect(stripRedundantVersionSuffix('Illustrious', 'v1.0 [Illustrious]')).toBe('v1.0')
    expect(stripRedundantVersionSuffix('Flux.1 D', 'v2.0 (Flux 1 D)')).toBe('v2.0')
    expect(stripRedundantVersionSuffix('Illustrious', 'v1.0 [Anima]')).toBe('v1.0 [Anima]')
    const parts = getModelMetaParts(makeModel({ base_model: 'Illustrious', civitai: { name: 'v1.0 [Illustrious]' } }), {})
    expect(parts.version).toBe('v1.0')
    expect(getModelMeta(makeModel({ base_model: 'Illustrious', civitai: { name: 'v1.0 [Illustrious]' } }), {})).toContain('ILLUSTRIOUS · v1.0')
  })

  it('getModelMetaParts always exposes size and keeps full original version in tooltip fields', () => {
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
