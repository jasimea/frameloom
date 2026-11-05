import type { Clip, MotionClip, Project } from '@frameloom/schema'
import { faceBoxes } from './faces'
import { isFullFrame, motionSize } from './motion'

/**
 * Where overlays may go. Positions are project pixels from the canvas centre (as in `Transform`).
 * Sizes that should look the same in every aspect ratio scale with the short edge, so a title is as
 * big on a 16:9 video as on a 9:16 one.
 */
export const shortEdge = (p: Project) => Math.min(p.canvas.width, p.canvas.height)

/** Inner area overlays should stay inside (5% of the short edge from every side). */
export function safeArea(p: Project) {
  const m = Math.round(shortEdge(p) * 0.05)
  const w = p.canvas.width / 2
  const h = p.canvas.height / 2
  return { left: -w + m, right: w - m, top: -h + m, bottom: h - m }
}

/** Centre of the caption line, from the top of the canvas (matches the renderer). */
export function captionBaseY(p: Project) {
  const { width: W, height: H } = p.canvas
  const pos = p.captionStyle.position
  return pos === 'top' ? H * 0.2 : pos === 'middle' ? H * 0.5 : H * (H > W ? 0.7 : 0.82)
}

/** Caption font size in project pixels. */
export const captionFontSize = (p: Project) => Math.round(p.captionStyle.size * shortEdge(p))

const hasCaptions = (p: Project) => p.tracks.some((t) => t.kind === 'caption' && t.clips.length > 0)

/** The band captions occupy (two lines and their padding), or null if the project has none. */
export function captionBand(p: Project): { top: number; bottom: number } | null {
  if (!hasCaptions(p)) return null
  const size = captionFontSize(p)
  const half = size * 1.22 + size * 0.4
  const c = captionBaseY(p) - p.canvas.height / 2
  return { top: c - half, bottom: c + half }
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)))

/**
 * Nudge a box so it is fully inside the safe area and doesn't sit on the captions: it moves above
 * the caption band, or below it if there's no room above. Returns the new centre.
 */
export function placeBox(p: Project, b: Box): { x: number; y: number } {
  const s = safeArea(p)
  let x = clamp(b.x, s.left + b.w / 2, s.right - b.w / 2)
  let y = clamp(b.y, s.top + b.h / 2, s.bottom - b.h / 2)
  const band = captionBand(p)
  if (band && y + b.h / 2 > band.top && y - b.h / 2 < band.bottom) {
    const gap = shortEdge(p) * 0.02
    const above = band.top - gap - b.h / 2
    const below = band.bottom + gap + b.h / 2
    if (above - b.h / 2 >= s.top) y = above
    else if (below + b.h / 2 <= s.bottom) y = below
  }
  x = Math.round(x)
  y = Math.round(y)
  return { x, y }
}

/** Rough on-canvas size of a text or sticker clip, before its own scale animation. */
export function overlayBox(p: Project, c: Clip): Box | null {
  const scale = c.transform.scale
  if (c.type === 'sticker') {
    const size = Math.round(shortEdge(p) * 0.3) * scale
    return { x: c.transform.x, y: c.transform.y, w: size, h: size }
  }
  if (c.type === 'motion') {
    if (isFullFrame(c)) return null
    const m = motionSize(p, c)
    return { x: c.transform.x, y: c.transform.y, w: m.w * scale, h: m.h * scale }
  }
  if (c.type === 'text') {
    const fs = c.style.fontSize * scale
    const maxW = c.style.maxWidth * p.canvas.width
    const textW = [...c.text].length * fs * 0.55
    const lines = Math.max(c.text.split('\n').length, Math.ceil(textW / maxW))
    const w = Math.min(maxW, textW) + (c.style.background ? fs * 0.6 : 0)
    return { x: c.transform.x, y: c.transform.y, w, h: lines * fs * 1.25 + (c.style.background ? fs * 0.4 : 0) }
  }
  return null
}

export interface Region {
  top: number
  bottom: number
  left: number
  right: number
}

