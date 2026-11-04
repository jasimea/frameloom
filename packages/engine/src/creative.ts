import type {
  Background,
  BlendMode,
  ClipAnimation,
  ClipEffect,
  ClipFilter,
  EffectKind,
  Keyframe,
  KeyframeProp,
  Mask,
  MediaClip,
  Project,
  StickerClip,
  Track,
  Transition,
  TransitionKind,
  VolumePoint,
} from '@frameloom/schema'
import { defaultTransform, US } from '@frameloom/schema'
import { duckEnvelope } from './audio-analysis'
import { clipExtras, newId, trackWithRoom } from './commands'
import { DEFAULT_TRANSITION_US, keyValue, upsertKey } from './looks'
import { clipEnd, findClip, frameUs, sortClips } from './timeline'

/** Phase 4 editing commands: looks, motion, compositing and audio. Run them through History.apply(). */

export const DEFAULT_STICKER_DURATION = 3 * US

function media(p: Project, id: string): MediaClip | null {
  const f = findClip(p, id)
  return f?.clip.type === 'media' ? f.clip : null
}

function visualMedia(p: Project, id: string) {
  const c = media(p, id)
  return c && p.assets[c.assetId]?.kind !== 'audio' ? c : null
}

// ── Stickers ─────────────────────────────────────────────────────
export function addSticker(
  p: Project,
  sticker: string,
  at: number,
  opts: { duration?: number; color?: string; x?: number; y?: number; scale?: number } = {},
): string {
  const duration = opts.duration ?? DEFAULT_STICKER_DURATION
  const start = Math.max(0, Math.round(at))
  const track = trackWithRoom(p, ['overlay'], start, duration, 'overlay')
  if (track.clips.length === 0 && /^Overlay/.test(track.name)) {
    const n = p.tracks.filter((t) => /^Stickers/.test(t.name)).length
    track.name = n ? `Stickers ${n + 1}` : 'Stickers'
  }
  const clip: StickerClip = {
    id: newId('stk'),
    type: 'sticker',
    name: sticker,
    sticker,
    color: opts.color ?? '#facc15',
    start,
    duration,
    fadeIn: 0,
    fadeOut: 0,
    transform: {
      ...defaultTransform(),
      x: opts.x ?? 0,
      y: opts.y ?? -Math.round(p.canvas.height * 0.12),
      scale: opts.scale ?? 1,
    },
    ...clipExtras(),
    animation: { in: { kind: 'pop', duration: 350_000 }, out: null, loop: null },
  }
  track.clips.push(clip)
  sortClips(track)
  return clip.id
}

// ── Filters & effects ────────────────────────────────────────────
export function setFilter(p: Project, ids: string[], filter: ClipFilter | null) {
  let n = 0
  for (const id of ids) {
    const c = visualMedia(p, id)
    if (!c) continue
    c.filter = filter ? { ...filter } : null
    n++
  }
  return n
}

export const MAX_EFFECTS = 4

export function addEffect(p: Project, clipId: string, kind: EffectKind, intensity = 0.6): string | null {
  const c = visualMedia(p, clipId)
  if (!c) return null
  const existing = c.effects.find((e) => e.kind === kind)
  if (existing) {
    existing.intensity = intensity
    return existing.id
  }
  if (c.effects.length >= MAX_EFFECTS) c.effects.shift()
  const fx: ClipEffect = { id: newId('fx'), kind, intensity }
  c.effects.push(fx)
  return fx.id
}

export function updateEffect(p: Project, clipId: string, effectId: string, intensity: number) {
  const fx = media(p, clipId)?.effects.find((e) => e.id === effectId)
  if (fx) fx.intensity = Math.max(0, Math.min(1, intensity))
}

export function removeEffect(p: Project, clipId: string, effectId: string) {
  const c = media(p, clipId)
  if (c) c.effects = c.effects.filter((e) => e.id !== effectId)
}

