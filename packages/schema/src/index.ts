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

const ClipBase = z.object({
  id: z.string(),
  /** Timeline position. */
  start: z.number().int().nonnegative(),
  duration: z.number().int().positive(),
  name: z.string().default(''),
  transform: Transform,
  fadeIn: z.number().int().nonnegative().default(0),
  fadeOut: z.number().int().nonnegative().default(0),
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
})
export type MediaClip = z.infer<typeof MediaClip>

export const TextClip = ClipBase.extend({
  type: z.literal('text'),
  text: z.string(),
  style: TextStyle,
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

export const Clip = z.discriminatedUnion('type', [MediaClip, TextClip, CaptionClip])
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
  captionStyle: CaptionStyle.default(defaultCaptionStyle),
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
    captionStyle: defaultCaptionStyle(),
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
