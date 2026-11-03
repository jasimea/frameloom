import { findFillers, formatTime, projectDuration, type TimelineWord, timelineWords } from '@frameloom/engine'
import { Loader2, Scissors, Sparkles, Timer, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useDoc, useEditor, useUI } from './context'

const PAUSE_US = 700_000
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Split words into readable paragraphs (long pauses or ~45 words). */
function paragraphs(words: TimelineWord[]) {
  const out: TimelineWord[][] = []
  let cur: TimelineWord[] = []
  for (const w of words) {
    const prev = cur.at(-1)
    if (prev && (w.start - prev.end > 1_500_000 || (cur.length > 45 && /[.!?]$/.test(prev.text)))) {
      out.push(cur)
      cur = []
    }
    cur.push(w)
  }
  if (cur.length) out.push(cur)
  return out
}

export function TranscriptView() {
  const ed = useEditor()
  const { doc } = useDoc()
  const time = useUI((s) => s.time)
  const job = useUI((s) => s.captionJob)
  const words = useMemo(() => timelineWords(doc), [doc])
  const fillers = useMemo(() => findFillers(words), [words])
  const pauses = useMemo(() => words.filter((w, i) => i > 0 && w.start - words[i - 1]!.end > PAUSE_US).length, [words])
  const paras = useMemo(() => paragraphs(words), [words])
  const index = useMemo(() => new Map(words.map((w, i) => [w.id, i])), [words])
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null)
  const dragging = useRef(false)
  const untranscribed = ed.untranscribed().length
  const lo = sel ? Math.min(sel.a, sel.b) : -1
  const hi = sel ? Math.max(sel.a, sel.b) : -1

  // Clear the selection whenever the document changes (render-time reset).
  const [seenDoc, setSeenDoc] = useState(doc)
  if (seenDoc !== doc) {
    setSeenDoc(doc)
    setSel(null)
  }

  function deleteSelection() {
    if (!sel) return
    const ids = words.slice(lo, hi + 1).map((w) => w.id)
    const removed = ed.deleteWords(ids)
    setSel(null)
    if (removed) toast.success(`Cut ${ids.length} word${ids.length > 1 ? 's' : ''} (${(removed / 1e6).toFixed(1)}s)`)
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.key === 'Backspace' || e.key === 'Delete') && sel) {
        e.preventDefault()
        e.stopImmediatePropagation()
        deleteSelection()
      } else if (e.key === 'Escape') setSel(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const busy = job.status === 'running'

  return (
    <section
      aria-label="Transcript"
      className="flex min-w-0 flex-1 flex-col overflow-hidden"
      data-testid="transcript-view"
    >
      <div className="flex flex-wrap items-center gap-2 border-b px-6 py-3">
        <Button
          variant="ai"
          size="sm"
          disabled={!fillers.size}
          onClick={() => {
            const r = ed.removeFillers()
            toast.success(`Removed ${plural(r.count, 'filler word')}`)
          }}
          data-testid="remove-fillers"
        >
          <Sparkles />
          Remove {plural(fillers.size, 'filler word')}
        </Button>
        <Button
          variant="ai"
          size="sm"
          disabled={!pauses}
          onClick={() => {
            const r = ed.shortenPauses()
            toast.success(`Shortened ${plural(r.count, 'pause')} (−${(r.removed / 1e6).toFixed(1)}s)`)
          }}
          data-testid="shorten-pauses"
        >
          <Timer />
          Shorten {plural(pauses, 'pause')}
        </Button>
        <div className="flex-1" />
        {sel && (
          <Button variant="outline" size="sm" onClick={deleteSelection} data-testid="delete-words">
            <Trash2 />
            Cut {hi - lo + 1} word{hi > lo ? 's' : ''}
          </Button>
        )}
        <span className="text-sm text-muted-foreground">
          Length <span className="font-mono text-foreground">{formatTime(projectDuration(doc), true)}</span>
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-8 md:px-10" onPointerUp={() => (dragging.current = false)}>
        {words.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
            <Scissors className="size-6 text-muted-foreground" />
            <p className="font-medium">
              {untranscribed ? 'Transcribe this video to edit it like a document' : 'No speech on the timeline yet'}
            </p>
            <p className="text-sm text-muted-foreground">
              Delete words and the matching video is cut. Fillers and long pauses are marked so you can remove them in
              one click.
            </p>
            {untranscribed > 0 && (
              <Button
                variant="ai-solid"
                disabled={busy}
                onClick={() => void ed.generateCaptions({ language: null, model: 'base', captions: false })}
                data-testid="transcribe"
              >
                {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
                {busy ? `Transcribing… ${Math.round(job.progress * 100)}%` : 'Transcribe'}
              </Button>
            )}
          </div>
        ) : (
          <article className="mx-auto flex max-w-3xl flex-col gap-6 text-[17px] leading-[1.9] select-none">
            {paras.map((p) => (
              <p key={p[0]!.id}>
                {p.map((w) => {
                  const i = index.get(w.id)!
                  const prev = words[i - 1]
                  const gap = prev ? w.start - prev.end : 0
                  const now = time >= w.start && time < w.end
                  const selected = i >= lo && i <= hi
                  return (
                    <span key={w.id}>
                      {gap > PAUSE_US && (
                        <span className="mx-0.5 inline-block rounded bg-ai/10 px-1.5 align-[2px] font-mono text-[11px] leading-5 text-ai-text">
                          {(gap / 1e6).toFixed(1)}s
                        </span>
                      )}
                      <span
                        role="button"
                        tabIndex={-1}
                        data-testid="word"
                        data-word-id={w.id}
                        className={cn(
                          'cursor-text rounded-[3px] px-[1px]',
                          fillers.has(w.id) && 'border-b-2 border-dotted border-ai text-ai-text',
                          now && 'bg-primary text-primary-foreground',
                          selected && 'bg-primary/25 text-foreground',
                        )}
                        onPointerDown={(e) => {
                          dragging.current = true
                          if (e.shiftKey && sel) setSel({ a: sel.a, b: i })
                          else setSel({ a: i, b: i })
                          ed.seek(w.start)
                        }}
                        onPointerEnter={() => dragging.current && setSel((s) => (s ? { a: s.a, b: i } : s))}
                      >
                        {w.text}
                      </span>{' '}
                    </span>
                  )
                })}
              </p>
            ))}
          </article>
        )}
      </div>
    </section>
  )
}
