import { clipEnd, findClip, isOverlayClip, type OverlayClip, overlayCuts, previousAdjacent } from '@frameloom/engine'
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

export type Cut =
  | { family: 'media'; clip: MediaClip; prev: MediaClip; track: Track }
  | { family: 'overlay'; clip: OverlayClip; prev: OverlayClip; track: Track }

/**
 * The cut a transition edits: into the selected clip if it starts at a cut (a video or photo after
 * another, or a graphic or title after another), else the nearest video cut to the playhead, else
 * the nearest graphic or title cut.
 */
export function useTargetCut() {
  const { doc } = useDoc()
  const selection = useUI((s) => s.selection)
  const time = useUI((s) => s.time)
  const media: Cut[] = []
  for (const track of doc.tracks) {
    if (track.kind !== 'video' && track.kind !== 'overlay') continue
    for (const c of track.clips) {
      if (c.type !== 'media') continue
      const prev = previousAdjacent(doc, track, c)
      if (prev?.type === 'media') media.push({ family: 'media', clip: c, prev, track })
    }
  }
  const overlay: Cut[] = overlayCuts(doc).map((x) => ({ family: 'overlay' as const, ...x }))
  const cuts = [...media, ...overlay]
  const sel = cuts.find((c) => c.clip.id === selection[0])
  // Of the same family as the selection, all of them (for "apply to all").
  const nearest = (list: Cut[]) =>
    [...list].sort((a, b) => Math.abs(a.clip.start - time) - Math.abs(b.clip.start - time))[0] ?? null
  const selClip = selection[0] ? findClip(doc, selection[0])?.clip : null
  const cut = sel ?? (selClip && isOverlayClip(selClip) ? nearest(overlay) : (nearest(media) ?? nearest(overlay)))
  const family = cut ? (cut.family === 'media' ? media : overlay) : []
  return { cut, cuts: family }
}
