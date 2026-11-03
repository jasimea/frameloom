import type { Clip, MediaClip, Project, TextClip } from '@frameloom/schema'
import { fadeFactor, sourceTimeAt, visualClipsAt } from './timeline'

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface FrameImage {
  image: CanvasImageSource
  width: number
  height: number
}

/** Supplies decoded pixels for a media clip at a source time (µs). Must be synchronous; prefetch elsewhere. */
export type FrameLookup = (clip: MediaClip, sourceUs: number) => FrameImage | null

export interface RenderOptions {
  /** Output pixel size; the project canvas is scaled to fit. */
  width: number
  height: number
  /** Draw text/media only — no background (for overlays). */
  transparent?: boolean
}

/** Fit (contain) a source box into the canvas. */
export function containSize(srcW: number, srcH: number, dstW: number, dstH: number) {
  if (!srcW || !srcH) return { w: dstW, h: dstH }
  const s = Math.min(dstW / srcW, dstH / srcH)
  return { w: srcW * s, h: srcH * s }
}

export function adjustFilter(c: MediaClip) {
  const { brightness, contrast, saturation } = c.adjust
  if (!brightness && !contrast && !saturation) return 'none'
  return `brightness(${1 + brightness / 100}) contrast(${1 + contrast / 100}) saturate(${1 + saturation / 100})`
}

/** Render the composited frame at timeline time t (µs). */
export function renderFrame(ctx: Ctx2D, project: Project, t: number, frames: FrameLookup, opts: RenderOptions) {
  const { width, height } = opts
  const k = width / project.canvas.width
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (opts.transparent) ctx.clearRect(0, 0, width, height)
  else {
    ctx.fillStyle = project.canvas.background
    ctx.fillRect(0, 0, width, height)
  }
  // Work in project coordinates from here on.
  ctx.scale(k, height / project.canvas.height)

  for (const { clip } of visualClipsAt(project, t)) {
    const alpha = clip.transform.opacity * fadeFactor(clip, t)
    if (alpha <= 0) continue
    if (clip.type === 'media') drawMedia(ctx, project, clip, t, alpha, frames)
    else drawText(ctx, project, clip, alpha)
  }
  ctx.restore()
}

function placed(ctx: Ctx2D, project: Project, clip: Clip, alpha: number) {
  const { width: W, height: H } = project.canvas
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(W / 2 + clip.transform.x, H / 2 + clip.transform.y)
  if (clip.transform.rotation) ctx.rotate((clip.transform.rotation * Math.PI) / 180)
  if (clip.transform.scale !== 1) ctx.scale(clip.transform.scale, clip.transform.scale)
}

function drawMedia(ctx: Ctx2D, project: Project, clip: MediaClip, t: number, alpha: number, frames: FrameLookup) {
  const asset = project.assets[clip.assetId]
  if (!asset || asset.kind === 'audio') return
  const frame = frames(clip, sourceTimeAt(clip, t))
  if (!frame) return
  const { w, h } = containSize(frame.width, frame.height, project.canvas.width, project.canvas.height)
  placed(ctx, project, clip, alpha)
  const filter = adjustFilter(clip)
  if (filter !== 'none') ctx.filter = filter
  ctx.drawImage(frame.image, -w / 2, -h / 2, w, h)
  ctx.restore()
}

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

function drawText(ctx: Ctx2D, project: Project, clip: TextClip, alpha: number) {
  const s = clip.style
  placed(ctx, project, clip, alpha)
  const box = textBox(ctx, project, clip)
  ctx.textBaseline = 'middle'
  ctx.textAlign = s.align
  const x = s.align === 'left' ? -box.width / 2 : s.align === 'right' ? box.width / 2 : 0
  const top = -box.height / 2
  box.lines.forEach((line, i) => {
    const y = top + box.lineH * (i + 0.5)
    if (s.background) {
      const w = box.widths[i]!
      const padX = s.fontSize * 0.25
      const left = s.align === 'left' ? x : s.align === 'right' ? x - w : x - w / 2
      ctx.fillStyle = s.background
      roundRect(ctx, left - padX, y - box.lineH / 2, w + padX * 2, box.lineH, s.fontSize * 0.14)
      ctx.fill()
    }
    if (s.shadow && !s.background) {
      ctx.shadowColor = 'rgba(0,0,0,0.65)'
      ctx.shadowBlur = s.fontSize * 0.18
      ctx.shadowOffsetY = s.fontSize * 0.04
    }
    if (s.strokeColor && s.strokeWidth > 0) {
      ctx.lineJoin = 'round'
      ctx.strokeStyle = s.strokeColor
      ctx.lineWidth = s.strokeWidth * 2
      ctx.strokeText(line, x, y)
    }
    ctx.fillStyle = s.color
    ctx.fillText(line, x, y)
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

/** Hit-test: topmost visual clip at canvas point (project coords). */
export function clipAtPoint(
  ctx: Ctx2D,
  project: Project,
  t: number,
  px: number,
  py: number,
  sizes: (c: MediaClip) => { w: number; h: number } | null,
) {
  const list = visualClipsAt(project, t).reverse()
  for (const { clip } of list) {
    let w = 0
    let h = 0
    if (clip.type === 'text') {
      const b = textBox(ctx, project, clip)
      w = b.width
      h = b.height
    } else {
      const s = sizes(clip)
      if (!s) continue
      const fit = containSize(s.w, s.h, project.canvas.width, project.canvas.height)
      w = fit.w
      h = fit.h
    }
    const cx = project.canvas.width / 2 + clip.transform.x
    const cy = project.canvas.height / 2 + clip.transform.y
    const a = (-clip.transform.rotation * Math.PI) / 180
    const dx = px - cx
    const dy = py - cy
    const lx = (dx * Math.cos(a) - dy * Math.sin(a)) / clip.transform.scale
    const ly = (dx * Math.sin(a) + dy * Math.cos(a)) / clip.transform.scale
    if (Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2) return { clip, w, h }
  }
  return null
}
