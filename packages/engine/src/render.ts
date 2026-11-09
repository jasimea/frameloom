import type {
  CaptionClip,
  Clip,
  MediaClip,
  MotionClip,
  Project,
  StickerClip,
  TextClip,
  Track,
  Transform,
  Transition,
} from '@frameloom/schema'
import {
  coverSize,
  isOverlayClip,
  nextAdjacent,
  nextOverlay,
  type OverlayClip,
  previousAdjacent,
  previousOverlay,
  timelineBeats,
} from './creative'
import { captionBaseY, captionFontSize } from './layout'
import {
  type AnimState,
  animAt,
  clamp01,
  filterCss,
  filterPreset,
  jitter,
  keyedTransform,
  needsPost,
  pulseAt,
  shapeSticker,
  smoothstep,
} from './looks'
import { drawMotionClip, motionAssetIds, motionSize } from './motion'
import { isShaderTransition, renderShaderTransition } from './shader-transitions'
import { clipEnd, fadeFactor, frameUs, sourceTimeAt } from './timeline'

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface FrameImage {
  image: CanvasImageSource
  width: number
  height: number
}

/**
 * Supplies decoded pixels for a media clip at a source time (µs). Must be synchronous; prefetch elsewhere.
 * `hold` asks for a still frame (used by transitions so two clips of one file don't fight over a decoder).
 */
export type FrameLookup = (clip: MediaClip, sourceUs: number, hold: boolean) => FrameImage | null

export interface FrameRequest {
  clip: MediaClip
  sourceUs: number
  hold: boolean
}

export interface RenderOptions {
  /** Output pixel size; the project canvas is scaled to fit. */
  width: number
  height: number
  /** Draw text/media only — no background (for overlays). */
  transparent?: boolean
  /** Skip caption tracks (export without burnt-in captions). */
  skipCaptions?: boolean
}

/** Fit (contain) a source box into the canvas. */
export function containSize(srcW: number, srcH: number, dstW: number, dstH: number) {
  if (!srcW || !srcH) return { w: dstW, h: dstH }
  const s = Math.min(dstW / srcW, dstH / srcH)
  return { w: srcW * s, h: srcH * s }
}

export function mediaSize(clip: MediaClip, srcW: number, srcH: number, dstW: number, dstH: number) {
  return clip.fill ? coverSize(srcW, srcH, dstW, dstH) : containSize(srcW, srcH, dstW, dstH)
}

export function adjustFilter(c: MediaClip) {
  const { brightness, contrast, saturation } = c.adjust
  if (!brightness && !contrast && !saturation) return 'none'
  return `brightness(${1 + brightness / 100}) contrast(${1 + contrast / 100}) saturate(${1 + saturation / 100})`
}

// ── Render plan ──────────────────────────────────────────────────
export type PlanItem =
  | { kind: 'clip'; clip: Clip; req: FrameRequest | null }
  | {
      kind: 'transition'
      a: FrameRequest
      b: FrameRequest
      transition: Transition
      /** 0 → all A, 1 → all B. */
      progress: number
    }
  | {
      /** Between two titles, stickers or graphics that touch on one track. */
      kind: 'overlay-transition'
      a: OverlayClip
      b: OverlayClip
      transition: Transition
      progress: number
    }

function transitionSpan(prev: { duration: number }, next: { duration: number }, tr: Transition) {
  return Math.max(1, Math.min(tr.duration, prev.duration, next.duration))
}

/**
 * Frame request for a clip outside (or inside) its own range. Transitions read real frames past a
 * clip's ends (its "handles") when the file has them, else a held still. Every clip has its own
 * decoder, so this works even when both sides of a cut come from the same recording.
 */
function requestFor(p: Project, clip: MediaClip, t: number): FrameRequest {
  const end = clipEnd(clip)
  if (t >= clip.start && t < end) return { clip, sourceUs: sourceTimeAt(clip, t), hold: false }
  const asset = p.assets[clip.assetId]
  if (!asset || asset.kind === 'image') return { clip, sourceUs: 0, hold: false }
  const f = frameUs(p.canvas.fps)
  if (t >= end) {
    const src = Math.round(clip.inPoint + (t - clip.start) * clip.speed)
    if (src < asset.duration - f) return { clip, sourceUs: src, hold: false }
    return { clip, sourceUs: Math.max(0, sourceTimeAt(clip, end - f)), hold: true }
  }
  const src = Math.round(clip.inPoint - (clip.start - t) * clip.speed)
  if (src >= 0) return { clip, sourceUs: src, hold: false }
  return { clip, sourceUs: clip.inPoint, hold: true }
}

/** What to draw at time t, bottom → top. Shared by preview, export and thumbnails. */
export function renderPlan(p: Project, t: number, opts: { skipCaptions?: boolean } = {}): PlanItem[] {
  const out: PlanItem[] = []
  for (const track of p.tracks) {
    if (track.kind === 'audio' || track.hidden) continue
    if (opts.skipCaptions && track.kind === 'caption') continue
    for (const clip of track.clips) {
      if (t < clip.start || t >= clipEnd(clip)) continue
      if (clip.type !== 'media') {
        const tr = isOverlayClip(clip) ? overlayTransitionAt(p, track, clip, t) : null
        out.push(tr ?? { kind: 'clip', clip, req: null })
        continue
      }
      // Transition into this clip (we're in its first half)?
      const prev = clip.transition ? previousAdjacent(p, track, clip) : null
      if (prev?.type === 'media' && clip.transition) {
        const d = transitionSpan(prev, clip, clip.transition)
        if (t < clip.start + d / 2) {
          out.push({
            kind: 'transition',
            a: requestFor(p, prev, t),
            b: requestFor(p, clip, t),
            transition: clip.transition,
            progress: clamp01((t - (clip.start - d / 2)) / d),
          })
          continue
        }
      }
      // Transition out of this clip (we're in the last half before the next clip's transition)?
      const next = nextAdjacent(p, track, clip)
      if (next?.type === 'media' && next.transition) {
        const d = transitionSpan(clip, next, next.transition)
        if (t >= next.start - d / 2) {
          out.push({
            kind: 'transition',
            a: requestFor(p, clip, t),
            b: requestFor(p, next, t),
            transition: next.transition,
            progress: clamp01((t - (next.start - d / 2)) / d),
          })
          continue
        }
      }
      out.push({ kind: 'clip', clip, req: requestFor(p, clip, t) })
    }
  }
  return out
}

/** The transition a title, sticker or graphic is part of at t (into it, or out of it), if any. */
function overlayTransitionAt(p: Project, track: Track, clip: OverlayClip, t: number): PlanItem | null {
  if (clip.transition) {
    const prev = previousOverlay(p, track, clip)
    if (prev) {
      const d = transitionSpan(prev, clip, clip.transition)
      if (t < clip.start + d / 2)
        return {
          kind: 'overlay-transition',
          a: prev,
          b: clip,
          transition: clip.transition,
          progress: clamp01((t - (clip.start - d / 2)) / d),
        }
    }
  }
  const next = nextOverlay(p, track, clip)
  if (next?.transition) {
    const d = transitionSpan(clip, next, next.transition)
    if (t >= next.start - d / 2)
      return {
        kind: 'overlay-transition',
        a: clip,
        b: next,
        transition: next.transition,
        progress: clamp01((t - (next.start - d / 2)) / d),
      }
  }
  return null
}

