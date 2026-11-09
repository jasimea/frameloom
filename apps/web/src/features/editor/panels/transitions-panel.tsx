import {
  DEFAULT_TRANSITION_US,
  isShaderTransition,
  maxTransition,
  renderShaderTransition,
  setOverlayTransitionAll,
  setTransition,
  setTransitionAll,
  TRANSITIONS,
} from '@frameloom/engine'
import type { TransitionKind } from '@frameloom/schema'
import { Ban } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useEditor } from '../context'
import { PanelHeader, Section, Slider, Tile } from './ui'
import { useTargetCut } from './use-target'

const thumbs = new Map<string, string>()

/** A GPU transition's tile: the real shader, halfway between two sample cards (made once, cached). */
function ShaderArt({ kind }: { kind: TransitionKind }) {
  const img = useRef<HTMLImageElement>(null)
  useEffect(() => {
    let url = thumbs.get(kind)
    if (!url && typeof OffscreenCanvas !== 'undefined') {
      const W = 160
      const H = 100
      const side = (a: string, b: string) => {
        const c = new OffscreenCanvas(W, H)
        const g = c.getContext('2d')!
        const grad = g.createLinearGradient(0, 0, W, H)
        grad.addColorStop(0, a)
        grad.addColorStop(1, b)
        g.fillStyle = grad
        g.fillRect(0, 0, W, H)
        g.fillStyle = 'rgba(255,255,255,0.85)'
        g.fillRect(W * 0.3, H * 0.35, W * 0.4, H * 0.3)
        return c
      }
      const out = renderShaderTransition(kind, side('#f97316', '#facc15'), side('#3b82f6', '#a855f7'), W, H, 0.45)
      if (out) {
        const c = new OffscreenCanvas(W, H)
        c.getContext('2d')!.drawImage(out, 0, 0)
        void c.convertToBlob().then((b) => {
          url = URL.createObjectURL(b)
          thumbs.set(kind, url)
          if (img.current) img.current.src = url
        })
        return
      }
    }
    if (url && img.current) img.current.src = url
  }, [kind])
  return (
    <span className="absolute inset-0 bg-[linear-gradient(135deg,#f97316,#3b82f6)]">
      <img ref={img} alt="" className="size-full object-cover" />
    </span>
  )
}

/** Two-tone tile that hints at the motion of each transition. */
function TransitionArt({ kind }: { kind: TransitionKind }) {
  if (isShaderTransition(kind)) return <ShaderArt kind={kind} />
  const a = 'bg-[linear-gradient(135deg,#f97316,#facc15)]'
  const b = 'bg-[linear-gradient(135deg,#3b82f6,#a855f7)]'
  const half: Partial<Record<TransitionKind, string>> = {
    'wipe-left': 'left-1/2 inset-y-0 right-0',
    'wipe-right': 'right-1/2 inset-y-0 left-0',
    'wipe-up': 'top-1/2 inset-x-0 bottom-0',
    'slide-left': 'left-[40%] inset-y-0 right-[-10%] shadow-[-6px_0_10px_rgba(0,0,0,0.35)]',
    'slide-right': 'right-[40%] inset-y-0 left-[-10%] shadow-[6px_0_10px_rgba(0,0,0,0.35)]',
    'push-up': 'top-[45%] inset-x-0 bottom-[-5%]',
  }
  return (
    <span className={cn('absolute inset-0', a)}>
      {kind === 'dissolve' && <span className={cn('absolute inset-0 opacity-50', b)} />}
      {kind === 'dip-black' && <span className="absolute inset-0 bg-black/70" />}
      {kind === 'dip-white' && <span className="absolute inset-0 bg-white/75" />}
      {half[kind] && <span className={cn('absolute', b, half[kind])} />}
      {kind === 'circle' && <span className={cn('absolute inset-[18%] rounded-full', b)} />}
      {(kind === 'zoom-in' || kind === 'zoom-out') && (
        <span className={cn('absolute rounded-sm', b, kind === 'zoom-in' ? 'inset-[28%]' : 'inset-[8%] opacity-70')} />
      )}
      {kind === 'blur' && <span className={cn('absolute inset-0 opacity-60 blur-sm', b)} />}
      {kind === 'spin' && <span className={cn('absolute inset-[22%] rotate-45 rounded-sm', b)} />}
    </span>
  )
}

export function TransitionsPanel() {
  const ed = useEditor()
  const { cut, cuts } = useTargetCut()
  const current = cut?.clip.transition ?? null
  const max = cut ? maxTransition(cut.prev, cut.clip) : 0

  const apply = (kind: TransitionKind | null) => {
    if (!cut) return
    const duration = Math.min(max, current?.duration ?? DEFAULT_TRANSITION_US)
    ed.edit(kind ? 'Add transition' : 'Remove transition', (d) =>
      setTransition(d, cut.clip.id, kind ? { kind, duration } : null),
    )
    // Show the cut.
    ed.seek(Math.max(0, cut.clip.start - duration / 2 - 200_000))
  }

  return (
    <div className="flex flex-col gap-5 p-4" data-testid="transitions-panel">
      <PanelHeader
        title="Transitions"
        hint={
          cut
            ? `Between ${cut.prev.name || 'clip'} and ${cut.clip.name || 'clip'} at ${(cut.clip.start / 1e6).toFixed(1)}s`
            : 'Transitions go between two clips that touch on one track: two videos or photos, or two graphics or titles. Split a clip or add another one right after it.'
        }
      />
      <div className="grid grid-cols-3 gap-1.5">
        <Tile label="None" active={!current} onClick={() => apply(null)} disabled={!cut}>
          <Ban className="size-5 text-muted-foreground" />
        </Tile>
        {TRANSITIONS.map((t) => (
          <Tile
            key={t.kind}
            label={t.label}
            active={current?.kind === t.kind}
            onClick={() => apply(t.kind)}
            disabled={!cut}
            testId={`transition-${t.kind}`}
          >
            <TransitionArt kind={t.kind} />
          </Tile>
        ))}
      </div>
      {cut && current && (
        <Section title="Timing">
          <Slider
            label="Duration"
            min={1}
            max={Math.max(1, Math.round(max / 100_000))}
            value={Math.round(current.duration / 100_000)}
            format={(v) => `${(v / 10).toFixed(1)}s`}
            onPreview={(v) =>
              ed.history.preview((d) => setTransition(d, cut.clip.id, { kind: current.kind, duration: v * 100_000 }))
            }
            onCommit={(v) =>
              ed.edit('Transition duration', (d) =>
                setTransition(d, cut.clip.id, { kind: current.kind, duration: v * 100_000 }),
              )
            }
          />
        </Section>
      )}
      {cuts.length > 1 && (
        <div className="flex flex-col gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!current}
            onClick={() =>
              current &&
              cut &&
              ed.edit(`Apply ${current.kind} to all cuts`, (d) =>
                cut.family === 'overlay'
                  ? setOverlayTransitionAll(d, current.kind, current.duration)
                  : setTransitionAll(d, current.kind, current.duration),
              )
            }
          >
            Apply to all {cuts.length} {cut?.family === 'overlay' ? 'graphic and title cuts' : 'cuts'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              ed.edit('Remove all transitions', (d) =>
                cut?.family === 'overlay' ? setOverlayTransitionAll(d, null) : setTransitionAll(d, null),
              )
            }
          >
            Remove all
          </Button>
        </div>
      )}
    </div>
  )
}