// ── Transitions ──────────────────────────────────────────────────
/** The clip that ends exactly where `clip` starts on the same track (within a frame). */
export function previousAdjacent(p: Project, track: Track, clip: { id: string; start: number }) {
  const tol = frameUs(p.canvas.fps)
  return (
    track.clips.find(
      (c) => c.id !== clip.id && c.type === 'media' && Math.abs(clipEnd(c) - clip.start) <= tol && c.start < clip.start,
    ) ?? null
  )
}

export function nextAdjacent(p: Project, track: Track, clip: { id: string; start: number; duration: number }) {
  const tol = frameUs(p.canvas.fps)
  const end = clip.start + clip.duration
  return (
    track.clips.find(
      (c) => c.id !== clip.id && c.type === 'media' && Math.abs(c.start - end) <= tol && c.start > clip.start,
    ) ?? null
  )
}

/** Clips that start at a cut (have an adjacent media clip before them) on video/overlay tracks. */
export function cutsIn(p: Project, trackFilter: (t: Track) => boolean = (t) => t.kind === 'video') {
  const out: { track: Track; clip: MediaClip; prev: MediaClip }[] = []
  for (const track of p.tracks) {
    if (!trackFilter(track)) continue
    for (const clip of track.clips) {
      if (clip.type !== 'media') continue
      const prev = previousAdjacent(p, track, clip)
      if (prev?.type === 'media') out.push({ track, clip, prev })
    }
  }
  return out
}

/** Longest transition that fits a cut (each side gives at most half its length). */
export function maxTransition(prev: { duration: number }, next: { duration: number }) {
  return Math.max(0, Math.min(prev.duration, next.duration))
}

/** Set (or clear) the transition into `clipId`. Returns false when it doesn't start at a cut. */
export function setTransition(p: Project, clipId: string, t: Transition | null) {
  const f = findClip(p, clipId)
  if (f?.clip.type !== 'media') return false
  const prev = previousAdjacent(p, f.track, f.clip)
  if (!prev) return false
  f.clip.transition = t ? { kind: t.kind, duration: Math.min(t.duration, maxTransition(prev, f.clip)) } : null
  return true
}

/** Apply one transition kind to every cut on the main video track(s). */
export function setTransitionAll(p: Project, kind: TransitionKind | null, duration = DEFAULT_TRANSITION_US) {
  let n = 0
  for (const { clip, prev } of cutsIn(p)) {
    clip.transition = kind ? { kind, duration: Math.min(duration, maxTransition(prev, clip)) } : null
    n++
  }
  return n
}

// ── Animation, keyframes, compositing ────────────────────────────
export function setAnimation(p: Project, id: string, patch: Partial<ClipAnimation>) {
  const f = findClip(p, id)
  if (!f || f.clip.type === 'caption') return
  const max = f.clip.duration
  const clampDur = <T extends { duration: number } | null | undefined>(a: T): T =>
    a ? ({ ...a, duration: Math.max(50_000, Math.min(a.duration, max)) } as T) : a
  f.clip.animation = {
    ...f.clip.animation,
    ...('in' in patch ? { in: clampDur(patch.in) ?? null } : {}),
    ...('out' in patch ? { out: clampDur(patch.out) ?? null } : {}),
    ...('loop' in patch ? { loop: patch.loop ?? null } : {}),
  }
}

/** Add or update a keyframe at clip-relative time `rel`. */
export function setKeyframe(p: Project, id: string, prop: KeyframeProp, rel: number, v: number) {
  const f = findClip(p, id)
  if (!f || f.clip.type === 'caption') return
  const c = f.clip
  const r = Math.max(0, Math.min(c.duration, Math.round(rel)))
  const list = c.keyframes[prop] ? [...c.keyframes[prop]!] : []
  // First keyframe: anchor the current static value at the clip start so motion has a starting point.
  if (!list.length && r > frameUs(p.canvas.fps) && v !== c.transform[prop])
    list.push({ t: 0, v: c.transform[prop], ease: 'ease' })
  c.keyframes = { ...c.keyframes, [prop]: upsertKey(list, r, v, frameUs(p.canvas.fps) / 2) }
}

