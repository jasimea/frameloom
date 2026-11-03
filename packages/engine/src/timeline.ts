import type { Clip, MediaClip, Project, Track, TrackKind } from '@frameloom/schema'
import { US } from '@frameloom/schema'

export const clipEnd = (c: Pick<Clip, 'start' | 'duration'>) => c.start + c.duration

export function projectDuration(p: Project): number {
  let end = 0
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c))
  return end
}

export function findClip(p: Project, id: string): { track: Track; clip: Clip; index: number } | null {
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === id)
    if (index >= 0) return { track, clip: track.clips[index]!, index }
  }
  return null
}

export function findTrack(p: Project, id: string) {
  return p.tracks.find((t) => t.id === id) ?? null
}

/** Source-media time (µs) shown at timeline time t for a media clip. */
export function sourceTimeAt(c: MediaClip, t: number) {
  return Math.max(0, Math.round(c.inPoint + (t - c.start) * c.speed))
}

/** Visible clips at time t in render order (bottom → top). */
export function visualClipsAt(p: Project, t: number): { track: Track; clip: Clip }[] {
  const out: { track: Track; clip: Clip }[] = []
  for (const track of p.tracks) {
    if (track.kind === 'audio' || track.hidden) continue
    for (const clip of track.clips) if (t >= clip.start && t < clipEnd(clip)) out.push({ track, clip })
  }
  return out
}

/** Clips whose audio should be heard. */
export function audibleClips(p: Project): { track: Track; clip: MediaClip }[] {
  const out: { track: Track; clip: MediaClip }[] = []
  for (const track of p.tracks) {
    if (track.muted) continue
    for (const clip of track.clips) {
      if (clip.type !== 'media' || clip.muted || clip.volume <= 0) continue
      const a = p.assets[clip.assetId]
      if (a?.hasAudio) out.push({ track, clip })
    }
  }
  return out
}

/** Opacity multiplier from fade in/out at time t. */
export function fadeFactor(c: Clip, t: number) {
  let f = 1
  if (c.fadeIn > 0) f = Math.min(f, (t - c.start) / c.fadeIn)
  if (c.fadeOut > 0) f = Math.min(f, (clipEnd(c) - t) / c.fadeOut)
  return Math.max(0, Math.min(1, f))
}

export function isFree(track: Track, start: number, duration: number, ignoreId?: string) {
  const end = start + duration
  return track.clips.every((c) => c.id === ignoreId || end <= c.start || start >= clipEnd(c))
}

export function trackEnd(track: Track) {
  return track.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0)
}

export function sortClips(track: Track) {
  track.clips.sort((a, b) => a.start - b.start)
}

export function tracksOfKind(p: Project, kinds: TrackKind[]) {
  return p.tracks.filter((t) => kinds.includes(t.kind))
}

/** Frame duration in µs. */
export const frameUs = (fps: number) => Math.round(US / fps)

/** Round a time to the nearest frame boundary. */
export function snapToFrame(t: number, fps: number) {
  const f = US / fps
  return Math.round(Math.round(t / f) * f)
}

export function snapPoints(p: Project, exclude: Set<string>, extra: number[] = []) {
  const pts = new Set<number>([0, ...extra])
  for (const t of p.tracks)
    for (const c of t.clips) {
      if (exclude.has(c.id)) continue
      pts.add(c.start)
      pts.add(clipEnd(c))
    }
  return [...pts]
}

/** Snap t to the nearest point within threshold. */
export function snapTime(t: number, points: number[], threshold: number) {
  let best = t
  let bestD = threshold + 1
  for (const pt of points) {
    const d = Math.abs(pt - t)
    if (d <= threshold && d < bestD) {
      best = pt
      bestD = d
    }
  }
  return { time: best, snapped: bestD <= threshold }
}

export function formatTime(us: number, withFrames = false, fps = 30) {
  const totalSec = Math.max(0, us) / US
  const m = Math.floor(totalSec / 60)
  const s = Math.floor(totalSec % 60)
  const base = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  if (!withFrames) return base
  const cs = Math.floor((totalSec % 1) * 100)
  void fps
  return `${base}.${String(cs).padStart(2, '0')}`
}
