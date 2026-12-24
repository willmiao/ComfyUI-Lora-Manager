import { describe, expect, it } from 'vitest'
import { overviewCapabilityFlags } from '@/features/detail/overviewCapabilities'

describe('overviewCapabilityFlags', () => {
  it('mounts Usage Tips + full Trigger Words only for LoRA', () => {
    expect(overviewCapabilityFlags('loras', 0)).toEqual({ usageTips: true, triggerMode: 'full' })
  })
  it('renders Embedding triggers only when non-empty and omits them on Wildcard/Workflow even if metadata strings exist', () => {
    expect(overviewCapabilityFlags('embeddings', 1)).toEqual({ usageTips: false, triggerMode: 'compact' })
    expect(overviewCapabilityFlags('embeddings', 0)).toEqual({ usageTips: false, triggerMode: 'hidden' })
    expect(overviewCapabilityFlags('wildcards', 1)).toEqual({ usageTips: false, triggerMode: 'hidden' })
    expect(overviewCapabilityFlags('workflows', 1)).toEqual({ usageTips: false, triggerMode: 'hidden' })
  })
})
