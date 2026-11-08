import type { MediaClip, Project } from '@frameloom/schema'
import { keyedTransform } from './looks'
import { mediaSize } from './render'
import { clipEnd, sourceTimeAt } from './timeline'

/** A box in project pixels from the canvas centre (the layout's coordinates). */
export interface FaceBox {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Extra room around a detected face (fractions of its size). Face detectors box the eyes-to-mouth
 * area, so the chin and neck lie below it: graphics must clear those too. The sides and top get
 * room for hair and small head movements.
 */
const PAD_SIDE = 0.2
const PAD_TOP = 0.25
const PAD_BOTTOM = 0.6
/** Faces are sampled about once a second: look this far either side so movement between samples counts. */
const SAMPLE_REACH = 1_000_000

/**
 * Where faces are on the canvas during [start, end): one box per visible clip that has detected
 * faces, the union of the face positions sampled across that time, mapped through the clip's fit,
 * position, scale and keyframes (so reframed and resized clips are handled).
 */
export function faceBoxes(p: Project, start: number, end: number): FaceBox[] {
  const out: FaceBox[] = []
  const W = p.canvas.width
  const H = p.canvas.height
  for (const track of p.tracks) {
    if (track.hidden || (track.kind !== 'video' && track.kind !== 'overlay')) continue
    for (const clip of track.clips) {
      if (clip.type !== 'media') continue
      const samples = p.faces[clip.assetId]
      const a = p.assets[clip.assetId]
      if (!samples?.length || !a?.width || !a.height) continue
      const from = Math.max(start, clip.start)
      const to = Math.min(end, clipEnd(clip))
      if (to <= from) continue
      const box = clipFaces(p, clip, samples, from, to, mediaSize(clip, a.width, a.height, W, H))
      if (box) out.push(box)
    }
  }
  return out
}

function clipFaces(
  p: Project,
  clip: MediaClip,
  samples: Project['faces'][string],
  from: number,
  to: number,
  size: { w: number; h: number },
): FaceBox | null {
  const s0 = sourceTimeAt(clip, from) - SAMPLE_REACH
  const s1 = sourceTimeAt(clip, to) + SAMPLE_REACH
  let use = samples.filter(([t]) => t >= s0 && t <= s1)
  if (!use.length) {
    // Between samples: the nearest one.
    const mid = (s0 + s1) / 2
    use = [samples.reduce((a, b) => (Math.abs(b[0] - mid) < Math.abs(a[0] - mid) ? b : a))]
  }
  let l = Infinity
  let r = -Infinity
  let t = Infinity
  let b = -Infinity
  for (const [src, fx, fy, fw, fh] of use) {
    const rel = Math.min(Math.max(0, (src - clip.inPoint) / clip.speed), clip.duration)
    const tf = keyedTransform(clip.transform, clip.keyframes, rel)
    const k = tf.scale
    const pw = fw * PAD_SIDE
    const x0 = tf.x + (fx - pw - 0.5) * size.w * k
    const x1 = tf.x + (fx + fw + pw - 0.5) * size.w * k
    const y0 = tf.y + (fy - fh * PAD_TOP - 0.5) * size.h * k
    const y1 = tf.y + (fy + fh + fh * PAD_BOTTOM - 0.5) * size.h * k
    l = Math.min(l, x0)
    r = Math.max(r, x1)
    t = Math.min(t, y0)
    b = Math.max(b, y1)
  }
  // Only the part inside the frame matters.
  const W2 = p.canvas.width / 2
  const H2 = p.canvas.height / 2
  l = Math.max(l, -W2)
  r = Math.min(r, W2)
  t = Math.max(t, -H2)
  b = Math.min(b, H2)
  if (r <= l || b <= t) return null
  return { x: (l + r) / 2, y: (t + b) / 2, w: r - l, h: b - t }
}
