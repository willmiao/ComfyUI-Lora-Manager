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
}

/**
 * Slot mount rules for Overview. Provenance fields (model/version name, base
 * model, About) live outside this manifest because they belong to linked model
 * entities across resource kinds. Heavy domain panels (Sampling Presets,
 * Wildcard Keys) are separate components mounted when those pages opt in.
 */
export function overviewCapabilityFlags(
  kind: DetailResourceKind,
  triggerWordCount: number,
): OverviewCapabilityFlags {
  if (kind === 'loras') return { usageTips: true, triggerMode: 'full' }
  if (kind === 'embeddings') {
    return { usageTips: false, triggerMode: triggerWordCount > 0 ? 'compact' : 'hidden' }
  }
  return { usageTips: false, triggerMode: 'hidden' }
}
