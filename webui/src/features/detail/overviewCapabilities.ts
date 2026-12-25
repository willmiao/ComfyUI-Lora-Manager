export type DetailResourceKind =
  | 'loras'
  | 'checkpoints'
  | 'embeddings'
  | 'wildcards'
  | 'workflows'
  | 'other'

export interface OverviewCapabilityFlags {
  usageTips: boolean
  /** `full` = LoRA-style trigger module; `compact` = single-row embedding strip; `hidden` = omit. */
  triggerMode: 'full' | 'compact' | 'hidden'
  /** Checkpoint-only Recommended / Custom sampling preset panel. */
  samplingPresets: boolean
}

/**
 * Slot mount rules for Overview. Provenance fields (model/version name, base
 * model, About) live outside this manifest because they belong to linked model
 * entities across resource kinds. Heavy domain panels (Sampling Presets,
 * Wildcard Keys) are separate components mounted when those pages opt in.
 */
export function overviewCapabilityFlags(
  kind: DetailResourceKind,
  _triggerWordCount = 0,
): OverviewCapabilityFlags {
  if (kind === 'loras') return { usageTips: true, triggerMode: 'full', samplingPresets: false }
  if (kind === 'embeddings') {
    return { usageTips: false, triggerMode: 'hidden', samplingPresets: false }
  }
  if (kind === 'checkpoints') {
    return { usageTips: false, triggerMode: 'hidden', samplingPresets: true }
  }
  return { usageTips: false, triggerMode: 'hidden', samplingPresets: false }
}
