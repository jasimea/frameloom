import type {
  ClipAnimation,
  ClipEffect,
  ClipFilter,
  Easing,
  EffectKind,
  FilterId,
  Keyframe,
  KeyframeProp,
  Keyframes,
  Transform,
  TransitionKind,
} from '@frameloom/schema'
import { ANIM_IN, ANIM_LOOP, ANIM_OUT } from '@frameloom/schema'

/**
 * Catalogs and pure maths shared by the renderer, the editor panels and the AI tools:
 * filter presets, effects, transitions, clip animations, stickers and keyframe interpolation.
 */

// ── Easing ───────────────────────────────────────────────────────
export const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
export const smoothstep = (x: number) => {
  const t = clamp01(x)
  return t * t * (3 - 2 * t)
}
export const easeOutCubic = (x: number) => 1 - (1 - clamp01(x)) ** 3
export const easeOutBack = (x: number) => {
  const t = clamp01(x)
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2
}

export function ease(kind: Easing, x: number) {
  const t = clamp01(x)
  switch (kind) {
    case 'linear':
      return t
    case 'ease':
      return smoothstep(t)
    case 'ease-in':
      return t * t
    case 'ease-out':
      return 1 - (1 - t) * (1 - t)
    case 'hold':
      return 0
  }
}

// ── Keyframes ────────────────────────────────────────────────────
/** Value of a keyframed property at clip-relative time `rel` (µs), or `base` if it has no keyframes. */
export function keyValue(keys: Keyframe[] | undefined, rel: number, base: number) {
  if (!keys?.length) return base
  if (rel <= keys[0]!.t) return keys[0]!.v
  const last = keys[keys.length - 1]!
  if (rel >= last.t) return last.v
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!
    const b = keys[i + 1]!
    if (rel >= a.t && rel < b.t) return a.v + (b.v - a.v) * ease(a.ease, (rel - a.t) / Math.max(1, b.t - a.t))
  }
  return last.v
}

/** Clip transform at clip-relative time, with keyframes applied. */
export function keyedTransform(base: Transform, keys: Keyframes | undefined, rel: number): Transform {
  if (!keys) return base
  return {
    x: keyValue(keys.x, rel, base.x),
    y: keyValue(keys.y, rel, base.y),
    scale: Math.max(0.01, keyValue(keys.scale, rel, base.scale)),
    rotation: keyValue(keys.rotation, rel, base.rotation),
    opacity: clamp01(keyValue(keys.opacity, rel, base.opacity)),
  }
}

/** Insert or replace a keyframe (keys stay sorted; within 1 frame counts as the same key). */
export function upsertKey(keys: Keyframe[], t: number, v: number, tolerance = 20_000, easing: Easing = 'ease') {
  const at = keys.findIndex((k) => Math.abs(k.t - t) <= tolerance)
  if (at >= 0) keys[at] = { ...keys[at]!, v }
  else {
    keys.push({ t: Math.max(0, Math.round(t)), v, ease: easing })
    keys.sort((a, b) => a.t - b.t)
  }
  return keys
}

export function keyAt(keys: Keyframe[] | undefined, t: number, tolerance = 20_000) {
  return keys?.find((k) => Math.abs(k.t - t) <= tolerance) ?? null
}

/** Split keyframes at clip-relative `at`: left keeps [0, at], right gets [at, …] re-based to 0. */
export function splitKeyframes(keys: Keyframes, at: number): [Keyframes, Keyframes] {
  const left: Keyframes = {}
  const right: Keyframes = {}
  for (const prop of Object.keys(keys) as KeyframeProp[]) {
    const list = keys[prop]
    if (!list?.length) continue
    const mid = keyValue(list, at, 0)
    const l = list.filter((k) => k.t < at)
    const r = list.filter((k) => k.t > at).map((k) => ({ ...k, t: k.t - at }))
    const easeAt = [...list].reverse().find((k) => k.t <= at)?.ease ?? 'ease'
    left[prop] = [...l, { t: at, v: mid, ease: easeAt }]
    right[prop] = [{ t: 0, v: mid, ease: easeAt }, ...r]
  }
  return [left, right]
}

