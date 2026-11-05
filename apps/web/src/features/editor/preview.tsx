import {
  captionCenterY,
  captionLayout,
  clipAtPoint,
  findClip,
  formatTime,
  keyedTransform,
  mediaSize,
  motionSize,
  projectDuration,
  setAspect,
  stickerBox,
  textBox,
} from '@frameloom/engine'
import { ASPECTS, type AspectKey, aspectOf } from '@frameloom/schema'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useDoc, useEditor, useUI } from './context'

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}

const measureCtx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d') : null

export function Preview() {
  const ed = useEditor()
  const { doc } = useDoc()
  const time = useUI((s) => s.time)
  const playing = useUI((s) => s.playing)
  const selection = useUI((s) => s.selection)
  const safeZones = useUI((s) => s.safeZones)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const size = useSize(stage)
  const { width: W, height: H } = doc.canvas
  const duration = projectDuration(doc)

  // Fit the project frame into the stage.
  const fit = useMemo(() => {
    const pad = 24
    const s = Math.min((size.w - pad) / W, (size.h - pad) / H)
    return s > 0 ? { w: Math.floor(W * s), h: Math.floor(H * s), scale: s } : { w: 0, h: 0, scale: 0 }
  }, [size, W, H])

  useEffect(() => {
    if (!canvas.current) return
    return ed.attachCanvas(canvas.current)
  }, [ed])

  useEffect(() => {
    const c = canvas.current
    if (!c || !fit.w) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const pw = Math.min(W, Math.round(fit.w * dpr))
    c.width = pw
    c.height = Math.round((pw * H) / W)
    void ed.player?.renderExact()
  }, [ed, fit.w, W, H])

  // Selection outline in screen coordinates.
  const sel = selection[0] ? findClip(doc, selection[0]) : null
  const box = useMemo(() => {
    if (!sel || !measureCtx) return null
    const c = sel.clip
    if (time < c.start || time >= c.start + c.duration) return null
    let w = 0
    let h = 0
    if (c.type === 'caption') {
      const L = captionLayout(measureCtx, doc, c)
      w = Math.max(0, ...L.lines.map((l) => l.width)) + L.size * 0.5
      h = L.height
      return { w, h, x: c.transform.x, y: captionCenterY(doc, c) - H / 2, s: c.transform.scale, r: 0 }
    }
    if (c.type === 'text') {
      const b = textBox(measureCtx, doc, c)
      w = b.width + c.style.fontSize * 0.5
      h = b.height
    } else if (c.type === 'sticker') {
      const b = stickerBox(measureCtx, doc, c)
      w = b.w
      h = b.h
    } else if (c.type === 'motion') {
      const b = motionSize(doc, c)
      w = b.w
      h = b.h
    } else {
      const a = doc.assets[c.assetId]
      if (!a || a.kind === 'audio') return null
      const f = mediaSize(c, a.width, a.height, W, H)
      w = f.w
      h = f.h
    }
    const tf = keyedTransform(c.transform, c.keyframes, time - c.start)
    return { w, h, x: tf.x, y: tf.y, s: tf.scale, r: tf.rotation }
  }, [sel, doc, time, W, H])

  // Click to select, drag to move.
  const drag = useRef<{ id: string; px: number; py: number; x0: number; y0: number; moved: boolean } | null>(null)
  function toProject(e: React.PointerEvent) {
    const r = canvas.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }
  }
  function onPointerDown(e: React.PointerEvent) {
    if (!measureCtx) return
    const p = toProject(e)
    const hit = clipAtPoint(measureCtx, doc, ed.ui.getState().time, p.x, p.y, (c) => {
      const a = doc.assets[c.assetId]
      return a ? { w: a.width, h: a.height } : null
    })
    if (!hit) {
      ed.select([])
      return
    }
    ed.select([hit.clip.id])
    const now = ed.ui.getState().time
    const tf =
      hit.clip.type === 'caption'
        ? hit.clip.transform
        : keyedTransform(hit.clip.transform, hit.clip.keyframes, now - hit.clip.start)
    drag.current = { id: hit.clip.id, px: p.x, py: p.y, x0: tf.x, y0: tf.y, moved: false }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current
    if (!d) return
    const p = toProject(e)
    const x = Math.round(d.x0 + p.x - d.px)
    const y = Math.round(d.y0 + p.y - d.py)
    if (!d.moved && Math.hypot(p.x - d.px, p.y - d.py) < 4 / fit.scale) return
    d.moved = true
    ed.setTransform(d.id, { x, y }, 'preview')
  }
  function onPointerUp(e: React.PointerEvent) {
    const d = drag.current
    drag.current = null
    if (!d?.moved) return
    const p = toProject(e)
    ed.setTransform(d.id, { x: Math.round(d.x0 + p.x - d.px), y: Math.round(d.y0 + p.y - d.py) }, 'Move on canvas')
  }

  const aspect = aspectOf(doc.canvas)

  return (
    <section aria-label="Preview" className="dark flex min-h-0 flex-1 flex-col bg-preview text-foreground">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <Select
          value={aspect === 'custom' ? undefined : aspect}
          onValueChange={(v) => ed.history.apply('Change aspect ratio', (d) => setAspect(d, v as AspectKey))}
        >
          <SelectTrigger
            size="sm"
            className="h-7 w-auto gap-1.5 border-0 bg-transparent px-2 text-xs shadow-none"
            aria-label="Aspect ratio"
          >
            <SelectValue placeholder="Custom" />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(ASPECTS) as AspectKey[]).map((k) => (
              <SelectItem key={k} value={k}>
                {ASPECTS[k].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
          {W} × {H} · {doc.canvas.fps} fps
        </span>
        <div className="flex-1" />
        <Button
          variant="ghost"
          size="xs"
          aria-pressed={safeZones}
          className={cn(safeZones ? 'bg-accent text-foreground' : 'text-muted-foreground')}
          onClick={() => ed.ui.setState({ safeZones: !safeZones })}
        >
          Safe zones
        </Button>
      </div>

      <div
        ref={stage}
        className="relative grid min-h-0 flex-1 place-items-center overflow-hidden"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.07) 1px, transparent 1px)',
          backgroundSize: '16px 16px',
        }}
      >
        <div
          className="relative shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_20px_60px_rgba(0,0,0,0.6)]"
          style={{ width: fit.w, height: fit.h }}
        >
          <canvas
            ref={canvas}
            data-testid="preview-canvas"
            className="block size-full touch-none"
            style={{ width: fit.w, height: fit.h }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
          />
          {safeZones && (
            <div
              className="pointer-events-none absolute rounded-sm border border-dashed border-white/25"
              style={{ left: '6%', right: '6%', top: H > W ? '8%' : '6%', bottom: H > W ? '18%' : '6%' }}
            />
          )}
          {box && (
            <div
              className="pointer-events-none absolute outline-[1.5px] outline-primary outline-solid"
              style={{
                left: fit.w / 2 + box.x * fit.scale - (box.w * box.s * fit.scale) / 2,
                top: fit.h / 2 + box.y * fit.scale - (box.h * box.s * fit.scale) / 2,
                width: box.w * box.s * fit.scale,
                height: box.h * box.s * fit.scale,
                transform: `rotate(${box.r}deg)`,
              }}
            />
          )}
          {!duration && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center text-sm text-white/60">
              Import media and click it to add it to the timeline
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-2 border-t bg-background px-4 pt-2 pb-2.5">
        <input
          type="range"
          aria-label="Seek"
          min={0}
          max={Math.max(1, duration)}
          step={1000}
          value={Math.min(time, duration)}
          onChange={(e) => ed.seek(Number(e.target.value))}
          className="h-1 w-full accent-primary"
        />
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm tabular" data-testid="timecode">
            {formatTime(time, true)}
            <span className="text-muted-foreground"> / {formatTime(duration, true)}</span>
          </span>
          <div className="flex-1" />
          <Button variant="ghost" size="icon-sm" aria-label="Previous frame" onClick={() => ed.stepFrames(-1)}>
            <SkipBack />
          </Button>
          <Button
            size="icon"
            aria-label={playing ? 'Pause' : 'Play'}
            className="size-10 rounded-full bg-foreground text-background hover:bg-foreground/90"
            onClick={() => ed.togglePlay()}
            disabled={!duration}
            data-testid="play"
          >
            {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Next frame" onClick={() => ed.stepFrames(1)}>
            <SkipForward />
          </Button>
          <div className="flex-1" />
          <span className="w-24" />
        </div>
      </div>
    </section>
  )
}
