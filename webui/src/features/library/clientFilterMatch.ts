import type { LoraModel } from '@/api/types'
import type { LibraryFilters } from './libraryQuery'
import { EMPTY_WILDCARD_MARKER } from './filterState'

/**
 * Conservative exact client-side filter check used ONLY for the bulk bar's
 * "outside filter" badge. Fuzzy search and server-side tag rules are omitted on
 * purpose so selected items that merely scrolled out of the virtual window are
 * never misreported as outside the current filter.
 */
export function matchesExactClientFilters(
  model: LoraModel,
  filters: LibraryFilters,
  effectiveFavorite?: boolean,
): boolean {
  if (filters.favoritesOnly && !(effectiveFavorite ?? Boolean(model.favorite))) return false

  const baseModels = (filters.baseModels || []).filter((b) => b && b !== EMPTY_WILDCARD_MARKER)
  if (baseModels.length > 0 && model.base_model != null && !baseModels.includes(model.base_model)) {
    return false
  }

  const target = (filters.folder || '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (target && typeof model.folder === 'string') {
    const folder = model.folder.replace(/\\/g, '/').replace(/\/+$/, '')
    const recursive = filters.recursive !== false
    const matches = recursive
      ? folder === target || folder.startsWith(`${target}/`)
      : folder === target
    if (!matches) return false
  }

  return true
}
