import type {
  AspectKey,
  Asset,
  Clip,
  MediaClip,
  MotionClip,
  Project,
  TextClip,
  TextStyle,
  Track,
  TrackKind,
} from '@frameloom/schema'
import {
  ASPECTS,
  defaultAdjust,
  defaultAnimation,
  defaultTransform,
  TextStyle as TextStyleSchema,
  US,
} from '@frameloom/schema'
import { current, isDraft } from 'immer'
import { envelopeAt } from './audio-analysis'
import { fitOverlay } from './layout'
import { shiftKeyframes, splitKeyframes } from './looks'
import { clipEnd, findClip, findTrack, frameUs, isFree, sortClips, trackEnd } from './timeline'

/**
 * Editing commands. Each mutates an Immer draft of the project and is meant to be
 * run through History.apply() so it becomes an undoable step.
 */

export const DEFAULT_IMAGE_DURATION = 3 * US
export const DEFAULT_TEXT_DURATION = 3 * US

/** Deep copy that works on Immer drafts too. */
function clone<T>(v: T): T {
  return structuredClone(isDraft(v) ? (current(v as never) as T) : v)
}

let counter = 0
/** Fields every clip carries (animation, keyframes, blend). */
export const clipExtras = () => ({ animation: defaultAnimation(), keyframes: {}, blend: 'normal' as const })
/** Extra fields of media clips (looks, compositing, audio envelope). */
export const mediaExtras = () => ({
  ...clipExtras(),
  filter: null,
  effects: [],
  transition: null,
  mask: null,
  background: null,
  fill: false,
  volumeEnvelope: [],
})

export const idPrefix = (c: Pick<Clip, 'type'>) =>
  c.type === 'text'
    ? 'txt'
    : c.type === 'caption'
      ? 'cap'
      : c.type === 'sticker'
        ? 'stk'
        : c.type === 'motion'
          ? 'mot'
          : 'clp'

