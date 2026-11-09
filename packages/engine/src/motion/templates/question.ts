import { z } from 'zod'
import { easeOutCubic } from '../../looks'
import {
  alpha,
  card,
  cardIn,
  fitSize,
  font,
  hex,
  list,
  onColor,
  outro,
  popIn,
  rrect,
  short,
  step,
  text,
  wrap,
} from '../kit'
import type { MotionTemplate } from '../types'

const Option = z.object({
  text: text('Option', 40),
  /** Share of answers (0–100); leave out for a plain question with choices. */
  percent: z.coerce.number().min(0).max(100).optional().catch(undefined),
})
const Params = z.object({
  question: text('How long does your onboarding take?', 100),
  options: list(
    Option,
    [
      { text: 'A day', percent: 18 },
      { text: 'A week', percent: 47 },
      { text: 'A month or more', percent: 35 },
    ],
    4,
  ),
  accent: hex,
})
type Params = z.infer<typeof Params>

const qLines = (q: string) => Math.max(1, Math.min(3, Math.ceil(q.length / 26)))
const dims = (s: number, pr: Params) => {
  const oh = s * 0.1
  return {
    w: s * 0.84,
    h: s * 0.06 + qLines(pr.question) * s * 0.068 + s * 0.03 + pr.options.length * oh + s * 0.04,
    oh,
  }
}

/** A question to the viewer; its answers appear, and with shares given the bars fill like a poll. */
export const question: MotionTemplate<Params> = {
  id: 'question',
  label: 'Question',
  category: 'chat',
  summary:
    'A question to the viewer with 2–4 answers; with "percent" on the answers it becomes a poll whose bars fill and the top answer is highlighted. Use for "Did you know…?", quizzes, surveys, "Which one are you?".',
  params: Params,
  fields: [
    { key: 'question', label: 'Question', kind: 'text', max: 100 },
    {
      key: 'options',
      label: 'Answers',
      kind: 'records',
      max: 4,
      fields: [
        { key: 'text', label: 'Answer', kind: 'text', max: 40 },
        { key: 'percent', label: 'Share %', kind: 'number', min: 0, max: 100 },
      ],
    },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  defaultDuration: 4.5,
  layout: 'box',
  size: (p, pr) => {
    const d = dims(short(p), pr)
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h, oh } = dims(s, pr)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = cardIn(env)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    card(ctx, x0, y0, w, h, { r: s * 0.04, fill: '#ffffff' })
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillStyle = '#111827'
    ctx.font = font(800, s * 0.052, env.heading)
    const lines = wrap(ctx, pr.question, w - s * 0.1, qLines(pr.question))
    let y = y0 + s * 0.06
    for (const l of lines) {
      ctx.fillText(l, x0 + s * 0.05, y)
      y += s * 0.068
    }
    y += s * 0.01
    const poll = pr.options.some((o) => o.percent !== undefined)
    const best = poll ? Math.max(...pr.options.map((o) => o.percent ?? 0)) : -1
    const fillAt = 0.5 + pr.options.length * 0.25
    pr.options.forEach((o, i) => {
      const k = popIn(env.t, 0.45 + i * 0.25, 0.4)
      if (k <= 0) return
      const top = y + oh * i + oh * 0.1
      const bh = oh * 0.8
      const bx = x0 + s * 0.05
      const bw = w - s * 0.1
      ctx.save()
      ctx.globalAlpha *= Math.min(1, k)
      ctx.fillStyle = '#f3f4f6'
      rrect(ctx, bx, top, bw, bh, bh * 0.3)
      ctx.fill()
      const winner = poll && (o.percent ?? 0) === best
      const p = poll ? easeOutCubic(step(env.t, fillAt, 1)) : 0
      const fw = bw * ((o.percent ?? 0) / 100) * p
      const fill = winner ? env.accent : alpha(env.accent, 0.22)
      // Text on the filled part reads on the fill; elsewhere it stays dark.
      const inkAt = (x: number) => (winner && x < bx + fw ? onColor(env.accent) : '#111827')
      if (poll) {
        if (fw > 1) {
          ctx.save()
          rrect(ctx, bx, top, bw, bh, bh * 0.3)
          ctx.clip()
          ctx.fillStyle = fill
          ctx.fillRect(bx, top, fw, bh)
          ctx.restore()
        }
        ctx.textAlign = 'right'
        ctx.font = font(800, bh * 0.38, env.heading)
        const pct = `${Math.round((o.percent ?? 0) * p)}%`
        const px = bx + bw - s * 0.03
        ctx.fillStyle = inkAt(px - ctx.measureText(pct).width / 2)
        ctx.fillText(pct, px, top + bh / 2)
      } else {
        // A letter badge for a plain question.
        const r = bh * 0.3
        ctx.fillStyle = env.accent
        ctx.beginPath()
        ctx.arc(bx + s * 0.03 + r, top + bh / 2, r, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = onColor(env.accent)
        ctx.textAlign = 'center'
        ctx.font = font(800, r * 1.1, env.heading)
        ctx.fillText(String.fromCharCode(65 + i), bx + s * 0.03 + r, top + bh / 2)
      }
      const tx = bx + (poll ? s * 0.035 : s * 0.035 + bh * 0.75)
      ctx.textAlign = 'left'
      ctx.font = font(700, fitSize(ctx, o.text, bw * 0.68, bh * 0.38, 700, env.body), env.body)
      ctx.fillStyle = inkAt(tx + ctx.measureText(o.text).width / 2)
      ctx.fillText(o.text, tx, top + bh / 2)
      ctx.restore()
    })
  },
  sounds: (pr) => {
    const out: { t: number; role: 'pop' | 'confirm' }[] = pr.options.map((_, i) => ({
      t: 0.45 + i * 0.25,
      role: 'pop',
    }))
    if (pr.options.some((o) => o.percent !== undefined))
      out.push({ t: 0.5 + pr.options.length * 0.25 + 1, role: 'confirm' })
    return out
  },
}