/** Every decoded frame the plan at t needs (for exact rendering: await these, then render). */
export function frameRequests(p: Project, t: number, opts: { skipCaptions?: boolean } = {}): FrameRequest[] {
  const out: FrameRequest[] = []
  for (const item of renderPlan(p, t, opts)) {
    if (item.kind === 'transition') out.push(item.a, item.b)
    else if (item.kind === 'overlay-transition') {
      for (const c of [item.a, item.b])
        if (c.type === 'motion')
          for (const id of motionAssetIds(c)) out.push({ clip: imageClip(id), sourceUs: 0, hold: false })
    } else if (item.req) out.push(item.req)
    else if (item.clip.type === 'motion')
      // Logos a motion graphic draws: requested like still images, so every renderer loads them.
      for (const id of motionAssetIds(item.clip)) out.push({ clip: imageClip(id), sourceUs: 0, hold: false })
  }
  return out
}

/**
 * Frames that will be needed soon but aren't drawn yet: for each media clip (or transition) that
 * comes into view within `aheadUs`, the request at the moment it appears. The player decodes these
 * early so cuts and transitions don't stall.
 */
export function upcomingRequests(p: Project, t: number, aheadUs: number): FrameRequest[] {
  const now = new Set(frameRequests(p, t).map(requestKey))
  const out: FrameRequest[] = []
  for (const track of p.tracks) {
    if (track.kind === 'audio' || track.hidden) continue
    for (const clip of track.clips) {
      if (clip.type !== 'media') continue
      // When the clip first shows: half a transition before its start, if it has one.
      const prev = clip.transition ? previousAdjacent(p, track, clip) : null
      const lead = prev?.type === 'media' && clip.transition ? transitionSpan(prev, clip, clip.transition) / 2 : 0
      const appears = clip.start - lead
      if (appears <= t || appears > t + aheadUs) continue
      for (const r of frameRequests(p, appears))
        if (r.clip.id === clip.id || r.hold) if (!now.has(requestKey(r))) out.push(r)
    }
  }
  return out
}

/** A stand-in media clip for an image asset drawn inside another clip (motion graphic logos). */
const imageClips = new Map<string, MediaClip>()
export function imageClip(assetId: string): MediaClip {
  let c = imageClips.get(assetId)
  if (!c) {
    c = { id: `img:${assetId}`, type: 'media', assetId, inPoint: 0, background: null } as unknown as MediaClip
    imageClips.set(assetId, c)
  }
  return c
}

export const requestKey = (r: FrameRequest) => `${r.clip.id}:${r.hold ? 'h' : 'l'}`

// ── Scratch layers ───────────────────────────────────────────────
const layers = new Map<string, OffscreenCanvas>()
const canLayer = () => typeof OffscreenCanvas !== 'undefined'

function layer(name: string, w: number, h: number) {
  let c = layers.get(name)
  if (!c) {
    c = new OffscreenCanvas(w, h)
    layers.set(name, c)
  } else if (c.width !== w || c.height !== h) {
    c.width = w
    c.height = h
  }
  const ctx = c.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.clearRect(0, 0, w, h)
  return { canvas: c, ctx }
}

let grainTile: OffscreenCanvas | null = null
function grain() {
  if (grainTile) return grainTile
  grainTile = new OffscreenCanvas(128, 128)
  const g = grainTile.getContext('2d')!
  const img = g.createImageData(128, 128)
  let seed = 1337
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647
    const v = seed % 256
    img.data[i] = v
    img.data[i + 1] = v
    img.data[i + 2] = v
    img.data[i + 3] = 255
  }
  g.putImageData(img, 0, 0)
  return grainTile
}

// ── Frame ────────────────────────────────────────────────────────
interface Env {
  p: Project
  t: number
  frames: FrameLookup
  /** Output size. */
  W: number
  H: number
  kx: number
  ky: number
  beatsSec: number[]
  /** A transition brings this clip in / takes this clip out: skip its own entrance / exit. */
  noEnter?: string
  noExit?: string
}

/** Render the composited frame at timeline time t (µs). */
export function renderFrame(ctx: Ctx2D, project: Project, t: number, frames: FrameLookup, opts: RenderOptions) {
  const { width, height } = opts
  const env: Env = {
    p: project,
    t,
    frames,
    W: width,
    H: height,
    kx: width / project.canvas.width,
    ky: height / project.canvas.height,
    beatsSec: [],
  }
  const plan = renderPlan(project, t, opts)
  if (
    plan.some(
      (i) => i.kind === 'clip' && i.clip.type === 'media' && i.clip.effects.some((e) => e.kind === 'zoom-pulse'),
    )
  )
    env.beatsSec = timelineBeats(project).map((b) => b / 1e6)

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (opts.transparent) ctx.clearRect(0, 0, width, height)
  else {
    ctx.fillStyle = project.canvas.background
    ctx.fillRect(0, 0, width, height)
  }
  // Work in project coordinates from here on.
  ctx.setTransform(env.kx, 0, 0, env.ky, 0, 0)

  for (const item of plan) {
    if (item.kind === 'transition') {
      drawTransition(ctx, env, item)
      continue
    }
    if (item.kind === 'overlay-transition') {
      drawOverlayTransition(ctx, env, item)
      continue
    }
    const { clip } = item
    if (clip.type === 'media') drawMediaClip(ctx, env, clip, item.req!)
    else if (clip.type === 'text') drawText(ctx, env, clip)
    else if (clip.type === 'sticker') drawSticker(ctx, env, clip)
    else if (clip.type === 'motion') drawMotion(ctx, env, clip)
    else drawCaption(ctx, project, clip, t, clip.transform.opacity * fadeFactor(clip, t))
  }
  ctx.restore()
}

/** Transform + animation of a clip at time t (clamped into the clip so held frames keep their pose). */
export function poseAt(env: Pick<Env, 'p' | 't'>, clip: Exclude<Clip, CaptionClip>) {
  const tc = Math.max(clip.start, Math.min(clipEnd(clip) - 1, env.t))
  const tf = keyedTransform(clip.transform, clip.keyframes, tc - clip.start)
  const an = animAt(clip.animation, clip.start, clip.duration, tc, env.p.canvas)
  return { tf, an }
}

interface Geom {
  cx: number
  cy: number
  rot: number
  scale: number
  w: number
  h: number
}

function geometry(
  env: Env,
  tf: Transform,
  an: AnimState,
  w: number,
  h: number,
  extra = { dx: 0, dy: 0, rot: 0, scale: 1 },
): Geom {
  return {
    cx: env.p.canvas.width / 2 + tf.x + an.dx + extra.dx,
    cy: env.p.canvas.height / 2 + tf.y + an.dy + extra.dy,
    rot: tf.rotation + an.rotation + extra.rot,
    scale: tf.scale * an.scale * extra.scale,
    w,
    h,
  }
}

