import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { isActive, type RenderSummary } from '@/lib/render'
import { cancelRender, listRenders } from '@/server/renders'

export const RENDERS_KEY = ['renders'] as const

/** Your recent cloud renders; polls while any is queued or running. */
export function useCloudRenders(enabled = true) {
  return useQuery({
    queryKey: RENDERS_KEY,
    queryFn: () => listRenders({ data: {} }),
    enabled,
    staleTime: 0,
    refetchInterval: (q) => ((q.state.data ?? []).some((r) => isActive(r.status)) ? 2000 : false),
  })
}

export function useCancelRender() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => cancelRender({ data: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: RENDERS_KEY }),
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not cancel'),
  })
}

export const renderFileUrl = (r: Pick<RenderSummary, 'id'>) => `/api/renders/${r.id}/file`

export const formatSize = (bytes: number | null) => (bytes ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : '')
