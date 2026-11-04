import { type InvalidateOptions, type InvalidateQueryFilters, QueryClient } from '@tanstack/react-query'
import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

/**
 * TanStack Query only restarts an in-flight fetch on invalidate when the query already has data; during
 * the first load it reuses that request, which was sent before the change. So a share, webhook or rename
 * made while a list is still loading would never show up. Cancel those first loads so they refetch fresh.
 */
class AppQueryClient extends QueryClient {
  override async invalidateQueries(filters: InvalidateQueryFilters = {}, options?: InvalidateOptions) {
    await this.cancelQueries({
      ...filters,
      predicate: (q) =>
        q.state.data === undefined && q.state.fetchStatus === 'fetching' && (filters.predicate?.(q) ?? true),
    } as InvalidateQueryFilters)
    return super.invalidateQueries(filters, options)
  }
}

export function getRouter() {
  const queryClient = new AppQueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })
  return createTanStackRouter({
    routeTree,
    context: { queryClient, session: null },
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
