import type { CollectionOverview, UsageModelType } from '@/api/stats'

/** Fixed palette that stays legible on both light and dark surfaces. */
export const SERIES_COLORS = {
  lora: '#7c9aff',
  checkpoint: '#4cc9b0',
  embedding: '#f4a259',
} as const

export const EXTRA_PALETTE = [
  '#7c9aff',
  '#4cc9b0',
  '#f4a259',
  '#c084fc',
  '#f472b6',
  '#38bdf8',
  '#a3e635',
  '#fb7185',
] as const

export function seriesColor(type: UsageModelType): string {
  return SERIES_COLORS[type]
}

export function formatBytes(bytes: number): string {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
  let value = n
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  if (idx === 0) return `${Math.round(value)} B`
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[idx]}`
}

export function formatCount(value: number | undefined | null): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return '0'
  return Math.round(n).toLocaleString('en-US')
}

/** Percentage (0..100) of models that have been used at least once. */
export function computeUsageRatePercent(overview: Partial<CollectionOverview> | null | undefined): number {
  if (!overview) return 0
  const total = Number(overview.total_models) || 0
  if (total <= 0) return 0
  const unused =
    (Number(overview.unused_loras) || 0) +
    (Number(overview.unused_checkpoints) || 0) +
    (Number(overview.unused_embeddings) || 0)
  const used = Math.max(0, total - unused)
  return Math.min(100, (used / total) * 100)
}

export function formatPercent(value: number, digits = 1): string {
  const n = Number.isFinite(value) ? value : 0
  return `${n.toFixed(digits)}%`
}

export function computeUnusedTotal(overview: Partial<CollectionOverview> | null | undefined): number {
  if (!overview) return 0
  return (
    (Number(overview.unused_loras) || 0) +
    (Number(overview.unused_checkpoints) || 0) +
    (Number(overview.unused_embeddings) || 0)
  )
}

export function formatAvgUses(totalGenerations: number, totalModels: number): string {
  if (!totalModels || totalModels <= 0) return '0.0'
  return (totalGenerations / totalModels).toFixed(1)
}
