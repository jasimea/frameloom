import { useUI } from '../context'
import { CaptionsPanel } from './captions-panel'
import { ClipPanel } from './clip-panel'
import { EffectsPanel } from './effects-panel'
import { FiltersPanel } from './filters-panel'
import { GraphicsPanel } from './graphics-panel'
import { MediaPanel } from './media-panel'
import { StickersPanel } from './stickers-panel'
import { TextPanel } from './text-panel'
import { TransitionsPanel } from './transitions-panel'

export function LeftPanel() {
  const panel = useUI((s) => s.panel)
  return (
    <aside aria-label="Panel" className="hidden w-[300px] shrink-0 flex-col overflow-y-auto border-r bg-card md:flex">
      {panel === 'media' && <MediaPanel kind="visual" />}
      {panel === 'audio' && <MediaPanel kind="audio" />}
      {panel === 'text' && <TextPanel />}
      {panel === 'captions' && <CaptionsPanel />}
      {panel === 'stickers' && <StickersPanel />}
      {panel === 'graphics' && <GraphicsPanel />}
      {panel === 'effects' && <EffectsPanel />}
      {panel === 'transitions' && <TransitionsPanel />}
      {panel === 'filters' && <FiltersPanel />}
      {panel === 'clip' && <ClipPanel />}
    </aside>
  )
}
