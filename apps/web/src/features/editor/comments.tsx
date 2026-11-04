import { formatTime } from '@frameloom/engine'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Link2, MessageSquare, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import {
  addComment,
  createReviewLink,
  deleteComment,
  listComments,
  listReviewLinks,
  revokeReviewLink,
  setCommentResolved,
} from '@/server/review'
import { useDoc, useEditor, useUI } from './context'

export const commentsKey = (projectId: string) => ['comments', projectId]

export function useComments() {
  const { doc } = useDoc()
  return useQuery({
    queryKey: commentsKey(doc.id),
    queryFn: () => listComments({ data: { projectId: doc.id } }),
    refetchInterval: 20_000,
  })
}

/** Comments on this project: timestamped, from the team and from review links. */
export function CommentsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const ed = useEditor()
  const { doc } = useDoc()
  const time = useUI((s) => s.time)
  const qc = useQueryClient()
  const { data: comments } = useComments()
  const [body, setBody] = useState('')
  const [showResolved, setShowResolved] = useState(false)
  const refresh = () => qc.invalidateQueries({ queryKey: commentsKey(doc.id) })
  const list = (comments ?? []).filter((c) => showResolved || !c.resolved)
  const resolvedCount = (comments ?? []).filter((c) => c.resolved).length
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-sm" data-testid="comments-sheet">
        <SheetHeader>
          <SheetTitle>Comments</SheetTitle>
          <SheetDescription>Click one to jump to that moment.</SheetDescription>
        </SheetHeader>
        <div className="flex items-center justify-between px-4 pb-2 text-sm">
          <span className="text-muted-foreground">{list.length} shown</span>
          {resolvedCount > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <Switch id="show-resolved" checked={showResolved} onCheckedChange={setShowResolved} />
              <label htmlFor="show-resolved">Show {resolvedCount} resolved</label>
            </div>
          )}
        </div>
        <ol className="flex flex-1 flex-col gap-1 overflow-y-auto px-2" data-testid="comment-list">
          {list.map((c) => (
            <li
              key={c.id}
              className={cn('group flex flex-col gap-1 rounded-lg p-3 hover:bg-accent', c.resolved && 'opacity-60')}
            >
              <button type="button" className="flex flex-col gap-1 text-left" onClick={() => ed.seek(c.timeUs)}>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="rounded bg-primary/15 px-1.5 font-mono text-primary-text">
                    {formatTime(c.timeUs)}
                  </span>
                  <span className="font-medium text-foreground">{c.author}</span>
                  {c.guest && (
                    <Badge variant="outline" className="h-4 px-1 text-[10px]">
                      Review link
                    </Badge>
                  )}
                </span>
                <span className="text-sm whitespace-pre-wrap">{c.body}</span>
              </button>
              <span className="flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setCommentResolved({ data: { id: c.id, resolved: !c.resolved } }).then(refresh)}
                  data-testid="resolve-comment"
                >
                  {c.resolved ? <RotateCcw /> : <Check />}
                  {c.resolved ? 'Reopen' : 'Resolve'}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label="Delete comment"
                  onClick={() =>
                    deleteComment({ data: { id: c.id } })
                      .then(refresh)
                      .catch((e) => toast.error(e instanceof Error ? e.message : 'Could not delete'))
                  }
                >
                  <Trash2 />
                </Button>
              </span>
            </li>
          ))}
          {!list.length && <li className="p-3 text-sm text-muted-foreground">No open comments.</li>}
        </ol>
        <form
          className="flex flex-col gap-2 border-t p-4"
          onSubmit={async (e) => {
            e.preventDefault()
            try {
              await addComment({ data: { projectId: doc.id, timeUs: Math.round(time), body } })
              setBody('')
              await refresh()
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Could not add the comment')
            }
          }}
        >
          <Textarea
            rows={2}
            placeholder={`Comment at ${formatTime(time)}…`}
            aria-label="New comment"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onFocus={() => ed.player?.pause()}
          />
          <Button type="submit" disabled={!body.trim()} data-testid="add-comment">
            Comment at {formatTime(time)}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}

export function CommentsButton({ onClick }: { onClick: () => void }) {
  const { data } = useComments()
  const open = (data ?? []).filter((c) => !c.resolved).length
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      data-testid="comments-button"
      aria-label={`Comments: ${open} open`}
    >
      <MessageSquare />
      {open > 0 && <span className="font-mono text-xs">{open}</span>}
    </Button>
  )
}

/** Create and manage review links (watch + comment without an account). */
export function ReviewLinks() {
  const { doc } = useDoc()
  const qc = useQueryClient()
  const key = ['review-links', doc.id]
  const { data: links } = useQuery({ queryKey: key, queryFn: () => listReviewLinks({ data: { projectId: doc.id } }) })
  const [allowComments, setAllowComments] = useState(true)
  const [copied, setCopied] = useState<string | null>(null)
  /** Copy if the browser allows it (it may refuse without a user gesture or permission). */
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(url)
      setTimeout(() => setCopied(null), 1500)
      return true
    } catch {
      return false
    }
  }
  return (
    <div className="flex flex-col gap-3" data-testid="review-links">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-sm">
          <Switch id="allow-comments" checked={allowComments} onCheckedChange={setAllowComments} />
          <label htmlFor="allow-comments">Allow comments</label>
        </div>
        <div className="flex-1" />
        <Button
          size="sm"
          data-testid="create-review-link"
          onClick={async () => {
            try {
              const r = await createReviewLink({ data: { projectId: doc.id, allowComments, expiresInDays: 30 } })
              await qc.invalidateQueries({ queryKey: key })
              const copied = await copy(r.url)
              toast.success(
                copied ? 'Review link copied. It works for 30 days.' : 'Review link created. It works for 30 days.',
              )
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Could not create the link')
            }
          }}
        >
          <Link2 />
          Create review link
        </Button>
      </div>
      {links?.map((l) => (
        <div
          key={l.id}
          className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
          data-testid="review-link-row"
        >
          <code className="min-w-0 flex-1 truncate font-mono text-xs">{l.url}</code>
          <span className="text-xs text-muted-foreground">
            {l.allowComments ? 'comments on' : 'view only'}
            {l.expiresAt ? ` · until ${new Date(l.expiresAt).toLocaleDateString()}` : ''}
          </span>
          <Button variant="ghost" size="xs" onClick={() => copy(l.url)}>
            {copied === l.url ? 'Copied' : 'Copy'}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => revokeReviewLink({ data: { id: l.id } }).then(() => qc.invalidateQueries({ queryKey: key }))}
          >
            Turn off
          </Button>
        </div>
      ))}
    </div>
  )
}
