import { z } from 'zod'
import { easeOutCubic } from '../../looks'
import { alpha, card, cardIn, fitSize, font, hex, outro, rrect, short, step, text } from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  value: z.coerce.number().min(0).max(100).catch(60).default(60),
  label: text('Onboarding complete', 48),
  detail: text('3 of 5 courses done', 60),
  style: z.enum(['ring', 'bar']).catch('ring').default('ring'),
  accent: hex,
})
type Params = z.infer<typeof Params>

const dims = (s: number, style: Params['style']) =>
  style === 'ring' ? { w: s * 0.66, h: s * 0.66 } : { w: s * 0.84, h: s * 0.3 }

/** A ring or bar filling to a percentage, counting up, with a label. */
export const progress: MotionTemplate<Params> = {
  id: 'progress',
  label: 'Progress',
  category: 'data',
  summary:
    'A ring or bar that fills to a percentage while it counts up. Use for goals, completion, capacity, scores or anything "out of 100" ("80% of the way there", "3 of 5 done" = 60).',
  params: Params,
  fields: [
    { key: 'value', label: 'Percent', kind: 'number', min: 0, max: 100 },
    { key: 'label', label: 'Label', kind: 'text', max: 48 },
    { key: 'detail', label: 'Detail', kind: 'text', max: 60 },
    {
      key: 'style',
      label: 'Style',
      kind: 'enum',
      options: [
        { value: 'ring', label: 'Ring' },
        { value: 'bar', label: 'Bar' },
      ],
    },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  defaultDuration: 3.5,
  layout: 'box',
  size: (p, pr) => dims(short(p), pr.style),
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h } = dims(s, pr.style)
    const enter = cardIn(env)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    card(ctx, -w / 2, -h / 2, w, h, { r: s * 0.045, fill: '#ffffff' })
    const p = easeOutCubic(step(env.t, 0.3, 1.4))
    const v = pr.value * p
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (pr.style === 'ring') {
      const r = s * 0.17
      const cy = -h / 2 + s * 0.05 + r + s * 0.02
      ctx.lineWidth = r * 0.22
      ctx.lineCap = 'round'
      ctx.strokeStyle = alpha(env.accent, 0.14)
      ctx.beginPath()
      ctx.arc(0, cy, r, 0, Math.PI * 2)
      ctx.stroke()
      if (v > 0.2) {
        ctx.strokeStyle = env.accent
        ctx.beginPath()
        ctx.arc(0, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * v) / 100)
        ctx.stroke()
      }
      ctx.fillStyle = '#111827'
      ctx.font = font(800, r * 0.62, env.heading)
      ctx.fillText(`${Math.round(v)}%`, 0, cy)
      let y = cy + r + s * 0.07
      ctx.font = font(800, fitSize(ctx, pr.label, w - s * 0.08, s * 0.045, 800, env.heading), env.heading)
      ctx.fillText(pr.label, 0, y)
      if (pr.detail) {
        y += s * 0.052
        ctx.fillStyle = '#6b7280'
        ctx.font = font(600, fitSize(ctx, pr.detail, w - s * 0.08, s * 0.034, 600, env.body), env.body)
        ctx.fillText(pr.detail, 0, y)
      }
      return
    }
    const x0 = -w / 2 + s * 0.05
    const bw = w - s * 0.1
    let y = -h / 2 + s * 0.065
    ctx.textAlign = 'left'
    ctx.fillStyle = '#111827'
    ctx.font = font(800, fitSize(ctx, pr.label, bw * 0.7, s * 0.045, 800, env.heading), env.heading)
    ctx.fillText(pr.label, x0, y)
    ctx.textAlign = 'right'
    ctx.fillStyle = env.accent
    ctx.font = font(800, s * 0.05, env.heading)
    ctx.fillText(`${Math.round(v)}%`, x0 + bw, y)
    y += s * 0.075
    const bh = s * 0.05
    ctx.fillStyle = alpha(env.accent, 0.14)
    rrect(ctx, x0, y - bh / 2, bw, bh, bh / 2)
    ctx.fill()
    if (v > 0.2) {
      ctx.fillStyle = env.accent
      rrect(ctx, x0, y - bh / 2, Math.max(bh, (bw * v) / 100), bh, bh / 2)
      ctx.fill()
    }
    if (pr.detail) {
      y += s * 0.07
      ctx.textAlign = 'left'
      ctx.fillStyle = '#6b7280'
      ctx.font = font(600, fitSize(ctx, pr.detail, bw, s * 0.034, 600, env.body), env.body)
      ctx.fillText(pr.detail, x0, y)
    }
  },
  sounds: () => [{ t: 1.7, role: 'confirm' }],
}
