import type { MotionClip, Project } from '@frameloom/schema'
import type { Ctx2D, FrameImage } from '../render'
import { type TimelineWord, timelineWords } from '../transcript'
import { BRAND_ICONS } from './icons'
import { iconAssetIds } from './kit'
import { appGrid } from './templates/app-grid'
import { appMerge } from './templates/app-merge'
import { backdrop } from './templates/backdrop'
import { calendar } from './templates/calendar'
import { chat } from './templates/chat'
import { checklist } from './templates/checklist'
import { endCard } from './templates/end-card'
import { notification } from './templates/notification'
import { sheet } from './templates/sheet'
import type { MotionTemplate } from './types'

export { BRAND_ICONS, type BrandIcon, brandIcon } from './icons'

import { brandIcon } from './icons'

export { iconName } from './kit'
export type { MotionEnv, MotionField, MotionTemplate } from './types'

/**
 * The motion-graphics catalog: the app's reusable "skills". Add a template by writing a file in
 * ./templates (params schema with defaults, fields for the inspector, size, draw) and listing it here;
 * the editor gallery, the inspector, the assistant and script-to-video all pick it up from this list.
 */
export const MOTION_TEMPLATES = [
  appGrid,
  appMerge,
  chat,
  calendar,
  sheet,
  checklist,
  notification,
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
    if (!ref || ref.startsWith('asset:')) return true
    const b = brandIcon(ref)
    return !!b && (hay.includes(norm(b.title)) || hay.includes(b.slug))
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
export function describeMotionCatalog() {
  const lines = MOTION_TEMPLATES.map((t) => {
    const { accent: _a, ...example } = motionDefaults(t.id)
    return `- ${t.id} (${t.layout === 'full' ? 'full screen' : 'card'}, ~${t.defaultDuration}s): ${t.summary}\n  params example: ${JSON.stringify(example)}`
  })
  return [
    'Motion graphic templates (use the id and params shaped like the example; every param is optional):',
    ...lines,
    `Logos ("app", "apps", "into", "logo") are brand slugs: ${BRAND_ICONS.map((i) => i.slug).join(', ')}.`,
    'Optional "accent" is a hex colour; leave it out to use the brand colour.',
  ].join('\n')
}
