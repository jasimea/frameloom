import { z } from 'zod'

/** All times in the project document are integer microseconds. */
export const US = 1_000_000
export const sec = (s: number) => Math.round(s * US)
export const toSec = (us: number) => us / US

export const SCHEMA_VERSION = 1

// ── Assets ────────────────────────────────────────────────────────
export const AssetKind = z.enum(['video', 'audio', 'image'])
export type AssetKind = z.infer<typeof AssetKind>

export const Asset = z.object({
  id: z.string(),
  kind: AssetKind,
  name: z.string(),
  mime: z.string(),
  size: z.number().int().nonnegative(),
  /** Microseconds; 0 for images. */
  duration: z.number().int().nonnegative(),
  width: z.number().int().nonnegative().default(0),
  height: z.number().int().nonnegative().default(0),
  hasAudio: z.boolean().default(false),
  hasVideo: z.boolean().default(false),
})
export type Asset = z.infer<typeof Asset>

// ── Clip building blocks ──────────────────────────────────────────
export const Transform = z.object({
  /** Offset from canvas centre, in canvas pixels. */
  x: z.number().default(0),
  y: z.number().default(0),
  scale: z.number().positive().default(1),
  rotation: z.number().default(0),
  opacity: z.number().min(0).max(1).default(1),
})
export type Transform = z.infer<typeof Transform>
export const defaultTransform = (): Transform => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 })

export const Adjust = z.object({
  brightness: z.number().min(-100).max(100).default(0),
  contrast: z.number().min(-100).max(100).default(0),
  saturation: z.number().min(-100).max(100).default(0),
})
export type Adjust = z.infer<typeof Adjust>
export const defaultAdjust = (): Adjust => ({ brightness: 0, contrast: 0, saturation: 0 })

export const TextStyle = z.object({
  fontFamily: z.string().default('Geist Variable'),
  fontSize: z.number().positive().default(72),
  fontWeight: z.number().int().min(100).max(900).default(700),
  color: z.string().default('#ffffff'),
  align: z.enum(['left', 'center', 'right']).default('center'),
  background: z.string().nullable().default(null),
  strokeColor: z.string().nullable().default(null),
  strokeWidth: z.number().nonnegative().default(0),
  shadow: z.boolean().default(true),
  uppercase: z.boolean().default(false),
  /** Max text box width as a fraction of canvas width. */
  maxWidth: z.number().min(0.1).max(1).default(0.86),
})
export type TextStyle = z.infer<typeof TextStyle>

// ── Phase 4: looks, motion and compositing ───────────────────────
export const FILTER_IDS = [
  'vivid',
  'warm',
  'cool',
  'mono',
  'noir',
  'vintage',
  'matte',
  'cinematic',
  'teal-orange',
  'dreamy',
  'retro',
  'punch',
] as const
export const FilterId = z.enum(FILTER_IDS)
export type FilterId = z.infer<typeof FilterId>
export const ClipFilter = z.object({ id: FilterId, intensity: z.number().min(0).max(1).default(1) })
export type ClipFilter = z.infer<typeof ClipFilter>

export const EFFECT_KINDS = [
  'blur',
  'vignette',
  'grain',
  'rgb-split',
  'pixelate',
  'shake',
  'zoom-pulse',
  'strobe',
  'scanlines',
  'mirror',
  'invert',
  'glow',
  'letterbox',
] as const
export const EffectKind = z.enum(EFFECT_KINDS)
export type EffectKind = z.infer<typeof EffectKind>
export const ClipEffect = z.object({
  id: z.string(),
  kind: EffectKind,
  intensity: z.number().min(0).max(1).default(0.6),
})
export type ClipEffect = z.infer<typeof ClipEffect>

export const TRANSITION_KINDS = [
  'dissolve',
  'dip-black',
  'dip-white',
  'wipe-left',
  'wipe-right',
  'wipe-up',
  'slide-left',
  'slide-right',
  'push-up',
  'zoom-in',
  'zoom-out',
  'circle',
  'blur',
  'spin',
  // GPU shader transitions (ported from HyperFrames' shader-transitions, Apache-2.0).
  'whip-pan',
  'light-leak',
  'iris',
  'zoom-blur',
  'rgb-split',
  'glitch',
  'flash-white',
  'warp',
  'morph',
  'burn',
  'ripple',
  'swirl',
  'lens',
  'heat',
] as const
export const TransitionKind = z.enum(TRANSITION_KINDS)
export type TransitionKind = z.infer<typeof TransitionKind>
/** Transition from the previous adjacent clip on the same track into this clip, centred on the cut. */
export const Transition = z.object({ kind: TransitionKind, duration: z.number().int().positive() })
export type Transition = z.infer<typeof Transition>

