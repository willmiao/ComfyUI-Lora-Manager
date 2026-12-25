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