/**
 * Where a scene's main graphic can go: the safe area, below a top title (when `title`), and above
 * the captions. Centre-relative project pixels.
 */
export function contentArea(p: Project, o: { title?: boolean } = {}): Region {
  const s = safeArea(p)
  const band = captionBand(p)
  const gap = shortEdge(p) * 0.02
  // Script titles sit at -0.3H with a font of 0.08 × short edge (see script.ts).
  const titleBottom = -p.canvas.height * 0.3 + shortEdge(p) * 0.06
  return {
    left: s.left,
    right: s.right,
    top: o.title ? Math.max(s.top, titleBottom + gap) : s.top,
    bottom: band ? Math.min(s.bottom, band.top - gap) : s.bottom,
  }
}

/** Shrink a motion graphic (never grow it) and centre it so it fits inside `r`. */
export function fitMotionInto(p: Project, c: MotionClip, r: Region) {
  if (isFullFrame(c)) return
  const m = motionSize(p, c)
  if (!m.w || !m.h) return
  const k = Math.min(1, (r.right - r.left) / m.w, (r.bottom - r.top) / m.h)
  c.transform.scale = Math.max(0.2, Math.round(k * 1000) / 1000)
  c.transform.x = Math.round((r.left + r.right) / 2)
  c.transform.y = Math.round((r.top + r.bottom) / 2)
}

// ── Overlap with other overlays ───────────────────────────────────
/** Titles anchor the layout; graphics avoid titles; stickers avoid both. */
const RANK: Partial<Record<Clip['type'], number>> = { text: 0, motion: 1, sticker: 2 }

/** Boxes `c` must stay clear of while it is shown: overlays above it in precedence, and faces. */
export function obstaclesFor(p: Project, c: Clip): Box[] {
  const rank = RANK[c.type]
  if (rank === undefined) return []
  const out: Box[] = []
  for (const t of p.tracks) {
    if (t.hidden || (t.kind !== 'overlay' && t.kind !== 'text')) continue
    for (const o of t.clips) {
      if (o.id === c.id || o.start >= c.start + c.duration || o.start + o.duration <= c.start) continue
      const r = RANK[o.type]
      if (r === undefined || r > rank || (r === rank && o.type !== 'text')) continue
      if (o.type === 'motion' && isFullFrame(o)) continue
      const b = overlayBox(p, o)
      if (b) out.push(b)
    }
  }
  // Faces in the footage under it: nothing should cover someone's face.
  out.push(...faceBoxes(p, c.start, c.start + c.duration))
  return out
}

const hits = (a: Box, b: Box, gap: number) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w + gap * 2 && Math.abs(a.y - b.y) * 2 < a.h + b.h + gap * 2

/**
 * Move a box (centre) the shortest distance so it clears `obstacles`, staying inside the safe area
 * and off the captions. Searches the whole safe area on a fine grid and keeps the nearest free spot.
 * Unchanged when nothing collides; null when no spot fits at this size.
 */
export function freeSpot(p: Project, b: Box, obstacles: Box[]): { x: number; y: number } | null {
  const gap = shortEdge(p) * 0.02
  const s = safeArea(p)
  const band = captionBand(p)
  const ok = (x: number, y: number) => {
    const c = { x, y, w: b.w, h: b.h }
    if (band && y + b.h / 2 > band.top && y - b.h / 2 < band.bottom) return false
    return !obstacles.some((o) => hits(c, o, gap))
  }
  if (ok(b.x, b.y)) return { x: b.x, y: b.y }
  const step = shortEdge(p) * 0.03
  const x0 = s.left + b.w / 2
  const x1 = s.right - b.w / 2
  const y0 = s.top + b.h / 2
  const y1 = s.bottom - b.h / 2
  if (x0 > x1 || y0 > y1) return null
  let best: { x: number; y: number } | null = null
  let dist = Number.POSITIVE_INFINITY
  for (let y = y0; y <= y1 + 1e-6; y += step)
    for (let x = x0; x <= x1 + 1e-6; x += step) {
      const d = Math.hypot(x - b.x, y - b.y)
      if (d < dist && ok(x, y)) {
        dist = d
        best = { x: Math.round(x), y: Math.round(y) }
      }
    }
  return best
}