export const ANIM_IN = [
  'fade',
  'pop',
  'slide-up',
  'slide-down',
  'slide-left',
  'slide-right',
  'zoom',
  'spin',
  'typewriter',
  'blur',
] as const
export const ANIM_OUT = [
  'fade',
  'pop',
  'slide-up',
  'slide-down',
  'slide-left',
  'slide-right',
  'zoom',
  'spin',
  'blur',
] as const
export const ANIM_LOOP = ['pulse', 'wiggle', 'float', 'spin', 'blink'] as const
export const ClipAnimation = z.object({
  in: z
    .object({ kind: z.enum(ANIM_IN), duration: z.number().int().positive() })
    .nullable()
    .default(null),
  out: z
    .object({ kind: z.enum(ANIM_OUT), duration: z.number().int().positive() })
    .nullable()
    .default(null),
  loop: z
    .object({ kind: z.enum(ANIM_LOOP), speed: z.number().min(0.1).max(4).default(1) })
    .nullable()
    .default(null),
})
export type ClipAnimation = z.infer<typeof ClipAnimation>
export const defaultAnimation = (): ClipAnimation => ({ in: null, out: null, loop: null })

export const EASINGS = ['linear', 'ease', 'ease-in', 'ease-out', 'hold'] as const
export const Easing = z.enum(EASINGS)
export type Easing = z.infer<typeof Easing>
/** Keyframe time is relative to the clip start (µs); `ease` shapes the segment that starts here. */
export const Keyframe = z.object({ t: z.number().int().nonnegative(), v: z.number(), ease: Easing.default('ease') })
export type Keyframe = z.infer<typeof Keyframe>
export const KEYFRAME_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity'] as const
export type KeyframeProp = (typeof KEYFRAME_PROPS)[number]
export const Keyframes = z
  .object({
    x: z.array(Keyframe).optional(),
    y: z.array(Keyframe).optional(),
    scale: z.array(Keyframe).optional(),
    rotation: z.array(Keyframe).optional(),
    opacity: z.array(Keyframe).optional(),
  })
  .default({})
export type Keyframes = z.infer<typeof Keyframes>

export const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'soft-light',
  'hard-light',
  'difference',
] as const
export const BlendMode = z.enum(BLEND_MODES)
export type BlendMode = z.infer<typeof BlendMode>

export const MASK_SHAPES = ['circle', 'rect', 'rounded', 'heart', 'star', 'split'] as const
export const Mask = z.object({
  shape: z.enum(MASK_SHAPES),
  /** Size as a fraction of the clip's box. */
  width: z.number().min(0.05).max(2).default(0.7),
  height: z.number().min(0.05).max(2).default(0.7),
  /** Offset of the mask centre within the box, as a fraction of the box. */
  x: z.number().min(-1).max(1).default(0),
  y: z.number().min(-1).max(1).default(0),
  feather: z.number().min(0).max(1).default(0.1),
  invert: z.boolean().default(false),
})
export type Mask = z.infer<typeof Mask>

export const Background = z.object({
  mode: z.enum(['remove', 'chroma']),
  /** Chroma key colour. */
  color: z.string().default('#00ff00'),
  /** 0–1: how far from the key colour still counts as background. */
  similarity: z.number().min(0).max(1).default(0.35),
})
export type Background = z.infer<typeof Background>

/** Gain multiplier envelope (clip-relative µs). Used for ducking and manual volume rides. */
export const VolumePoint = z.object({ t: z.number().int().nonnegative(), v: z.number().min(0).max(2) })
export type VolumePoint = z.infer<typeof VolumePoint>

const ClipBase = z.object({
  id: z.string(),
  /** Timeline position. */
  start: z.number().int().nonnegative(),
  duration: z.number().int().positive(),
  name: z.string().default(''),
  transform: Transform,
  fadeIn: z.number().int().nonnegative().default(0),
  fadeOut: z.number().int().nonnegative().default(0),
  animation: ClipAnimation.default(defaultAnimation),
  keyframes: Keyframes,
  blend: BlendMode.default('normal'),
})

