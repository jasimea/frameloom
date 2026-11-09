import type { Project } from '@frameloom/schema'
import type { z } from 'zod'
import type { Ctx2D, FrameImage } from '../render'

/**
 * A motion-graphic template: a deterministic animation drawn from params at time t. Templates are
 * the app's reusable "skills": the AI picks one and fills its params; people edit them by hand.
 */

/** How the inspector edits a param (and how the AI is told about it). */
export type MotionField =
  | { key: string; label: string; kind: 'text'; max?: number }
  | { key: string; label: string; kind: 'number'; min: number; max: number; step?: number }
  | { key: string; label: string; kind: 'color' }
  | { key: string; label: string; kind: 'enum'; options: readonly { value: string; label: string }[] }
  /** A logo: a brand slug ("whatsapp") or an uploaded image ("asset:<id>"). */
  | { key: string; label: string; kind: 'icon' }
  | { key: string; label: string; kind: 'icons'; max: number }
  | { key: string; label: string; kind: 'list'; max: number; item: string }
  /** A list of small records (chat messages, notifications, sheet rows). */
  | { key: string; label: string; kind: 'records'; max: number; fields: readonly MotionField[] }

export interface MotionEnv {
  ctx: Ctx2D
  p: Project
  /** Seconds since the clip started, and the clip length. */
  t: number
  dur: number
  /** Unscaled box (project pixels), centred on the origin. Full-frame templates get the canvas. */
  w: number
  h: number
  /** Short edge of the canvas: the unit every size derives from. */
  s: number
  accent: string
  /** True when the accent came from the clip or the brand kit (not the template default). */
  customAccent: boolean
  heading: string
  body: string
  /**
   * False while a transition brings this graphic in (or takes it out): the transition does the
   * movement, so the card skips its own entrance (or exit).
   */
  enter: boolean
  exit: boolean
  /** Decoded image for an uploaded logo (null until loaded, or when missing). */
  image: (assetId: string) => FrameImage | null
}

/** What a moment of a graphic sounds like (see sound-design.ts for the sounds and their timing). */
export type SfxRole = 'tick' | 'pop' | 'land' | 'confirm' | 'ding' | 'bell' | 'knock' | 'key' | 'hit'

export interface MotionTemplate<P = Record<string, unknown>> {
  id: string
  label: string
  category: 'apps' | 'chat' | 'data' | 'lists' | 'brand'
  /** One line for the AI and the gallery: when to use it. */
  summary: string
  params: z.ZodType<P>
  fields: readonly MotionField[]
  /** Seconds. */
  defaultDuration: number
  /**
   * A list whose items appear one by one, and the words to listen for in each (so script-to-video
   * can time them to the voiceover through the `cues` param).
   */
  reveal?: { key: string; say: (item: unknown) => string }
  /** The param holding the graphic's own heading, cleared when the scene already has a title. */
  heading?: string
  /** Params that must be non-empty for the graphic to make sense (e.g. the logos of an app grid). */
  requires?: readonly string[]
  /** 'box' sits inside the frame like a card; 'full' covers the whole canvas. */
  layout: 'box' | 'full'
  /** Untransformed size in project pixels (ignored for 'full'). */
  size: (p: Project, params: P) => { w: number; h: number }
  draw: (env: MotionEnv, params: P) => void
  /**
   * Its beats for sound design, in seconds from its start, on the same timing as draw(): items
   * landing, a count finishing, a booking confirmed. Leave out for none beyond its arrival.
   */
  sounds?: (params: P, dur: number) => { t: number; role: SfxRole }[]
}