/** Shift keyframes when a clip's start is trimmed by `delta` µs (positive = later start). */
export function shiftKeyframes(keys: Keyframes, delta: number) {
  for (const prop of Object.keys(keys) as KeyframeProp[]) {
    const list = keys[prop]
    if (!list?.length) continue
    const v0 = keyValue(list, delta, 0)
    const kept = list.filter((k) => k.t > delta).map((k) => ({ ...k, t: k.t - delta }))
    keys[prop] =
      delta > 0 ? [{ t: 0, v: v0, ease: 'ease' as const }, ...kept] : list.map((k) => ({ ...k, t: k.t - delta }))
  }
}

// ── Filters (colour presets) ─────────────────────────────────────
type FilterFn = 'saturate' | 'contrast' | 'brightness' | 'sepia' | 'grayscale' | 'hue-rotate'
const IDENTITY: Record<FilterFn, number> = {
  saturate: 1,
  contrast: 1,
  brightness: 1,
  sepia: 0,
  grayscale: 0,
  'hue-rotate': 0,
}
export interface FilterPreset {
  id: FilterId
  label: string
  fns: [FilterFn, number][]
  tint?: { color: string; mode: GlobalCompositeOperation; alpha: number }
}

export const FILTERS: FilterPreset[] = [
  {
    id: 'vivid',
    label: 'Vivid',
    fns: [
      ['saturate', 1.45],
      ['contrast', 1.08],
    ],
  },
  {
    id: 'warm',
    label: 'Warm',
    fns: [
      ['sepia', 0.22],
      ['saturate', 1.2],
      ['brightness', 1.03],
    ],
    tint: { color: '#ff9a3c', mode: 'soft-light', alpha: 0.22 },
  },
  {
    id: 'cool',
    label: 'Cool',
    fns: [
      ['hue-rotate', -8],
      ['saturate', 1.05],
    ],
    tint: { color: '#3c8cff', mode: 'soft-light', alpha: 0.25 },
  },
  {
    id: 'mono',
    label: 'Mono',
    fns: [
      ['grayscale', 1],
      ['contrast', 1.08],
    ],
  },
  {
    id: 'noir',
    label: 'Noir',
    fns: [
      ['grayscale', 1],
      ['contrast', 1.45],
      ['brightness', 0.9],
    ],
  },
  {
    id: 'vintage',
    label: 'Vintage',
    fns: [
      ['sepia', 0.45],
      ['contrast', 0.9],
      ['saturate', 0.85],
    ],
    tint: { color: '#f6c98a', mode: 'multiply', alpha: 0.18 },
  },
  {
    id: 'matte',
    label: 'Matte',
    fns: [
      ['contrast', 0.82],
      ['brightness', 1.08],
      ['saturate', 0.8],
    ],
  },
  {
    id: 'cinematic',
    label: 'Cinematic',
    fns: [
      ['contrast', 1.15],
      ['saturate', 0.88],
    ],
    tint: { color: '#1b4a6b', mode: 'soft-light', alpha: 0.35 },
  },
  {
    id: 'teal-orange',
    label: 'Teal & orange',
    fns: [
      ['contrast', 1.1],
      ['saturate', 1.25],
    ],
    tint: { color: '#00a6a6', mode: 'soft-light', alpha: 0.28 },
  },
  {
    id: 'dreamy',
    label: 'Dreamy',
    fns: [
      ['brightness', 1.08],
      ['saturate', 1.15],
      ['contrast', 0.92],
    ],
    tint: { color: '#ffc0e6', mode: 'screen', alpha: 0.14 },
  },
  {
    id: 'retro',
    label: 'Retro',
    fns: [
      ['sepia', 0.3],
      ['hue-rotate', -15],
      ['saturate', 1.35],
    ],
  },
  {
    id: 'punch',
    label: 'Punch',
    fns: [
      ['contrast', 1.3],
      ['saturate', 1.3],
      ['brightness', 0.97],
    ],
  },
]
export const filterPreset = (id: FilterId) => FILTERS.find((f) => f.id === id) ?? null

