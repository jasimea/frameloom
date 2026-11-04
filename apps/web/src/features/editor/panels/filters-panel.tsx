import { FILTERS, filterCss, setFilter } from '@frameloom/engine'
import type { FilterId } from '@frameloom/schema'
import { Ban } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDoc, useEditor, useUI } from '../context'
import { PanelHeader, Section, Slider, Tile } from './ui'
import { useTargetClip } from './use-target'

export function FiltersPanel() {
  const ed = useEditor()
  const { doc } = useDoc()
  const thumbs = useUI((s) => s.thumbs)
  const target = useTargetClip()
  const clip = target?.clip
  const thumb = clip ? thumbs[clip.assetId] : undefined
  const current = clip?.filter ?? null
  const apply = (id: FilterId | null) => {
    if (!clip) return
    ed.edit(id ? 'Apply filter' : 'Remove filter', (d) =>
      setFilter(d, [clip.id], id ? { id, intensity: current?.id === id ? current.intensity : 0.8 } : null),
    )
  }
  const allMedia = doc.tracks
    .filter((t) => t.kind === 'video' || t.kind === 'overlay')
    .flatMap((t) => t.clips)
    .filter((c) => c.type === 'media')
    .map((c) => c.id)

  return (
    <div className="flex flex-col gap-5 p-4" data-testid="filters-panel">
      <PanelHeader
        title="Filters"
        hint={clip ? `Colour look for ${clip.name || 'this clip'}` : 'Select a video or image clip to add a filter.'}
      />
      <div className="grid grid-cols-3 gap-1.5">
        <Tile label="None" active={!current} onClick={() => apply(null)} disabled={!clip}>
          <Ban className="size-5 text-muted-foreground" />
        </Tile>
        {FILTERS.map((f) => (
          <Tile
            key={f.id}
            label={f.label}
            active={current?.id === f.id}
            onClick={() => apply(f.id)}
            disabled={!clip}
            testId={`filter-${f.id}`}
          >
            <Swatch thumb={thumb} css={filterCss({ id: f.id, intensity: 1 })} tint={f.tint} />
          </Tile>
        ))}
      </div>
      {clip && current && (
        <Section title="Intensity">
          <Slider
            label={FILTERS.find((f) => f.id === current.id)?.label ?? 'Filter'}
            min={0}
            max={100}
            value={Math.round(current.intensity * 100)}
            format={(v) => `${v}%`}
            onPreview={(v) =>
              ed.history.preview((d) => setFilter(d, [clip.id], { id: current.id, intensity: v / 100 }))
            }
            onCommit={(v) =>
              ed.edit('Filter intensity', (d) => setFilter(d, [clip.id], { id: current.id, intensity: v / 100 }))
            }
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => ed.edit('Apply filter to all clips', (d) => setFilter(d, allMedia, current))}
          >
            Apply to all clips
          </Button>
        </Section>
      )}
    </div>
  )
}

/** Small preview of a look on the clip's thumbnail (CSS filters match the canvas renderer). */
export function Swatch(props: {
  thumb?: string
  css: string
  tint?: { color: string; mode: GlobalCompositeOperation; alpha: number }
}) {
  return (
    <>
      {props.thumb ? (
        <img src={props.thumb} alt="" className="size-full object-cover" style={{ filter: props.css || undefined }} />
      ) : (
        <span
          className="size-full bg-[linear-gradient(135deg,#f97316,#facc15_35%,#4ade80_60%,#60a5fa)]"
          style={{ filter: props.css || undefined }}
        />
      )}
      {props.tint && (
        <span
          className="absolute inset-0"
          style={{
            background: props.tint.color,
            opacity: props.tint.alpha,
            mixBlendMode: props.tint.mode as React.CSSProperties['mixBlendMode'],
          }}
        />
      )}
    </>
  )
}
