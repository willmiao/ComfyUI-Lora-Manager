import { createRouter, createWebHistory } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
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
      meta: { title: 'LoRA Library' },
    },
    {
      path: '/statistics',
      name: 'statistics',
      component: () => import('@/features/statistics/StatisticsView.vue'),
      meta: { title: 'Statistics' },
    },
    {
      path: '/wildcards',
      name: 'wildcards',
      component: () => import('@/features/wildcards/WildcardsView.vue'),
      meta: { title: 'wildcards' },
    },
    {
      path: '/loras/recipes',
      name: 'recipes',
      component: () => import('@/features/recipes/RecipesView.vue'),
      meta: { title: 'recipes' },
    },
    {
      path: '/checkpoints',
      name: 'checkpoints',
      component: () => import('@/features/checkpoints/CheckpointsView.vue'),
      meta: { title: 'checkpoints' },
    },
    {
      path: '/embeddings',
      name: 'embeddings',
      component: () => import('@/features/embeddings/EmbeddingsView.vue'),
      meta: { title: 'embeddings' },
    },
    {
      path: '/other',
      name: 'other',
      component: () => import('@/features/other/OtherView.vue'),
      meta: { title: 'other' },
    },
    {
      path: '/workflows',
      name: 'workflows',
      component: () => import('@/features/workflows/WorkflowsView.vue'),
      meta: { title: 'workflows' },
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
  if (to.name !== 'library') return true
  const seeded = createInitialLibraryQuery(to.query)
  if (!seeded) return true
  return { path: to.path, query: seeded, hash: to.hash, replace: true }
})

export default router
