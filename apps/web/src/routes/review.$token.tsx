import { formatTime, projectDuration } from '@frameloom/engine'
import { FrameStore, Player } from '@frameloom/engine/browser'
import type { Project } from '@frameloom/schema'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Check, Loader2, MessageSquare, Pause, Play } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { LogoMark } from '@/components/app/logo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { visionProcessors } from '@/features/vision/vision'
import { cn } from '@/lib/utils'
import { addReviewComment, type CommentRow, getReview } from '@/server/review'

export const Route = createFileRoute('/review/$token')({
  ssr: false,
  head: () => ({ meta: [{ title: 'Review · Frameloom' }, { name: 'robots', content: 'noindex' }] }),
  loader: ({ params }) => getReview({ data: { token: params.token } }),
  pendingComponent: () => (
    <div className="grid h-dvh place-items-center text-sm text-muted-foreground">Loading review…</div>
  ),
  errorComponent: ({ error }) => (
    <div className="grid h-dvh place-items-center p-6 text-center">
      <div className="flex max-w-sm flex-col items-center gap-3">
        <LogoMark className="size-9" />
        <p className="font-medium">This review link doesn’t work</p>
        <p className="text-sm text-muted-foreground">
          {error instanceof Error ? error.message : 'It may have expired.'}
        </p>
      </div>
    </div>
  ),
  component: Review,
})

function useReviewPlayer(doc: Project, token: string) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const player = useRef<Player | null>(null)
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const resolve = async (id: string) => `/api/media/${id}?review=${encodeURIComponent(token)}`
    const frames = new FrameStore(resolve, { maxSize: 1280, processors: visionProcessors })
    const w = Math.min(doc.canvas.width, 1280)
    c.width = w
    c.height = Math.round((w * doc.canvas.height) / doc.canvas.width)
    const p = new Player({
      canvas: c,
      frames,
      resolve,
      getProject: () => doc,
      onTime: setTime,
      onPlayingChange: setPlaying,
    })
    player.current = p
    void p.renderExact()
    return () => {
      p.dispose()
      frames.dispose()
      player.current = null
    }
  }, [doc, token])
  return { canvas, time, playing, player }
}

function Review() {
  const data = Route.useLoaderData()
  const { token } = Route.useParams()
  const qc = useQueryClient()
  const { data: comments } = useQuery({
    queryKey: ['review-comments', token],
    queryFn: async () => (await getReview({ data: { token } })).comments,
    initialData: data.comments,
    refetchInterval: 20_000,
  })
  const doc = data.doc
  const duration = useMemo(() => projectDuration(doc), [doc])
  const { canvas, time, playing, player } = useReviewPlayer(doc, token)
  const [name, setName] = useState(
    () => (typeof localStorage !== 'undefined' && localStorage.getItem('frameloom:guest-name')) || '',
  )
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const vertical = doc.canvas.height > doc.canvas.width

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      player.current?.pause()
      await addReviewComment({ data: { token, name: name.trim(), timeUs: Math.round(time), body: body.trim() } })
      localStorage.setItem('frameloom:guest-name', name.trim())
      setBody('')
      await qc.invalidateQueries({ queryKey: ['review-comments', token] })
      toast.success('Comment added')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add your comment')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-14 items-center gap-3 border-b px-4">
        <LogoMark className="size-7" />
        <span className="truncate font-medium" data-testid="review-title">
          {data.name}
        </span>
        <Badge variant="secondary">Review</Badge>
        <div className="flex-1" />
        <Link to="/" className="text-sm text-muted-foreground hover:text-foreground">
          Made with Frameloom
        </Link>
      </header>
      <div className="grid flex-1 lg:grid-cols-[1fr_360px]">
        <section
          className="dark flex min-w-0 flex-col items-center gap-4 bg-preview p-4 text-foreground md:p-8"
          aria-label="Video"
        >
          <canvas
            ref={canvas}
            data-testid="review-canvas"
            className={cn('max-w-full rounded-lg bg-black shadow-2xl', vertical ? 'max-h-[70dvh]' : 'w-full max-w-4xl')}
          />
          <div className="flex w-full max-w-4xl flex-col gap-2">
            <div className="relative">
              <input
                type="range"
                aria-label="Seek"
                min={0}
                max={Math.max(1, duration)}
                step={1000}
                value={Math.min(time, duration)}
                onChange={(e) => void player.current?.seek(Number(e.target.value))}
                className="w-full accent-primary"
              />
              {comments?.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-label={`Comment at ${formatTime(c.timeUs)}`}
                  onClick={() => void player.current?.seek(c.timeUs)}
                  className={cn(
                    'absolute -top-2.5 size-2.5 -translate-x-1/2 rounded-full border border-background',
                    c.resolved ? 'bg-muted-foreground' : 'bg-primary',
                  )}
                  style={{ left: `${(c.timeUs / Math.max(1, duration)) * 100}%` }}
                />
              ))}
            </div>
            <div className="flex items-center gap-3">
              <Button
                size="icon"
                className="rounded-full"
                aria-label={playing ? 'Pause' : 'Play'}
                onClick={() => player.current?.toggle()}
                data-testid="review-play"
              >
                {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
              </Button>
              <span className="font-mono text-sm tabular-nums" data-testid="review-time">
                {formatTime(time, true)} <span className="text-muted-foreground">/ {formatTime(duration, true)}</span>
              </span>
            </div>
          </div>
        </section>
        <aside className="flex flex-col border-l" aria-label="Comments">
          <div className="flex h-12 items-center gap-2 border-b px-4 text-sm font-medium">
            <MessageSquare className="size-4" />
            Comments
            <span className="text-muted-foreground">{comments?.length ?? 0}</span>
          </div>
          <ol className="flex flex-1 flex-col gap-1 overflow-y-auto p-3" data-testid="review-comments">
            {comments?.length ? (
              comments.map((c: CommentRow) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => void player.current?.seek(c.timeUs)}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-lg p-3 text-left hover:bg-accent',
                      c.resolved && 'opacity-60',
                    )}
                  >
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="rounded bg-primary/15 px-1.5 font-mono text-primary-text">
                        {formatTime(c.timeUs)}
                      </span>
                      <span className="font-medium text-foreground">{c.author}</span>
                      {c.resolved && (
                        <span className="flex items-center gap-0.5">
                          <Check className="size-3" />
                          Resolved
                        </span>
                      )}
                    </span>
                    <span className="text-sm whitespace-pre-wrap">{c.body}</span>
                  </button>
                </li>
              ))
            ) : (
              <li className="p-3 text-sm text-muted-foreground">No comments yet. Pause where you want to leave one.</li>
            )}
          </ol>
          {data.allowComments ? (
            <form onSubmit={send} className="flex flex-col gap-2 border-t p-3">
              <Input
                placeholder="Your name"
                aria-label="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <Textarea
                rows={3}
                placeholder={`Comment at ${formatTime(time)}…`}
                aria-label="Comment"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                onFocus={() => player.current?.pause()}
                required
              />
              <Button type="submit" disabled={busy || !name.trim() || !body.trim()} data-testid="review-send">
                {busy && <Loader2 className="animate-spin" />}
                Comment at {formatTime(time)}
              </Button>
            </form>
          ) : (
            <p className="border-t p-3 text-sm text-muted-foreground">Comments are turned off for this link.</p>
          )}
        </aside>
      </div>
    </div>
  )
}
