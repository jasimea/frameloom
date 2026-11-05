import {
  clipEnd,
  formatTime,
  moveClip,
  previousAdjacent,
  projectDuration,
  setTrackFlag,
  snapPoints,
  snapTime,
  stickerLabel,
  timelineBeats,
  trimEnd,
  trimStart,
} from '@frameloom/engine'
import type { Clip, MediaClip, Project, Track } from '@frameloom/schema'
import {
  Columns2,
  Copy,
  Eye,
  EyeOff,
  Magnet,
  Plus,
  Scissors,
  Trash2,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { aiMock as aiMockOn } from '@/features/ai-tools/common'
import { cn } from '@/lib/utils'
import { useComments } from './comments'
import { useDoc, useEditor, useUI } from './context'

const HEADER_W = 112
const RULER_H = 24
const rowHeight = (t: Track) =>
  t.kind === 'video' ? 56 : t.kind === 'overlay' ? 44 : t.kind === 'text' || t.kind === 'caption' ? 30 : 40
const TICKS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]

const trackColor: Record<Track['kind'], string> = {
  video: 'bg-track-video',
  overlay: 'bg-track-overlay',
  text: 'bg-track-text',
  caption: 'bg-track-caption',
  audio: 'bg-track-music',
}

function Waveform({ peaks, clip, width, color }: { peaks: Uint8Array; clip: MediaClip; width: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c || width <= 0) return
    const h = c.clientHeight || 24
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    c.width = Math.max(1, Math.round(width * dpr))
    c.height = Math.round(h * dpr)
    const ctx = c.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.fillStyle = color
    const per = 50
    const from = (clip.inPoint / 1e6) * per
    const count = ((clip.duration * clip.speed) / 1e6) * per
    const bar = 2
    const gap = 1
    const bars = Math.floor(width / (bar + gap))
    for (let i = 0; i < bars; i++) {
      const a = Math.floor(from + (i / bars) * count)
      const b = Math.max(a + 1, Math.floor(from + ((i + 1) / bars) * count))
      let m = 0
      for (let j = a; j < b && j < peaks.length; j++) m = Math.max(m, peaks[j]!)
      const bh = Math.max(1, (m / 255) * h * 0.9)
      ctx.fillRect(i * (bar + gap), (h - bh) / 2, bar, bh)
    }
  }, [peaks, clip.inPoint, clip.duration, clip.speed, width, color])
  return (
    <canvas ref={ref} className="pointer-events-none absolute inset-x-0 bottom-0 h-[70%] w-full" style={{ width }} />
  )
}

type DragMode = 'move' | 'trim-start' | 'trim-end'