/** Apply a clip's placement on top of the project-space base transform. */
function place(ctx: Ctx2D, env: Env, g: Geom) {
  ctx.setTransform(env.kx, 0, 0, env.ky, 0, 0)
  ctx.translate(g.cx, g.cy)
  if (g.rot) ctx.rotate((g.rot * Math.PI) / 180)
  if (g.scale !== 1) ctx.scale(g.scale, g.scale)
}

// ── Media ────────────────────────────────────────────────────────
function drawMediaClip(ctx: Ctx2D, env: Env, clip: MediaClip, req: FrameRequest) {
  // Opacity (possibly keyframed) is applied in renderMedia; here only fades.
  const alpha = fadeFactor(clip, env.t)
  if (alpha <= 0) return
  const asset = env.p.assets[clip.assetId]
  if (!asset || asset.kind === 'audio') return
  const hasTint = !!(clip.filter && filterPreset(clip.filter.id)?.tint)
  const useLayer = canLayer() && (needsPost(clip.effects) || !!clip.mask || (clip.blend !== 'normal' && hasTint))
  if (!useLayer) {
    ctx.save()
    if (clip.blend !== 'normal') ctx.globalCompositeOperation = clip.blend
    renderMedia(ctx, env, clip, req, alpha)
    ctx.restore()
    return
  }
  const L = renderMediaLayer(env, clip, req, 'clip', alpha)
  if (!L) return
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = clip.blend === 'normal' ? 'source-over' : clip.blend
  ctx.drawImage(L.canvas, 0, 0)
  ctx.restore()
}

/** Draw a media clip (with filter, tint and transform-based effects) onto ctx. Returns its geometry. */
function renderMedia(ctx: Ctx2D, env: Env, clip: MediaClip, req: FrameRequest, alpha: number): Geom | null {
  const frame = env.frames(clip, req.sourceUs, req.hold)
  if (!frame) return null
  const { tf, an } = poseAt(env, clip)
  const { w, h } = mediaSize(clip, frame.width, frame.height, env.p.canvas.width, env.p.canvas.height)
  const sec = (env.t - clip.start) / 1e6
  const extra = { dx: 0, dy: 0, rot: 0, scale: 1 }
  const filters: string[] = []
  for (const fx of clip.effects) {
    const i = fx.intensity
    if (i <= 0) continue
    if (fx.kind === 'shake') {
      const f = Math.floor(sec * 24)
      extra.dx += jitter(f + 0.1) * env.p.canvas.width * 0.018 * i
      extra.dy += jitter(f + 0.7) * env.p.canvas.height * 0.012 * i
      extra.rot += jitter(f + 0.3) * 1.6 * i
      extra.scale *= 1 + 0.04 * i
    } else if (fx.kind === 'zoom-pulse') {
      extra.scale *= 1 + 0.1 * i * pulseAt(env.t / 1e6, 0.5, env.beatsSec.length ? env.beatsSec : undefined)
    } else if (fx.kind === 'blur') filters.push(`blur(${(24 * i * env.kx).toFixed(1)}px)`)
    else if (fx.kind === 'invert') filters.push(`invert(${i.toFixed(2)})`)
  }
  const g = geometry(env, tf, an, w, h, extra)
  const adj = adjustFilter(clip)
  if (adj !== 'none') filters.unshift(adj)
  const look = filterCss(clip.filter)
  if (look) filters.unshift(look)
  if (an.blur > 0) filters.push(`blur(${(an.blur * env.kx).toFixed(1)}px)`)

  ctx.save()
  place(ctx, env, g)
  ctx.globalAlpha = alpha * tf.opacity * an.alpha
  if (filters.length) ctx.filter = filters.join(' ')
  ctx.drawImage(frame.image, -w / 2, -h / 2, w, h)
  const tint = clip.filter ? filterPreset(clip.filter.id)?.tint : undefined
  if (tint && clip.filter!.intensity > 0) {
    ctx.filter = 'none'
    ctx.globalCompositeOperation = tint.mode
    ctx.globalAlpha = alpha * tf.opacity * an.alpha * tint.alpha * clip.filter!.intensity
    ctx.fillStyle = tint.color
    ctx.fillRect(-w / 2, -h / 2, w, h)
  }
  ctx.restore()
  return g
}

/** Render a media clip into an output-size layer with post effects and mask applied. */
function renderMediaLayer(env: Env, clip: MediaClip, req: FrameRequest, name: string, alpha: number) {
  const { canvas: L, ctx: lc } = layer(name, env.W, env.H)
  lc.setTransform(env.kx, 0, 0, env.ky, 0, 0)
  const g = renderMedia(lc, env, clip, req, alpha)
  if (!g) return null
  const sec = (env.t - clip.start) / 1e6
  for (const fx of clip.effects) if (fx.intensity > 0) postEffect(lc, L, env, g, fx.kind, fx.intensity, sec)
  if (clip.mask) applyMask(lc, env, g, clip.mask)
  return { canvas: L, g }
}

/** A clip's on-screen bounds in output pixels (axis-aligned, rotation included). */
function screenBox(env: Env, g: Geom) {
  const a = ((g.rot || 0) * Math.PI) / 180
  const hw = (g.w * g.scale) / 2
  const hh = (g.h * g.scale) / 2
  const ex = Math.abs(hw * Math.cos(a)) + Math.abs(hh * Math.sin(a))
  const ey = Math.abs(hw * Math.sin(a)) + Math.abs(hh * Math.cos(a))
  return { x: (g.cx - ex) * env.kx, y: (g.cy - ey) * env.ky, w: 2 * ex * env.kx, h: 2 * ey * env.ky }
}

/** Clip drawing to the clip's on-screen box, then work in output pixels. */
function inBox(c: OffscreenCanvasRenderingContext2D, env: Env, g: Geom, fn: () => void) {
  c.save()
  place(c, env, g)
  c.beginPath()
  c.rect(-g.w / 2, -g.h / 2, g.w, g.h)
  c.clip()
  c.setTransform(1, 0, 0, 1, 0, 0)
  fn()
  c.restore()
}

