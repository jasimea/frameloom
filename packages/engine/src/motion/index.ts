import type { MotionClip, Project } from '@frameloom/schema'
import type { Ctx2D, FrameImage } from '../render'
import { type TimelineWord, timelineWords } from '../transcript'
import { BRAND_ICONS } from './icons'
import { iconAssetIds } from './kit'
import { appGrid } from './templates/app-grid'
import { appMerge } from './templates/app-merge'
import { backdrop } from './templates/backdrop'
import { calendar } from './templates/calendar'
import { customCard } from './templates/card'
import { chart } from './templates/chart'
import { chat } from './templates/chat'
import { checklist } from './templates/checklist'
import { compare } from './templates/compare'
import { endCard } from './templates/end-card'
import { iconList } from './templates/icon-list'
import { notification } from './templates/notification'
import { progress } from './templates/progress'
import { question } from './templates/question'
import { quote } from './templates/quote'
import { sheet } from './templates/sheet'
import { stat } from './templates/stat'
import { steps } from './templates/steps'
import type { MotionTemplate } from './types'

export {
  drawGlyph,
  GLYPH_EXAMPLES,
  GLYPH_NAMES,
  glyphPath,
  isGlyphRef,
  resolveGlyph,
  searchGlyphs,
} from './glyphs'

import { GLYPH_EXAMPLES, resolveGlyph } from './glyphs'

export { BRAND_ICONS, type BrandIcon, brandIcon } from './icons'

import { brandIcon } from './icons'

export { figureStated, statedNumbers } from './figures'
export { asIconRef, iconName } from './kit'

import { figureStated, statedNumbers } from './figures'

export type { MotionEnv, MotionField, MotionTemplate } from './types'

/**
 * The motion-graphics catalog: the app's reusable "skills". Add a template by writing a file in
 * ./templates (params schema with defaults, fields for the inspector, size, draw) and listing it here;
 * the editor gallery, the inspector, the assistant and script-to-video all pick it up from this list.
 */
export const MOTION_TEMPLATES = [
  // For any topic: the shape of an idea (a number, steps, a comparison, a list…).
  stat,
  steps,
  compare,
  iconList,
  checklist,
  quote,
  chart,
  question,
  progress,
  customCard,
  // For particular stories: apps, conversations, bookings, records, alerts.
  appGrid,
  appMerge,
  chat,
  calendar,
  sheet,
  notification,
  // Closing and background.
  endCard,
  backdrop,
] as unknown as readonly MotionTemplate[]

const byId = new Map(MOTION_TEMPLATES.map((t) => [t.id, t]))
export const motionTemplate = (id: string) => byId.get(id)
export const MOTION_TEMPLATE_IDS = MOTION_TEMPLATES.map((t) => t.id)

export const DEFAULT_ACCENT = '#2563eb'

export type MotionParams = MotionClip['params']

/** Params with every gap filled from the template's defaults (never throws). Always plain JSON. */
export function parseMotionParams(id: string, params: unknown): MotionParams {
  const t = byId.get(id)
  if (!t) return {}
  const input = params && typeof params === 'object' && !Array.isArray(params) ? params : {}
  const r = t.params.safeParse(input)
  // Round-trip through JSON: drops undefined (e.g. an unset accent) so documents stay plain data.
  return JSON.parse(JSON.stringify(r.success ? r.data : t.params.parse({}))) as MotionParams
}

/** Default params of a template (used by the gallery and new clips). */
export const motionDefaults = (id: string) => parseMotionParams(id, {})

/** Untransformed size in project pixels. */
export function motionSize(p: Project, clip: Pick<MotionClip, 'template' | 'params'>) {
  const t = byId.get(clip.template)
  if (!t) return { w: 0, h: 0 }
  return t.layout === 'full'
    ? { w: p.canvas.width, h: p.canvas.height }
    : t.size(p, parseMotionParams(clip.template, clip.params))
}

export const isFullFrame = (clip: Pick<MotionClip, 'template'>) => byId.get(clip.template)?.layout === 'full'

/** Uploaded images a motion clip draws (so previews, exports and cloud renders load them). */
export function motionAssetIds(clip: Pick<MotionClip, 'template' | 'params'>): string[] {
  const t = byId.get(clip.template)
  if (!t) return []
  const pr = parseMotionParams(clip.template, clip.params)
  const refs: string[] = []
  const visit = (v: unknown) => {
    if (typeof v === 'string') refs.push(v)
    else if (Array.isArray(v)) v.forEach(visit)
    else if (v && typeof v === 'object') Object.values(v).forEach(visit)
  }
  for (const f of t.fields) if (f.kind === 'icon' || f.kind === 'icons' || f.kind === 'records') visit(pr[f.key])
  return [...new Set(iconAssetIds(refs))]
}

// Spoken words on the timeline, computed once per project version (documents are immutable).
const wordCache = new WeakMap<Project, TimelineWord[]>()
function projectWords(p: Project) {
  let w = wordCache.get(p)
  if (!w) {
    w = timelineWords(p)
    wordCache.set(p, w)
  }
  return w
}
const cueCache = new WeakMap<MotionClip, { words: TimelineWord[]; cues: number[] | undefined }>()

