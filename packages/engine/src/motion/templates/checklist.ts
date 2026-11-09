import { z } from 'zod'
import {
  card,
  cardIn,
  check,
  cues,
  fitSize,
  font,
  hex,
  list,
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
  items: list(text('Item', 60), ['Fast setup', 'Works on any device', 'No credit card', 'Cancel anytime'], 6),
  accent: hex,
  cues,
})
type Params = z.infer<typeof Params>

const dims = (s: number, n: number, title: boolean) => {
  const ih = s * 0.105
  return { w: s * 0.82, h: (title ? s * 0.11 : 0) + n * ih + s * 0.07, ih }
}

/** Items tick off one after another. */
export const checklist: MotionTemplate<Params> = {
  id: 'checklist',
  label: 'Checklist',
  category: 'lists',
  summary: 'A card of items that tick off one by one. Use for benefits, features, steps done, "what you get".',
  params: Params,
  fields: [
    { key: 'title', label: 'Title', kind: 'text', max: 48 },
    { key: 'items', label: 'Items', kind: 'list', max: 6, item: 'Item' },
    { key: 'accent', label: 'Tick colour', kind: 'color' },
  ],
  heading: 'title',
  reveal: { key: 'items', say: (x) => String(x) },
  defaultDuration: 4,
  layout: 'box',
  size: (p, pr) => {
    const d = dims(short(p), pr.items.length, !!pr.title)
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h, ih } = dims(s, pr.items.length, !!pr.title)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = cardIn(env)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    card(ctx, x0, y0, w, h, { r: s * 0.04, fill: '#ffffff' })
    let y = y0 + s * 0.035
    if (pr.title) {
      ctx.fillStyle = '#111827'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = font(800, fitSize(ctx, pr.title, w - s * 0.1, s * 0.05, 800, env.heading), env.heading)
      ctx.fillText(pr.title, x0 + s * 0.05, y + s * 0.045)
      y += s * 0.11
    }
    const n = pr.items.length
    const times = revealTimes(n, pr.cues, 0.4, Math.max(0.3, (env.dur - 0.9) / n))
    pr.items.forEach((item, i) => {
      const at = times[i]!
      const k = popIn(env.t, at - 0.2, 0.3)
      const done = step(env.t, at, 0.45)
      const cy = y + ih / 2
      const r = ih * 0.28
      const cx = x0 + s * 0.05 + r
      ctx.save()
      ctx.globalAlpha *= 0.35 + 0.65 * Math.min(1, k)
      ctx.strokeStyle = '#d1d5db'
      ctx.lineWidth = r * 0.16
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.stroke()
      check(ctx, cx, cy, r, done, env.accent)
      ctx.fillStyle = done > 0.5 ? '#111827' : '#6b7280'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      const tx = cx + r * 1.9
      ctx.font = font(
        done > 0.5 ? 700 : 500,
        fitSize(ctx, item, x0 + w - s * 0.04 - tx, ih * 0.4, 700, env.body),
        env.body,
      )
      ctx.fillText(item, tx, cy)
      ctx.restore()
      y += ih
    })
  },
  sounds: (pr, dur) =>
    revealTimes(pr.items.length, pr.cues, 0.4, Math.max(0.3, (dur - 0.9) / pr.items.length)).map((t) => ({
      t,
      role: 'tick',
    })),
}
