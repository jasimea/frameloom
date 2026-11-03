import { useUI } from '../context'
import { CaptionsPanel } from './captions-panel'
import { ClipPanel } from './clip-panel'
import { MediaPanel } from './media-panel'
import { TextPanel } from './text-panel'

export function LeftPanel() {
  const panel = useUI((s) => s.panel)
  return (
    <aside aria-label="Panel" className="hidden w-[300px] shrink-0 flex-col overflow-y-auto border-r bg-card md:flex">
      {panel === 'media' && <MediaPanel kind="visual" />}
      {panel === 'audio' && <MediaPanel kind="audio" />}
      {panel === 'text' && <TextPanel />}
      {panel === 'captions' && <CaptionsPanel />}
      {panel === 'clip' && <ClipPanel />}
    </aside>
  )
}
