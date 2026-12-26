export type BannerTier = 'critical' | 'blocking' | 'onboarding' | 'announcement' | 'promo'
export type BannerTone = 'critical' | 'warning' | 'info'
export type BannerIconKind = 'alert' | 'refresh' | 'sparkles'
export type BannerActionKind = 'rebuild-cache' | 'reload-page'
export type BannerActionStyle = 'primary' | 'secondary' | 'ghost'

export const TIER_PRIORITY: Record<BannerTier, number> = {
  critical: 400,
  blocking: 300,
  onboarding: 200,
  announcement: 100,
  promo: 0,
}

export const CACHE_HEALTH_BANNER_ID = 'cache-health-warning'
export const VERSION_MISMATCH_BANNER_ID = 'version-mismatch'
export const DISMISSED_BANNERS_STORAGE_KEY = 'dismissed_banners'

const CACHE_PAGE_PREFIXES = new Set(['loras', 'checkpoints', 'embeddings', 'other', 'workflows'])

export interface BannerCandidateAction {
  id: string
  kind: BannerActionKind
  style: BannerActionStyle
  labelKey: string
}

export interface BannerCandidate {
  id: string
  tier: BannerTier
  tone: BannerTone
  icon: BannerIconKind
  titleKey: string
  titleParams?: Record<string, unknown>
  descKey?: string
  descParams?: Record<string, unknown>
  actions: BannerCandidateAction[]
  dismissible: boolean
  persistDismissal: boolean
}

export interface CacheHealthWarning {
  status: string
  pageType: string
  invalid: number
  total: number
  rate: string
}

export interface VersionMismatchInfo {
  clientVersion: string
  serverVersion: string
}

export interface BannerSelectionInput {
  settingsLoaded: boolean
  dismissedIds: readonly string[]
  sessionDismissedIds: readonly string[]
  cacheHealth: CacheHealthWarning | null
  versionMismatch: VersionMismatchInfo | null
  now?: number
}

export function normalizeCachePagePrefix(value: unknown): string {
  const candidate = typeof value === 'string' ? value : ''
  return CACHE_PAGE_PREFIXES.has(candidate) ? candidate : 'loras'
}

/**
 * Pure banner arbitration: filters dismissed/hidden ids, applies contextual
 * visibility predicates, and returns candidates sorted by tier (stable for ties).
 */
export function selectBannerCandidates(input: BannerSelectionInput): BannerCandidate[] {
  if (!input.settingsLoaded) return []

  const candidates: BannerCandidate[] = []

  if (input.cacheHealth) {
    const isCorrupted = input.cacheHealth.status === 'corrupted'
    candidates.push({
      id: CACHE_HEALTH_BANNER_ID,
      tier: 'critical',
      tone: isCorrupted ? 'critical' : 'warning',
      icon: 'alert',
      titleKey: isCorrupted
        ? 'banners.cacheHealth.corrupted.title'
        : 'banners.cacheHealth.degraded.title',
      descKey: 'banners.cacheHealth.content',
      descParams: {
        invalid: input.cacheHealth.invalid,
        total: input.cacheHealth.total,
        rate: input.cacheHealth.rate,
      },
      actions: [
        {
          id: 'rebuild',
          kind: 'rebuild-cache',
          style: 'primary',
          labelKey: 'banners.cacheHealth.rebuildCache',
        },
      ],
      dismissible: true,
      // Operational alerts hide for this session only, so future issues still warn.
      persistDismissal: false,
    })
  }

  if (input.versionMismatch) {
    candidates.push({
      id: VERSION_MISMATCH_BANNER_ID,
      tier: 'critical',
      tone: 'warning',
      icon: 'refresh',
      titleKey: 'banners.versionMismatch.title',
      descKey: 'banners.versionMismatch.content',
      descParams: {
        storedVersion: input.versionMismatch.clientVersion,
        currentVersion: input.versionMismatch.serverVersion,
      },
      actions: [
        {
          id: 'reload',
          kind: 'reload-page',
          style: 'primary',
          labelKey: 'banners.versionMismatch.refreshNow',
        },
      ],
      dismissible: true,
      persistDismissal: false,
    })
  }

  return candidates
    .filter((candidate) => !input.sessionDismissedIds.includes(candidate.id))
    .filter(
      (candidate) =>
        !candidate.persistDismissal || !input.dismissedIds.includes(candidate.id),
    )
    .sort((a, b) => TIER_PRIORITY[b.tier] - TIER_PRIORITY[a.tier])
}