/**
 * When the speech under a motion graphic says each of its list items: graphics added by the
 * assistant or by hand get the same timing as script-to-video, and it follows every edit and move.
 */
export function spokenCues(p: Project, clip: MotionClip): number[] | undefined {
  if (!byId.get(clip.template)?.reveal) return undefined
  const words = projectWords(p)
  const hit = cueCache.get(clip)
  if (hit && hit.words === words) return hit.cues
  const from = clip.start - 300_000
  const to = clip.start + clip.duration
  const local = words
    .filter((w) => w.end > from && w.start < to)
    .map((w) => [w.text, w.start - clip.start, w.end - clip.start] as const)
  const cues = local.length ? narrationCues(clip.template, clip.params, local) : undefined
  cueCache.set(clip, { words, cues })
  return cues
}

/**
 * Draw a motion clip at clip-local time `tUs` with the origin at the clip's centre (the caller has
 * already applied transform, animation, fade and blend).
 */
export function drawMotionClip(
  ctx: Ctx2D,
  p: Project,
  clip: MotionClip,
  tUs: number,
  image: (assetId: string) => FrameImage | null,
  /** A transition is bringing it in / taking it out: skip the card's own entrance / exit. */
  o: { enter?: boolean; exit?: boolean } = {},
) {
  const t = byId.get(clip.template)
  if (!t) return
  const pr = parseMotionParams(clip.template, clip.params)
  // No stored timing (script-to-video stores it): follow the speech under the graphic.
  if (t.reveal && pr.cues === undefined) {
    const cues = spokenCues(p, clip)
    if (cues) pr.cues = cues
  }
  const own = typeof pr.accent === 'string' ? pr.accent : undefined
  const brand = p.brand?.colors?.[0]
  const { w, h } = motionSize(p, clip)
  ctx.save()
  try {
    t.draw(
      {
        ctx,
        p,
        t: Math.max(0, tUs) / 1e6,
        dur: clip.duration / 1e6,
        w,
        h,
        s: Math.min(p.canvas.width, p.canvas.height),
        accent: own ?? brand ?? DEFAULT_ACCENT,
        customAccent: !!(own ?? brand),
        heading: p.brand?.headingFont ?? 'Geist Variable',
        body: p.brand?.bodyFont ?? 'Geist Variable',
        enter: o.enter ?? true,
        exit: o.exit ?? true,
        image,
      },
      pr,
    )
  } finally {
    ctx.restore()
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * Keep a brand logo only if `text` (the request and script) names that brand; uploaded images are
 * always kept. Returns null when a graphic loses what it needs (an app grid with no logos left).
 * This is the rule that stops an AI from decorating any video with unrelated app logos.
 */
export function keepNamedLogos(template: string, params: MotionParams, text: string): MotionParams | null {
  const t = byId.get(template)
  if (!t) return null
  const hay = norm(text)
  const named = (ref: string) => {
    if (!ref || ref.startsWith('asset:') || ref.startsWith('icon:')) return true
    const b = brandIcon(ref)
    // Not a brand: a general icon name ("moon") is fine anywhere.
    if (!b) return !!resolveGlyph(ref)
    return hay.includes(norm(b.title)) || hay.includes(b.slug)
  }
  const pr = parseMotionParams(template, params) as Record<string, unknown>
  for (const f of t.fields) {
    const v = pr[f.key]
    if (f.kind === 'icon' && typeof v === 'string' && !named(v)) pr[f.key] = ''
    if (f.kind === 'icons' && Array.isArray(v)) pr[f.key] = v.filter((x) => named(String(x)))
    if (f.kind === 'records' && Array.isArray(v))
      pr[f.key] = v.map((rec) => {
        const r = { ...(rec as Record<string, unknown>) }
        for (const sub of f.fields)
          if (sub.kind === 'icon' && typeof r[sub.key] === 'string' && !named(r[sub.key] as string)) r[sub.key] = ''
        return r
      })
  }
  for (const key of t.requires ?? []) {
    const v = pr[key]
    if (!v || (Array.isArray(v) && v.length === 0)) return null
  }
  return pr as MotionParams
}

const STOP = new Set(
  'a an the of and or to for with in on at by from as is are be it its this that these those your our my you we they he she i just very some any all one two half few more most'.split(
    ' ',
  ),
)
/** Comparable form of a word: lower case, letters/digits only, simple plural removed. */
const stem = (w: string) =>
  w
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]/g, '')
    .replace(/(?<=..)(es|s)$/, '')

/** The words of a phrase worth listening for (no stop words or bare numbers), most distinctive last. */
function keyWords(phrase: string) {
  return phrase
    .split(/\s+/)
    .map(stem)
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w))
}

/**
 * When the voice says each item of a template's revealed list, in seconds from the graphic's start.
 * `words` are the voiceover's word timings (µs, relative to the voice clip) and `offsetUs` is where
 * the voice starts relative to the graphic. Items are matched in order by their most distinctive word
 * (the last key word, then any other); unmatched items get -1 (the template spaces them evenly).
 * Returns undefined when nothing matched.
 */