/** `freeSpot`, keeping the box where it is when no spot fits. */
export function avoidOverlays(p: Project, b: Box, obstacles: Box[]): { x: number; y: number } {
  return freeSpot(p, b, obstacles) ?? { x: b.x, y: b.y }
}

/** The tallest free horizontal band of `r` that no obstacle crosses (for shrinking a graphic into). */
function freeBand(r: Region, obstacles: Box[], gap: number): Region {
  const cuts = obstacles
    .filter((o) => o.x + o.w / 2 > r.left && o.x - o.w / 2 < r.right)
    .map((o) => [o.y - o.h / 2 - gap, o.y + o.h / 2 + gap] as const)
    .sort((a, b) => a[0] - b[0])
  let best: Region = { ...r, bottom: r.top }
  let top = r.top
  for (const [a, b] of [...cuts, [r.bottom, r.bottom] as const]) {
    const bottom = Math.min(a, r.bottom)
    if (bottom - top > best.bottom - best.top) best = { ...r, top, bottom }
    top = Math.max(top, b)
  }
  return best.bottom - best.top > 0 ? best : r
}

/** Place a text, sticker or motion clip: inside the frame, off the captions and clear of overlays shown with it. */
export function fitOverlay(p: Project, c: Clip) {
  if (c.type === 'motion') {
    if (isFullFrame(c)) return
    // Shrink to fit the room left around the captions, then clamp the centre into that room.
    let r = contentArea(p)
    const m = motionSize(p, c)
    if (!m.w || !m.h) return
    const obstacles = obstaclesFor(p, c)
    const fits = (k: number, region: Region) => {
      const w = m.w * k
      const h = m.h * k
      return {
        x: clamp(c.transform.x, region.left + w / 2, region.right - w / 2),
        y: clamp(c.transform.y, region.top + h / 2, region.bottom - h / 2),
        w,
        h,
      }
    }
    let k = Math.min(c.transform.scale, (r.right - r.left) / m.w, (r.bottom - r.top) / m.h)
    let at = fits(k, r)
    if (obstacles.length && obstacles.some((o) => hits({ ...at }, o, shortEdge(p) * 0.02))) {
      const moved = avoidOverlays(p, at, obstacles)
      if (moved.x !== at.x || moved.y !== at.y) at = { ...at, ...moved }
      else {
        // No room beside them at this size: shrink into the tallest free band.
        r = freeBand(r, obstacles, shortEdge(p) * 0.02)
        k = Math.min(k, (r.right - r.left) / m.w, (r.bottom - r.top) / m.h)
        at = fits(k, r)
      }
    }
    c.transform.scale = Math.max(0.2, Math.floor(k * 1000) / 1000)
    c.transform.x = Math.round(at.x)
    c.transform.y = Math.round(at.y)
    return
  }
  const b = overlayBox(p, c)
  if (!b) return
  const placed = placeBox(p, b)
  const obstacles = obstaclesFor(p, c)
  let at = freeSpot(p, { ...b, ...placed }, obstacles)
  // Stickers may shrink a little to find room; titles keep their size (they are the message).
  if (!at && c.type === 'sticker')
    for (const k of [0.8, 0.6, 0.45]) {
      at = freeSpot(p, { ...b, ...placed, w: b.w * k, h: b.h * k }, obstacles)
      if (at) {
        c.transform.scale = Math.round(c.transform.scale * k * 1000) / 1000
        break
      }
    }
  const final = at ?? placed
  c.transform.x = final.x
  c.transform.y = final.y
}

/** Fit every un-animated overlay: titles first (they anchor), then graphics, then stickers. */
export function fitAllOverlays(p: Project) {
  for (const type of ['text', 'motion', 'sticker'] as const)
    for (const t of p.tracks)
      for (const c of t.clips) if (c.type === type && !c.keyframes.x?.length && !c.keyframes.y?.length) fitOverlay(p, c)
}
