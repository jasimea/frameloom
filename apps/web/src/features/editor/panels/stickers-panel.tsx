import { EMOJI_STICKERS, SHAPE_STICKERS, STICKER_COLORS } from '@frameloom/engine'
import { useState } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { useEditor } from '../context'
import { PanelHeader } from './ui'

function ShapeArt({ id, color }: { id: string; color: string }) {
  const s = SHAPE_STICKERS.find((x) => x.id === id)!
  if (s.badge)
    return (
      <span
        className="max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-extrabold"
        style={{ background: color, color: ['#ffffff', '#facc15', '#4ade80'].includes(color) ? '#0a0a0a' : '#fff' }}
      >
        {s.badge}
      </span>
    )
  return (
    <svg viewBox="0 0 100 100" className="size-10" aria-hidden>
      <path
        d={s.path}
        fill={s.stroke ? 'none' : color}
        stroke={s.stroke ? color : 'rgba(0,0,0,0.35)'}
        strokeWidth={s.stroke ?? 2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function StickersPanel() {
  const ed = useEditor()
  const [tab, setTab] = useState<'emoji' | 'shapes'>('emoji')
  const [color, setColor] = useState(STICKER_COLORS[0]!)
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="stickers-panel">
      <PanelHeader title="Stickers" hint="Click to add at the playhead. Drag on the preview to place it." />
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList className="w-full">
          <TabsTrigger value="emoji" className="flex-1">
            Emoji
          </TabsTrigger>
          <TabsTrigger value="shapes" className="flex-1">
            Shapes & labels
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'emoji' ? (
        <div className="grid grid-cols-6 gap-1">
          {EMOJI_STICKERS.map((e) => (
            <button
              key={e}
              type="button"
              aria-label={`Add ${e} sticker`}
              onClick={() => ed.addSticker(`emoji:${e}`)}
              className="grid aspect-square place-items-center rounded-md text-2xl transition-transform hover:scale-110 hover:bg-accent"
            >
              {e}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Sticker colour">
            {STICKER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={`Colour ${c}`}
                onClick={() => setColor(c)}
                className={cn(
                  'size-6 rounded-full border',
                  color === c && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
                )}
                style={{ background: c }}
              />
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {SHAPE_STICKERS.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Add ${s.label} sticker`}
                data-testid={`sticker-${s.id}`}
                onClick={() => ed.addSticker(`shape:${s.id}`, color)}
                className="flex flex-col items-center gap-1 rounded-lg p-1 text-xs hover:bg-accent"
              >
                <span className="grid aspect-[4/3] w-full place-items-center rounded-md border bg-muted px-1">
                  <ShapeArt id={s.id} color={color} />
                </span>
                {s.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