export function narrationCues(
  template: string,
  params: MotionParams,
  words: readonly (readonly [string, number, number])[],
  offsetUs = 0,
): number[] | undefined {
  const t = byId.get(template)
  if (!t?.reveal || !words.length) return undefined
  const items = parseMotionParams(template, params)[t.reveal.key]
  if (!Array.isArray(items) || !items.length) return undefined
  const spoken = words.map(([w, start]) => ({ w: stem(w), start }))
  let cursor = 0
  let found = 0
  const out = items.map((item) => {
    const keys = keyWords(t.reveal!.say(item))
    // Most distinctive first: the last key word, then the others.
    for (const k of [...keys].reverse()) {
      const at = spoken.findIndex((x, i) => i >= cursor && x.w === k)
      if (at >= 0) {
        // The item starts where its phrase starts: look back a few words for its other key words.
        let first = at
        for (let i = at - 1; i >= Math.max(cursor, at - 3); i--) if (keys.includes(spoken[i]!.w)) first = i
        cursor = at + 1
        found++
        return Math.max(0, (spoken[first]!.start + offsetUs) / 1e6)
      }
    }
    return -1
  })
  return found ? out : undefined
}

/**
 * A compact catalog for AI prompts: every template, when to use it, and its params with defaults as
 * a JSON example. Single source of truth for the script tool and the assistant.
 */
/**
 * Graphics that show figures must show figures someone stated: a Big number, Progress or Bar chart
 * whose numbers are not in `text` (the script, narration or speech) returns false and is dropped.
 * Other graphics always pass.
 */
export function figuresGrounded(template: string, params: MotionParams, text: string): boolean {
  const nums = statedNumbers(text)
  const pr = parseMotionParams(template, params) as Record<string, unknown>
  if (template === 'stat') return figureStated(String(pr.value ?? ''), nums)
  if (template === 'progress') {
    const v = Number(pr.value)
    // "3 of 5 done" grounds 60%.
    const ratio = [...String(text).matchAll(/(\d+)\s+(?:of|out of)\s+(\d+)/gi)].some(
      (m) => Math.round((Number(m[1]) / Number(m[2])) * 100) === Math.round(v),
    )
    return ratio || figureStated(v, nums)
  }
  if (template === 'chart') {
    const bars = (pr.bars as { value: number }[]) ?? []
    return bars.length > 0 && bars.filter((b) => figureStated(b.value, nums)).length >= Math.ceil(bars.length / 2)
  }
  return true
}

/**
 * How to pick a graphic for any topic: by the shape of the idea, not the subject. Shared by
 * script-to-video, "match graphics to speech" and the assistant so they choose alike.
 */
export const GRAPHIC_CHOICE_RULES = `Pick a graphic by the shape of the idea, whatever the topic:
- one figure (a percentage, amount, price, count, duration) → stat
- a process or sequence (first… then… finally; day 1, week 1, month 1) → steps
- before vs after, old way vs new way, problem vs solution, A vs B → compare
- several features, benefits, reasons or tips → icon-list (an "icon:<name>" that fits each point), or checklist for things done or included
- one strong statement, promise or testimonial → quote
- several numbers compared (years, shares, rankings, survey results) → chart
- a question to the viewer, a quiz or a poll → question
- a goal, completion or "x of y" → progress
- apps or tools the script names → app-grid, or app-merge when they come together; a conversation → chat; a booking or date → calendar; records being logged → sheet; alerts arriving → notification
- the closing call to action → end-card, only at the end
- worth showing but none of the above → card, composed from blocks (heading, text, icon, number, list, badge)
Use the script's own words, numbers and names; never invent facts. A line without a graphic is better than a forced one.`

export function describeMotionCatalog() {
  const lines = MOTION_TEMPLATES.map((t) => {
    // "cues" are set by the app (narration timing), not by the model.
    const { accent: _a, cues: _c, ...example } = motionDefaults(t.id) as Record<string, unknown>
    return `- ${t.id} (${t.layout === 'full' ? 'full screen' : 'card'}, ~${t.defaultDuration}s): ${t.summary}\n  params example: ${JSON.stringify(example)}`
  })
  return [
    'Motion graphic templates (use the id and params shaped like the example; every param is optional). The first ones fit any topic: pick by the shape of the idea (a figure, steps, a comparison, a list, a key line, numbers to compare, a question, a goal); use "card" when nothing else fits.',
    ...lines,
    `Icons for any topic: "icon:<name>" with a Lucide icon name, e.g. ${GLYPH_EXAMPLES}. Loose names are matched to the closest icon.`,
    `Brand logos ("app", "apps", "into", "logo" and icons) only for brands the script names, as slugs: ${BRAND_ICONS.map((i) => i.slug).join(', ')}.`,
    'Optional "accent" is a hex colour; leave it out to use the brand colour.',
  ].join('\n')
}