function postEffect(
  c: OffscreenCanvasRenderingContext2D,
  L: OffscreenCanvas,
  env: Env,
  g: Geom,
  kind: MediaClip['effects'][number]['kind'],
  i: number,
  sec: number,
) {
  const { W, H } = env
  switch (kind) {
    case 'vignette': {
      // Shaped to the clip's own picture (not the whole frame), so it shows on letterboxed clips.
      c.save()
      place(c, env, g)
      const grad = c.createRadialGradient(0, 0, Math.min(g.w, g.h) * 0.25, 0, 0, Math.hypot(g.w, g.h) * 0.55)
      grad.addColorStop(0, 'rgba(0,0,0,0)')
      grad.addColorStop(1, `rgba(0,0,0,${(0.9 * i).toFixed(3)})`)
      c.globalCompositeOperation = 'source-atop'
      c.fillStyle = grad
      c.fillRect(-g.w / 2, -g.h / 2, g.w, g.h)
      c.restore()
      break
    }
    case 'grain':
      inBox(c, env, g, () => {
        const pat = c.createPattern(grain(), 'repeat')!
        const f = Math.floor(sec * 24)
        c.globalCompositeOperation = 'overlay'
        c.globalAlpha = 0.45 * i
        c.translate(((f * 37) % 128) - 128, ((f * 71) % 128) - 128)
        c.fillStyle = pat
        c.fillRect(0, 0, W + 256, H + 256)
      })
      break
    case 'scanlines':
      rgbSplit(c, L, W, H, 4 * i * env.kx)
      inBox(c, env, g, () => {
        const step = Math.max(2, Math.round(3 * env.ky))
        c.globalCompositeOperation = 'source-atop'
        c.fillStyle = `rgba(0,0,0,${(0.35 * i).toFixed(3)})`
        for (let y = 0; y < H; y += step * 2) c.fillRect(0, y, W, step)
      })
      break
    case 'rgb-split': {
      const wob = 1 + 0.35 * jitter(Math.floor(sec * 12))
      rgbSplit(c, L, W, H, 14 * i * env.kx * wob)
      break
    }
    case 'pixelate': {
      const block = Math.max(2, Math.round(36 * i * env.kx))
      const sw = Math.max(1, Math.round(W / block))
      const sh = Math.max(1, Math.round(H / block))
      const { canvas: S, ctx: s } = layer('fx-small', sw, sh)
      s.imageSmoothingEnabled = true
      s.drawImage(L, 0, 0, sw, sh)
      c.save()
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, W, H)
      c.imageSmoothingEnabled = false
      c.drawImage(S, 0, 0, W, H)
      c.restore()
      break
    }
    case 'strobe': {
      const flash = i * Math.max(0, 1 - ((sec % 0.6) / 0.6) * 5)
      if (flash > 0.01)
        inBox(c, env, g, () => {
          c.globalCompositeOperation = 'source-atop'
          c.globalAlpha = Math.min(1, flash)
          c.fillStyle = '#ffffff'
          c.fillRect(0, 0, W, H)
        })
      break
    }
    case 'mirror': {
      // The left half of the clip's picture, reflected onto its right half.
      const { canvas: S, ctx: s } = layer('fx-copy', W, H)
      s.drawImage(L, 0, 0)
      c.save()
      place(c, env, g)
      const M = c.getTransform()
      c.beginPath()
      c.rect(0, -g.h / 2, g.w / 2, g.h)
      c.clip()
      c.setTransform(M.multiply(new DOMMatrix([-1, 0, 0, 1, 0, 0])).multiply(M.inverse()))
      c.globalAlpha = i
      c.drawImage(S, 0, 0)
      c.restore()
      break
    }
    case 'glow': {
      const { canvas: S, ctx: s } = layer('fx-copy', W, H)
      s.filter = `blur(${(18 * env.kx).toFixed(1)}px) brightness(1.25)`
      s.drawImage(L, 0, 0)
      c.save()
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.globalCompositeOperation = 'screen'
      c.globalAlpha = 0.85 * i
      c.drawImage(S, 0, 0)
      c.restore()
      break
    }
    case 'letterbox': {
      // Cinema bars across the clip's own picture.
      const bar = g.h * 0.12 * i
      c.save()
      place(c, env, g)
      c.globalCompositeOperation = 'source-atop'
      c.fillStyle = '#000000'
      c.fillRect(-g.w / 2, -g.h / 2, g.w, bar)
      c.fillRect(-g.w / 2, g.h / 2 - bar, g.w, bar)
      c.restore()
      break
    }
    default:
      break
  }
}

/** Split red from green+blue and offset them horizontally (additive recombine keeps colours intact at 0). */
function rgbSplit(c: OffscreenCanvasRenderingContext2D, L: OffscreenCanvas, W: number, H: number, off: number) {
  if (off < 0.5) return
  const channel = (name: string, color: string) => {
    const { canvas: S, ctx: s } = layer(name, W, H)
    s.drawImage(L, 0, 0)
    s.globalCompositeOperation = 'multiply'
    s.fillStyle = color
    s.fillRect(0, 0, W, H)
    s.globalCompositeOperation = 'destination-in'
    s.drawImage(L, 0, 0)
    return S
  }
  const r = channel('fx-r', '#ff0000')
  const gb = channel('fx-gb', '#00ffff')
  c.save()
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, W, H)
  c.drawImage(r, -off, 0)
  c.globalCompositeOperation = 'lighter'
  c.drawImage(gb, off, 0)
  c.restore()
}

function maskPath(shape: NonNullable<MediaClip['mask']>['shape'], w: number, h: number) {
  const path = new Path2D()
  switch (shape) {
    case 'circle':
      path.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
      break
    case 'rect':
      path.rect(-w / 2, -h / 2, w, h)
      break
    case 'rounded': {
      const r = Math.min(w, h) * 0.18
      path.roundRect(-w / 2, -h / 2, w, h, r)
      break
    }
    case 'split':
      path.rect(-w * 4, -h * 4, w * 4, h * 8)
      break
    case 'heart':
    case 'star': {
      const d =
        shape === 'heart'
          ? 'M50 88 C20 66 4 50 4 30 C4 16 15 6 28 6 C38 6 46 12 50 20 C54 12 62 6 72 6 C85 6 96 16 96 30 C96 50 80 66 50 88 Z'
          : 'M50 6 L62 38 L96 38 L68 58 L79 92 L50 71 L21 92 L32 58 L4 38 L38 38 Z'
      const m = new DOMMatrix().scale(w / 100, h / 100).translate(-50, -50)
      path.addPath(new Path2D(d), m)
      break
    }
  }
  return path
}

function applyMask(c: OffscreenCanvasRenderingContext2D, env: Env, g: Geom, mask: NonNullable<MediaClip['mask']>) {
  const { canvas: M, ctx: m } = layer('mask', env.W, env.H)
  place(m, env, g)
  m.translate((mask.x * g.w) / 2, (mask.y * g.h) / 2)
  const feather = mask.feather * Math.min(g.w, g.h) * 0.12 * g.scale * env.kx
  if (feather > 0.5) m.filter = `blur(${feather.toFixed(1)}px)`
  m.fillStyle = '#000'
  m.fill(maskPath(mask.shape, mask.width * g.w, mask.height * g.h))
  c.save()
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in'
  c.drawImage(M, 0, 0)
  c.restore()
}

