import {
  ANIM_IN,
  ANIM_LOOP,
  ANIM_OUT,
  ANIMATION_LABELS,
  clearKeyframes,
  keyAt,
  keyedTransform,
  STICKER_COLORS,
  setAnimation,
  setBlend,
  setFill,
  setMask,
  setVolumeEnvelope,
  updateClip,
} from '@frameloom/engine'
import {
  BLEND_MODES,
  type BlendMode,
  type Clip,
  type KeyframeProp,
  MASK_SHAPES,
  type Mask,
  type MediaClip,
  type StickerClip,
} from '@frameloom/schema'
import { Crosshair, Diamond, Loader2, RotateCcw, ScanFace, Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { useDoc, useEditor, useUI } from '../context'
import { Section, Slider } from './ui'

type Visual = Exclude<Clip, { type: 'caption' }>

/** Keyframe toggle for one property at the playhead. */
function KeyButton({ clip, prop }: { clip: Visual; prop: KeyframeProp }) {
  const ed = useEditor()
  const time = useUI((s) => s.time)
  const { doc } = useDoc()
  const rel = time - clip.start
  const inside = rel >= 0 && rel <= clip.duration
  const animated = !!clip.keyframes[prop]?.length
  const here = !!keyAt(clip.keyframes[prop], rel, 1e6 / doc.canvas.fps / 2)
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      disabled={!inside}
      aria-label={`${here ? 'Remove' : 'Add'} ${prop} keyframe`}
      aria-pressed={here}
      data-testid={`key-${prop}`}
      title={inside ? 'Keyframe at playhead' : 'Move the playhead over this clip to add keyframes'}
      onClick={() => ed.toggleKeyframe(clip.id, prop)}
      className={cn('mb-0.5', animated ? 'text-primary' : 'text-muted-foreground')}
    >
      <Diamond className={cn(here && 'fill-current')} />
    </Button>
  )
}

/** Transform sliders that edit the value at the playhead (keyframes when the property is animated). */
export function TransformFields({ clip }: { clip: Visual }) {
  const ed = useEditor()
  const { doc } = useDoc()
  const time = useUI((s) => s.time)
  const W = doc.canvas.width
  const H = doc.canvas.height
  const tf = keyedTransform(clip.transform, clip.keyframes, time - clip.start)
  const animated = Object.values(clip.keyframes).some((k) => k?.length)
  const row = (
    prop: KeyframeProp,
    label: string,
    min: number,
    max: number,
    value: number,
    k: number,
    fmt?: (v: number) => string,
  ) => (
    <div className="flex items-end gap-1">
      <div className="min-w-0 flex-1">
        <Slider
          label={label}
          min={min}
          max={max}
          value={Math.round(value * k)}
          format={fmt}
          onPreview={(v) => ed.setTransform(clip.id, { [prop]: v / k }, 'preview')}
          onCommit={(v) => ed.setTransform(clip.id, { [prop]: v / k }, label)}
        />
      </div>
      <KeyButton clip={clip} prop={prop} />
    </div>
  )
  return (
    <Section
      title="Transform"
      action={
        animated ? (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => ed.edit('Clear keyframes', (d) => clearKeyframes(d, clip.id, time - clip.start))}
          >
            <X />
            Clear keyframes
          </Button>
        ) : (
          <span className="text-[11px] text-muted-foreground">◇ = keyframe</span>
        )
      }
    >
      {row('x', 'Position X', -W, W, tf.x, 1)}
      {row('y', 'Position Y', -H, H, tf.y, 1)}
      {row('scale', 'Scale', 10, 400, tf.scale, 100, (v) => `${v}%`)}
      {row('rotation', 'Rotation', -180, 180, tf.rotation, 1, (v) => `${v}°`)}
      {row('opacity', 'Opacity', 0, 100, tf.opacity, 100, (v) => `${v}%`)}
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={() =>
          ed.edit('Reset transform', (d) => {
            clearKeyframes(d, clip.id, 0)
            updateClip(d, clip.id, { transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } })
          })
        }
      >
        <RotateCcw />
        Reset
      </Button>
    </Section>
  )
}

