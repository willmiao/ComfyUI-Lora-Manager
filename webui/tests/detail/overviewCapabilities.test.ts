import { describe, expect, it } from 'vitest'
import { overviewCapabilityFlags } from '@/features/detail/overviewCapabilities'

describe('overviewCapabilityFlags', () => {
  it('mounts Usage Tips + full Trigger Words only for LoRA', () => {
    expect(overviewCapabilityFlags('loras', 0)).toEqual({
      usageTips: true,
      triggerMode: 'full',
      samplingPresets: false,
    })
  })
  it('hides Embedding trigger words and shows Sampling Presets only on Checkpoints', () => {
    expect(overviewCapabilityFlags('embeddings', 1)).toEqual({
      usageTips: false,
      triggerMode: 'hidden',
      samplingPresets: false,
    })
    expect(overviewCapabilityFlags('embeddings', 0)).toEqual({
      usageTips: false,
      triggerMode: 'hidden',
      samplingPresets: false,
    })
    expect(overviewCapabilityFlags('checkpoints', 0)).toEqual({
      usageTips: false,
      triggerMode: 'hidden',
      samplingPresets: true,
    })
    expect(overviewCapabilityFlags('wildcards', 1)).toEqual({
      usageTips: false,
      triggerMode: 'hidden',
      samplingPresets: false,
    })
    expect(overviewCapabilityFlags('workflows', 1)).toEqual({
      usageTips: false,
      triggerMode: 'hidden',
      samplingPresets: false,
    })
  })
})
