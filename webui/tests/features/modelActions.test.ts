import { describe, expect, it } from 'vitest'
import { buildCardMenuItems, cardMenuContext } from '@/features/library/modelActions'
import type { LoraModel } from '@/api/types'

const model: LoraModel = {
  model_name: 'Friendly Model',
  file_name: 'friendly_model',
  file_path: '/models/loras/anime/friendly_model.safetensors',
  sha256: 'abc123',
  civitai: { id: 1, modelId: 2, name: 'V1' },
}

describe('card context menu model', () => {
  it('builds the full menu for a favorite CivitAI model with a hash', () => {
    const items = buildCardMenuItems(cardMenuContext(model, true))
    expect(items.map((item) => item.id)).toEqual([
      'open-details',
      'copy-syntax',
      'toggle-favorite',
      'open-source',
      'copy-path',
      'copy-filename',
      'copy-hash',
      'edit-classic',
      'open-classic',
    ])
    const favorite = items.find((item) => item.id === 'toggle-favorite')!
    expect(favorite.fallback).toBe('Remove from favorites')
    const source = items.find((item) => item.id === 'open-source')!
    expect(source.params).toEqual({ source: 'CivitAI' })
    expect(source.fallback).toBe('View on {source}')
    expect(items.find((item) => item.id === 'copy-hash')!.disabled).toBe(false)
  })

  it('adapts favorite label, hides source when absent, and disables hash copy', () => {
    const items = buildCardMenuItems(
      cardMenuContext({ ...model, civitai: {}, sha256: undefined }, false),
    )
    expect(items.find((item) => item.id === 'toggle-favorite')!.fallback).toBe('Add to favorites')
    expect(items.some((item) => item.id === 'open-source')).toBe(false)
    expect(items.find((item) => item.id === 'copy-hash')!.disabled).toBe(true)
  })

  it('groups items for separators', () => {
    const items = buildCardMenuItems(cardMenuContext(model, false))
    expect(items.map((item) => item.group)).toEqual([0, 0, 1, 1, 2, 2, 2, 3, 3])
  })

  it('falls back to Hugging Face / source labels', () => {
    expect(cardMenuContext({ ...model, civitai: {}, hf_url: 'https://hf.co/x' }, false).sourceLabel).toBe('Hugging Face')
    expect(
      cardMenuContext({ ...model, civitai: {}, source_url: 'https://hf.co/y', source_platform: 'huggingface' }, false).sourceLabel,
    ).toBe('huggingface')
    expect(cardMenuContext({ ...model, civitai: {} }, false).sourceLabel).toBeNull()
  })
})
