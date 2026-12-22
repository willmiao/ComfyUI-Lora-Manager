import type { UpdateVersionItem } from '@/api/lora'
import { readStorage, writeStorage } from '@/runtime/theme'

/** Classic key inside lora_manager_* namespace (`storageHelpers.getStorageItem`). */
export const UPDATE_ACK_STORAGE_KEY = 'ack_check_updates_for_all_models'

export function hasAcknowledgedCheckUpdatesAll(): boolean {
  return readStorage(UPDATE_ACK_STORAGE_KEY) === 'true'
}

export function acknowledgeCheckUpdatesAll(): void {
  writeStorage(UPDATE_ACK_STORAGE_KEY, 'true')
}

export function summarizeGateEvents(events: unknown): { becameFree: number; newGate: number; total: number } {
  const list = Array.isArray(events) ? events : []
  let becameFree = 0
  let newGate = 0
  for (const item of list) {
    const kind = (item as { kind?: unknown } | null)?.kind
    if (kind === 'became_free') becameFree++
    else if (kind === 'new_gate') newGate++
  }
  return { becameFree, newGate, total: list.length }
}

export function formatGateEventsText(events: unknown): string {
  const { becameFree, newGate } = summarizeGateEvents(events)
  const parts: string[] = []
  if (becameFree) parts.push(`${becameFree} version(s) became free`)
  if (newGate) parts.push(`${newGate} version(s) entered early access / paid gating`)
  return parts.join(' · ')
}

export function filterRichVersions(
  versions: UpdateVersionItem[],
  mode: 'same-base' | 'all',
  currentBaseModel: string,
): UpdateVersionItem[] {
  if (mode === 'all' || !currentBaseModel) return versions
  return versions.filter((v) => v.baseModel === currentBaseModel)
}

export function richVersionBadges(v: UpdateVersionItem): Array<{ kind: string; label: string }> {
  const out: Array<{ kind: string; label: string }> = []
  if (v.isInLibrary) out.push({ kind: 'library', label: 'In library' })
  if (v.shouldIgnore) out.push({ kind: 'ignored', label: 'Ignored' })
  if (v.isEarlyAccess) out.push({ kind: 'ea', label: 'Early Access' })
  else if (v.isPaid) out.push({ kind: 'paid', label: 'Paid' })
  else if (v.gateLapsedAt) out.push({ kind: 'free', label: 'Free now' })
  if (v.usageControl && v.usageControl !== 'Download') out.push({ kind: 'onsite', label: 'On-site' })
  return out
}
