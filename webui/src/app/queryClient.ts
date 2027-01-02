import { QueryClient } from '@tanstack/vue-query'

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        refetchOnWindowFocus: false,
        staleTime: 15_000,
        gcTime: 5 * 60_000,
      },
      mutations: {
        retry: 0,
      },
    },
  })
}

/** Shared singleton so non-component controllers (e.g. download batches) can invalidate caches. */
export const appQueryClient = createAppQueryClient()
