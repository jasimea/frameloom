import { z } from 'zod'
import { clamp01, easeOutBack, easeOutCubic } from '../looks'
import type { Ctx2D } from '../render'
import { drawGlyph, isGlyphRef, resolveGlyph } from './glyphs'
import { brandIcon } from './icons'
import type { MotionEnv } from './types'

/**
 * Building blocks shared by every motion template: cards, bubbles, app tiles, check marks, text
 * that fits, and timing helpers. Everything is a pure function of time, so preview, export and
 * cloud render draw identical frames.
 */

// ── Params ───────────────────────────────────────────────────────
/** A text param that never fails validation: trimmed, capped, default when empty or wrong. */
export const text = (def: string, max = 120) =>
  z
    .string()
    .transform((s) => s.replace(/\s+/g, ' ').trim().slice(0, max))
    .catch(def)
    .default(def)

export const hex = z
  .string()
  .regex(/^#[0-9a-f]{3,8}$/i)
  .optional()
  .catch(undefined)

/** A logo or icon ref: brand slug ("whatsapp"), uploaded image ("asset:<id>") or icon ("icon:users"). */
export const iconRef = (def: string) =>
  z
    .string()
    .transform((s) => s.trim().slice(0, 80))
    .catch(def)
    .default(def)

/** A list that keeps its valid items, trimmed to `max` (falls back to `def` if nothing is usable). */
export function list<T extends z.ZodType>(item: T, def: z.infer<T>[], max: number) {
  return z
    .array(z.unknown())
    .transform((xs) => {
      const ok = xs.flatMap((x) => {
        const r = item.safeParse(x)
        return r.success ? [r.data as z.infer<T>] : []
      })
      return ok.length ? ok.slice(0, max) : def
    })
    .catch(def)
    .default(def)
}

/** Short edge of the canvas: the unit every template size derives from. */
export const short = (p: { canvas: { width: number; height: number } }) => Math.min(p.canvas.width, p.canvas.height)

// ── Narration cues ───────────────────────────────────────────────
/** Seconds (from the clip start) when each item of a list is spoken; set by script-to-video. */
/** -1 = not heard (keep even spacing for that item). */
export const cues = z.array(z.number().min(-1).max(600)).max(12).optional().catch(undefined)

/**
 * When item i of n appears: its narration cue when there is one, otherwise even spacing from
 * `start` every `per` seconds. Missing cues between known ones are interpolated; never decreasing.
 */
export function revealTimes(n: number, known: readonly number[] | undefined, start: number, per: number) {
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const c = known?.[i]
    if (typeof c === 'number' && c >= 0) out.push(c)
    else {
      const prev = out[i - 1]
      const nextIdx = known ? known.findIndex((x, j) => j > i && x >= 0) : -1
      if (prev !== undefined && nextIdx > i) out.push(prev + (known![nextIdx]! - prev) / (nextIdx - i + 1))
      else out.push(prev !== undefined ? prev + per : start + i * per)
    }
    if (i > 0 && out[i]! < out[i - 1]!) out[i] = out[i - 1]!
  }
  return out
}

