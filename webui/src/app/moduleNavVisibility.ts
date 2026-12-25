/**
 * Merge scope & native module navigation registry.
 *
 * `NATIVE_MODULE_ROUTES` maps top-bar nav item keys to their native Vue Router
 * route names. Modules listed here render internal <RouterLink> navigation
 * inside the SPA (never classic page URLs), on both desktop and mobile.
 *
 * Modules not yet listed are omitted from top-bar navigation unless
 * `SHOW_CLASSIC_MODULE_NAV` is explicitly enabled for transitional comparison.
 * Both UIs remain available in parallel (General "Web UI version" switcher and
 * `?ui=legacy` are untouched per Q2 A).
 */
export const NATIVE_MODULE_ROUTES: Record<string, string> = {
  loras: 'library',
  statistics: 'statistics',
  wildcards: 'wildcards',
  recipes: 'recipes',
  checkpoints: 'checkpoints',
  embeddings: 'embeddings',
  other: 'other',
  workflows: 'workflows',
}

export const SHOW_CLASSIC_MODULE_NAV = false
