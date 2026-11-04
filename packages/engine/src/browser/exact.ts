import type { Project } from '@frameloom/schema'
import { type FrameImage, type FrameLookup, frameRequests, requestKey } from '../render'
import type { FrameStore } from './frames'

/**
 * Decode exactly the frames the render plan at t needs, then return a lookup for renderFrame.
 * Used for paused preview, export and thumbnails so they all match.
 */
export async function decodeFrames(
  p: Project,
  t: number,
  frames: FrameStore,
  opts: { skipCaptions?: boolean } = {},
): Promise<FrameLookup> {
  const map = new Map<string, FrameImage | null>()
  // Sequential on purpose: two requests may share a decoder.
  for (const r of frameRequests(p, t, opts)) {
    const img = await frames.get(p.assets[r.clip.assetId], r.sourceUs, r.clip, r.hold).catch(() => null)
    map.set(requestKey(r), img)
  }
  return (clip, _src, hold) => map.get(`${clip.id}:${hold ? 'h' : 'l'}`) ?? null
}