// ── Clock times ──────────────────────────────────────────────────
/** Minutes after midnight for "10:00", "10am", "10.30 pm", "14h30", "9"; null if not a time. */
export function parseClock(s: string): number | null {
  const m = /^\s*(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*$/i.exec(s)
  if (!m) return null
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  const ap = m[3]?.toLowerCase()[0]
  if (ap === 'p' && h < 12) h += 12
  if (ap === 'a' && h === 12) h = 0
  return h < 24 && min < 60 ? h * 60 + min : null
}

/**
 * Which slot is booked. `booked` is the time itself ("10am" matches a "10:00" slot); a time that
 * isn't listed is added in order. A number is a 1-based slot (older documents). Never an index the
 * AI has to count.
 */
export function bookedSlot(slots: string[], booked: string | number | undefined, max = 5) {
  if (typeof booked === 'number' && Number.isFinite(booked))
    return { slots, index: Math.min(slots.length, Math.max(1, Math.round(booked))) - 1 }
  const want = typeof booked === 'string' ? booked.trim() : ''
  if (!want) return { slots, index: Math.min(1, slots.length - 1) }
  const wm = parseClock(want)
  const at = slots.findIndex(
    (s) => s.trim().toLowerCase() === want.toLowerCase() || (wm !== null && parseClock(s) === wm),
  )
  if (at >= 0) return { slots, index: at }
  // Not listed: insert it where it belongs in time (or at the end), keeping at most `max` slots.
  const list = [...slots, want]
  if (wm !== null) list.sort((a, b) => (parseClock(a) ?? 1e9) - (parseClock(b) ?? 1e9))
  let index = list.indexOf(want)
  while (list.length > max) {
    const drop = index === 0 ? list.length - 1 : 0
    list.splice(drop, 1)
    if (drop < index) index--
  }
  return { slots: list, index }
}

/** "9:00–12:00", "9am to 12", "9am - 12pm" → the two ends (null if `s` is not a range of times). */
export function parseClockRange(s: string): { from: string; to: string; a: number; b: number } | null {
  const parts = s.split(/\s*(?:–|—|-|\bto\b|\buntil\b|\btill\b)\s*/i).filter(Boolean)
  if (parts.length !== 2) return null
  const [from, to] = parts as [string, string]
  const a = parseClock(from)
  let b = parseClock(to)
  if (a === null || b === null) return null
  // "9am to 12" means noon, "2 to 4pm" stays afternoon: an end before the start is 12h later.
  if (b <= a && b + 12 * 60 > a && b + 12 * 60 < 24 * 60) b += 12 * 60
  return b > a ? { from, to, a, b } : null
}

/**
 * Which slots are booked: one slot for a time ("10am"), a block of slots for a range ("9am to 12").
 * Times not listed are added in order. Returns the slots to show and the booked rows (inclusive).
 */
export function bookedRows(slots: string[], booked: string | number | undefined, max = 5) {
  const range = typeof booked === 'string' ? parseClockRange(booked) : null
  if (!range) {
    const one = bookedSlot(slots, booked, max)
    return { slots: one.slots, from: one.index, to: one.index, label: one.slots[one.index] ?? '' }
  }
  const start = bookedSlot(slots, range.from, max)
  const list = start.slots
  let to = start.index
  for (let i = start.index + 1; i < list.length; i++) {
    const m = parseClock(list[i]!)
    if (m !== null && m < range.b) to = i
    else break
  }
  // Written like the slots: "9:00 – 12:00" if they use h:mm, otherwise as the script said it.
  const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
  const label = list.some((x) => /:\d\d/.test(x)) ? `${hm(range.a)} – ${hm(range.b)}` : `${range.from} – ${range.to}`
  return { slots: list, from: start.index, to, label }
}

// ── Timing ───────────────────────────────────────────────────────
/** Progress 0→1 of a step that starts at `at` seconds and lasts `len`. */
export const step = (t: number, at: number, len: number) => clamp01((t - at) / Math.max(1e-6, len))
/** Eased entrance with overshoot (pops). */
export const popIn = (t: number, at: number, len = 0.45) => easeOutBack(step(t, at, len))
export const slideIn = (t: number, at: number, len = 0.5) => easeOutCubic(step(t, at, len))
/** Fade the whole graphic out over the last `len` seconds (not when a transition takes it out). */
export const outro = (env: MotionEnv, len = 0.35) => (env.exit === false ? 1 : 1 - step(env.t, env.dur - len, len))
/** The card's own entrance, 0→1 (already in when a transition brings it in). */
export const cardIn = (env: MotionEnv, len = 0.45) => (env.enter === false ? 1 : slideIn(env.t, 0, len))

// ── Colour ───────────────────────────────────────────────────────
function rgb(color: string): [number, number, number] {
  // Accept what tint()/alpha() produce as well as hex, so contrast checks work on derived colours.
  const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color)
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3])]
  let h = color.replace('#', '')
  if (h.length === 3 || h.length === 4)
    h = h
      .slice(0, 3)
      .split('')
      .map((c) => c + c)
      .join('')
  const n = Number.parseInt(h.slice(0, 6), 16)
  return Number.isNaN(n) ? [99, 102, 241] : [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
export const luma = (c: string) => {
  const [r, g, b] = rgb(c)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}
/** Readable text colour on a fill. */
export const onColor = (fill: string) => (luma(fill) > 0.62 ? '#0b0f19' : '#ffffff')
export const alpha = (c: string, a: number) => {
  const [r, g, b] = rgb(c)
  return `rgba(${r},${g},${b},${a})`
}
/** Mix a colour with white (amt > 0) or black (amt < 0). */
export function tint(c: string, amt: number) {
  const [r, g, b] = rgb(c)
  const to = amt > 0 ? 255 : 0
  const k = Math.abs(amt)
  const m = (x: number) => Math.round(x + (to - x) * k)
  return `rgb(${m(r)},${m(g)},${m(b)})`
}

// ── Shapes ───────────────────────────────────────────────────────
export function rrect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** A soft-shadowed card. */
export function card(
  ctx: Ctx2D,
  x: number,
  y: number,
  w: number,
  h: number,
  o: { r: number; fill: string; shadow?: number },
) {
  ctx.save()
  if (o.shadow !== 0) {
    ctx.shadowColor = 'rgba(0,0,0,0.28)'
    ctx.shadowBlur = o.shadow ?? h * 0.06
    ctx.shadowOffsetY = (o.shadow ?? h * 0.06) * 0.3
  }
  ctx.fillStyle = o.fill
  rrect(ctx, x, y, w, h, o.r)
  ctx.fill()
  ctx.restore()
}

/** A tick drawn progressively (p 0→1) inside a filled circle. */
export function check(ctx: Ctx2D, cx: number, cy: number, r: number, p: number, fill: string) {
  if (p <= 0) return
  ctx.save()
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.arc(cx, cy, r * easeOutBack(clamp01(p * 1.6)), 0, Math.PI * 2)
  ctx.fill()
  const k = clamp01((p - 0.3) / 0.7)
  if (k > 0) {
    const pts: [number, number][] = [
      [cx - r * 0.45, cy + r * 0.02],
      [cx - r * 0.12, cy + r * 0.34],
      [cx + r * 0.5, cy - r * 0.32],
    ]
    const seg1 = Math.hypot(pts[1]![0] - pts[0]![0], pts[1]![1] - pts[0]![1])
    const seg2 = Math.hypot(pts[2]![0] - pts[1]![0], pts[2]![1] - pts[1]![1])
    const d = k * (seg1 + seg2)
    ctx.strokeStyle = onColor(fill)
    ctx.lineWidth = r * 0.22
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(...pts[0]!)
    if (d <= seg1) {
      const f = d / seg1
      ctx.lineTo(pts[0]![0] + (pts[1]![0] - pts[0]![0]) * f, pts[0]![1] + (pts[1]![1] - pts[0]![1]) * f)
    } else {
      ctx.lineTo(...pts[1]!)
      const f = (d - seg1) / seg2
      ctx.lineTo(pts[1]![0] + (pts[2]![0] - pts[1]![0]) * f, pts[1]![1] + (pts[2]![1] - pts[1]![1]) * f)
    }
    ctx.stroke()
  }
  ctx.restore()
}

/** Three bouncing dots (someone is typing). */
export function typing(ctx: Ctx2D, cx: number, cy: number, size: number, t: number, color: string) {
  ctx.save()
  ctx.fillStyle = color
  for (let i = 0; i < 3; i++) {
    const b = Math.max(0, Math.sin((t * 7 - i * 0.7) % (Math.PI * 2)))
    ctx.beginPath()
    ctx.arc(cx + (i - 1) * size * 1.6, cy - b * size * 0.6, size * 0.5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

// ── Text ─────────────────────────────────────────────────────────
export const font = (weight: number, size: number, family: string) =>
  `${weight} ${Math.max(1, Math.round(size))}px "${family}", "Geist Variable", system-ui, sans-serif`

/** Largest size ≤ `size` at which `str` fits in `maxW` on one line. */
export function fitSize(ctx: Ctx2D, str: string, maxW: number, size: number, weight: number, family: string) {
  ctx.font = font(weight, size, family)
  const w = ctx.measureText(str).width
  return w <= maxW || w === 0 ? size : Math.max(size * 0.45, (size * maxW) / w)
}

/** Greedy word wrap, at most `maxLines` (the last line gets an ellipsis if cut). */
export function wrap(ctx: Ctx2D, str: string, maxW: number, maxLines = 3) {
  const words = str.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (ctx.measureText(next).width <= maxW || !cur) cur = next
    else {
      lines.push(cur)
      cur = w
    }
  }
  if (cur) lines.push(cur)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    kept[maxLines - 1] = `${kept[maxLines - 1]!.replace(/\s*\S*$/, '')}…`
    return kept
  }
  return lines
}

/** Text revealed character by character (p 0→1). */
export const typed = (str: string, p: number) => [...str].slice(0, Math.ceil([...str].length * clamp01(p))).join('')

// ── App tiles ────────────────────────────────────────────────────
const iconPaths = new Map<string, Path2D>()
function iconPath(d: string) {
  let p = iconPaths.get(d)
  if (!p) {
    p = new Path2D(d)
    iconPaths.set(d, p)
  }
  return p
}

/** A bare icon name ("moon") that is not a brand slug means the icon ("icon:moon"). */
export function asIconRef(ref: string) {
  if (!ref || ref.startsWith('asset:') || isGlyphRef(ref) || brandIcon(ref)) return ref
  return resolveGlyph(ref) ? `icon:${ref}` : ref
}

/** Human name for an icon ref (for labels). */
export function iconName(ref: string) {
  if (ref.startsWith('asset:')) return ''
  if (isGlyphRef(ref))
    return (resolveGlyph(ref) ?? ref.slice(5)).replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
  return brandIcon(ref)?.title ?? ref.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/**
 * An app tile: the brand logo on its colour (rounded square like a phone icon), an uploaded image,
 * or a neutral letter tile when the brand isn't in the set.
 */
export function appTile(env: MotionEnv, ref0: string, cx: number, cy: number, size: number, fallback = '') {
  const { ctx } = env
  const ref = asIconRef(ref0)
  const x = cx - size / 2
  const y = cy - size / 2
  const r = size * 0.23
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.3)'
  ctx.shadowBlur = size * 0.12
  ctx.shadowOffsetY = size * 0.04
  if (ref.startsWith('asset:')) {
    const img = env.image(ref.slice(6))
    ctx.fillStyle = '#ffffff'
    rrect(ctx, x, y, size, size, r)
    ctx.fill()
    ctx.shadowColor = 'transparent'
    if (img) {
      ctx.save()
      rrect(ctx, x, y, size, size, r)
      ctx.clip()
      const k = Math.min((size * 0.84) / img.width, (size * 0.84) / img.height)
      const w = img.width * k
      const h = img.height * k
      ctx.drawImage(img.image, cx - w / 2, cy - h / 2, w, h)
      ctx.restore()
    }
    ctx.restore()
    return
  }
  if (isGlyphRef(ref) && resolveGlyph(ref)) {
    // A general icon on the brand colour.
    ctx.fillStyle = env.accent
    rrect(ctx, x, y, size, size, r)
    ctx.fill()
    ctx.shadowColor = 'transparent'
    drawGlyph(ctx, ref, cx, cy, size * 0.56, onColor(env.accent))
    ctx.restore()
    return
  }
  const icon = brandIcon(ref)
  const fill = icon ? `#${icon.hex}` : tint(env.accent, -0.1)
  ctx.fillStyle = fill
  rrect(ctx, x, y, size, size, r)
  ctx.fill()
  ctx.shadowColor = 'transparent'
  const fg = onColor(fill)
  if (icon) {
    const k = (size * 0.58) / 24
    ctx.translate(cx - 12 * k, cy - 12 * k)
    ctx.scale(k, k)
    ctx.fillStyle = fg
    ctx.fill(iconPath(icon.path))
  } else {
    ctx.fillStyle = fg
    ctx.font = font(800, size * 0.5, env.heading)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText((iconName(ref)[0] ?? fallback[0] ?? '•').toUpperCase(), cx, cy + size * 0.03)
  }
  ctx.restore()
}

/** Asset ids referenced by icon refs (so exports and cloud render load them). */
export const iconAssetIds = (refs: string[]) => refs.filter((r) => r.startsWith('asset:')).map((r) => r.slice(6))

/**
 * A soft round badge holding an icon in the accent colour (lists, stats, cards). Brand logos and
 * uploaded images fall back to an app tile, so any ref works.
 */
export function glyphBadge(env: MotionEnv, ref0: string, cx: number, cy: number, size: number) {
  const { ctx } = env
  const ref = asIconRef(ref0)
  if (!isGlyphRef(ref) || !resolveGlyph(ref)) {
    if (ref) appTile(env, ref, cx, cy, size)
    return
  }
  ctx.save()
  ctx.fillStyle = alpha(env.accent, 0.14)
  ctx.beginPath()
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2)
  ctx.fill()
  drawGlyph(ctx, ref, cx, cy, size * 0.54, env.accent)
  ctx.restore()
}

// ── Figures ──────────────────────────────────────────────────────
/** "92%", "$1.2M", "10,000+", "3x": the number and what surrounds it, so it can count up. */
export function parseFigure(s: string): { pre: string; n: number; post: string; dp: number; sep: boolean } | null {
  const m = /^(\D*?)(-?\d[\d,]*(?:\.\d+)?)(.*)$/.exec(s.trim())
  if (!m) return null
  const raw = m[2]!
  const n = Number(raw.replace(/,/g, ''))
  if (!Number.isFinite(n)) return null
  return { pre: m[1]!, n, post: m[3]!, dp: raw.includes('.') ? raw.split('.')[1]!.length : 0, sep: raw.includes(',') }
}

/** The figure part-way through counting up (p 0→1); the exact text at p = 1. */
export function countUp(s: string, p: number) {
  const f = parseFigure(s)
  if (!f || p >= 1) return s
  const v = f.n * clamp01(p)
  const num = v.toFixed(f.dp)
  const shown = f.sep
    ? Number(num).toLocaleString('en-US', { minimumFractionDigits: f.dp, maximumFractionDigits: f.dp })
    : num
  return `${f.pre}${shown}${f.post}`
}