/** CSS/Canvas filter string for a preset at an intensity (0 = no change). */
export function filterCss(f: ClipFilter | null | undefined) {
  if (!f) return ''
  const preset = filterPreset(f.id)
  if (!preset || f.intensity <= 0) return ''
  return preset.fns
    .map(([fn, v]) => {
      const x = IDENTITY[fn] + (v - IDENTITY[fn]) * f.intensity
      return fn === 'hue-rotate' ? `hue-rotate(${x.toFixed(1)}deg)` : `${fn}(${x.toFixed(3)})`
    })
    .join(' ')
}

// ── Effects ──────────────────────────────────────────────────────
export interface EffectInfo {
  kind: EffectKind
  label: string
  description: string
  /** Needs an offscreen pass (pixel work after drawing). */
  post: boolean
}
export const EFFECTS: EffectInfo[] = [
  { kind: 'blur', label: 'Blur', description: 'Soft focus', post: false },
  { kind: 'vignette', label: 'Vignette', description: 'Darken the edges', post: true },
  { kind: 'grain', label: 'Film grain', description: 'Analog noise', post: true },
  { kind: 'rgb-split', label: 'RGB split', description: 'Glitchy colour fringes', post: true },
  { kind: 'pixelate', label: 'Pixelate', description: 'Chunky pixels', post: true },
  { kind: 'shake', label: 'Shake', description: 'Handheld camera shake', post: false },
  { kind: 'zoom-pulse', label: 'Zoom pulse', description: 'Punch-in on every beat', post: false },
  { kind: 'strobe', label: 'Strobe', description: 'Rhythmic white flashes', post: true },
  { kind: 'scanlines', label: 'VHS', description: 'Scanlines and colour bleed', post: true },
  { kind: 'mirror', label: 'Mirror', description: 'Left half mirrored', post: true },
  { kind: 'invert', label: 'Invert', description: 'Negative colours', post: false },
  { kind: 'glow', label: 'Glow', description: 'Dreamy bloom', post: true },
  { kind: 'letterbox', label: 'Letterbox', description: 'Cinema bars', post: true },
]
export const effectInfo = (k: EffectKind) => EFFECTS.find((e) => e.kind === k)!
export const needsPost = (effects: ClipEffect[]) => effects.some((e) => effectInfo(e.kind).post && e.intensity > 0)

/** Deterministic pseudo-random in [-1, 1] for time-based jitter. */
export function jitter(seed: number) {
  const s = Math.sin(seed * 12.9898) * 43758.5453
  return (s - Math.floor(s)) * 2 - 1
}

/** Pulse envelope (1 on the beat, decaying) for a time in seconds. */
export function pulseAt(sec: number, period = 0.5, beats?: number[]) {
  if (beats?.length) {
    let last = -1
    for (const b of beats) {
      if (b > sec) break
      last = b
    }
    if (last < 0) return 0
    return Math.max(0, 1 - (sec - last) / 0.35) ** 3
  }
  const frac = (sec % period) / period
  return (1 - frac) ** 3
}

// ── Transitions ──────────────────────────────────────────────────
export const TRANSITIONS: { kind: TransitionKind; label: string }[] = [
  { kind: 'dissolve', label: 'Dissolve' },
  { kind: 'dip-black', label: 'Dip to black' },
  { kind: 'dip-white', label: 'Flash' },
  { kind: 'wipe-left', label: 'Wipe left' },
  { kind: 'wipe-right', label: 'Wipe right' },
  { kind: 'wipe-up', label: 'Wipe up' },
  { kind: 'slide-left', label: 'Slide left' },
  { kind: 'slide-right', label: 'Slide right' },
  { kind: 'push-up', label: 'Push up' },
  { kind: 'zoom-in', label: 'Zoom in' },
  { kind: 'zoom-out', label: 'Zoom out' },
  { kind: 'circle', label: 'Circle reveal' },
  { kind: 'blur', label: 'Blur' },
  { kind: 'spin', label: 'Spin' },
  { kind: 'whip-pan', label: 'Whip pan' },
  { kind: 'light-leak', label: 'Light leak' },
  { kind: 'iris', label: 'Glow iris' },
  { kind: 'zoom-blur', label: 'Zoom blur' },
  { kind: 'rgb-split', label: 'RGB split' },
  { kind: 'glitch', label: 'Glitch' },
  { kind: 'flash-white', label: 'White flash' },
  { kind: 'warp', label: 'Warp' },
  { kind: 'morph', label: 'Morph' },
  { kind: 'burn', label: 'Burn' },
  { kind: 'ripple', label: 'Ripple' },
  { kind: 'swirl', label: 'Swirl' },
  { kind: 'lens', label: 'Gravity lens' },
  { kind: 'heat', label: 'Heat shimmer' },
]
export const DEFAULT_TRANSITION_US = 500_000