export function removeKeyframe(p: Project, id: string, prop: KeyframeProp, rel: number) {
  const f = findClip(p, id)
  if (!f || f.clip.type === 'caption') return
  const list = f.clip.keyframes[prop]
  if (!list) return
  const tol = frameUs(p.canvas.fps) / 2
  const left = list.filter((k) => Math.abs(k.t - rel) > tol)
  const next = { ...f.clip.keyframes }
  if (left.length) next[prop] = left
  else {
    // Keep the value the user saw last.
    f.clip.transform[prop] = list[0]!.v
    delete next[prop]
  }
  f.clip.keyframes = next
}

/** Drop every keyframe of a property (or all), baking the value at `rel` into the static transform. */
export function clearKeyframes(p: Project, id: string, rel: number, prop?: KeyframeProp) {
  const f = findClip(p, id)
  if (!f || f.clip.type === 'caption') return
  const props = prop ? [prop] : (Object.keys(f.clip.keyframes) as KeyframeProp[])
  const next = { ...f.clip.keyframes }
  for (const k of props) {
    const list = next[k]
    if (!list) continue
    f.clip.transform[k] = keyValue(list, rel, f.clip.transform[k])
    delete next[k]
  }
  f.clip.keyframes = next
}

export function setKeyframeEase(p: Project, id: string, prop: KeyframeProp, rel: number, ease: Keyframe['ease']) {
  const f = findClip(p, id)
  if (!f || f.clip.type === 'caption') return
  const k = f.clip.keyframes[prop]?.find((x) => Math.abs(x.t - rel) <= frameUs(p.canvas.fps) / 2)
  if (k) k.ease = ease
}

export function setBlend(p: Project, id: string, blend: BlendMode) {
  const f = findClip(p, id)
  if (f && f.clip.type !== 'caption') f.clip.blend = blend
}

export function setMask(p: Project, id: string, mask: Mask | null) {
  const c = visualMedia(p, id)
  if (c) c.mask = mask ? { ...mask } : null
}

export function setBackground(p: Project, id: string, bg: Background | null) {
  const c = visualMedia(p, id)
  if (c) c.background = bg ? { ...bg } : null
}

export function setFill(p: Project, id: string, fill: boolean) {
  const c = visualMedia(p, id)
  if (c) c.fill = fill
}

// ── Smart reframe ────────────────────────────────────────────────
export interface FocusSample {
  /** Clip-relative µs. */
  t: number
  /** Subject centre in the source frame, 0–1. */
  cx: number
  cy: number
}

/** Size of a source box scaled to cover the canvas. */
export function coverSize(srcW: number, srcH: number, dstW: number, dstH: number) {
  if (!srcW || !srcH) return { w: dstW, h: dstH }
  const s = Math.max(dstW / srcW, dstH / srcH)
  return { w: srcW * s, h: srcH * s }
}

/**
 * Turn subject positions into smooth pan keyframes for a cover-fit clip: offsets keep the subject
 * centred without ever showing an empty edge, with a dead zone so the camera doesn't twitch.
 */
export function reframeKeyframes(
  samples: FocusSample[],
  src: { width: number; height: number },
  canvas: { width: number; height: number },
  opts: { smoothing?: number; deadZone?: number } = {},
): { x: Keyframe[]; y: Keyframe[] } {
  const { w, h } = coverSize(src.width, src.height, canvas.width, canvas.height)
  const maxX = Math.max(0, (w - canvas.width) / 2)
  const maxY = Math.max(0, (h - canvas.height) / 2)
  const a = opts.smoothing ?? 0.45
  const dead = (opts.deadZone ?? 0.03) * canvas.width
  const xs: Keyframe[] = []
  const ys: Keyframe[] = []
  let sx: number | null = null
  let sy: number | null = null
  const sorted = [...samples].sort((p, q) => p.t - q.t)
  sorted.forEach((s, i) => {
    const tx = Math.max(-maxX, Math.min(maxX, (0.5 - s.cx) * w))
    const ty = Math.max(-maxY, Math.min(maxY, (0.5 - s.cy) * h))
    sx = sx === null ? tx : sx + a * (tx - sx)
    sy = sy === null ? ty : sy + a * (ty - sy)
    const last = i === sorted.length - 1
    const px = xs[xs.length - 1]
    if (!px || Math.abs(px.v - sx) > dead || last) xs.push({ t: Math.round(s.t), v: Math.round(sx), ease: 'ease' })
    const py = ys[ys.length - 1]
    if (maxY > 0 && (!py || Math.abs(py.v - sy) > dead || last))
      ys.push({ t: Math.round(s.t), v: Math.round(sy), ease: 'ease' })
  })
  return { x: maxX > 0 ? xs : [], y: ys }
}

