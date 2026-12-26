import { nextTick } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import { useSelectionStore } from '@/stores/selection'

export function uiNextQuery(route: RouteLocationNormalizedLoaded): Record<string, string> {
  return typeof route.query.ui === 'string' && route.query.ui === 'next' ? { ui: 'next' } : {}
}

export async function openModelInLibrary(
  router: Router,
  route: RouteLocationNormalizedLoaded,
  filePath: string,
): Promise<void> {
  if (!filePath) return
  await router.push({ path: '/loras', query: { ...uiNextQuery(route), model: filePath } })
}

/**
 * Hand a filtered set of model file paths to the native Library bulk-selection
 * toolbar (Move / Exclude / Delete with 20s Undo) instead of a parallel delete flow.
 */
export async function reviewPathsInLibrary(
  router: Router,
  route: RouteLocationNormalizedLoaded,
  paths: string[],
): Promise<void> {
  await router.push({ path: '/loras', query: uiNextQuery(route) })
  await nextTick()
  const selection = useSelectionStore()
  selection.enterBulk()
  selection.selectIds(paths, false)
}