export const MediaClip = ClipBase.extend({
  type: z.literal('media'),
  assetId: z.string(),
  /** Source time at the clip's start. */
  inPoint: z.number().int().nonnegative().default(0),
  speed: z.number().min(0.1).max(10).default(1),
  volume: z.number().min(0).max(2).default(1),
  muted: z.boolean().default(false),
  adjust: Adjust,
  filter: ClipFilter.nullable().default(null),
  effects: z.array(ClipEffect).default([]),
  transition: Transition.nullable().default(null),
  mask: Mask.nullable().default(null),
  background: Background.nullable().default(null),
  /** Cover the canvas instead of fitting inside it (smart reframe turns this on). */
  fill: z.boolean().default(false),
  volumeEnvelope: z.array(VolumePoint).default([]),
})
export type MediaClip = z.infer<typeof MediaClip>

export const TextClip = ClipBase.extend({
  type: z.literal('text'),
  text: z.string(),
  style: TextStyle,
  /** Into this title from the one just before it on the same track. */
  transition: Transition.nullable().default(null),
})
export type TextClip = z.infer<typeof TextClip>

// ── Captions & transcripts ───────────────────────────────────────
export const CAPTION_PRESETS = ['bold-pop', 'karaoke', 'minimal', 'boxed', 'neon', 'typewriter'] as const
export const CaptionPreset = z.enum(CAPTION_PRESETS)
export type CaptionPreset = z.infer<typeof CaptionPreset>

export const CaptionStyle = z.object({
  preset: CaptionPreset.default('bold-pop'),
  highlight: z.string().default('#facc15'),
  color: z.string().default('#ffffff'),
  position: z.enum(['top', 'middle', 'bottom']).default('bottom'),
  /** Font size as a fraction of canvas width. */
  size: z.number().min(0.02).max(0.2).default(0.065),
  uppercase: z.boolean().default(false),
  wordsPerLine: z.number().int().min(1).max(12).default(3),
})
export type CaptionStyle = z.infer<typeof CaptionStyle>
export const defaultCaptionStyle = (): CaptionStyle => CaptionStyle.parse({})