// ── Clip animations ──────────────────────────────────────────────
export const ANIMATION_LABELS: Record<string, string> = {
  fade: 'Fade',
  pop: 'Pop',
  'slide-up': 'Slide up',
  'slide-down': 'Slide down',
  'slide-left': 'Slide left',
  'slide-right': 'Slide right',
  zoom: 'Zoom',
  spin: 'Spin',
  typewriter: 'Typewriter',
  blur: 'Blur',
  pulse: 'Pulse',
  wiggle: 'Wiggle',
  float: 'Float',
  blink: 'Blink',
}
export { ANIM_IN, ANIM_LOOP, ANIM_OUT }

export interface AnimState {
  dx: number
  dy: number
  scale: number
  rotation: number
  alpha: number
  /** Extra blur in project pixels. */
  blur: number
  /** 0–1 share of characters revealed (typewriter). */
  reveal: number
}

/** Motion from in/out/loop animations at time t for a clip [start, start+duration). */
export function animAt(
  anim: ClipAnimation | undefined,
  start: number,
  duration: number,
  t: number,
  canvas: { width: number; height: number },
): AnimState {
  const s: AnimState = { dx: 0, dy: 0, scale: 1, rotation: 0, alpha: 1, blur: 0, reveal: 1 }
  if (!anim) return s
  const W = canvas.width
  const H = canvas.height
  const apply = (kind: string, e: number) => {
    // e: 0 = hidden/away, 1 = at rest.
    const away = 1 - e
    switch (kind) {
      case 'fade':
        s.alpha *= e
        break
      case 'pop':
        s.scale *= 0.3 + 0.7 * e
        s.alpha *= clamp01(e * 3)
        break
      case 'slide-up':
        s.dy += away * H * 0.12
        s.alpha *= e
        break
      case 'slide-down':
        s.dy -= away * H * 0.12
        s.alpha *= e
        break
      case 'slide-left':
        s.dx += away * W * 0.25
        s.alpha *= e
        break
      case 'slide-right':
        s.dx -= away * W * 0.25
        s.alpha *= e
        break
      case 'zoom':
        s.scale *= 0.2 + 0.8 * e
        s.alpha *= e
        break
      case 'spin':
        s.rotation -= away * 180
        s.scale *= 0.3 + 0.7 * e
        s.alpha *= e
        break
      case 'blur':
        s.blur += away * 24
        s.alpha *= e
        break
      case 'typewriter':
        s.reveal = Math.min(s.reveal, e)
        break
    }
  }
  const rel = t - start
  if (anim.in && rel < anim.in.duration) {
    const p = rel / anim.in.duration
    apply(anim.in.kind, anim.in.kind === 'pop' ? easeOutBack(p) : anim.in.kind === 'typewriter' ? p : easeOutCubic(p))
  }
  const left = start + duration - t
  if (anim.out && left < anim.out.duration) apply(anim.out.kind, easeOutCubic(left / anim.out.duration))
  if (anim.loop) {
    const ph = (rel / 1e6) * anim.loop.speed
    const tau = Math.PI * 2
    switch (anim.loop.kind) {
      case 'pulse':
        s.scale *= 1 + 0.07 * Math.sin(tau * ph)
        break
      case 'wiggle':
        s.rotation += 7 * Math.sin(tau * ph * 1.5)
        break
      case 'float':
        s.dy += H * 0.015 * Math.sin(tau * ph * 0.5)
        break
      case 'spin':
        s.rotation += 180 * ph
        break
      case 'blink':
        s.alpha *= 0.55 + 0.45 * (0.5 + 0.5 * Math.cos(tau * ph))
        break
    }
  }
  return s
}

