import type { UpdateVersionItem } from '@/api/lora'
import { readStorage, writeStorage } from '@/runtime/theme'
import { t } from '@/i18n'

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
  if (becameFree) parts.push(t('webui.updates.gateBecameFree', { count: becameFree }))
  if (newGate) parts.push(t('webui.updates.gateNewGate', { count: newGate }))
  return parts.join(' · ')
}

export function filterRichVersions(
  versions: UpdateVersionItem[],
  mode: 'same-base' | 'all',
  currentBaseModel: string,
): UpdateVersionItem[] {
  const target = String(currentBaseModel ?? '').trim().toLowerCase()
  const list = mode === 'all' || !target
    ? [...versions]
    : versions.filter((v) => String(v.baseModel ?? '').trim().toLowerCase() === target)
  return list.sort((a, b) => (Number(b.versionId) || 0) - (Number(a.versionId) || 0))
}

export type VersionBadgeTranslator = (
  key: string,
  params: Record<string, unknown> | undefined,
  fallback: string,
) => string

/** Compact remaining Early Access window, e.g. `12d` (>= 1 day) or `5h` (< 1 day); '' when expired/unknown. */
export function formatEaCountdown(endsAt?: string | null, nowMs: number = Date.now()): string {
  if (!endsAt) return ''
  const endMs = Date.parse(endsAt)
  if (!Number.isFinite(endMs)) return ''
  const diffMs = endMs - nowMs
  if (diffMs <= 0) return ''
  const dayMs = 24 * 60 * 60 * 1000
  const hourMs = 60 * 60 * 1000
  if (diffMs >= dayMs) return `${Math.ceil(diffMs / dayMs)}d`
  return `${Math.max(1, Math.ceil(diffMs / hourMs))}h`
}

export function richVersionBadges(
  v: UpdateVersionItem,
  tFn?: VersionBadgeTranslator,
  options?: { maxLocalVersionId?: number | null },
): Array<{ kind: string; label: string }> {
  const tr: VersionBadgeTranslator = tFn ?? ((_key, _params, fallback) => fallback)
  const out: Array<{ kind: string; label: string }> = []
  if (v.isInLibrary) {
    out.push({ kind: 'library', label: tr('modals.model.versions.badges.inLibrary', {}, 'In library') })
  }
  if (!v.isInLibrary && v.hasBeenDownloaded) {
    out.push({ kind: 'downloaded', label: tr('modals.model.versions.badges.downloaded', {}, 'Downloaded') })
  }
  if (
    !v.isInLibrary &&
    !v.shouldIgnore &&
    typeof options?.maxLocalVersionId === 'number' &&
    Number.isFinite(options.maxLocalVersionId) &&
    v.versionId > options.maxLocalVersionId
  ) {
    out.push({ kind: 'newer', label: tr('modals.model.versions.badges.newer', {}, 'Newer Version') })
  }
  if (v.shouldIgnore) {
    out.push({ kind: 'ignored', label: tr('modals.model.versions.badges.ignored', {}, 'Ignored') })
  }
  if (v.isEarlyAccess && !v.isInLibrary) {
    const remaining = formatEaCountdown(v.earlyAccessEndsAt)
    const eaLabel = tr('modals.model.versions.labels.earlyAccess', {}, 'EA')
    out.push({ kind: 'ea', label: remaining ? `${eaLabel} · ${remaining}` : eaLabel })
  } else if (v.isPaid) {
    out.push({ kind: 'paid', label: tr('modals.model.versions.badges.paid', {}, 'Paid') })
  } else if (v.gateLapsedAt) {
    out.push({ kind: 'free', label: tr('modals.model.versions.badges.freeNow', {}, 'Free now') })
  }
  if (v.usageControl && v.usageControl !== 'Download') {
    out.push({ kind: 'onsite', label: tr('modals.model.versions.badges.onSiteOnly', {}, 'On-site only') })
  }
  return out
}
