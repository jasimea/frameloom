import { formatTime, renderFrame } from '@frameloom/engine'
import { aspectOf, type Project } from '@frameloom/schema'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { LayoutTemplate, Loader2, MoreHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Page, PageHeader } from '@/components/app/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { buildTemplateDoc, builtinTemplate } from '@/features/templates/builtin'
import { cn } from '@/lib/utils'
import { deleteTemplate, listTemplates, startFromTemplate, type TemplateSummary } from '@/server/templates'

export const Route = createFileRoute('/_app/templates')({
  head: () => ({ meta: [{ title: 'Templates · Frameloom' }] }),
  component: Templates,
})

/** Live preview of a built-in template (no media, so it renders instantly); plays on hover. */
function BuiltinPreview({ id, playing }: { id: string; playing: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const doc = useMemo<Project | null>(() => {
    const t = builtinTemplate(id)
    return t ? buildTemplateDoc(t, 'preview', t.name) : null
  }, [id])
  useEffect(() => {
    const c = canvas.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx || !doc) return
    const w = 240
    c.width = w
    c.height = Math.round((w * doc.canvas.height) / doc.canvas.width)
    const draw = (t: number) =>
      renderFrame(ctx, doc, t, () => null, { width: c.width, height: c.height, transparent: true })
    const backdrop = () => {
      // Neutral stand-in for footage so white titles stay readable.
      ctx.save()
      ctx.globalCompositeOperation = 'destination-over'
      const g = ctx.createLinearGradient(0, 0, c.width, c.height)
      g.addColorStop(0, '#334155')
      g.addColorStop(1, '#1e293b')
      ctx.fillStyle = doc.canvas.background !== '#000000' ? doc.canvas.background : g
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.restore()
    }
    if (!playing) {
      draw(1_600_000)
      backdrop()
      return
    }
    let raf = 0
    const start = performance.now()
    const loop = () => {
      const dur = Math.max(
        1,
        Math.min(
          8e6,
          doc.tracks.flatMap((t) => t.clips).reduce((m, x) => Math.max(m, x.start + x.duration), 0),
        ),
      )
      draw(((performance.now() - start) * 1000) % dur)
      backdrop()
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [doc, playing])
  return <canvas ref={canvas} className="h-[200px] w-auto max-w-full rounded-md object-contain shadow-lg" aria-hidden />
}

const CATEGORIES = ['All', 'Team', 'Social', 'Marketing', 'YouTube', 'Podcast']

function Templates() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { data, isLoading } = useQuery({ queryKey: ['templates'], queryFn: () => listTemplates() })
  const [cat, setCat] = useState('All')
  const [hover, setHover] = useState<string | null>(null)
  const use = useMutation({
    mutationFn: (t: TemplateSummary) => startFromTemplate({ data: { templateId: t.id } }),
    onSuccess: ({ id }) => navigate({ to: '/edit/$projectId', params: { projectId: id } }),
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not use the template'),
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteTemplate({ data: { id } }),
    onSuccess: () => {
      toast.success('Template deleted')
      void qc.invalidateQueries({ queryKey: ['templates'] })
    },
  })
  const list = (data ?? []).filter((t) => cat === 'All' || t.category === cat)
  const teamCount = data?.filter((t) => !t.builtin).length ?? 0

  return (
    <Page>
      <PageHeader
        title="Templates"
        description="Start from a ready-made layout. Save any project as a template from its menu on the Projects page."
      />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Template category">
        {CATEGORIES.filter((c) => c !== 'Team' || teamCount > 0).map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={cat === c}
            onClick={() => setCat(c)}
            className={cn(
              'h-8 rounded-full border px-3 text-sm transition-colors hover:bg-accent',
              cat === c ? 'border-primary/50 bg-primary/10 text-primary-text' : 'text-muted-foreground',
            )}
          >
            {c === 'Team' ? `Your team (${teamCount})` : c}
          </button>
        ))}
      </div>
      {isLoading ? (
        <div className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72 rounded-xl" />
          ))}
        </div>
      ) : list.length ? (
        <div className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4" data-testid="template-grid">
          {list.map((t) => {
            const ratio = aspectOf(t)
            const busy = use.isPending && use.variables?.id === t.id
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: hover only drives the preview animation
              <div
                key={t.id}
                className="group flex flex-col gap-3"
                data-testid="template-card"
                onMouseEnter={() => setHover(t.id)}
                onMouseLeave={() => setHover(null)}
              >
                <div className="relative grid h-56 place-items-center overflow-hidden rounded-xl border bg-muted p-3">
                  {t.builtin ? (
                    <BuiltinPreview id={t.id} playing={hover === t.id} />
                  ) : t.thumbnail ? (
                    <img src={t.thumbnail} alt="" className="h-[200px] w-auto max-w-full rounded-md object-contain" />
                  ) : (
                    <LayoutTemplate className="size-8 text-muted-foreground" />
                  )}
                  <span className="absolute top-2 left-2 flex gap-1">
                    <Badge variant="overlay" className="h-5 px-1.5 text-[10px]">
                      {ratio === 'custom' ? `${t.width}×${t.height}` : ratio}
                    </Badge>
                    {t.durationUs > 0 && (
                      <Badge variant="overlay" className="h-5 px-1.5 font-mono text-[10px]">
                        {formatTime(t.durationUs)}
                      </Badge>
                    )}
                  </span>
                  <div className="absolute inset-x-3 bottom-3 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <Button className="w-full" onClick={() => use.mutate(t)} disabled={use.isPending}>
                      {busy && <Loader2 className="animate-spin" />}
                      Use template
                    </Button>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{t.name}</span>
                    <span className="line-clamp-2 text-sm text-muted-foreground">{t.description}</span>
                  </div>
                  {!t.builtin && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${t.name}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem variant="destructive" onSelect={() => remove.mutate(t.id)}>
                          <Trash2 />
                          Delete template
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="md:hidden"
                  aria-label={`Use ${t.name}`}
                  onClick={() => use.mutate(t)}
                >
                  Use template
                </Button>
              </div>
            )
          })}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No templates in this category yet.</p>
      )}
    </Page>
  )
}