export function newId(prefix: string) {
  counter = (counter + 1) % 1e6
  const rnd = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rnd}`
}

function addTrack(p: Project, kind: TrackKind, name: string): Track {
  const track: Track = { id: newId('trk'), kind, name, muted: false, hidden: false, locked: false, clips: [] }
  // Keep order: video, overlays, text, audio.
  const order: TrackKind[] = ['video', 'overlay', 'text', 'audio']
  const rank = order.indexOf(kind)
  let at = p.tracks.length
  for (let i = 0; i < p.tracks.length; i++) {
    if (order.indexOf(p.tracks[i]!.kind) > rank) {
      at = i
      break
    }
  }
  p.tracks.splice(at, 0, track)
  return track
}

/** First track of the given kinds with room at [start, start+duration), else a new one. */
export function trackWithRoom(p: Project, kinds: TrackKind[], start: number, duration: number, newKind: TrackKind) {
  for (const t of p.tracks) if (kinds.includes(t.kind) && !t.locked && isFree(t, start, duration)) return t
  const n = p.tracks.filter((t) => t.kind === newKind).length + 1
  const label =
    newKind === 'overlay' ? 'Overlay' : newKind === 'text' ? 'Text' : newKind === 'audio' ? 'Audio' : 'Video'
  return addTrack(p, newKind, `${label} ${n}`)
}

export function addAsset(p: Project, asset: Asset) {
  p.assets[asset.id] = asset
}

export function removeAsset(p: Project, assetId: string) {
  for (const t of p.tracks) t.clips = t.clips.filter((c) => c.type !== 'media' || c.assetId !== assetId)
  delete p.assets[assetId]
}

/**
 * Put an asset on the timeline. Video/images append to the main track by default;
 * audio goes to an audio track at `at` (or 0).
 */
export function insertAsset(
  p: Project,
  assetId: string,
  opts: { at?: number; trackId?: string; overlay?: boolean } = {},
): string {
  const asset = p.assets[assetId]
  if (!asset) throw new Error(`Unknown asset ${assetId}`)
  const duration = asset.kind === 'image' ? DEFAULT_IMAGE_DURATION : Math.max(frameUs(p.canvas.fps), asset.duration)
  let track: Track | null = opts.trackId ? findTrack(p, opts.trackId) : null
  let start: number

  if (asset.kind === 'audio') {
    start = Math.max(0, opts.at ?? 0)
    if (!track || !isFree(track, start, duration)) track = trackWithRoom(p, ['audio'], start, duration, 'audio')
  } else if (opts.overlay) {
    start = Math.max(0, opts.at ?? 0)
    if (!track || !isFree(track, start, duration)) track = trackWithRoom(p, ['overlay'], start, duration, 'overlay')
  } else if (!track && opts.at === undefined) {
    track = p.tracks.find((t) => t.kind === 'video') ?? addTrack(p, 'video', 'Video')
    start = trackEnd(track)
  } else {
    start = Math.max(0, opts.at ?? 0)
    if (!track || !isFree(track, start, duration))
      track = trackWithRoom(p, ['video', 'overlay'], start, duration, 'overlay')
  }

  const clip: MediaClip = {
    id: newId('clp'),
    type: 'media',
    assetId,
    name: asset.name,
    start,
    duration,
    inPoint: 0,
    speed: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    transform: opts.overlay ? { ...defaultTransform(), scale: 0.42 } : defaultTransform(),
    adjust: defaultAdjust(),
    ...mediaExtras(),
  }
  track.clips.push(clip)
  sortClips(track)
  return clip.id
}

export function addText(
  p: Project,
  opts: { text: string; at: number; duration?: number; style?: Partial<TextStyle>; y?: number },
): string {
  const duration = opts.duration ?? DEFAULT_TEXT_DURATION
  const start = Math.max(0, opts.at)
  const track = trackWithRoom(p, ['text'], start, duration, 'text')
  const clip: TextClip = {
    id: newId('txt'),
    type: 'text',
    name: opts.text.slice(0, 40),
    text: opts.text,
    start,
    duration,
    fadeIn: 0,
    fadeOut: 0,
    transform: { ...defaultTransform(), y: opts.y ?? Math.round(p.canvas.height * 0.22) },
    style: TextStyleSchema.parse(opts.style ?? {}),
    ...clipExtras(),
  }
  track.clips.push(clip)
  sortClips(track)
  return clip.id
}

/** Move a clip in time and optionally to another compatible track. Returns false if blocked. */
export function moveClip(p: Project, id: string, start: number, trackId?: string): boolean {
  const found = findClip(p, id)
  if (!found) return false
  const { track, clip } = found
  const target = trackId ? findTrack(p, trackId) : track
  if (!target || target.locked) return false
  if (!compatible(clip, p, target.kind)) return false
  const s = Math.max(0, Math.round(start))
  if (!isFree(target, s, clip.duration, clip.id)) return false
  clip.start = s
  if (target !== track) {
    track.clips = track.clips.filter((c) => c.id !== id)
    target.clips.push(clip)
  }
  sortClips(target)
  return true
}

function compatible(clip: Clip, p: Project, kind: TrackKind) {
  if (clip.type === 'text' || clip.type === 'sticker') return kind === 'text' || kind === 'overlay'
  if (clip.type === 'caption') return kind === 'caption'
  if (clip.type === 'motion') return kind === 'overlay'
  const a = p.assets[clip.assetId]
  if (!a) return false
  if (a.kind === 'audio') return kind === 'audio'
  return kind === 'video' || kind === 'overlay'
}

function sourceLimit(p: Project, c: MediaClip) {
  const a = p.assets[c.assetId]
  return a && a.kind !== 'image' ? a.duration : Number.POSITIVE_INFINITY
}

/** Move the left edge to newStart (keeping the right edge). */
export function trimStart(p: Project, id: string, newStart: number) {
  const found = findClip(p, id)
  if (!found) return
  const { track, clip } = found
  const min = frameUs(p.canvas.fps)
  const end = clipEnd(clip)
  // Neighbour on the left limits extension.
  const prevEnd = track.clips
    .filter((c) => c.id !== id && clipEnd(c) <= clip.start)
    .reduce((m, c) => Math.max(m, clipEnd(c)), 0)
  let s = Math.max(prevEnd, Math.min(Math.round(newStart), end - min))
  if (clip.type === 'media') {
    // Cannot extend before source start.
    const earliest = clip.start - clip.inPoint / clip.speed
    s = Math.max(s, Math.ceil(earliest))
    clip.inPoint = Math.max(0, Math.round(clip.inPoint + (s - clip.start) * clip.speed))
    if (clip.volumeEnvelope.length) clip.volumeEnvelope = shiftEnvelope(clip.volumeEnvelope, s - clip.start)
  }
  if (clip.type !== 'caption' && s !== clip.start) shiftKeyframes(clip.keyframes, s - clip.start)
  clip.duration = end - s
  clip.start = s
}

function shiftEnvelope(env: { t: number; v: number }[], delta: number) {
  if (delta <= 0) return env.map((pt) => ({ ...pt, t: pt.t - delta }))
  const v0 = envelopeAt(env, delta)
  return [{ t: 0, v: v0 }, ...env.filter((pt) => pt.t > delta).map((pt) => ({ ...pt, t: pt.t - delta }))]
}

/** Move the right edge to newEnd. */
export function trimEnd(p: Project, id: string, newEnd: number) {
  const found = findClip(p, id)
  if (!found) return
  const { track, clip } = found
  const min = frameUs(p.canvas.fps)
  const nextStart = track.clips
    .filter((c) => c.id !== id && c.start >= clipEnd(clip))
    .reduce((m, c) => Math.min(m, c.start), Number.POSITIVE_INFINITY)
  let e = Math.min(nextStart, Math.max(Math.round(newEnd), clip.start + min))
  if (clip.type === 'media') {
    const maxDur = (sourceLimit(p, clip) - clip.inPoint) / clip.speed
    e = Math.min(e, clip.start + Math.floor(maxDur))
  }
  clip.duration = Math.max(min, e - clip.start)
}

/** Split one clip at timeline time t. Returns the id of the right half, or null. */
export function splitClip(p: Project, id: string, t: number): string | null {
  const found = findClip(p, id)
  if (!found) return null
  const { track, clip } = found
  const min = frameUs(p.canvas.fps)
  const at = Math.round(t)
  if (at <= clip.start + min / 2 || at >= clipEnd(clip) - min / 2) return null
  const right = clone(clip) as Clip
  right.id = newId(idPrefix(clip))
  right.start = at
  right.duration = clipEnd(clip) - at
  right.fadeIn = 0
  const rel = at - clip.start
  if (right.type === 'media' && clip.type === 'media') {
    right.inPoint = Math.round(clip.inPoint + rel * clip.speed)
    // A cut inside a clip is a straight cut: no transition into the right half.
    right.transition = null
    if (clip.volumeEnvelope.length) {
      right.volumeEnvelope = shiftEnvelope(clip.volumeEnvelope, rel)
      clip.volumeEnvelope = [
        ...clip.volumeEnvelope.filter((pt) => pt.t < rel),
        { t: rel, v: envelopeAt(clip.volumeEnvelope, rel) },
      ]
    }
  }
  if (right.type !== 'caption' && clip.type !== 'caption') {
    const [l, r] = splitKeyframes(clip.keyframes, rel)
    clip.keyframes = l
    right.keyframes = r
    // Entrance stays on the left half, exit and loop on the right.
    right.animation = { ...right.animation, in: null }
    clip.animation = { ...clip.animation, out: null }
  }
  clip.duration = rel
  clip.fadeOut = 0
  track.clips.push(right)
  sortClips(track)
  return right.id
}

/** Split the given clips (or every clip under the playhead when ids is empty). */
export function splitAt(p: Project, t: number, ids: string[] = []) {
  const targets = ids.length
    ? ids
    : p.tracks.flatMap((tr) => tr.clips.filter((c) => t > c.start && t < clipEnd(c)).map((c) => c.id))
  return targets.map((id) => splitClip(p, id, t)).filter((x): x is string => !!x)
}

/** Delete clips. With ripple, later clips on the same track move left to close the gap. */
export function deleteClips(p: Project, ids: string[], ripple = false) {
  const set = new Set(ids)
  for (const track of p.tracks) {
    const removed = track.clips.filter((c) => set.has(c.id)).sort((a, b) => b.start - a.start)
    if (!removed.length) continue
    track.clips = track.clips.filter((c) => !set.has(c.id))
    if (ripple) {
      for (const r of removed) {
        for (const c of track.clips) if (c.start >= clipEnd(r)) c.start -= r.duration
      }
    }
    sortClips(track)
  }
}

export function duplicateClip(p: Project, id: string): string | null {
  const found = findClip(p, id)
  if (!found) return null
  const { track, clip } = found
  const copy = clone(clip) as Clip
  copy.id = newId(idPrefix(clip))
  const after = clipEnd(clip)
  copy.start = isFree(track, after, clip.duration) ? after : trackEnd(track)
  track.clips.push(copy)
  sortClips(track)
  return copy.id
}

type ClipPatch = Partial<Omit<MediaClip, 'type' | 'transform' | 'adjust'>> &
  Partial<Omit<TextClip, 'type' | 'transform' | 'style'>> & {
    transform?: Partial<MediaClip['transform']>
    adjust?: Partial<MediaClip['adjust']>
    style?: Partial<TextStyle>
    /** Motion graphic params (merged into the existing ones). */
    params?: MotionClip['params']
  }

/** Shallow-merge editable properties (nested objects are merged too). */
export function updateClip(p: Project, id: string, patch: ClipPatch) {
  const found = findClip(p, id)
  if (!found) return
  const c = found.clip as Clip & Record<string, unknown>
  const {
    transform,
    adjust,
    style,
    params,
    start: _s,
    duration: _d,
    id: _i,
    ...rest
  } = patch as ClipPatch & {
    start?: number
    duration?: number
    id?: string
  }
  Object.assign(c, rest)
  if (transform) Object.assign(c.transform, transform)
  if (adjust && c.type === 'media') Object.assign(c.adjust, adjust)
  if (style && c.type === 'text') Object.assign(c.style, style)
  if (params && c.type === 'motion') c.params = { ...c.params, ...params }
  if (c.type === 'text' && typeof patch.text === 'string') c.name = patch.text.slice(0, 40)
}

/** Change playback speed, keeping the same source range (duration changes). */
export function setSpeed(p: Project, id: string, speed: number) {
  const found = findClip(p, id)
  if (found?.clip.type !== 'media') return
  const c = found.clip
  const s = Math.min(10, Math.max(0.1, speed))
  const sourceLen = c.duration * c.speed
  c.speed = s
  c.duration = Math.max(frameUs(p.canvas.fps), Math.round(sourceLen / s))
  // Resolve overlap with the next clip by pushing following clips.
  const end = clipEnd(c)
  const following = found.track.clips
    .filter((x) => x.id !== c.id && x.start >= c.start)
    .sort((a, b) => a.start - b.start)
  let cursor = end
  for (const f of following) {
    if (f.start < cursor) f.start = cursor
    cursor = clipEnd(f)
  }
}

/**
 * Change the canvas shape and reflow everything on it: positions keep their place relative to the
 * frame (a title 30% above centre stays 30% above centre), text keeps its size relative to the short
 * edge, and titles and stickers are nudged back inside the safe area and off the captions.
 */
export function setAspect(p: Project, aspect: AspectKey) {
  const a = ASPECTS[aspect]
  const { width: w0, height: h0 } = p.canvas
  if (w0 === a.width && h0 === a.height) return
  const sx = a.width / w0
  const sy = a.height / h0
  const k = Math.min(a.width, a.height) / Math.min(w0, h0)
  p.canvas.width = a.width
  p.canvas.height = a.height
  for (const t of p.tracks)
    for (const c of t.clips) {
      c.transform.x = Math.round(c.transform.x * sx)
      c.transform.y = Math.round(c.transform.y * sy)
      for (const kf of c.keyframes.x ?? []) kf.v = Math.round(kf.v * sx)
      for (const kf of c.keyframes.y ?? []) kf.v = Math.round(kf.v * sy)
      if (c.type === 'text') c.style.fontSize = Math.max(8, Math.round(c.style.fontSize * k))
      if (
        (c.type === 'text' || c.type === 'sticker' || c.type === 'motion') &&
        !c.keyframes.x?.length &&
        !c.keyframes.y?.length
      )
        fitOverlay(p, c)
    }
}

export function renameProject(p: Project, name: string) {
  p.name = name.trim() || p.name
}

export function setTrackFlag(p: Project, trackId: string, flag: 'muted' | 'hidden' | 'locked', value: boolean) {
  const t = findTrack(p, trackId)
  if (t) t[flag] = value
}

/** Remove empty non-default tracks (keeps at least one of each base kind). */
export function pruneTracks(p: Project) {
  const keep = new Set<string>()
  for (const kind of ['video', 'text', 'audio'] as TrackKind[]) {
    const first = p.tracks.find((t) => t.kind === kind)
    if (first) keep.add(first.id)
  }
  p.tracks = p.tracks.filter((t) => t.clips.length > 0 || keep.has(t.id))
}
