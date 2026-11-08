import type { Project } from '@frameloom/schema'
import { deleteClips } from './commands'
import { addMotion } from './creative'
import {
  figuresGrounded,
  isFullFrame,
  keepNamedLogos,
  type MotionParams,
  motionTemplate,
  parseMotionParams,
} from './motion'
import { groupPhrases, timelineWords } from './transcript'

/**
 * Graphics that follow what is said: the speech is split into lines, a text model picks a template
 * for the lines that describe something one can show, and this places them on the timeline.
 * Nothing here depends on the video's topic.
 */

/** A spoken line on the timeline, in seconds. */
export interface SpeechLine {
  s: number
  e: number
  t: string
}

/** A graphic planned for the speech, in seconds on the timeline. */
export interface PlannedGraphic {
  start: number
  end: number
  template: string
  params: MotionParams
  /** The words it illustrates (for the user, and to check logos against). */
  quote?: string
}

/** The speech as sentence-sized lines (breaks at sentence ends and pauses). */
export function speechLines(p: Project): SpeechLine[] {
  return groupPhrases(timelineWords(p), { maxWords: 28, maxDurUs: 9_000_000, gapUs: 800_000 }).map((ws) => ({
    s: Math.round(ws[0]!.start / 1e4) / 100,
    e: Math.round(ws.at(-1)!.end / 1e4) / 100,
    t: ws.map((w) => w.text).join(' '),
  }))
}

const MIN_SEC = 2
const MAX_SEC = 10
const GAP_SEC = 0.5

/**
 * Make a model's plan safe to place, whatever it returned: known templates only, params filled from
 * defaults, brand logos only for brands that are actually said (`said`), figures only when said, no
 * colours from the model,
 * inside the video, 2–10 s long, one graphic at a time, at most one full-screen card.
 */
export function cleanGraphicPlan(plan: readonly unknown[], totalSec: number, said: string): PlannedGraphic[] {
  const out: PlannedGraphic[] = []
  const items = plan
    .map((g) => g as Partial<PlannedGraphic>)
    .filter((g) => g && typeof g.template === 'string' && motionTemplate(g.template))
    .map((g) => ({ ...g, start: Number(g.start), end: Number(g.end) }))
    .filter((g) => Number.isFinite(g.start) && Number.isFinite(g.end))
    .sort((a, b) => a.start - b.start)
  let full = false
  for (const g of items) {
    const template = g.template as string
    const { accent: _accent, ...raw } = (g.params && typeof g.params === 'object' ? g.params : {}) as Record<
      string,
      unknown
    >
    const params = keepNamedLogos(template, parseMotionParams(template, raw), said)
    if (!params) continue
    // A figure nobody said is not shown.
    if (!figuresGrounded(template, params, said)) continue
    const isFull = isFullFrame({ template })
    if (isFull && full) continue
    const start = Math.max(0, Math.min(g.start, totalSec - MIN_SEC))
    const end = Math.min(totalSec, Math.max(start + MIN_SEC, Math.min(g.end, start + MAX_SEC)))
    const prev = out.at(-1)
    if (prev && start < prev.end + GAP_SEC) continue
    if (end - start < MIN_SEC - 1e-6) continue
    out.push({ start, end, template, params, quote: typeof g.quote === 'string' ? g.quote.slice(0, 200) : undefined })
    if (isFull) full = true
  }
  return out
}

/**
 * Put planned graphics on the timeline (one undo step when called inside an edit). With `replace`,
 * the graphics shown during the speech go first (moving backgrounds and cards after the speech stay). Each is fitted inside the frame,
 * off the captions and clear of faces; full-screen cards wait until the speaker has finished.
 * Returns the new clip ids.
 */
export function placeSpeechGraphics(p: Project, plan: readonly PlannedGraphic[], opts: { replace?: boolean } = {}) {
  if (opts.replace) {
    // The graphics shown while someone speaks; cards after the speech (outros, end cards) stay.
    const words = timelineWords(p)
    const from = words[0]?.start ?? 0
    const to = words.at(-1)?.end ?? 0
    const old = p.tracks
      .filter((t) => t.kind === 'overlay' && !/^Background/.test(t.name) && !t.locked)
      .flatMap((t) =>
        t.clips.filter((c) => c.type === 'motion' && c.start < to && c.start + c.duration > from).map((c) => c.id),
      )
    deleteClips(p, old)
  }
  const ids: string[] = []
  for (const g of plan) {
    const id = addMotion(p, g.template, Math.round(g.start * 1e6), {
      duration: Math.round((g.end - g.start) * 1e6),
      params: g.params,
    })
    if (id) ids.push(id)
  }
  return ids
}
