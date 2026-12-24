import { describe, expect, it } from 'vitest'
import { enrichSourceMenuState, resolveEnrichSource } from '@/lib/modelSource'
import { t } from '@/i18n'

describe('resolveEnrichSource and classic source gating', () => {
  it('recognizes Hugging Face URLs including legacy hf_url fallback', () => {
    expect(resolveEnrichSource({ source_url: 'https://huggingface.co/user/repo' })?.platform).toBe('huggingface')
    const legacy = resolveEnrichSource({ source_url: '', hf_url: 'https://huggingface.co/legacy/repo' })
    expect(legacy).toMatchObject({ platform: 'huggingface', supportsEnrichment: true })
  })

  it('recognizes ModelScope, ModelScope Intl and OpenModelDB as enrichment-capable', () => {
    expect(resolveEnrichSource({ source_url: 'https://modelscope.cn/models/a/b' })?.supportsEnrichment).toBe(true)
    expect(resolveEnrichSource({ source_url: 'https://www.modelscope.ai/models/a/b' })?.platform).toBe('modelscope-ai')
    expect(resolveEnrichSource({ source_url: 'https://openmodeldb.info/models/4x-UltraSharp' })?.supportsEnrichment).toBe(
      true,
    )
  })

  it('honors declared source_platform priority and remote supports_enrichment override', () => {
    const src = resolveEnrichSource(
      { source_platform: 'modelscope', source_url: 'https://huggingface.co/a/b' },
      [{ platform: 'modelscope', label: 'ModelScope', supports_enrichment: false }],
    )
    expect(src?.platform).toBe('modelscope')
    expect(src?.supportsEnrichment).toBe(false)
  })

  it('disables menu item only by source (missing or unsupported platform), never for LLM config here', () => {
    const noSource = enrichSourceMenuState({ source_url: '' }, [], t)
    expect(noSource.disabled).toBe(true)
    expect(noSource.disabledReason).toContain('Link this model to a model source first')

    const tensorart = enrichSourceMenuState({ source_url: 'https://tensor.art/models/827823520299086029' }, [], t)
    expect(tensorart.disabled).toBe(true)
    expect(tensorart.disabledReason).toContain('TensorArt')

    const hf = enrichSourceMenuState({ source_url: 'https://huggingface.co/a/b' }, [], t)
    expect(hf.disabled).toBe(false)
    expect(hf.disabledReason).toBeUndefined()
  })
})