/** Cover-fit a clip and follow the subject with pan keyframes. */
export function applyReframe(p: Project, id: string, keys: { x: Keyframe[]; y: Keyframe[] }) {
  const c = visualMedia(p, id)
  if (!c) return false
  c.fill = true
  c.transform.x = 0
  c.transform.y = 0
  c.transform.scale = 1
  const next = { ...c.keyframes }
  delete next.x
  delete next.y
  delete next.scale
  if (keys.x.length) next.x = keys.x
  if (keys.y.length) next.y = keys.y
  c.keyframes = next
  return true
}

// ── Audio: ducking & beats ───────────────────────────────────────
export function setVolumeEnvelope(p: Project, id: string, points: VolumePoint[]) {
  const c = media(p, id)
  if (c) c.volumeEnvelope = points
}

/**
 * Duck music under the given voice ranges (timeline µs). Music = clips on audio tracks that are not
 * themselves speech (no transcript). Returns clips changed.
 */
export function duckMusic(p: Project, voice: { start: number; end: number }[], level = 0.25) {
  let n = 0
  for (const t of p.tracks) {
    if (t.kind !== 'audio') continue
    for (const c of t.clips) {
      if (c.type !== 'media' || p.transcripts[c.assetId]) continue
      c.volumeEnvelope = duckEnvelope(c.start, c.duration, voice, level)
      if (c.volumeEnvelope.length) n++
    }
  }
  return n
}

export function clearDucking(p: Project) {
  for (const t of p.tracks) for (const c of t.clips) if (t.kind === 'audio' && c.type === 'media') c.volumeEnvelope = []
}

export function setBeats(p: Project, assetId: string, beatsUs: number[]) {
  p.beats = { ...p.beats, [assetId]: beatsUs.map((b) => Math.round(b)) }
}

/** Beat times on the timeline (µs) from clips on audio tracks that have detected beats. */
export function timelineBeats(p: Project, assetIds?: string[]) {
  const out: number[] = []
  for (const t of p.tracks) {
    if (t.kind !== 'audio') continue
    for (const c of t.clips) {
      if (c.type !== 'media' || (assetIds && !assetIds.includes(c.assetId))) continue
      const beats = p.beats[c.assetId]
      if (!beats) continue
      const srcEnd = c.inPoint + c.duration * c.speed
      for (const b of beats) {
        if (b < c.inPoint || b >= srcEnd) continue
        out.push(Math.round(c.start + (b - c.inPoint) / c.speed))
      }
    }
  }
  return out.sort((a, b) => a - b)
}

/**
 * Beat sync: walk the main video track and end each clip on the last beat inside it
 * (ripple-closing the gap), so every cut lands on a beat. `every` keeps only every Nth beat.
 */
export function snapCutsToBeats(p: Project, beats: number[], opts: { every?: number; minLen?: number } = {}) {
  const every = Math.max(1, opts.every ?? 1)
  const grid = beats.filter((_, i) => i % every === 0)
  const minLen = opts.minLen ?? 300_000
  const track = p.tracks.find((t) => t.kind === 'video')
  if (!track || !grid.length) return 0
  sortClips(track)
  let changed = 0
  for (let i = 0; i < track.clips.length; i++) {
    const c = track.clips[i]!
    const end = clipEnd(c)
    let target = -1
    for (const b of grid) if (b >= c.start + minLen && b <= end) target = b
    if (target < 0 || end - target < frameUs(p.canvas.fps)) continue
    const delta = end - target
    c.duration -= delta
    if (c.type === 'media' && c.fadeOut > c.duration) c.fadeOut = 0
    for (const later of track.clips.slice(i + 1)) later.start -= delta
    changed++
  }
  return changed
}