const NONE = 'none'

function AnimSelect(props: {
  label: string
  value: string | null
  options: readonly string[]
  onChange: (v: string | null) => void
  testId: string
}) {
  return (
    <div className="grid grid-cols-[72px_1fr] items-center gap-2">
      <Label className="text-sm font-normal">{props.label}</Label>
      <Select value={props.value ?? NONE} onValueChange={(v) => props.onChange(v === NONE ? null : v)}>
        <SelectTrigger size="sm" className="w-full" aria-label={`${props.label} animation`} data-testid={props.testId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>None</SelectItem>
          {props.options.map((o) => (
            <SelectItem key={o} value={o}>
              {ANIMATION_LABELS[o] ?? o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function AnimationFields({ clip }: { clip: Visual }) {
  const ed = useEditor()
  const a = clip.animation
  const inOptions = clip.type === 'text' ? ANIM_IN : ANIM_IN.filter((k) => k !== 'typewriter')
  const maxTenths = Math.max(1, Math.min(30, Math.floor(clip.duration / 100_000)))
  const set = (label: string, patch: Parameters<typeof setAnimation>[2]) =>
    ed.edit(label, (d) => setAnimation(d, clip.id, patch))
  return (
    <Section title="Animation">
      <AnimSelect
        label="In"
        testId="anim-in"
        value={a.in?.kind ?? null}
        options={inOptions}
        onChange={(k) =>
          set('Entrance animation', { in: k ? { kind: k as never, duration: a.in?.duration ?? 500_000 } : null })
        }
      />
      {a.in && (
        <Slider
          label="In duration"
          min={1}
          max={maxTenths}
          value={Math.round(a.in.duration / 100_000)}
          format={(v) => `${(v / 10).toFixed(1)}s`}
          onPreview={(v) =>
            ed.history.preview((d) => setAnimation(d, clip.id, { in: { ...a.in!, duration: v * 100_000 } }))
          }
          onCommit={(v) => set('Entrance duration', { in: { ...a.in!, duration: v * 100_000 } })}
        />
      )}
      <AnimSelect
        label="Out"
        testId="anim-out"
        value={a.out?.kind ?? null}
        options={ANIM_OUT}
        onChange={(k) =>
          set('Exit animation', { out: k ? { kind: k as never, duration: a.out?.duration ?? 500_000 } : null })
        }
      />
      {a.out && (
        <Slider
          label="Out duration"
          min={1}
          max={maxTenths}
          value={Math.round(a.out.duration / 100_000)}
          format={(v) => `${(v / 10).toFixed(1)}s`}
          onPreview={(v) =>
            ed.history.preview((d) => setAnimation(d, clip.id, { out: { ...a.out!, duration: v * 100_000 } }))
          }
          onCommit={(v) => set('Exit duration', { out: { ...a.out!, duration: v * 100_000 } })}
        />
      )}
      <AnimSelect
        label="Loop"
        testId="anim-loop"
        value={a.loop?.kind ?? null}
        options={ANIM_LOOP}
        onChange={(k) => set('Loop animation', { loop: k ? { kind: k as never, speed: a.loop?.speed ?? 1 } : null })}
      />
    </Section>
  )
}

export function StickerFields({ clip }: { clip: StickerClip }) {
  const ed = useEditor()
  if (!clip.sticker.startsWith('shape:')) return null
  return (
    <Section title="Colour">
      <div className="flex flex-wrap gap-2">
        {STICKER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Sticker colour ${c}`}
            onClick={() => ed.edit('Sticker colour', (d) => updateClip(d, clip.id, { color: c } as never))}
            className={cn(
              'size-7 rounded-full border',
              clip.color === c && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
            )}
            style={{ background: c }}
          />
        ))}
      </div>
    </Section>
  )
}

export function BlendField({ clip }: { clip: Visual }) {
  const ed = useEditor()
  return (
    <div className="grid grid-cols-[72px_1fr] items-center gap-2">
      <Label className="text-sm font-normal">Blend</Label>
      <Select
        value={clip.blend}
        onValueChange={(v) => ed.edit('Blend mode', (d) => setBlend(d, clip.id, v as BlendMode))}
      >
        <SelectTrigger size="sm" className="w-full" aria-label="Blend mode">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {BLEND_MODES.map((b) => (
            <SelectItem key={b} value={b} className="capitalize">
              {b.replace('-', ' ')}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

const MASK_LABELS: Record<Mask['shape'], string> = {
  circle: 'Circle',
  rect: 'Rectangle',
  rounded: 'Rounded',
  heart: 'Heart',
  star: 'Star',
  split: 'Split',
}

export function MaskFields({ clip }: { clip: MediaClip }) {
  const ed = useEditor()
  const m = clip.mask
  const update = (patch: Partial<Mask>, label: string | null) => {
    if (!m) return
    const next = { ...m, ...patch }
    if (label) ed.edit(label, (d) => setMask(d, clip.id, next))
    else ed.history.preview((d) => setMask(d, clip.id, next))
  }
  return (
    <Section title="Mask">
      <div className="grid grid-cols-4 gap-1.5">
        <Button
          variant="outline"
          size="xs"
          className={cn(!m && 'border-primary/50 bg-primary/10 text-primary-text')}
          onClick={() => ed.edit('Remove mask', (d) => setMask(d, clip.id, null))}
        >
          None
        </Button>
        {MASK_SHAPES.map((s) => (
          <Button
            key={s}
            variant="outline"
            size="xs"
            data-testid={`mask-${s}`}
            className={cn(m?.shape === s && 'border-primary/50 bg-primary/10 text-primary-text')}
            onClick={() =>
              ed.edit('Mask', (d) =>
                setMask(d, clip.id, {
                  shape: s,
                  width: m?.width ?? 0.7,
                  height: m?.height ?? 0.7,
                  x: m?.x ?? 0,
                  y: m?.y ?? 0,
                  feather: m?.feather ?? 0.1,
                  invert: m?.invert ?? false,
                }),
              )
            }
          >
            {MASK_LABELS[s]}
          </Button>
        ))}
      </div>
      {m && (
        <>
          {m.shape !== 'split' && (
            <>
              <Slider
                label="Width"
                min={5}
                max={200}
                value={Math.round(m.width * 100)}
                format={(v) => `${v}%`}
                onPreview={(v) => update({ width: v / 100 }, null)}
                onCommit={(v) => update({ width: v / 100 }, 'Mask size')}
              />
              <Slider
                label="Height"
                min={5}
                max={200}
                value={Math.round(m.height * 100)}
                format={(v) => `${v}%`}
                onPreview={(v) => update({ height: v / 100 }, null)}
                onCommit={(v) => update({ height: v / 100 }, 'Mask size')}
              />
            </>
          )}
          <Slider
            label={m.shape === 'split' ? 'Position' : 'Offset X'}
            min={-100}
            max={100}
            value={Math.round(m.x * 100)}
            onPreview={(v) => update({ x: v / 100 }, null)}
            onCommit={(v) => update({ x: v / 100 }, 'Mask position')}
          />
          <Slider
            label="Feather"
            min={0}
            max={100}
            value={Math.round(m.feather * 100)}
            format={(v) => `${v}%`}
            onPreview={(v) => update({ feather: v / 100 }, null)}
            onCommit={(v) => update({ feather: v / 100 }, 'Mask feather')}
          />
          <div className="flex items-center justify-between text-sm">
            <Label htmlFor="mask-invert">Invert</Label>
            <Switch
              id="mask-invert"
              checked={m.invert}
              onCheckedChange={(invert) => update({ invert }, 'Invert mask')}
            />
          </div>
        </>
      )}
    </Section>
  )
}

/** Background removal (AI), chroma key, cover fit and smart reframe. */
export function FramingFields({ clip }: { clip: MediaClip }) {
  const ed = useEditor()
  const [busy, setBusy] = useState<null | 'bg' | 'reframe'>(null)
  const [progress, setProgress] = useState(0)
  const bg = clip.background
  const run = async (kind: 'bg' | 'reframe', fn: () => Promise<void>) => {
    setBusy(kind)
    try {
      await fn()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
      setProgress(0)
    }
  }
  return (
    <Section title="Framing & background">
      <div className="flex items-center justify-between text-sm">
        <Label htmlFor="fill">Fill frame (crop)</Label>
        <Switch
          id="fill"
          checked={clip.fill}
          onCheckedChange={(fill) => ed.edit(fill ? 'Fill frame' : 'Fit frame', (d) => setFill(d, clip.id, fill))}
        />
      </div>
      <Button
        variant="ai"
        size="sm"
        data-testid="smart-reframe"
        disabled={busy !== null}
        onClick={() =>
          run('reframe', async () => {
            const r = await ed.smartReframe(clip.id, setProgress)
            if ('error' in r) toast.error(r.error)
            else
              toast.success(
                r.faces
                  ? `Reframed: following the subject (${r.keys} keyframes)`
                  : 'No faces found: centred and cropped to fill',
                { action: { label: 'Undo', onClick: () => ed.undo() } },
              )
          })
        }
      >
        {busy === 'reframe' ? <Loader2 className="animate-spin" /> : <ScanFace />}
        {busy === 'reframe' ? `Tracking subject… ${Math.round(progress * 100)}%` : 'Smart reframe'}
      </Button>
      <div className="grid grid-cols-3 gap-1.5">
        <Button
          variant="outline"
          size="xs"
          className={cn(!bg && 'border-primary/50 bg-primary/10 text-primary-text')}
          onClick={() => run('bg', () => ed.setBackground(clip.id, null))}
          disabled={busy !== null}
        >
          Original
        </Button>
        <Button
          variant="outline"
          size="xs"
          data-testid="remove-background"
          className={cn(bg?.mode === 'remove' && 'border-primary/50 bg-primary/10 text-primary-text')}
          onClick={() =>
            run('bg', () => ed.setBackground(clip.id, { mode: 'remove', color: '#00ff00', similarity: 0.35 }))
          }
          disabled={busy !== null}
        >
          {busy === 'bg' ? <Loader2 className="animate-spin" /> : <Sparkles />}
          Remove
        </Button>
        <Button
          variant="outline"
          size="xs"
          data-testid="chroma-key"
          className={cn(bg?.mode === 'chroma' && 'border-primary/50 bg-primary/10 text-primary-text')}
          onClick={() =>
            run('bg', () =>
              ed.setBackground(clip.id, { mode: 'chroma', color: bg?.color ?? '#00ff00', similarity: 0.35 }),
            )
          }
          disabled={busy !== null}
        >
          <Crosshair />
          Key
        </Button>
      </div>
      {bg?.mode === 'remove' && (
        <p className="text-xs text-muted-foreground">
          Person cut-out runs on your device. Put a background clip on the track below.
        </p>
      )}
      {bg?.mode === 'chroma' && (
        <>
          <div className="flex items-center gap-2 text-sm">
            <span className="flex-1">Key colour</span>
            {['#00ff00', '#00b140', '#0047bb'].map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Key colour ${c}`}
                onClick={() => run('bg', () => ed.setBackground(clip.id, { ...bg, color: c }))}
                className={cn(
                  'size-6 rounded-full border',
                  bg.color === c && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
                )}
                style={{ background: c }}
              />
            ))}
          </div>
          <Slider
            label="Tolerance"
            min={0}
            max={100}
            value={Math.round(bg.similarity * 100)}
            format={(v) => `${v}%`}
            onPreview={() => {}}
            onCommit={(v) => void ed.setBackground(clip.id, { ...bg, similarity: v / 100 })}
          />
        </>
      )}
    </Section>
  )
}

export function EnvelopeNote({ clip }: { clip: MediaClip }) {
  const ed = useEditor()
  if (!clip.volumeEnvelope.length) return null
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs">
      <span>Volume dips under voice (ducking)</span>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => ed.edit('Remove ducking', (d) => setVolumeEnvelope(d, clip.id, []))}
      >
        Remove
      </Button>
    </div>
  )
}
