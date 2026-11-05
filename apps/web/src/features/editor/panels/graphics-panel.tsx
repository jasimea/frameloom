import { MOTION_TEMPLATES } from '@frameloom/engine'
import { useState } from 'react'
import { MotionThumb } from '@/features/motion/motion-thumb'
import { useDoc, useEditor } from '../context'
import { PanelHeader, Tile } from './ui'

/** Gallery of motion-graphic templates. Click adds one at the playhead; edit it in the inspector. */
export function GraphicsPanel() {
  const ed = useEditor()
  const { doc } = useDoc()
  const [hover, setHover] = useState<string | null>(null)
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="graphics-panel">
      <PanelHeader
        title="Graphics"
        hint="Animated cards, chats and app logos. Click to add at the playhead, then edit the text and logos."
      />
      <div className="grid grid-cols-2 gap-2">
        {MOTION_TEMPLATES.map((t) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: hover only previews the animation
          <div
            key={t.id}
            onPointerEnter={() => setHover(t.id)}
            onPointerLeave={() => setHover((h) => (h === t.id ? null : h))}
            onFocus={() => setHover(t.id)}
            onBlur={() => setHover((h) => (h === t.id ? null : h))}
            title={t.summary}
          >
            <Tile
              label={t.label}
              testId={`graphic-${t.id}`}
              onClick={() => ed.addMotion(t.id)}
              ariaLabel={`Add ${t.label} graphic`}
            >
              <MotionThumb template={t.id} playing={hover === t.id} brand={doc.brand} />
            </Tile>
          </div>
        ))}
      </div>
    </div>
  )
}