// ── Transitions ──────────────────────────────────────────────────
function drawTransition(ctx: Ctx2D, env: Env, item: Extract<PlanItem, { kind: 'transition' }>) {
  if (!canLayer()) {
    // No offscreen canvases (e.g. very old browsers): hard cut at the midpoint.
    const r = item.progress < 0.5 ? item.a : item.b
    renderMedia(ctx, env, r.clip, r, 1)
    return
  }
  const LA = renderMediaLayer(env, item.a.clip, item.a, 'tr-a', 1)
  const LB = renderMediaLayer(env, item.b.clip, item.b, 'tr-b', 1)
  const A = LA?.canvas ?? null
  const B = LB?.canvas ?? null
  // Wipes, slides and reveals run across the pictures themselves, not the whole frame: a landscape
  // clip in a vertical project would otherwise spend most of the move inside the black bars.
  const boxes = [LA, LB].filter((l) => !!l).map((l) => screenBox(env, l.g))
  const x0 = Math.max(0, Math.min(...boxes.map((r) => r.x), env.W))
  const y0 = Math.max(0, Math.min(...boxes.map((r) => r.y), env.H))
  const x1 = Math.min(env.W, Math.max(...boxes.map((r) => r.x + r.w), 0))
  const y1 = Math.min(env.H, Math.max(...boxes.map((r) => r.y + r.h), 0))
  const R =
    boxes.length && x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: env.W, h: env.H }
  composeTransition(ctx, env, {
    A,
    B,
    nameA: 'tr-a',
    nameB: 'tr-b',
    R,
    transition: item.transition,
    progress: item.progress,
  })
}

/**
 * Blend two output-size layers for a transition inside region R. `layered`: both are see-through
 * overlays (titles, graphics), so the outgoing one fades or is cut away where the new one appears;
 * pictures are opaque and simply get covered.
 */
function composeTransition(
  ctx: Ctx2D,
  env: Env,
  o: {
    A: OffscreenCanvas | null
    B: OffscreenCanvas | null
    nameA: string
    nameB: string
    R: { x: number; y: number; w: number; h: number }
    transition: Transition
    progress: number
    layered?: boolean
  },
) {
  const { A, B, R } = o
  // GPU shader transitions (whip pan, light leak, glitch…): the whole frame comes from the shader.
  let kind = o.transition.kind
  if (isShaderTransition(kind)) {
    // Run on the area the two clips cover, so the effect is centred on them and stays inside it
    // (a card handing over doesn't flash the whole frame; a letterboxed clip keeps its bars).
    const x = Math.max(0, Math.floor(R.x))
    const y = Math.max(0, Math.floor(R.y))
    const w = Math.max(1, Math.min(env.W - x, Math.ceil(R.w)))
    const h = Math.max(1, Math.min(env.H - y, Math.ceil(R.h)))
    const crop = (img: OffscreenCanvas | null, name: string) => {
      if (!img) return null
      if (x === 0 && y === 0 && w === env.W && h === env.H) return img
      const { canvas, ctx: c } = layer(name, w, h)
      c.drawImage(img, -x, -y)
      return canvas
    }
    const out = renderShaderTransition(
      kind,
      crop(A, 'sh-a'),
      crop(B, 'sh-b'),
      w,
      h,
      o.progress,
      env.p.brand?.colors?.[0],
    )
    if (out) {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(out, x, y)
      ctx.restore()
      return
    }
    kind = 'dissolve' // no WebGL here: a plain dissolve instead
  }
  const layered = !!o.layered
  const cx = R.x + R.w / 2
  const cy = R.y + R.h / 2
  const p = o.progress
  const e = smoothstep(p)
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  // See-through overlays cross-fading are mixed on their own layer and added together, so where both
  // cards overlap the coverage stays whole (no grey, half-transparent middle).
  const mixing = layered && ['dissolve', 'blur', 'zoom-in', 'zoom-out', 'spin'].includes(kind) && canLayer()
  const mix = mixing ? layer('otr-mix', env.W, env.H).ctx : null
  const tgt: Ctx2D = mix ?? ctx
  let added = false
  const draw = (
    img: OffscreenCanvas | null,
    d: { alpha?: number; dx?: number; dy?: number; scale?: number; rot?: number; filter?: string } = {},
  ) => {
    if (!img) return
    tgt.save()
    tgt.globalAlpha = d.alpha ?? 1
    if (mix && added) tgt.globalCompositeOperation = 'lighter'
    if (d.filter) tgt.filter = d.filter
    tgt.translate(cx + (d.dx ?? 0), cy + (d.dy ?? 0))
    if (d.rot) tgt.rotate((d.rot * Math.PI) / 180)
    if (d.scale && d.scale !== 1) tgt.scale(d.scale, d.scale)
    tgt.drawImage(img, -cx, -cy)
    tgt.restore()
    added = true
  }
  /** Moving pictures stay inside the picture area. */
  const within = (fn: () => void) => {
    tgt.save()
    tgt.beginPath()
    tgt.rect(R.x, R.y, R.w, R.h)
    tgt.clip()
    fn()
    tgt.restore()
  }
  const reveal = (path: Path2D) => {
    if (layered) {
      // The outgoing overlay is cut away where the new one appears.
      const outside = new Path2D()
      outside.rect(0, 0, env.W, env.H)
      outside.addPath(path)
      ctx.save()
      ctx.clip(outside, 'evenodd')
      draw(A)
      ctx.restore()
    }
    ctx.save()
    ctx.clip(path)
    draw(B)
    ctx.restore()
  }
  const dip = (color: string) => {
    const first = p < 0.5
    const k = first ? smoothstep(p * 2) : smoothstep((1 - p) * 2)
    const img = first ? A : B
    const name = first ? o.nameA : o.nameB
    if (img) {
      const c = layers.get(name)!.getContext('2d')!
      c.save()
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.globalCompositeOperation = 'source-atop'
      c.globalAlpha = k
      c.fillStyle = color
      c.fillRect(0, 0, env.W, env.H)
      c.restore()
    }
    draw(img)
  }
  const rect = (x: number, y: number, w: number, h: number) => {
    const r = new Path2D()
    r.rect(x, y, w, h)
    return r
  }
  switch (kind) {
    case 'dissolve':
      draw(A, layered ? { alpha: 1 - e } : {})
      draw(B, { alpha: e })
      break
    case 'dip-black':
      dip('#000000')
      break
    case 'dip-white':
      dip('#ffffff')
      break
    case 'wipe-left':
      if (!layered) draw(A)
      reveal(rect(R.x + R.w * (1 - e), R.y, R.w * e + 1, R.h))
      break
    case 'wipe-right':
      if (!layered) draw(A)
      reveal(rect(R.x, R.y, R.w * e, R.h))
      break
    case 'wipe-up':
      if (!layered) draw(A)
      reveal(rect(R.x, R.y + R.h * (1 - e), R.w, R.h * e + 1))
      break
    case 'slide-left':
      within(() => {
        // Overlays slide all the way out (a dimmed card left behind would show as a grey ghost).
        draw(A, layered ? { dx: -R.w * e } : { dx: -R.w * e * 0.3, alpha: 1 - e * 0.4 })
        draw(B, { dx: R.w * (1 - e) })
      })
      break
    case 'slide-right':
      within(() => {
        draw(A, layered ? { dx: R.w * e } : { dx: R.w * e * 0.3, alpha: 1 - e * 0.4 })
        draw(B, { dx: -R.w * (1 - e) })
      })
      break
    case 'push-up':
      within(() => {
        draw(A, { dy: -R.h * e })
        draw(B, { dy: R.h * (1 - e) })
      })
      break
    case 'zoom-in':
      within(() => {
        draw(A, { scale: 1 + 0.6 * e, alpha: 1 - e })
        draw(B, { scale: 0.7 + 0.3 * e, alpha: e })
      })
      break
    case 'zoom-out':
      within(() => {
        draw(A, { scale: 1 - 0.3 * e, alpha: 1 - e })
        draw(B, { scale: 1.4 - 0.4 * e, alpha: e })
      })
      break
    case 'circle': {
      if (!layered) draw(A)
      const r = new Path2D()
      r.arc(cx, cy, (Math.hypot(R.w, R.h) / 2) * e, 0, Math.PI * 2)
      reveal(r)
      break
    }
    case 'blur': {
      const b = Math.sin(p * Math.PI) * 28 * env.kx
      const f = b > 0.5 ? `blur(${b.toFixed(1)}px)` : undefined
      draw(A, { filter: f, alpha: layered ? 1 - e : 1 })
      draw(B, { filter: f, alpha: e })
      break
    }
    case 'spin':
      draw(A, { rot: 180 * e, scale: 1 - 0.8 * e, alpha: 1 - e })
      draw(B, { rot: -180 * (1 - e), scale: 0.2 + 0.8 * e, alpha: e })
      break
  }
  if (mix) ctx.drawImage(mix.canvas, 0, 0)
  ctx.restore()
}