export function Timeline() {
  const ed = useEditor()
  const { doc } = useDoc()
  const time = useUI((s) => s.time)
  const playing = useUI((s) => s.playing)
  const zoom = useUI((s) => s.zoom)
  const snap = useUI((s) => s.snap)
  const selection = useUI((s) => s.selection)
  const strips = useUI((s) => s.strips)
  const peaks = useUI((s) => s.peaks)
  const scroller = useRef<HTMLDivElement>(null)
  const { data: comments } = useComments()
  const headers = useRef<HTMLDivElement>(null)
  const [viewW, setViewW] = useState(800)
  const [snapLine, setSnapLine] = useState<number | null>(null)
  const fitted = useRef(false)

  const duration = projectDuration(doc)
  const contentSec = Math.max(duration / 1e6 + 10, viewW / zoom)
  const contentW = contentSec * zoom
  const x = (us: number) => (us / 1e6) * zoom

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setViewW(e!.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Fit the whole project once it has content.
  useEffect(() => {
    if (fitted.current || duration <= 0 || viewW <= 0) return
    fitted.current = true
    ed.ui.setState({ zoom: Math.max(8, Math.min(200, (viewW * 0.85) / (duration / 1e6))) })
  }, [duration, viewW, ed])

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scroller.current
    if (!el || !playing) return
    const px = (time / 1e6) * zoom
    if (px > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = px - 80
  }, [time, playing, zoom])

  const tickStep = useMemo(() => TICKS.find((s) => s * zoom >= 80) ?? 600, [zoom])
  const ticks = useMemo(() => {
    const out: number[] = []
    for (let s = 0; s <= contentSec; s += tickStep) out.push(s)
    return out
  }, [contentSec, tickStep])

  // ── Scrubbing on the ruler / empty space ─────────────────────────
  const scrubbing = useRef(false)
  const scrubTo = useCallback(
    (clientX: number) => {
      const el = scroller.current!
      const r = el.getBoundingClientRect()
      ed.seek(Math.max(0, ((clientX - r.left + el.scrollLeft) / zoom) * 1e6))
    },
    [ed, zoom],
  )

  // ── Clip drag (move / trim) ──────────────────────────────────────
  const drag = useRef<{
    mode: DragMode
    id: string
    startX: number
    orig: Clip
    trackId: string
    moved: boolean
    last: { start?: number; edge?: number; trackId?: string }
  } | null>(null)

  function rowAt(clientY: number) {
    const el = scroller.current!
    const r = el.getBoundingClientRect()
    let y = clientY - r.top - RULER_H + el.scrollTop
    for (const t of doc.tracks) {
      const h = rowHeight(t)
      if (y < h) return t
      y -= h
    }
    return null
  }

  function onClipPointerDown(e: React.PointerEvent, clip: Clip, track: Track, mode: DragMode) {
    e.stopPropagation()
    if (e.button !== 0) return
    ed.player?.pause()
    if (e.shiftKey) {
      const set = new Set(selection)
      if (set.has(clip.id)) set.delete(clip.id)
      else set.add(clip.id)
      ed.select([...set])
      return
    }
    ed.select([clip.id])
    if (track.locked) return
    drag.current = { mode, id: clip.id, startX: e.clientX, orig: clip, trackId: track.id, moved: false, last: {} }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  function onClipPointerMove(e: React.PointerEvent) {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.startX
    if (!d.moved && Math.abs(dx) < 3) return
    d.moved = true
    const dt = (dx / zoom) * 1e6
    const threshold = (8 / zoom) * 1e6
    const pts = snap ? snapPoints(doc, new Set([d.id]), [ed.ui.getState().time, ...timelineBeats(doc)]) : []
    const snapIt = (t: number) => {
      if (!snap) return { time: t, snapped: false }
      return snapTime(t, pts, threshold)
    }
    if (d.mode === 'move') {
      let start = Math.max(0, d.orig.start + dt)
      const a = snapIt(start)
      const b = snapIt(start + d.orig.duration)
      if (a.snapped) start = a.time
      else if (b.snapped) start = b.time - d.orig.duration
      setSnapLine(a.snapped ? a.time : b.snapped ? b.time : null)
      const over = rowAt(e.clientY)
      const trackId = over?.id ?? d.trackId
      ed.history.preview((doc) => {
        if (!moveClip(doc, d.id, start, trackId)) moveClip(doc, d.id, start)
      })
      d.last = { start, trackId }
    } else {
      const raw = d.mode === 'trim-start' ? d.orig.start + dt : clipEnd(d.orig) + dt
      const s = snapIt(raw)
      setSnapLine(s.snapped ? s.time : null)
      const edge = s.time
      ed.history.preview((doc) => (d.mode === 'trim-start' ? trimStart(doc, d.id, edge) : trimEnd(doc, d.id, edge)))
      d.last = { edge }
    }
  }

  function onClipPointerUp() {
    const d = drag.current
    drag.current = null
    setSnapLine(null)
    if (!d?.moved) return
    const { start, trackId, edge } = d.last
    if (d.mode === 'move' && start !== undefined) {
      ed.history.apply('Move clip', (doc) => {
        if (!moveClip(doc, d.id, start, trackId)) moveClip(doc, d.id, start)
      })
    } else if (edge !== undefined) {
      ed.history.apply(d.mode === 'trim-start' ? 'Trim start' : 'Trim end', (doc) =>
        d.mode === 'trim-start' ? trimStart(doc, d.id, edge) : trimEnd(doc, d.id, edge),
      )
    } else ed.history.cancelPreview()
  }

  function onWheel(e: React.WheelEvent) {
    if (!(e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    ed.ui.setState({ zoom: Math.max(4, Math.min(600, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))) })
  }

  const selected = new Set(selection)
  const hasSel = selection.length > 0

  return (
    <section aria-label="Timeline" className="flex h-[280px] shrink-0 flex-col border-t bg-card">
      <div className="flex h-11 shrink-0 items-center gap-1 overflow-hidden border-b px-2">
        <ToolButton label="Split at playhead (S)" onClick={() => ed.split()} testId="split">
          <Scissors />
        </ToolButton>
        <ToolButton label="Delete (⌫)" onClick={() => ed.deleteSelection()} disabled={!hasSel} testId="delete">
          <Trash2 />
        </ToolButton>
        <ToolButton label="Duplicate (⌘D)" onClick={() => ed.duplicateSelection()} disabled={!hasSel}>
          <Copy />
        </ToolButton>
        <span className="mx-1 h-5 w-px bg-border" />
        <Button
          variant="ghost"
          size="xs"
          aria-pressed={snap}
          className={cn(snap ? 'bg-accent text-foreground' : 'text-muted-foreground')}
          onClick={() => ed.ui.setState({ snap: !snap })}
        >
          <Magnet />
          Snap
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <Button
          variant="ai"
          size="xs"
          data-testid="remove-silences"
          onClick={async () => {
            const ranges = await ed.findSilences()
            if (!ranges.length) return toast.info('No long silences found')
            const removed = ed.removeRanges(ranges, `Remove ${ranges.length} silences`)
            toast.success(`Removed ${ranges.length} silences (−${(removed / 1e6).toFixed(1)}s)`, {
              action: { label: 'Undo', onClick: () => ed.undo() },
            })
          }}
        >
          Remove silences
        </Button>
        <Button variant="ai" size="xs" onClick={() => ed.ui.setState({ panel: 'captions' })}>
          Auto captions
        </Button>
        <Button
          variant="ai"
          size="xs"
          data-testid="add-broll"
          className="hidden lg:inline-flex"
          onClick={async () => {
            const id = toast.loading('Finding B-roll in your library…')
            try {
              const r = await ed.addBroll(4, aiMockOn())
              if ('error' in r) toast.error(r.error, { id })
              else
                toast.success(
                  r.added ? `Added ${r.added} B-roll clip${r.added === 1 ? '' : 's'}` : 'No free spots for B-roll',
                  {
                    id,
                    action: r.added ? { label: 'Undo', onClick: () => ed.undo() } : undefined,
                  },
                )
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Could not add B-roll', { id })
            }
          }}
        >
          B-roll
        </Button>
        <div className="flex-1" />
        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">{formatTime(duration, true)}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Zoom out"
          onClick={() => ed.ui.setState({ zoom: Math.max(4, zoom / 1.4) })}
        >
          <ZoomOut />
        </Button>
        <input
          type="range"
          aria-label="Timeline zoom"
          min={4}
          max={600}
          value={zoom}
          onChange={(e) => ed.ui.setState({ zoom: Number(e.target.value) })}
          className="w-24 accent-primary"
        />
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Zoom in"
          onClick={() => ed.ui.setState({ zoom: Math.min(600, zoom * 1.4) })}
        >
          <ZoomIn />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        <div
          ref={headers}
          className="flex w-[112px] shrink-0 flex-col overflow-hidden border-r"
          style={{ width: HEADER_W }}
        >
          <div style={{ height: RULER_H }} className="sticky top-0 z-10 shrink-0 border-b bg-card" />
          {doc.tracks.map((t) => (
            <TrackHeader key={t.id} track={t} />
          ))}
        </div>

        <div
          ref={scroller}
          className="relative min-w-0 flex-1 overflow-auto"
          onWheel={onWheel}
          onScroll={(e) => {
            if (headers.current) headers.current.scrollTop = e.currentTarget.scrollTop
          }}
          data-testid="timeline"
        >
          <div className="relative" style={{ width: contentW, minHeight: '100%' }}>
            {/* Ruler */}
            <div
              className="sticky top-0 z-20 cursor-pointer border-b bg-card"
              style={{ height: RULER_H }}
              data-testid="ruler"
              onPointerDown={(e) => {
                scrubbing.current = true
                ed.player?.pause()
                ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
                scrubTo(e.clientX)
              }}
              onPointerMove={(e) => scrubbing.current && scrubTo(e.clientX)}
              onPointerUp={() => {
                scrubbing.current = false
              }}
            >
              {comments
                ?.filter((c) => !c.resolved)
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={`Comment at ${formatTime(c.timeUs)}: ${c.body.slice(0, 40)}`}
                    title={`${c.author}: ${c.body}`}
                    data-testid="comment-marker"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => ed.seek(c.timeUs)}
                    className="absolute top-1 z-10 size-2.5 -translate-x-1/2 rounded-full border border-card bg-primary"
                    style={{ left: x(c.timeUs) }}
                  />
                ))}
              {ticks.map((s) => (
                <span
                  key={s}
                  className="pointer-events-none absolute top-0 flex h-full items-center border-l pl-1.5 font-mono text-[10px] text-muted-foreground"
                  style={{ left: s * zoom }}
                >
                  {tickStep < 1 ? `${s.toFixed(1)}s` : formatTime(s * 1e6)}
                </span>
              ))}
            </div>

            {/* Tracks */}
            {doc.tracks.map((track) => (
              <div
                key={track.id}
                className={cn('relative border-b border-border/60', track.hidden && 'opacity-50')}
                style={{ height: rowHeight(track) }}
                data-testid={`track-${track.kind}`}
                onPointerDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  ed.select([])
                  scrubTo(e.clientX)
                }}
              >
                {(track.kind === 'video' || track.kind === 'overlay') &&
                  track.clips.map((clip) =>
                    clip.type === 'media' && previousAdjacent(doc, track, clip) ? (
                      <CutHandle key={`cut-${clip.id}`} clip={clip} left={x(clip.start)} />
                    ) : null,
                  )}
                {track.clips.map((clip) => (
                  <ClipView
                    key={clip.id}
                    clip={clip}
                    track={track}
                    doc={doc}
                    left={x(clip.start)}
                    width={Math.max(4, x(clip.duration))}
                    selected={selected.has(clip.id)}
                    strip={clip.type === 'media' ? strips[clip.assetId] : undefined}
                    peaks={clip.type === 'media' ? peaks[clip.assetId] : undefined}
                    zoom={zoom}
                    onDown={onClipPointerDown}
                    onMove={onClipPointerMove}
                    onUp={onClipPointerUp}
                  />
                ))}
              </div>
            ))}

            {snapLine !== null && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-px bg-ai"
                style={{ left: x(snapLine) }}
              />
            )}

            {/* Playhead */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-30 w-0.5 bg-primary"
              style={{ left: x(time) }}
              data-testid="playhead"
            >
              <div className="absolute -top-px -left-[5px] h-3 w-3 rounded-b-md bg-primary" />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function ToolButton({
  label,
  onClick,
  disabled,
  children,
  testId,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
  testId?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          data-testid={testId}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function TrackHeader({ track }: { track: Track }) {
  const ed = useEditor()
  const audio = track.kind === 'audio'
  return (
    <div
      className="group flex shrink-0 items-center gap-2 border-b border-border/60 pr-1 pl-3 text-xs text-muted-foreground"
      style={{ height: rowHeight(track) }}
    >
      <span className={cn('size-2 shrink-0 rounded-sm', trackColor[track.kind])} />
      <span className="min-w-0 flex-1 truncate">{track.name}</span>
      {audio || track.kind === 'video' ? (
        <button
          type="button"
          aria-label={track.muted ? `Unmute ${track.name}` : `Mute ${track.name}`}
          className="grid size-6 place-items-center rounded hover:bg-accent"
          onClick={() =>
            ed.history.apply(track.muted ? 'Unmute track' : 'Mute track', (d) =>
              setTrackFlag(d, track.id, 'muted', !track.muted),
            )
          }
        >
          {track.muted ? (
            <VolumeX className="size-3.5" />
          ) : (
            <Volume2 className="size-3.5 opacity-0 group-hover:opacity-100" />
          )}
        </button>
      ) : (
        <button
          type="button"
          aria-label={track.hidden ? `Show ${track.name}` : `Hide ${track.name}`}
          className="grid size-6 place-items-center rounded hover:bg-accent"
          onClick={() =>
            ed.history.apply(track.hidden ? 'Show track' : 'Hide track', (d) =>
              setTrackFlag(d, track.id, 'hidden', !track.hidden),
            )
          }
        >
          {track.hidden ? (
            <EyeOff className="size-3.5" />
          ) : (
            <Eye className="size-3.5 opacity-0 group-hover:opacity-100" />
          )}
        </button>
      )}
    </div>
  )
}

/** Button on a cut between two clips: shows/edits the transition. */
function CutHandle({ clip, left }: { clip: MediaClip; left: number }) {
  const ed = useEditor()
  const has = !!clip.transition
  return (
    <button
      type="button"
      aria-label={has ? `Edit ${clip.transition!.kind} transition` : 'Add transition'}
      data-testid="cut-handle"
      title={has ? `Transition: ${clip.transition!.kind}` : 'Add transition'}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        ed.select([clip.id], false)
        ed.ui.setState({ panel: 'transitions' })
      }}
      className={cn(
        'absolute top-1/2 z-20 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md border shadow-sm transition-colors',
        has
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-card text-muted-foreground opacity-70 hover:opacity-100',
      )}
      style={{ left }}
    >
      {has ? <Columns2 className="size-3" /> : <Plus className="size-3" />}
    </button>
  )
}

function ClipView(props: {
  clip: Clip
  track: Track
  doc: Project
  left: number
  width: number
  selected: boolean
  strip?: string
  peaks?: Uint8Array
  zoom: number
  onDown: (e: React.PointerEvent, clip: Clip, track: Track, mode: DragMode) => void
  onMove: (e: React.PointerEvent) => void
  onUp: () => void
}) {
  const { clip, track, doc, left, width, selected } = props
  const asset = clip.type === 'media' ? doc.assets[clip.assetId] : null
  const isAudio = asset?.kind === 'audio'
  const name =
    clip.type === 'text'
      ? clip.text
      : clip.type === 'caption'
        ? clip.words.map((w) => w.text).join(' ')
        : clip.type === 'sticker'
          ? stickerLabel(clip.sticker)
          : clip.type === 'motion'
            ? clip.name || clip.template
            : (asset?.name ?? 'Missing media')
  const base =
    clip.type === 'caption'
      ? 'bg-track-caption/15 border-track-caption/45 text-ai-text'
      : clip.type === 'sticker'
        ? 'bg-amber-400/15 border-amber-400/50 text-amber-100 [.light_&]:text-amber-900'
        : clip.type === 'motion'
          ? 'bg-sky-400/15 border-sky-400/50 text-sky-100 [.light_&]:text-sky-900'
          : clip.type === 'text'
            ? 'bg-track-text/15 border-track-text/55 text-[#ddd6fe] [.light_&]:text-violet-800'
            : isAudio
              ? 'bg-track-music/10 border-track-music/45'
              : track.kind === 'overlay'
                ? 'bg-zinc-800 border-white/15'
                : 'bg-zinc-800 border-white/15'

  // Background filmstrip offset for trimmed clips.
  const stripStyle: React.CSSProperties | undefined =
    props.strip && clip.type === 'media' && asset && asset.duration > 0
      ? {
          backgroundImage: `url(${props.strip})`,
          backgroundRepeat: 'no-repeat',
          backgroundSize: `${(asset.duration / 1e6 / clip.speed) * props.zoom}px 100%`,
          backgroundPosition: `${-(clip.inPoint / 1e6 / clip.speed) * props.zoom}px 0`,
        }
      : undefined

  const handle = (mode: DragMode) => (
    <span
      role="presentation"
      onPointerDown={(e) => props.onDown(e, clip, track, mode)}
      onPointerMove={props.onMove}
      onPointerUp={props.onUp}
      className={cn(
        'absolute top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-primary opacity-0 group-hover:opacity-70',
        mode === 'trim-start' ? 'left-0 rounded-l-[5px]' : 'right-0 rounded-r-[5px]',
        selected && 'opacity-100 group-hover:opacity-100',
      )}
    />
  )

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Clip ${name}`}
      aria-pressed={selected}
      data-testid="clip"
      data-clip-id={clip.id}
      data-start={clip.start}
      data-duration={clip.duration}
      className={cn(
        'group absolute top-1 bottom-1 cursor-grab touch-none overflow-hidden rounded-md border text-[11px] select-none active:cursor-grabbing',
        base,
        selected && 'z-10 border-2 border-primary',
      )}
      style={{ left, width, ...stripStyle }}
      onPointerDown={(e) => props.onDown(e, clip, track, 'move')}
      onPointerMove={props.onMove}
      onPointerUp={props.onUp}
    >
      {isAudio && props.peaks && clip.type === 'media' && (
        <Waveform peaks={props.peaks} clip={clip} width={width} color="#2dd4bf" />
      )}
      {!isAudio && clip.type === 'media' && asset?.hasAudio && props.peaks && track.kind === 'video' && (
        <div className="absolute inset-x-0 bottom-0 h-3 bg-black/40">
          <Waveform peaks={props.peaks} clip={clip} width={width} color="rgba(74,222,128,0.85)" />
        </div>
      )}
      <span
        className={cn(
          'absolute top-1 left-2 max-w-[calc(100%-1rem)] truncate rounded px-1.5 font-medium',
          clip.type === 'text' || clip.type === 'caption' || clip.type === 'motion'
            ? 'top-0 left-1 flex h-full items-center bg-transparent text-[10px]'
            : 'bg-black/55 text-white',
        )}
      >
        {name}
      </span>
      {clip.type !== 'caption' && <KeyMarks clip={clip} zoom={props.zoom} />}
      {isAudio && clip.type === 'media' && doc.beats[clip.assetId] && (
        <BeatMarks beats={doc.beats[clip.assetId]!} clip={clip} zoom={props.zoom} />
      )}
      {isAudio && clip.type === 'media' && clip.volumeEnvelope.length > 0 && <EnvelopeLine clip={clip} width={width} />}
      {clip.type === 'media' && (clip.filter || clip.effects.length > 0 || clip.background || clip.mask) && (
        <span
          className="absolute top-1 right-1.5 rounded bg-black/55 px-1 font-mono text-[10px] text-ai-text"
          title="Has filter, effects or masking"
        >
          fx
        </span>
      )}
      {clip.type === 'media' && clip.speed !== 1 && (
        <span className="absolute right-2 bottom-1 rounded bg-black/55 px-1 font-mono text-[10px] text-white">
          {clip.speed}×
        </span>
      )}
      {handle('trim-start')}
      {handle('trim-end')}
    </div>
  )
}

/** Diamonds where the clip has keyframes. */
function KeyMarks({ clip, zoom }: { clip: Exclude<Clip, { type: 'caption' }>; zoom: number }) {
  const times = new Set<number>()
  for (const list of Object.values(clip.keyframes)) for (const k of list ?? []) times.add(k.t)
  if (!times.size) return null
  return (
    <>
      {[...times].map((t) => (
        <span
          key={t}
          data-testid="keyframe-mark"
          className="pointer-events-none absolute bottom-1 size-2 -translate-x-1/2 rotate-45 rounded-[1px] border border-black/40 bg-primary"
          style={{ left: Math.max(4, (t / 1e6) * zoom) }}
        />
      ))}
    </>
  )
}

function BeatMarks({ beats, clip, zoom }: { beats: number[]; clip: MediaClip; zoom: number }) {
  const end = clip.inPoint + clip.duration * clip.speed
  return (
    <>
      {beats
        .filter((b) => b >= clip.inPoint && b < end)
        .map((b) => (
          <span
            key={b}
            data-testid="beat-mark"
            className="pointer-events-none absolute top-0 h-1.5 w-px bg-white/80"
            style={{ left: ((b - clip.inPoint) / clip.speed / 1e6) * zoom }}
          />
        ))}
    </>
  )
}

function EnvelopeLine({ clip, width }: { clip: MediaClip; width: number }) {
  const pts = [
    { t: 0, v: clip.volumeEnvelope[0]?.v ?? 1 },
    ...clip.volumeEnvelope,
    { t: clip.duration, v: clip.volumeEnvelope.at(-1)?.v ?? 1 },
  ]
  const d = pts.map((p) => `${(p.t / clip.duration) * width},${4 + (1 - Math.min(1, p.v)) * 28}`).join(' ')
  return (
    <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden preserveAspectRatio="none">
      <polyline points={d} fill="none" stroke="#fde047" strokeWidth={1.5} strokeDasharray="3 2" />
    </svg>
  )
}
