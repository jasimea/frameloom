import type { Clip, MotionClip, Project } from '@frameloom/schema'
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

/** Place a text, sticker or motion clip with `placeBox`. */
export function fitOverlay(p: Project, c: Clip) {
  if (c.type === 'motion') {
    if (isFullFrame(c)) return
    // Shrink to fit the room left around the captions, then clamp the centre into that room.
    const r = contentArea(p)
    const m = motionSize(p, c)
    if (!m.w || !m.h) return
    const k = Math.min(c.transform.scale, (r.right - r.left) / m.w, (r.bottom - r.top) / m.h)
    c.transform.scale = Math.max(0.2, Math.floor(k * 1000) / 1000)
    const w = m.w * c.transform.scale
    const h = m.h * c.transform.scale
    c.transform.x = Math.round(clamp(c.transform.x, r.left + w / 2, r.right - w / 2))
    c.transform.y = Math.round(clamp(c.transform.y, r.top + h / 2, r.bottom - h / 2))
    return
  }
  const b = overlayBox(p, c)
  if (!b) return
  const at = placeBox(p, b)
  c.transform.x = at.x
  c.transform.y = at.y
}

/** Fit every un-animated title and sticker (after captions are built, so they avoid them). */
export function fitAllOverlays(p: Project) {
  for (const t of p.tracks)
    for (const c of t.clips)
      if (
        (c.type === 'text' || c.type === 'sticker' || c.type === 'motion') &&
        !c.keyframes.x?.length &&
        !c.keyframes.y?.length
      )
        fitOverlay(p, c)
}