// ── Transitions between titles, stickers and graphics ────────────
function drawOverlay(ctx: Ctx2D, env: Env, clip: OverlayClip) {
  if (clip.type === 'text') drawText(ctx, env, clip)
  else if (clip.type === 'sticker') drawSticker(ctx, env, clip)
  else drawMotion(ctx, env, clip)
}

/** Where an overlay sits on screen (output pixels), for the region a transition moves within. */
function overlayScreenBox(env: Env, c: Ctx2D, clip: OverlayClip) {
  let w: number
  let h: number
  if (clip.type === 'text') {
    const b = textBox(c, env.p, clip)
    const pad = clip.style.background ? clip.style.fontSize * 0.5 : clip.style.fontSize * 0.2
    w = b.width + pad * 2
    h = b.height + pad
  } else if (clip.type === 'sticker') ({ w, h } = stickerBox(c, env.p, clip))
  else ({ w, h } = motionSize(env.p, clip))
  const { tf, an } = poseAt(env, inTransition(env, clip))
  return screenBox(env, geometry(env, tf, an, w, h))
}

/** An overlay drawn alone into an output-size layer (for blending in a transition). */
function renderOverlayLayer(env: Env, clip: OverlayClip, name: string) {
  const { canvas: L, ctx: lc } = layer(name, env.W, env.H)
  lc.setTransform(env.kx, 0, 0, env.ky, 0, 0)
  drawOverlay(lc, env, clip)
  lc.setTransform(env.kx, 0, 0, env.ky, 0, 0)
  return { canvas: L, box: overlayScreenBox(env, lc, clip) }
}

/**
 * One title, sticker or graphic handing over to the next with a transition: the outgoing one keeps
 * its pose (no exit animation), the incoming one skips its entrance, and the two are blended inside
 * the area they cover, so a wipe crosses the card rather than the whole frame.
 */
function drawOverlayTransition(ctx: Ctx2D, env: Env, item: Extract<PlanItem, { kind: 'overlay-transition' }>) {
  const envA: Env = { ...env, noExit: item.a.id }
  const envB: Env = { ...env, noEnter: item.b.id }
  if (!canLayer()) {
    if (item.progress < 0.5) drawOverlay(ctx, envA, item.a)
    else drawOverlay(ctx, envB, item.b)
    return
  }
  const LA = renderOverlayLayer(envA, item.a, 'otr-a')
  const LB = renderOverlayLayer(envB, item.b, 'otr-b')
  // The union of both boxes, with room for shadows, kept on screen.
  const m = Math.min(env.W, env.H) * 0.04
  const x0 = Math.max(0, Math.min(LA.box.x, LB.box.x) - m)
  const y0 = Math.max(0, Math.min(LA.box.y, LB.box.y) - m)
  const x1 = Math.min(env.W, Math.max(LA.box.x + LA.box.w, LB.box.x + LB.box.w) + m)
  const y1 = Math.min(env.H, Math.max(LA.box.y + LA.box.h, LB.box.y + LB.box.h) + m)
  const R = x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: env.W, h: env.H }
  composeTransition(ctx, env, {
    A: LA.canvas,
    B: LB.canvas,
    nameA: 'otr-a',
    nameB: 'otr-b',
    R,
    transition: item.transition,
    progress: item.progress,
    layered: true,
  })
}

// ── Text ─────────────────────────────────────────────────────────
/** Word-wrap text into lines that fit maxWidth. */
export function wrapLines(ctx: Pick<Ctx2D, 'measureText'>, text: string, maxWidth: number) {
  const out: string[] = []
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean)
    if (!words.length) {
      out.push('')
      continue
    }
    let line = words[0]!
    for (const w of words.slice(1)) {
      const trial = `${line} ${w}`
      if (ctx.measureText(trial).width <= maxWidth) line = trial
      else {
        out.push(line)
        line = w
      }
    }
    out.push(line)
  }
  return out
}

export function fontString(c: TextClip) {
  return `${c.style.fontWeight} ${c.style.fontSize}px "${c.style.fontFamily}", system-ui, sans-serif`
}

export function textBox(ctx: Ctx2D, project: Project, clip: TextClip) {
  const s = clip.style
  ctx.font = fontString(clip)
  const text = s.uppercase ? clip.text.toUpperCase() : clip.text
  const lines = wrapLines(ctx, text, project.canvas.width * s.maxWidth)
  const lineH = s.fontSize * 1.18
  const widths = lines.map((l) => ctx.measureText(l).width)
  return { lines, lineH, widths, width: Math.max(0, ...widths), height: lines.length * lineH }
}

/** The clip as drawn during a transition that brings it in or takes it out (no own entrance/exit). */
function inTransition<T extends TextClip | StickerClip | MotionClip>(env: Env, clip: T): T {
  if (env.noEnter === clip.id) return { ...clip, fadeIn: 0, animation: { ...clip.animation, in: null } }
  if (env.noExit === clip.id) return { ...clip, fadeOut: 0, animation: { ...clip.animation, out: null } }
  return clip
}

function placeClip(ctx: Ctx2D, env: Env, clip0: TextClip | StickerClip | MotionClip) {
  const clip = inTransition(env, clip0)
  const alpha = fadeFactor(clip, Math.max(clip.start, Math.min(clipEnd(clip) - 1, env.t)))
  const { tf, an } = poseAt(env, clip)
  const g = geometry(env, tf, an, 0, 0)
  ctx.save()
  place(ctx, env, g)
  ctx.globalAlpha = alpha * tf.opacity * an.alpha
  if (clip.blend !== 'normal') ctx.globalCompositeOperation = clip.blend
  if (an.blur > 0) ctx.filter = `blur(${(an.blur * env.kx).toFixed(1)}px)`
  return an
}

