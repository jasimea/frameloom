import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Progress } from '@/components/ui/progress'
import { atLeast } from '@/lib/roles'
import { deleteUnusedMedia, getStorage } from '@/server/account'
import { formatBytes, KindIcon } from '../library'
import { SettingsHeader } from '../settings'

export const Route = createFileRoute('/_app/settings/storage')({ component: Storage })

function Storage() {
  const { session } = Route.useRouteContext()
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['storage'], queryFn: () => getStorage() })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const clean = useMutation({
    mutationFn: (ids: string[]) => deleteUnusedMedia({ data: { ids } }),
    onSuccess: (r) => {
      toast.success(`Deleted ${r.deleted} file${r.deleted === 1 ? '' : 's'} (${formatBytes(r.freed)} freed)`)
      setPicked(new Set())
      void qc.invalidateQueries({ queryKey: ['storage'] })
      void qc.invalidateQueries({ queryKey: ['library'] })
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not delete'),
  })
  if (!data) return <SettingsHeader title="Storage" />
  const canEdit = atLeast(session.workspace?.role, 'editor')
  return (
    <>
      <SettingsHeader title="Storage" description="Media your workspace keeps in the cloud." />
      <Card>
        <CardContent className="flex flex-col gap-3" data-testid="storage-summary">
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-2xl font-semibold">{formatBytes(data.bytes)}</span>
            <span className="text-muted-foreground">of {formatBytes(data.limitBytes)}</span>
          </div>
          <Progress value={(data.bytes / data.limitBytes) * 100} className="h-2" aria-label="Storage used" />
          <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
            {data.byKind.map((k) => (
              <span key={k.kind} className="flex items-center gap-1.5 capitalize">
                <KindIcon kind={k.kind} className="size-4" />
                {k.kind}: {k.files} · {formatBytes(k.bytes)}
              </span>
            ))}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Not used in any project</CardTitle>
          <CardDescription>Safe to delete: nothing on any timeline references these files.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col pt-6" data-testid="unused-media">
          {data.unused.length ? (
            <>
              {data.unused.map((a) => (
                <div key={a.id} className="flex items-center gap-3 border-b py-2 text-sm last:border-b-0">
                  <Checkbox
                    aria-label={`Select ${a.name}`}
                    checked={picked.has(a.id)}
                    disabled={!canEdit}
                    onCheckedChange={(v) =>
                      setPicked((s) => {
                        const n = new Set(s)
                        if (v === true) n.add(a.id)
                        else n.delete(a.id)
                        return n
                      })
                    }
                  />
                  <KindIcon kind={a.kind} className="size-4 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{a.name}</span>
                  <span className="text-muted-foreground tabular-nums">{formatBytes(a.size)}</span>
                </div>
              ))}
              {canEdit && (
                <div className="flex gap-2 pt-4">
                  <Button variant="outline" size="sm" onClick={() => setPicked(new Set(data.unused.map((a) => a.id)))}>
                    Select all
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={!picked.size || clean.isPending}
                    onClick={() => clean.mutate([...picked])}
                    data-testid="delete-unused"
                  >
                    <Trash2 />
                    Delete {picked.size || ''} selected
                  </Button>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Everything in your library is in use.</p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Largest files</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col pt-6">
          {data.largest.map((a) => (
            <div key={a.id} className="flex items-center gap-3 border-b py-2 text-sm last:border-b-0">
              <KindIcon kind={a.kind} className="size-4 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              <span className="text-muted-foreground tabular-nums">{formatBytes(a.size)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </>
  )
}
