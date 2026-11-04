import { clipEnd, findClip, previousAdjacent } from '@frameloom/engine'
import type { MediaClip, Track } from '@frameloom/schema'
import { useDoc, useUI } from '../context'

/** The visual media clip creative panels act on: the selection, else the main-track clip under the playhead. */
export function useTargetClip(): { clip: MediaClip; track: Track } | null {
  const { doc } = useDoc()
  const selection = useUI((s) => s.selection)
  const time = useUI((s) => s.time)
  const sel = selection[0] ? findClip(doc, selection[0]) : null
  if (sel?.clip.type === 'media' && doc.assets[sel.clip.assetId]?.kind !== 'audio')
    return { clip: sel.clip, track: sel.track }
  const main = doc.tracks.find((t) => t.kind === 'video')
  const c = main?.clips.find((x) => time >= x.start && time < clipEnd(x))
  return c?.type === 'media' && main ? { clip: c, track: main } : null
}

/** The cut a transition edits: into the selected clip if it starts at a cut, else the nearest cut to the playhead. */
export function useTargetCut() {
  const { doc } = useDoc()
  const selection = useUI((s) => s.selection)
  const time = useUI((s) => s.time)
  const cuts: { clip: MediaClip; prev: MediaClip; track: Track }[] = []
  for (const track of doc.tracks) {
    if (track.kind !== 'video' && track.kind !== 'overlay') continue
    for (const c of track.clips) {
      if (c.type !== 'media') continue
      const prev = previousAdjacent(doc, track, c)
      if (prev?.type === 'media') cuts.push({ clip: c, prev, track })
    }
  }
  const sel = cuts.find((c) => c.clip.id === selection[0])
  if (sel) return { cut: sel, cuts }
  const nearest = [...cuts].sort((a, b) => Math.abs(a.clip.start - time) - Math.abs(b.clip.start - time))[0]
  return { cut: nearest ?? null, cuts }
}