/** A caption word; times are relative to the caption clip start (µs). */
export const CaptionWord = z.object({
  text: z.string(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
})
export type CaptionWord = z.infer<typeof CaptionWord>

export const CaptionClip = ClipBase.extend({
  type: z.literal('caption'),
  words: z.array(CaptionWord),
})
export type CaptionClip = z.infer<typeof CaptionClip>

/** Transcript of an asset in source time: [text, startUs, endUs]. */
export const TranscriptWord = z.tuple([z.string(), z.number().int().nonnegative(), z.number().int().nonnegative()])
export type TranscriptWord = z.infer<typeof TranscriptWord>
export const Transcript = z.object({
  language: z.string(),
  engine: z.string(),
  words: z.array(TranscriptWord),
})
export type Transcript = z.infer<typeof Transcript>

// ── Stickers ──────────────────────────────────────────────────────
/** `emoji:<char>` or `shape:<id>` from the sticker catalog. */
export const StickerClip = ClipBase.extend({
  type: z.literal('sticker'),
  sticker: z.string(),
  color: z.string().default('#facc15'),
  transition: Transition.nullable().default(null),
})
export type StickerClip = z.infer<typeof StickerClip>

// ── Motion graphics ───────────────────────────────────────────────
/**
 * An animated template drawn by the engine (app grid, chat, calendar card…). `params` are validated
 * by the template itself, tolerantly, so documents from newer or older template versions still load.
 */
export const MotionClip = ClipBase.extend({
  type: z.literal('motion'),
  template: z.string().min(1).max(60),
  params: z.record(z.string(), z.json()).default({}),
  /** Into this graphic from the one (graphic, title or sticker) just before it on the same track. */
  transition: Transition.nullable().default(null),
})
export type MotionClip = z.infer<typeof MotionClip>

export const Clip = z.discriminatedUnion('type', [MediaClip, TextClip, CaptionClip, StickerClip, MotionClip])
export type Clip = z.infer<typeof Clip>

// ── Tracks & project ──────────────────────────────────────────────
export const TrackKind = z.enum(['video', 'overlay', 'text', 'caption', 'audio'])
export type TrackKind = z.infer<typeof TrackKind>

export const Track = z.object({
  id: z.string(),
  kind: TrackKind,
  name: z.string(),
  muted: z.boolean().default(false),
  hidden: z.boolean().default(false),
  locked: z.boolean().default(false),
  clips: z.array(Clip),
})
export type Track = z.infer<typeof Track>

export const Canvas = z.object({
  width: z.number().int().min(16).max(7680),
  height: z.number().int().min(16).max(7680),
  fps: z.number().int().min(1).max(120),
  background: z.string().default('#000000'),
})
export type Canvas = z.infer<typeof Canvas>

export const FaceSample = z.tuple([z.number().int().nonnegative(), z.number(), z.number(), z.number(), z.number()])
export type FaceSample = z.infer<typeof FaceSample>

export const Project = z.object({
  version: z.literal(SCHEMA_VERSION),
  id: z.string(),
  name: z.string(),
  canvas: Canvas,
  assets: z.record(z.string(), Asset),
  /** Bottom → top. Rendered in this order; audio tracks render no pixels. */
  tracks: z.array(Track),
  /** Keyed by asset id. */
  transcripts: z.record(z.string(), Transcript).default({}),
  /**
   * Faces found in each video asset, sampled through it: [source µs, x, y, w, h], the box as 0–1
   * fractions of the frame. Overlays keep clear of them. Worked out by the app, not authored.
   */
  faces: z.record(z.string(), z.array(FaceSample)).default({}),
  captionStyle: CaptionStyle.default(defaultCaptionStyle),
  /** Brand kit applied to this project (a snapshot, so the editor works offline). */
  brand: z
    .object({
      kitId: z.string(),
      name: z.string(),
      colors: z.array(z.string()).default([]),
      headingFont: z.string().default('Geist Variable'),
      bodyFont: z.string().default('Geist Variable'),
      /** How the brand talks (used by the AI assistant). */
      voice: z.string().default(''),
      /** The logo watermark, kept over the whole video as it grows (null: none). */
      logo: z
        .object({
          assetId: z.string(),
          position: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']),
          opacity: z.number().min(0).max(1),
          size: z.number().min(0.01).max(1),
        })
        .nullable()
        .default(null),
    })
    .nullable()
    .default(null),
  /** Detected beats per audio asset, in source µs. */
  beats: z.record(z.string(), z.array(z.number().int().nonnegative())).default({}),
})
export type Project = z.infer<typeof Project>

// ── Presets ───────────────────────────────────────────────────────
export const ASPECTS = {
  '9:16': { width: 1080, height: 1920, label: 'Vertical 9:16' },
  '16:9': { width: 1920, height: 1080, label: 'Landscape 16:9' },
  '1:1': { width: 1080, height: 1080, label: 'Square 1:1' },
  '4:5': { width: 1080, height: 1350, label: 'Portrait 4:5' },
} as const
export type AspectKey = keyof typeof ASPECTS

export function aspectOf(c: Pick<Canvas, 'width' | 'height'>): AspectKey | 'custom' {
  for (const [k, v] of Object.entries(ASPECTS)) if (v.width * c.height === v.height * c.width) return k as AspectKey
  return 'custom'
}

export function emptyProject(id: string, name: string, aspect: AspectKey = '9:16', fps = 30): Project {
  const a = ASPECTS[aspect]
  return {
    version: SCHEMA_VERSION,
    id,
    name,
    canvas: { width: a.width, height: a.height, fps, background: '#000000' },
    assets: {},
    transcripts: {},
    faces: {},
    captionStyle: defaultCaptionStyle(),
    beats: {},
    brand: null,
    tracks: [
      { id: 'video-main', kind: 'video', name: 'Video', muted: false, hidden: false, locked: false, clips: [] },
      { id: 'text-1', kind: 'text', name: 'Text', muted: false, hidden: false, locked: false, clips: [] },
      { id: 'audio-1', kind: 'audio', name: 'Audio', muted: false, hidden: false, locked: false, clips: [] },
    ],
  }
}

/** Validate + fill defaults. Throws on invalid input. */
export function parseProject(input: unknown): Project {
  return Project.parse(input)
}
