import { clipEnd, type MotionField, motionTemplate, projectDuration } from '@frameloom/engine'
import type { Clip, Project } from '@frameloom/schema'

/**
 * Which moments of a project to show a vision model, and what text should be on screen then.
 * Moments come from the timeline itself (when each graphic or title is fully on screen, and the
 * middle of each shot), so it works for any project.
 */
const US = 1_000_000
/** Frames sent to the model. Small local models take a while per frame, so keep it short. */
export const MAX_CHECK_FRAMES = 8

export interface CheckMoment {
  t: number
  /** What made this moment worth checking (shown next to problems). */
  label: string
}

const visible = (p: Project) => p.tracks.filter((t) => !t.hidden && t.kind !== 'audio')

function clipLabel(c: Clip): string {
  if (c.type === 'text') return `“${c.text.replace(/\s+/g, ' ').trim().slice(0, 40)}”`
  if (c.type === 'motion') return motionTemplate(c.template)?.label ?? 'Graphic'
  if (c.type === 'sticker') return 'Sticker'
  return 'Shot'
}

/**
 * When to look: each title, graphic and sticker once it has finished animating in (60% through,
 * capped at 1.5s in), plus the middle of each video shot. Moments within a second of one another
 * are merged; if there are too many, graphics win over plain shots and the rest are spread evenly.
 */
export function checkMoments(p: Project, max = MAX_CHECK_FRAMES): CheckMoment[] {
  const end = projectDuration(p)
  if (end <= 0) return []
  const lastFrame = Math.max(0, end - Math.round(US / p.canvas.fps))
  const graphics: CheckMoment[] = []
  const shots: CheckMoment[] = []
  for (const track of visible(p)) {
    if (track.kind === 'caption') continue
    for (const c of track.clips) {
      const t = c.type === 'media' ? c.start + c.duration / 2 : c.start + Math.min(c.duration * 0.6, 1.5 * US)
      const m = { t: Math.round(Math.min(lastFrame, Math.max(0, t))), label: clipLabel(c) }
      ;(c.type === 'media' ? shots : graphics).push(m)
    }
  }
  const merge = (list: CheckMoment[], taken: CheckMoment[]) =>
    list
      .sort((a, b) => a.t - b.t)
      .filter((m) => {
        if (taken.some((o) => Math.abs(o.t - m.t) < US)) return false
        taken.push(m)
        return true
      })
  const taken: CheckMoment[] = []
  const g = merge(graphics, taken)
  const s = merge(shots, taken)
  return [...spread(g, max), ...spread(s, Math.max(0, max - g.length))].sort((a, b) => a.t - b.t)
}

function spread<T>(list: T[], n: number): T[] {
  if (list.length <= n) return list
  if (n <= 0) return []
  if (n === 1) return [list[Math.floor(list.length / 2)]!]
  return Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]!)
}

function fieldTexts(fields: readonly MotionField[], params: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const f of fields) {
    const v = params[f.key]
    if (f.kind === 'text' && typeof v === 'string') out.push(v)
    else if (f.kind === 'list' && Array.isArray(v)) {
      for (const x of v) if (typeof x === 'string') out.push(x)
    } else if (f.kind === 'records' && Array.isArray(v)) {
      for (const r of v) if (r && typeof r === 'object') out.push(...fieldTexts(f.fields, r as Record<string, unknown>))
    }
  }
  return out
}

/** The words the editor put on screen at t (titles and graphic text; captions change too fast to list). */
export function screenTexts(p: Project, t: number): string[] {
  const out: string[] = []
  for (const track of visible(p)) {
    for (const c of track.clips) {
      if (t < c.start || t >= clipEnd(c)) continue
      if (c.type === 'text') out.push(c.text)
      else if (c.type === 'motion') {
        const tpl = motionTemplate(c.template)
        if (tpl) out.push(...fieldTexts(tpl.fields, c.params as Record<string, unknown>))
      }
    }
  }
  return [...new Set(out.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 20)
}
