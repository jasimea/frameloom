import { z } from 'zod'
import { clamp01 } from '../../looks'
import { card, font, hex, outro, short, slideIn, step, text, wrap } from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  quote: text('Your first week sets the tone for the whole year.', 180),
  author: text('', 48),
  accent: hex,
})
type Params = z.infer<typeof Params>

/** Lines the quote needs at its size (an estimate without a canvas; drawing wraps to the same cap). */
const lineCount = (q: string) => Math.max(1, Math.min(5, Math.ceil(q.length / 24)))
const dims = (s: number, pr: Params) => {
  const lh = s * 0.075
  return { w: s * 0.84, h: s * 0.13 + lineCount(pr.quote) * lh + (pr.author ? s * 0.08 : 0) + s * 0.05, lh }
}

/** A key line set large, its words appearing in turn, with an optional name. */
export const quote: MotionTemplate<Params> = {
  id: 'quote',
  label: 'Quote',
  category: 'brand',
  summary:
    'One key sentence set large, word by word, with an optional name. Use for a strong statement, a promise, a testimonial or a quote from a person.',
  params: Params,
  fields: [
    { key: 'quote', label: 'Quote', kind: 'text', max: 180 },
    { key: 'author', label: 'Name', kind: 'text', max: 48 },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  defaultDuration: 4,
  layout: 'box',
  size: (p, pr) => {
    const d = dims(short(p), pr)
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h, lh } = dims(s, pr)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = slideIn(env.t, 0, 0.45)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    card(ctx, x0, y0, w, h, { r: s * 0.04, fill: '#ffffff' })
    // A big opening quote mark in the accent.
    ctx.fillStyle = env.accent
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.font = font(800, s * 0.17, 'Georgia')
    ctx.fillText('“', x0 + s * 0.045, y0 + s * 0.15)
    ctx.textBaseline = 'middle'
    const size = s * 0.055
    ctx.font = font(700, size, env.heading)
    const lines = wrap(ctx, pr.quote, w - s * 0.12, lineCount(pr.quote))
    const words = lines.reduce((n, l) => n + l.split(' ').length, 0)
    // Words fade in over the first ~60% of the clip.
    const span = Math.max(0.6, Math.min(2.4, env.dur * 0.55))
    let idx = 0
    let y = y0 + s * 0.13 + lh / 2
    for (const line of lines) {
      let x = x0 + s * 0.06
      for (const word of line.split(' ')) {
        const a = step(env.t, 0.3 + (idx / Math.max(1, words)) * span, 0.3)
        ctx.save()
        ctx.globalAlpha *= 0.12 + 0.88 * clamp01(a)
        ctx.fillStyle = '#111827'
        ctx.fillText(word, x, y + (1 - a) * s * 0.01)
        ctx.restore()
        x += ctx.measureText(`${word} `).width
        idx++
      }
      y += lh
    }
    if (pr.author) {
      const a = step(env.t, 0.3 + span, 0.4)
      ctx.save()
      ctx.globalAlpha *= a
      ctx.fillStyle = env.accent
      ctx.fillRect(x0 + s * 0.06, y + s * 0.01, s * 0.04, s * 0.006)
      ctx.fillStyle = '#4b5563'
      ctx.font = font(600, s * 0.038, env.body)
      ctx.fillText(pr.author, x0 + s * 0.12, y + s * 0.013)
      ctx.restore()
    }
  },
}
