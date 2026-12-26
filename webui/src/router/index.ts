import { createRouter, createWebHistory } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import StatsView from '@/features/statistics/StatsView.vue'
import { runtime } from '@/runtime/adapter'
import { createInitialLibraryQuery } from '@/features/library/libraryQuery'

export const router = createRouter({
  history: createWebHistory(runtime.routerBase()),
  routes: [
    {
      path: '/',
      redirect: '/loras',
    },
    {
      path: '/loras',
      name: 'library',
      component: LibraryView,
      meta: { title: 'LoRA Library', apiPrefix: 'loras', pageType: 'loras' },
    },
    {
      path: '/checkpoints',
      name: 'library-checkpoints',
      component: LibraryView,
      meta: { title: 'Checkpoints', apiPrefix: 'checkpoints', pageType: 'checkpoints' },
    },
    {
      path: '/embeddings',
      name: 'library-embeddings',
      component: LibraryView,
      meta: { title: 'Embeddings', apiPrefix: 'embeddings', pageType: 'embeddings' },
    },
    {
      path: '/other',
      name: 'library-other',
      component: LibraryView,
      meta: { title: 'Other', apiPrefix: 'other', pageType: 'other' },
    },
    {
      path: '/workflows',
      name: 'library-workflows',
      component: LibraryView,
      meta: { title: 'Workflows', apiPrefix: 'workflows', pageType: 'workflows' },
    },
    {
      path: '/wildcards',
      name: 'library-wildcards',
      component: LibraryView,
      meta: { title: 'Wildcards', apiPrefix: 'wildcards', pageType: 'wildcards' },
    },
    {
      path: '/recipes',
      name: 'recipes',
      component: LibraryView,
      meta: { title: 'Recipes', apiPrefix: 'recipes', pageType: 'recipes' },
    },
    {
      // Legacy recipe URL renders the SPA when preview is enabled; ui=legacy
      // is handled by the preview middleware before reaching vue-router.
      path: '/loras/recipes',
      redirect: (to) => ({ path: '/recipes', query: to.query }),
    },
    {
      // Statistics has no model apiPrefix: App.vue omits FolderRail and the
      // header omits library search/filter chrome automatically.
      path: '/statistics',
      name: 'statistics',
      component: StatsView,
      meta: { title: 'Statistics' },
    },
    {
      // The SPA shell is only served for migrated pages; keep an in-app
      // fallback so a stale link never renders a blank screen.
      path: '/:pathMatch(.*)*',
      redirect: '/loras',
    },
  ],
})

/**
 * Seed a bare library entry with the legacy folder/sort preferences so URL
 * state stays the single source of truth once the view mounts. Deep links and
 * back/forward entries already carry state and are left untouched.
 */
router.beforeEach((to) => {
  // Map recipe deep links (`?recipe=<id>`) onto the shared library detail param (`?model=<id>`).
  if (typeof to.query.recipe === 'string' && to.query.recipe) {
    const query: Record<string, unknown> = { ...to.query, model: to.query.recipe }
    delete query.recipe
    return { path: to.path, query: query as never, hash: to.hash, replace: true }
  }
  const pageType = typeof to.meta?.pageType === 'string' ? to.meta.pageType : ''
  if (!pageType) return true
  const seeded = createInitialLibraryQuery(to.query, pageType)
  if (!seeded) return true
  return { path: to.path, query: seeded, hash: to.hash, replace: true }
})

export default router
