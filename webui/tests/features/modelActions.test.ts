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
  it('builds grouped items and submenu children for a favorite model with hash', () => {
    const items = buildCardMenuItems(cardMenuContext(model, true))
    const ids = items.map((item) => item.id)
    expect(ids).toContain('open-details')
    expect(ids).toContain('open-example-images')
    expect(ids).toContain('send-to-workflow')
    expect(ids).toContain('replace-preview')
    expect(ids).toContain('set-rating')
    expect(ids).toContain('copy-info')

    const send = items.find((item) => item.id === 'send-to-workflow')!
    expect(send.children?.map((child) => child.id)).toEqual(['send-append', 'send-replace'])
    expect(send.disabled).toBe(false)

    const copyInfo = items.find((item) => item.id === 'copy-info')!
    expect(copyInfo.children?.map((child) => child.id)).toEqual(['copy-path', 'copy-filename', 'copy-hash'])
    expect(copyInfo.children?.find((child) => child.id === 'copy-hash')?.disabled).toBe(false)
  })

  it('adapts favorite label, hides source when absent, and disables hash copy', () => {
    const items = buildCardMenuItems(cardMenuContext({ ...model, civitai: {}, sha256: undefined }, false))
    expect(items.find((item) => item.id === 'toggle-favorite')!.fallback).toBe('Add to favorites')
    expect(items.some((item) => item.id === 'open-source')).toBe(false)
    expect(items.some((item) => item.id === 'open-example-images')).toBe(false)
    const hashChild = items.find((item) => item.id === 'copy-info')!.children!.find((child) => child.id === 'copy-hash')!
    expect(hashChild.disabled).toBe(true)
  })

  it('disables Send to ComfyUI in standalone mode with reason', () => {
    const items = buildCardMenuItems(cardMenuContext(model, false, true))
    const send = items.find((item) => item.id === 'send-to-workflow')!
    expect(send.disabled).toBe(true)
    expect(send.disabledReason).toContain('standalone')
  })

  it('groups items for separators and keeps stable group indices', () => {
    const items = buildCardMenuItems(cardMenuContext(model, false))
    const groups = items.map((item) => item.group)
    for (let index = 1; index < groups.length; index += 1) {
      expect(groups[index]!).toBeGreaterThanOrEqual(groups[index - 1]!)
    }
  })

  it('falls back to Hugging Face / source labels', () => {
    expect(cardMenuContext({ ...model, civitai: {}, hf_url: 'https://hf.co/x' }, false).sourceLabel).toBe('Hugging Face')
    expect(
      cardMenuContext({ ...model, civitai: {}, source_url: 'https://hf.co/y', source_platform: 'huggingface' }, false).sourceLabel,
    ).toBe('huggingface')
    expect(cardMenuContext({ ...model, civitai: {} }, false).sourceLabel).toBeNull()
  })
})
