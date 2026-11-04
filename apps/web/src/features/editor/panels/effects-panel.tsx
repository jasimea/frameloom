import { addEffect, EFFECTS, effectInfo, MAX_EFFECTS, removeEffect, updateEffect } from '@frameloom/engine'
import type { EffectKind } from '@frameloom/schema'
import { Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useEditor, useUI } from '../context'
import { Swatch } from './filters-panel'
import { PanelHeader, Section, Slider, Tile } from './ui'
import { useTargetClip } from './use-target'

/** Rough CSS stand-ins so effect tiles hint at the look. */
const TILE_CSS: Partial<Record<EffectKind, string>> = {
  blur: 'blur(3px)',
  invert: 'invert(1)',
  glow: 'brightness(1.3) saturate(1.3)',
  scanlines: 'contrast(1.2) saturate(1.4)',
  'rgb-split': 'saturate(1.6) hue-rotate(10deg)',
  pixelate: 'contrast(1.2)',
  strobe: 'brightness(1.6)',
}

export function EffectsPanel() {
  const ed = useEditor()
  const thumbs = useUI((s) => s.thumbs)
  const target = useTargetClip()
  const clip = target?.clip
  const thumb = clip ? thumbs[clip.assetId] : undefined
  const applied = new Map(clip?.effects.map((e) => [e.kind, e]) ?? [])

  return (
    <div className="flex flex-col gap-5 p-4" data-testid="effects-panel">
      <PanelHeader
        title="Effects"
        hint={
          clip
            ? `Up to ${MAX_EFFECTS} effects stack on ${clip.name || 'this clip'}.`
            : 'Select a video or image clip to add effects.'
        }
      />
      {clip && clip.effects.length > 0 && (
        <Section title="On this clip">
          {clip.effects.map((fx) => (
            <div key={fx.id} className="flex items-end gap-2" data-testid="applied-effect">
              <div className="flex-1">
                <Slider
                  label={effectInfo(fx.kind).label}
                  min={0}
                  max={100}
                  value={Math.round(fx.intensity * 100)}
                  format={(v) => `${v}%`}
                  onPreview={(v) => ed.history.preview((d) => updateEffect(d, clip.id, fx.id, v / 100))}
                  onCommit={(v) => ed.edit('Effect intensity', (d) => updateEffect(d, clip.id, fx.id, v / 100))}
                />
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${effectInfo(fx.kind).label}`}
                onClick={() => ed.edit('Remove effect', (d) => removeEffect(d, clip.id, fx.id))}
              >
                <X />
              </Button>
            </div>
          ))}
        </Section>
      )}
      <div className="grid grid-cols-3 gap-1.5">
        {EFFECTS.map((e) => (
          <Tile
            key={e.kind}
            label={e.label}
            active={applied.has(e.kind)}
            disabled={!clip}
            testId={`effect-${e.kind}`}
            onClick={() => {
              if (!clip) return
              const on = applied.get(e.kind)
              if (on) ed.edit(`Remove ${e.label}`, (d) => removeEffect(d, clip.id, on.id))
              else ed.edit(`Add ${e.label}`, (d) => addEffect(d, clip.id, e.kind))
            }}
          >
            <Swatch thumb={thumb} css={TILE_CSS[e.kind] ?? ''} />
            <EffectOverlay kind={e.kind} />
          </Tile>
        ))}
      </div>
      {!clip && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Sparkles className="size-3.5" /> Tip: ask the assistant “add a VHS look to the intro”.
        </p>
      )}
    </div>
  )
}

function EffectOverlay({ kind }: { kind: EffectKind }) {
  if (kind === 'vignette')
    return <span className="absolute inset-0 bg-[radial-gradient(circle,transparent_35%,rgba(0,0,0,0.85))]" />
  if (kind === 'letterbox') return <span className="absolute inset-0 border-y-[10px] border-black" />
  if (kind === 'scanlines')
    return (
      <span className="absolute inset-0 bg-[repeating-linear-gradient(0deg,rgba(0,0,0,0.35)_0_1px,transparent_1px_3px)]" />
    )
  if (kind === 'grain')
    return (
      <span className="absolute inset-0 opacity-40 mix-blend-overlay [background-image:repeating-radial-gradient(circle_at_17%_32%,#fff_0_1px,#000_1px_2px)]" />
    )
  if (kind === 'mirror') return <span className="absolute inset-y-0 left-1/2 w-px bg-white/70" />
  if (kind === 'zoom-pulse' || kind === 'shake')
    return <span className="absolute inset-2 rounded border border-white/60 border-dashed" />
  return null
}
