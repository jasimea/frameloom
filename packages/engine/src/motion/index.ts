import type { MotionClip, Project } from '@frameloom/schema'
import type { Ctx2D, FrameImage } from '../render'
import { BRAND_ICONS } from './icons'
import { iconAssetIds } from './kit'
import { appGrid } from './templates/app-grid'
import { appMerge } from './templates/app-merge'
import { calendar } from './templates/calendar'
import { chat } from './templates/chat'
import { checklist } from './templates/checklist'
import { endCard } from './templates/end-card'
import { notification } from './templates/notification'
import { sheet } from './templates/sheet'
import type { MotionTemplate } from './types'

export { BRAND_ICONS, type BrandIcon, brandIcon } from './icons'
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
