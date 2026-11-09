import { z } from 'zod'
import {
  card,
  cardIn,
  cues,
  fitSize,
  font,
  hex,
  list,
  onColor,
  outro,
  popIn,
  revealTimes,
  short,
  step,
  text,
} from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  title: text('', 48),
  steps: list(text('Step', 56), ['Sign the offer', 'Meet your team', 'Start your first project'], 6),
  accent: hex,
  cues,
})
type Params = z.infer<typeof Params>

const dims = (s: number, n: number, title: boolean) => {
  const ih = s * 0.12
  return { w: s * 0.82, h: (title ? s * 0.11 : 0) + n * ih + s * 0.06, ih }
}

/** Numbered steps joined by a line that grows as each one is reached. */
export const steps: MotionTemplate<Params> = {
  id: 'steps',
  label: 'Steps',
  category: 'lists',
  summary:
    'Numbered steps joined by a growing line. Use for a process, sequence, timeline or "how it works" (first… then… finally; day 1, week 1, month 1).',
  params: Params,
  fields: [
    { key: 'title', label: 'Title', kind: 'text', max: 48 },
    { key: 'steps', label: 'Steps', kind: 'list', max: 6, item: 'Step' },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  heading: 'title',
  reveal: { key: 'steps', say: (x) => String(x) },
  defaultDuration: 4.5,
  layout: 'box',
  size: (p, pr) => {
    const d = dims(short(p), pr.steps.length, !!pr.title)
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h, ih } = dims(s, pr.steps.length, !!pr.title)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = cardIn(env)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    card(ctx, x0, y0, w, h, { r: s * 0.04, fill: '#ffffff' })
    let y = y0 + s * 0.03
    if (pr.title) {
      ctx.fillStyle = '#111827'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = font(800, fitSize(ctx, pr.title, w - s * 0.1, s * 0.05, 800, env.heading), env.heading)
      ctx.fillText(pr.title, x0 + s * 0.05, y + s * 0.045)
      y += s * 0.11
    }
    const n = pr.steps.length
    const times = revealTimes(n, pr.cues, 0.4, Math.max(0.35, (env.dur - 0.9) / n))
    const r = ih * 0.27
    const cx = x0 + s * 0.05 + r
    const centre = (i: number) => y + ih * i + ih / 2
    // The connector: grey track, filled in the accent up to the current step.
    ctx.lineCap = 'round'
    ctx.lineWidth = r * 0.22
    ctx.strokeStyle = '#e5e7eb'
    ctx.beginPath()
    ctx.moveTo(cx, centre(0))
    ctx.lineTo(cx, centre(n - 1))
    ctx.stroke()
    let reach = 0
    for (let i = 1; i < n; i++) reach += step(env.t, times[i]! - 0.35, 0.35)
    if (reach > 0) {
      ctx.strokeStyle = env.accent
      ctx.beginPath()
      ctx.moveTo(cx, centre(0))
      ctx.lineTo(cx, centre(0) + reach * ih)
      ctx.stroke()
    }
    pr.steps.forEach((label, i) => {
      const at = times[i]!
      const k = popIn(env.t, at - 0.15, 0.35)
      const on = step(env.t, at, 0.25)
      const cy = centre(i)
      ctx.save()
      ctx.globalAlpha *= 0.3 + 0.7 * Math.min(1, k)
      ctx.fillStyle = on > 0.5 ? env.accent : '#f3f4f6'
      ctx.beginPath()
      ctx.arc(cx, cy, r * (0.85 + 0.15 * Math.min(1, k)), 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = on > 0.5 ? onColor(env.accent) : '#6b7280'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = font(800, r * 0.95, env.heading)
      ctx.fillText(String(i + 1), cx, cy + r * 0.04)
      const tx = cx + r * 1.9
      ctx.textAlign = 'left'
      ctx.fillStyle = on > 0.5 ? '#111827' : '#6b7280'
      ctx.font = font(
        on > 0.5 ? 700 : 500,
        fitSize(ctx, label, x0 + w - s * 0.04 - tx, ih * 0.36, 700, env.body),
        env.body,
      )
      ctx.fillText(label, tx, cy)
      ctx.restore()
    })
  },
  sounds: (pr, dur) =>
    revealTimes(pr.steps.length, pr.cues, 0.4, Math.max(0.35, (dur - 0.9) / pr.steps.length)).map((t) => ({
      t,
      role: 'tick',
    })),
}
