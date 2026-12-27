import { t } from '@/i18n'
import { formatCount } from '@/lib/format'

export const PAGE_TYPE_BY_SCANNER_KEY: Record<string, string> = {
  lora: 'loras',
  checkpoint: 'checkpoints',
  embedding: 'embeddings',
  other: 'other',
  workflow: 'workflows',
  wildcard: 'wildcards',
  recipe: 'recipes',
}

export const SCANNER_KEY_BY_PAGE_TYPE: Record<string, string> = Object.fromEntries(
  Object.entries(PAGE_TYPE_BY_SCANNER_KEY).map(([k, v]) => [v, k]),
)

export const WELCOME_LIBRARY_KEYS = ['loras', 'checkpoints', 'embeddings', 'other', 'workflows', 'wildcards'] as const

export function pageTypeForScanner(name: string): string {
  const clean = (name || '').trim().toLowerCase()
  return PAGE_TYPE_BY_SCANNER_KEY[clean] || clean
}

/** Map backend scanner stages onto the 4-step user-language stepper. */
export function scanStageIndex(stage?: string): number {
  switch (stage) {
    case 'loading_cache':
      return 0
    case 'scan_folders':
    case 'count_models':
      return 1
    case 'process_models':
    case 'processing':
    case 'reconcile_scan':
    case 'process_new':
      return 2
    case 'finalizing':
    case 'complete':
      return 3
    default:
      return -1
  }
}

const STEPPER_LABEL_KEYS = [
  'initialization.message',
  'common.scanProgress.stages.scan_folders',
  'common.scanProgress.stages.process_models',
  'common.scanProgress.stages.finalizing',
] as const

export function stepperLabel(index: number): string {
  return t(STEPPER_LABEL_KEYS[index] ?? STEPPER_LABEL_KEYS[0], {})
}

export function currentStageLabel(stage: string | undefined, total?: number): string {
  if (stage === 'count_models') {
    if (typeof total === 'number' && Number.isFinite(total)) {
      return t('common.scanProgress.stages.count_models', { total: formatCount(total) })
    }
    return t('common.scanProgress.stages.scan_folders', {})
  }
  const idx = scanStageIndex(stage)
  if (stage === 'loading_cache') return t('initialization.message', {})
  return stepperLabel(idx >= 0 ? idx : 1)
}

export function etaLabel(etaSeconds?: number | null): string {
  if (etaSeconds === undefined || etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds <= 0) {
    return t('initialization.estimatingTime', {})
  }
  if (etaSeconds < 60) return t('common.scanProgress.eta.lessThanMinute', {})
  if (etaSeconds < 3600) {
    return t('common.scanProgress.eta.minutes', { minutes: Math.max(1, Math.round(etaSeconds / 60)) })
  }
  const hours = Math.floor(etaSeconds / 3600)
  const minutes = Math.max(0, Math.round((etaSeconds - hours * 3600) / 60))
  return t('common.scanProgress.eta.hours', { hours, minutes })
}

export function libraryLabelKey(pageType: string): string {
  if (pageType === 'loras' || pageType === 'checkpoints' || pageType === 'embeddings' || pageType === 'other') {
    return `firstRun.libraries.${pageType}`
  }
  return `header.navigation.${pageType}`
}

export function moduleInitTitleKey(pageType: string): string {
  if (
    pageType === 'loras' ||
    pageType === 'checkpoints' ||
    pageType === 'embeddings' ||
    pageType === 'other' ||
    pageType === 'workflows' ||
    pageType === 'recipes'
  ) {
    return `initialization.${pageType}.title`
  }
  return 'initialization.title'
}