// ── Stickers ─────────────────────────────────────────────────────
export const EMOJI_STICKERS = [
  '🔥',
  '😂',
  '😍',
  '🤯',
  '😎',
  '🥳',
  '😭',
  '🤔',
  '👀',
  '💯',
  '✨',
  '⭐',
  '❤️',
  '💔',
  '👍',
  '👏',
  '🙌',
  '💪',
  '🎉',
  '🎬',
  '📣',
  '💡',
  '✅',
  '❌',
  '⚠️',
  '➡️',
  '⬆️',
  '💰',
  '🚀',
  '🌈',
  '☕',
  '🍕',
  '🎵',
  '📍',
  '🕒',
  '🛒',
]

export interface ShapeSticker {
  id: string
  label: string
  /** SVG path in a 100×100 box. */
  path?: string
  stroke?: number
  /** Label badge text (drawn on a rounded pill in the sticker colour). */
  badge?: string
}
export const SHAPE_STICKERS: ShapeSticker[] = [
  { id: 'arrow', label: 'Arrow', path: 'M10 42 H62 V24 L92 50 L62 76 V58 H10 Z' },
  { id: 'circle', label: 'Ring', path: 'M50 8 A42 42 0 1 1 49.9 8 Z', stroke: 8 },
  { id: 'star', label: 'Star', path: 'M50 6 L62 38 L96 38 L68 58 L79 92 L50 71 L21 92 L32 58 L4 38 L38 38 Z' },
  {
    id: 'heart',
    label: 'Heart',
    path: 'M50 88 C20 66 4 50 4 30 C4 16 15 6 28 6 C38 6 46 12 50 20 C54 12 62 6 72 6 C85 6 96 16 96 30 C96 50 80 66 50 88 Z',
  },
  {
    id: 'burst',
    label: 'Burst',
    path: 'M50 2 L58 28 L82 12 L72 38 L98 42 L74 56 L92 78 L64 70 L60 98 L48 74 L30 94 L32 66 L4 70 L22 50 L2 32 L30 34 L22 8 L44 26 Z',
  },
  {
    id: 'bubble',
    label: 'Speech bubble',
    path: 'M14 10 H86 Q96 10 96 20 V60 Q96 70 86 70 H40 L22 90 L26 70 H14 Q4 70 4 60 V20 Q4 10 14 10 Z',
  },
  { id: 'check', label: 'Check', path: 'M8 52 L22 38 L40 56 L78 16 L92 30 L40 84 Z' },
  {
    id: 'cross',
    label: 'Cross',
    path: 'M20 6 L50 36 L80 6 L94 20 L64 50 L94 80 L80 94 L50 64 L20 94 L6 80 L36 50 L6 20 Z',
  },
  { id: 'underline', label: 'Underline', path: 'M6 62 Q50 44 94 58', stroke: 9 },
  { id: 'subscribe', label: 'Subscribe', badge: 'SUBSCRIBE' },
  { id: 'new', label: 'New', badge: 'NEW' },
  { id: 'sale', label: 'Sale', badge: 'SALE' },
  { id: 'follow', label: 'Follow', badge: 'LIKE & FOLLOW' },
  { id: 'wow', label: 'Wow', badge: 'WOW!' },
  { id: 'live', label: 'Live', badge: '● LIVE' },
]
export const shapeSticker = (id: string) => SHAPE_STICKERS.find((s) => s.id === id) ?? null
export const STICKER_COLORS = ['#facc15', '#f97316', '#ef4444', '#ffffff', '#0a0a0a', '#4ade80', '#60a5fa', '#f472b6']

export function stickerLabel(sticker: string) {
  if (sticker.startsWith('emoji:')) return sticker.slice(6)
  return shapeSticker(sticker.slice(6))?.label ?? 'Sticker'
}