function drawText(ctx: Ctx2D, env: Env, clip: TextClip) {
  const s = clip.style
  const an = placeClip(ctx, env, clip)
  const box = textBox(ctx, env.p, clip)
  ctx.textBaseline = 'middle'
  ctx.textAlign = s.align
  const x = s.align === 'left' ? -box.width / 2 : s.align === 'right' ? box.width / 2 : 0
  const top = -box.height / 2
  // Typewriter: reveal characters in reading order while keeping the final layout.
  let budget = an.reveal >= 1 ? Number.POSITIVE_INFINITY : Math.floor(box.lines.join('').length * an.reveal)
  box.lines.forEach((full, i) => {
    if (budget <= 0) return
    const line = full.slice(0, budget)
    budget -= full.length
    const y = top + box.lineH * (i + 0.5)
    if (s.background) {
      const w = budget === Number.POSITIVE_INFINITY || line === full ? box.widths[i]! : ctx.measureText(line).width
      const padX = s.fontSize * 0.25
      const left = s.align === 'left' ? x : s.align === 'right' ? x - box.widths[i]! : x - box.widths[i]! / 2
      ctx.fillStyle = s.background
      roundRect(ctx, left - padX, y - box.lineH / 2, w + padX * 2, box.lineH, s.fontSize * 0.14)
      ctx.fill()
    }
    if (s.shadow && !s.background) {
      ctx.shadowColor = 'rgba(0,0,0,0.65)'
      ctx.shadowBlur = s.fontSize * 0.18
      ctx.shadowOffsetY = s.fontSize * 0.04
    }
    // Partial lines are drawn left-anchored where the full line would start, so letters don't slide.
    const partial = line !== full
    const lx = partial
      ? s.align === 'left'
        ? x
        : s.align === 'right'
          ? x - box.widths[i]!
          : x - box.widths[i]! / 2
      : x
    if (partial) ctx.textAlign = 'left'
    if (s.strokeColor && s.strokeWidth > 0) {
      ctx.lineJoin = 'round'
      ctx.strokeStyle = s.strokeColor
      ctx.lineWidth = s.strokeWidth * 2
      ctx.strokeText(line, lx, y)
    }
    ctx.fillStyle = s.color
    ctx.fillText(line, lx, y)
    ctx.textAlign = s.align
    ctx.shadowColor = 'transparent'
  })
  ctx.restore()
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// ── Stickers ─────────────────────────────────────────────────────
const paths = new Map<string, Path2D>()
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'

export const stickerBaseSize = (p: Project) => Math.round(Math.min(p.canvas.width, p.canvas.height) * 0.3)

function luminance(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return 1
  const n = Number.parseInt(m[1]!, 16)
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
}

/** Untransformed sticker size in project pixels. */
export function stickerBox(ctx: Ctx2D, p: Project, clip: StickerClip) {
  const size = stickerBaseSize(p)
  if (clip.sticker.startsWith('shape:')) {
    const s = shapeSticker(clip.sticker.slice(6))
    if (s?.badge) {
      ctx.font = `800 ${Math.round(size * 0.24)}px "Geist Variable", system-ui, sans-serif`
      const tw = ctx.measureText(s.badge).width
      return { w: tw + size * 0.36, h: size * 0.42 }
    }
  }
  return { w: size, h: size }
}

function drawSticker(ctx: Ctx2D, env: Env, clip: StickerClip) {
  placeClip(ctx, env, clip)
  const size = stickerBaseSize(env.p)
  if (clip.sticker.startsWith('emoji:')) {
    ctx.font = `${size}px ${EMOJI_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = 'rgba(0,0,0,0.35)'
    ctx.shadowBlur = size * 0.06
    ctx.shadowOffsetY = size * 0.02
    ctx.fillText(clip.sticker.slice(6), 0, size * 0.04)
    ctx.restore()
    return
  }
  const s = shapeSticker(clip.sticker.slice(6))
  if (!s) {
    ctx.restore()
    return
  }
  if (s.badge) {
    const box = stickerBox(ctx, env.p, clip)
    ctx.shadowColor = 'rgba(0,0,0,0.35)'
    ctx.shadowBlur = size * 0.05
    ctx.shadowOffsetY = size * 0.02
    ctx.fillStyle = clip.color
    roundRect(ctx, -box.w / 2, -box.h / 2, box.w, box.h, box.h / 2)
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.font = `800 ${Math.round(size * 0.24)}px "Geist Variable", system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = luminance(clip.color) > 0.6 ? '#0a0a0a' : '#ffffff'
    ctx.fillText(s.badge, 0, size * 0.01)
    ctx.restore()
    return
  }
  let path = paths.get(s.id)
  if (!path) {
    path = new Path2D(s.path)
    paths.set(s.id, path)
  }
  ctx.scale(size / 100, size / 100)
  ctx.translate(-50, -50)
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 4
  ctx.shadowOffsetY = 1.5
  if (s.stroke) {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = s.stroke
    ctx.strokeStyle = clip.color
    ctx.stroke(path)
  } else {
    ctx.fillStyle = clip.color
    ctx.fill(path)
    ctx.shadowColor = 'transparent'
    ctx.lineWidth = 2.5
    ctx.strokeStyle = luminance(clip.color) > 0.6 ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.5)'
    ctx.stroke(path)
  }
  ctx.restore()
}

// ── Motion graphics ──────────────────────────────────────────────
/**
 * When a transition brings a graphic in, it first shows half a transition before its start: its
 * animation clock starts then, so it is already revealing as it arrives (and carries on, no jump).
 */
function motionLead(p: Project, clip: MotionClip) {
  if (!clip.transition) return 0
  const track = p.tracks.find((t) => t.clips.some((c) => c.id === clip.id))
  const prev = track ? previousOverlay(p, track, clip) : null
  return prev ? transitionSpan(prev, clip, clip.transition) / 2 : 0
}

function drawMotion(ctx: Ctx2D, env: Env, clip: MotionClip) {
  placeClip(ctx, env, clip)
  const p = env.p
  drawMotionClip(
    ctx,
    p,
    clip,
    env.t - clip.start + motionLead(p, clip),
    (id) => (p.assets[id] ? env.frames(imageClip(id), 0, false) : null),
    {
      enter: env.noEnter !== clip.id,
      exit: env.noExit !== clip.id,
    },
  )
  ctx.restore()
}

// ── Captions ─────────────────────────────────────────────────────
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/
/** True when text is written right to left (Hebrew, Arabic, Urdu, Persian…). */
export const isRtlText = (s: string) => RTL.test(s)

