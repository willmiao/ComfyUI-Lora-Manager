import { restoreRematchMatch, type RematchBulkResponse, type RematchL4Match } from './recipeApi'

export type { RematchL4Match }

export type RematchSummaryScope = 'global' | 'bulk' | 'single'

export interface RematchSummaryData {
  scope: RematchSummaryScope
  total: number
  matchedRecipes: number
  matchedEntries: number
  unresolvedRecipes: number
  unresolvedEntries: number
  skipped: number
  errors: number
  l4Matches: RematchL4Match[]
}

export function normalizeRematchSummary(
  result: RematchBulkResponse | Record<string, unknown>,
  fallbackTotal: number,
  scope: RematchSummaryScope = 'bulk',
): RematchSummaryData {
  const r = (result || {}) as Record<string, unknown>
  const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
  const total = num(r.total) || fallbackTotal
  const rematched = num(r.rematched)
  const matchedEntries = r.matched_entries !== undefined ? num(r.matched_entries) : rematched
  const matchedRecipes = r.matched_recipes !== undefined ? num(r.matched_recipes) : total
  return {
    scope,
    total,
    matchedRecipes,
    matchedEntries,
    unresolvedRecipes: num(r.unresolved_recipes),
    unresolvedEntries: num(r.unresolved_entries),
    skipped: num(r.skipped),
    errors: num(r.errors),
    l4Matches: Array.isArray(r.l4_matches) ? (r.l4_matches as RematchL4Match[]) : [],
  }
}

/** Legacy no-op rule: nothing matched, nothing unresolved, no errors. */
export function isRematchNoop(summary: RematchSummaryData): boolean {
  return summary.matchedEntries === 0 && summary.unresolvedEntries === 0 && summary.errors === 0
}

export function rematchSummaryHeaderKind(summary: RematchSummaryData): 'error' | 'warning' | 'success' {
  if (summary.matchedEntries === 0 && summary.errors > 0) return 'error'
  if (summary.errors > 0 || summary.unresolvedEntries > 0 || summary.l4Matches.length > 0) return 'warning'
  return 'success'
}

export function buildRematchReportText(
  summary: RematchSummaryData,
  undoneIndexes: ReadonlySet<number> = new Set(),
  now: Date = new Date(),
  scopeLabel = '',
): string {
  const lines = [
    '=== Recipe Rematch Report ===',
    `Date: ${now.toLocaleString()}`,
    `Scope: ${scopeLabel || summary.scope}`,
    `Total recipes: ${summary.total}`,
    `Matched recipes: ${summary.matchedRecipes}`,
    `Matched entries: ${summary.matchedEntries}`,
    `Needs review (filename matches): ${summary.l4Matches.length}`,
    `Unresolved entries: ${summary.unresolvedEntries} (in ${summary.unresolvedRecipes} recipes)`,
    `Skipped: ${summary.skipped}`,
    `Errors: ${summary.errors}`,
    '',
  ]
  if (summary.l4Matches.length > 0) {
    lines.push('--- Filename matches (L4) ---')
    summary.l4Matches.forEach((match, i) => {
      const undone = undoneIndexes.has(i) ? ' [undone]' : ''
      lines.push(`${i + 1}. [${match.recipe_id}] ${match.entry} -> ${match.file_name}${undone}`)
    })
    lines.push('')
  }
  lines.push('====================')
  return lines.join('\n')
}

export async function undoRematchL4Match(match: RematchL4Match): Promise<void> {
  await restoreRematchMatch(match)
}
