import { z } from 'zod'
import { easeOutCubic } from '../../looks'
import { card, cardIn, fitSize, font, hex, list, outro, rrect, short, step, text, tint } from '../kit'
import type { MotionTemplate } from '../types'

const Bar = z.object({ label: text('Item', 28), value: z.coerce.number().min(0).max(1e12).catch(0).default(0) })
const Params = z.object({
  title: text('', 48),
  bars: list(
    Bar,
    [
      { label: '2022', value: 62 },
      { label: '2023', value: 74 },
      { label: '2024', value: 91 },
    ],
    6,
  ),
  unit: text('%', 8),
  accent: hex,
})
type Params = z.infer<typeof Params>

const dims = (s: number, n: number, title: boolean) => {
  const bh = s * 0.1
  return { w: s * 0.84, h: (title ? s * 0.11 : 0) + n * bh + s * 0.06, bh }
}

const fmt = (v: number, unit: string) => {
  const r = Math.abs(v) >= 100 || Number.isInteger(v) ? Math.round(v) : Math.round(v * 10) / 10
  const s = r.toLocaleString('en-US')
  return /^[$€£₹¥]/.test(unit) ? `${unit}${s}` : `${s}${unit}`
}

/** Horizontal bars that grow to their values; the largest one in the accent. */
export const chart: MotionTemplate<Params> = {
  id: 'chart',
  label: 'Bar chart',
  category: 'data',
  summary:
    'Bars that grow to their values, the largest highlighted. Use when the script compares several numbers: growth over years, shares, rankings, survey results.',
  params: Params,
  fields: [
    { key: 'title', label: 'Title', kind: 'text', max: 48 },
    {
      key: 'bars',
      label: 'Bars',
      kind: 'records',
      max: 6,
      fields: [
        { key: 'label', label: 'Label', kind: 'text', max: 28 },
        { key: 'value', label: 'Value', kind: 'number', min: 0, max: 1_000_000_000 },
      ],
    },
    { key: 'unit', label: 'Unit (%, $, k…)', kind: 'text', max: 8 },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  heading: 'title',
  defaultDuration: 4,
  layout: 'box',
  size: (p, pr) => {
    const d = dims(short(p), pr.bars.length, !!pr.title)
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h, bh } = dims(s, pr.bars.length, !!pr.title)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = cardIn(env)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    card(ctx, x0, y0, w, h, { r: s * 0.04, fill: '#ffffff' })
    let y = y0 + s * 0.03
    ctx.textBaseline = 'middle'
    if (pr.title) {
      ctx.fillStyle = '#111827'
      ctx.textAlign = 'left'
      ctx.font = font(800, fitSize(ctx, pr.title, w - s * 0.1, s * 0.05, 800, env.heading), env.heading)
      ctx.fillText(pr.title, x0 + s * 0.05, y + s * 0.045)
      y += s * 0.11
    }
    const max = Math.max(1e-9, ...pr.bars.map((b) => b.value))
    const top = pr.bars.findIndex((b) => b.value === max)
    // Label column sized to the longest label (capped), bars fill the rest.
    ctx.font = font(600, bh * 0.38, env.body)
    const labelW = Math.min(w * 0.3, Math.max(...pr.bars.map((b) => ctx.measureText(b.label).width)) + s * 0.02)
    const bx = x0 + s * 0.05 + labelW
    const valueW = s * 0.13
    const full = x0 + w - s * 0.04 - valueW - bx
    pr.bars.forEach((b, i) => {
      const cy = y + bh * i + bh / 2
      const p = easeOutCubic(step(env.t, 0.35 + i * 0.18, 0.9))
      ctx.fillStyle = '#4b5563'
      ctx.textAlign = 'left'
      ctx.font = font(600, fitSize(ctx, b.label, labelW - s * 0.02, bh * 0.38, 600, env.body), env.body)
      ctx.fillText(b.label, x0 + s * 0.05, cy)
      ctx.fillStyle = '#f3f4f6'
      rrect(ctx, bx, cy - bh * 0.28, full, bh * 0.56, bh * 0.14)
      ctx.fill()
      const len = Math.max(bh * 0.28, full * (b.value / max) * p)
      ctx.fillStyle = i === top ? env.accent : tint(env.accent, 0.55)
      rrect(ctx, bx, cy - bh * 0.28, len, bh * 0.56, bh * 0.14)
      ctx.fill()
      ctx.fillStyle = i === top ? '#111827' : '#6b7280'
      ctx.textAlign = 'right'
      ctx.font = font(800, bh * 0.4, env.heading)
      ctx.fillText(fmt(b.value * p, pr.unit), x0 + w - s * 0.04, cy)
    })
  },
  sounds: (pr) => pr.bars.map((_, i) => ({ t: 0.35 + i * 0.18, role: 'tick' as const })),
}