/** Layout of caption words into centred lines (project coordinates, relative to the caption centre). */
export function captionLayout(ctx: Ctx2D, project: Project, clip: CaptionClip) {
  const st = project.captionStyle
  // Short edge, so captions are the same size in 16:9 as in 9:16.
  const size = captionFontSize(project)
  const mono = st.preset === 'typewriter'
  const weight = st.preset === 'minimal' ? 600 : st.preset === 'typewriter' ? 500 : 800
  ctx.font = `${weight} ${size}px ${mono ? '"Geist Mono Variable", ui-monospace, monospace' : '"Geist Variable", system-ui, sans-serif'}`
  const space = ctx.measureText(' ').width
  const maxW = project.canvas.width * 0.84
  const words = clip.words.map((w) => {
    const text = st.uppercase || st.preset === 'bold-pop' ? w.text.toUpperCase() : w.text
    return { ...w, text, width: ctx.measureText(text).width }
  })
  const lines: { words: typeof words; width: number }[] = []
  let cur: typeof words = []
  let curW = 0
  for (const w of words) {
    const add = cur.length ? space + w.width : w.width
    if (cur.length && curW + add > maxW) {
      lines.push({ words: cur, width: curW })
      cur = []
      curW = 0
    }
    cur.push(w)
    curW += cur.length > 1 ? space + w.width : w.width
  }
  if (cur.length) lines.push({ words: cur, width: curW })
  const lineH = size * 1.22
  return { size, space, lines, lineH, height: lines.length * lineH, font: ctx.font }
}

export function captionCenterY(project: Project, clip: Pick<Clip, 'transform'>) {
  return captionBaseY(project) + clip.transform.y
}

function drawCaption(ctx: Ctx2D, project: Project, clip: CaptionClip, t: number, alpha: number) {
  const st = project.captionStyle
  const rel = t - clip.start
  const L = captionLayout(ctx, project, clip)
  let active = -1
  clip.words.forEach((w, i) => {
    if (rel >= w.start) active = i
  })
  const spokenUpTo = active
  if (clip.words[active] && rel >= clip.words[active]!.end && st.preset !== 'karaoke') active = -1
  ctx.save()
  ctx.globalAlpha = alpha
  const cx = project.canvas.width / 2 + clip.transform.x
  const cy = captionCenterY(project, clip)
  ctx.translate(cx, cy)
  if (clip.transform.scale !== 1) ctx.scale(clip.transform.scale, clip.transform.scale)
  ctx.font = L.font
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const pad = L.size * 0.18

  if (st.preset === 'boxed') {
    ctx.fillStyle = 'rgba(0,0,0,0.72)'
    L.lines.forEach((line, li) => {
      const y = -L.height / 2 + li * L.lineH
      roundRect(ctx, -line.width / 2 - pad * 2, y, line.width + pad * 4, L.lineH, L.size * 0.2)
      ctx.fill()
    })
  }

  // Right-to-left scripts (Arabic, Urdu, Hebrew…) are laid out from the right, word by word.
  const rtl = clip.words.some((w) => isRtlText(w.text))
  let idx = 0
  L.lines.forEach((line, li) => {
    let cursor = 0
    const y = -L.height / 2 + li * L.lineH + L.lineH / 2
    for (const w of line.words) {
      const i = idx++
      const x = rtl ? line.width / 2 - cursor - w.width : -line.width / 2 + cursor
      const isActive = i === active
      if (st.preset === 'typewriter' && i > spokenUpTo) {
        cursor += w.width + L.space
        continue
      }
      if (st.preset === 'bold-pop' && isActive) {
        ctx.fillStyle = st.highlight
        roundRect(ctx, x - pad, y - L.size * 0.62, w.width + pad * 2, L.size * 1.24, L.size * 0.16)
        ctx.fill()
      }
      let fill = st.color
      if (st.preset === 'bold-pop' && isActive) fill = '#0a0a0a'
      else if (st.preset === 'karaoke' && i <= spokenUpTo) fill = st.highlight
      else if ((st.preset === 'boxed' || st.preset === 'minimal') && isActive) fill = st.highlight
      else if (st.preset === 'neon') fill = isActive ? '#ffffff' : st.highlight
      if (st.preset === 'neon') {
        ctx.shadowColor = st.highlight
        ctx.shadowBlur = L.size * (isActive ? 0.6 : 0.35)
      } else if (st.preset !== 'boxed' && !(st.preset === 'bold-pop' && isActive)) {
        ctx.shadowColor = 'rgba(0,0,0,0.7)'
        ctx.shadowBlur = L.size * 0.15
        ctx.shadowOffsetY = L.size * 0.04
      }
      if (st.preset === 'bold-pop' && !isActive) {
        ctx.lineJoin = 'round'
        ctx.lineWidth = L.size * 0.12
        ctx.strokeStyle = '#000000'
        ctx.strokeText(w.text, x, y)
      }
      ctx.fillStyle = fill
      ctx.fillText(w.text, x, y)
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      cursor += w.width + L.space
    }
  })
  ctx.restore()
}

// ── Hit testing ──────────────────────────────────────────────────
/** Hit-test: topmost visual clip at canvas point (project coords). */
export function clipAtPoint(
  ctx: Ctx2D,
  project: Project,
  t: number,
  px: number,
  py: number,
  sizes: (c: MediaClip) => { w: number; h: number } | null,
) {
  const list = renderPlan(project, t)
    .flatMap((i) =>
      i.kind === 'clip'
        ? [i.clip]
        : i.kind === 'overlay-transition'
          ? [i.progress < 0.5 ? i.a : i.b]
          : [i.progress < 0.5 ? i.a.clip : i.b.clip],
    )
    .reverse()
  for (const clip of list) {
    let w = 0
    let h = 0
    if (clip.type === 'caption') {
      const L = captionLayout(ctx, project, clip)
      w = Math.max(...L.lines.map((l) => l.width), 0)
      h = L.height
      const cy = captionCenterY(project, clip)
      if (Math.abs(px - (project.canvas.width / 2 + clip.transform.x)) <= w / 2 && Math.abs(py - cy) <= h / 2)
        return { clip, w, h }
      continue
    }
    if (clip.type === 'text') {
      const b = textBox(ctx, project, clip)
      w = b.width
      h = b.height
    } else if (clip.type === 'sticker') {
      const b = stickerBox(ctx, project, clip)
      w = b.w
      h = b.h
    } else if (clip.type === 'motion') {
      const b = motionSize(project, clip)
      w = b.w
      h = b.h
    } else {
      const s = sizes(clip)
      if (!s) continue
      const fit = mediaSize(clip, s.w, s.h, project.canvas.width, project.canvas.height)
      w = fit.w
      h = fit.h
    }
    const tf = keyedTransform(clip.transform, clip.keyframes, t - clip.start)
    const cx = project.canvas.width / 2 + tf.x
    const cy = project.canvas.height / 2 + tf.y
    const a = (-tf.rotation * Math.PI) / 180
    const dx = px - cx
    const dy = py - cy
    const lx = (dx * Math.cos(a) - dy * Math.sin(a)) / tf.scale
    const ly = (dx * Math.sin(a) + dy * Math.cos(a)) / tf.scale
    if (Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2) return { clip, w, h }
  }
  return null
}
