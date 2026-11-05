import type { Clip, Project } from '@frameloom/schema'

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

/** Place a text or sticker clip with `placeBox`. */
export function fitOverlay(p: Project, c: Clip) {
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
      if ((c.type === 'text' || c.type === 'sticker') && !c.keyframes.x?.length && !c.keyframes.y?.length)
        fitOverlay(p, c)
}
