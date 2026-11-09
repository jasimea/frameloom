import { z } from 'zod'
import {
  alpha,
  card,
  cardIn,
  check,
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
} from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  title: text('', 48),
  left: text('Before', 24),
  right: text('After', 24),
  leftItems: list(text('', 44), ['Paper forms', 'Days of waiting', 'Lost emails'], 4),
  rightItems: list(text('', 44), ['One online form', 'Done in minutes', 'Everything in one place'], 4),
  accent: hex,
})
type Params = z.infer<typeof Params>

const dims = (s: number, rows: number, title: boolean) => {
  const rh = s * 0.1
  return { w: s * 0.92, h: (title ? s * 0.1 : 0) + s * 0.11 + rows * rh + s * 0.05, rh }
}

/** Two columns side by side: the old way (muted, crossed) and the new way (accent, ticked). */
export const compare: MotionTemplate<Params> = {
  id: 'compare',
  label: 'Comparison',
  category: 'lists',
  summary:
    'Two columns compared: before vs after, old way vs new way, problem vs solution, A vs B. The right column is the one the video recommends.',
  params: Params,
  fields: [
    { key: 'title', label: 'Title', kind: 'text', max: 48 },
    { key: 'left', label: 'Left heading', kind: 'text', max: 24 },
    { key: 'leftItems', label: 'Left points', kind: 'list', max: 4, item: 'Point' },
    { key: 'right', label: 'Right heading', kind: 'text', max: 24 },
    { key: 'rightItems', label: 'Right points', kind: 'list', max: 4, item: 'Point' },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  heading: 'title',
  defaultDuration: 5,
  layout: 'box',
  size: (p, pr) => {
    const d = dims(short(p), Math.max(pr.leftItems.length, pr.rightItems.length), !!pr.title)
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx, s } = env
    const rows = Math.max(pr.leftItems.length, pr.rightItems.length)
    const { w, h, rh } = dims(s, rows, !!pr.title)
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
      ctx.textAlign = 'center'
      ctx.font = font(800, fitSize(ctx, pr.title, w - s * 0.1, s * 0.048, 800, env.heading), env.heading)
      ctx.fillText(pr.title, 0, y + s * 0.04)
      y += s * 0.1
    }
    const pad = s * 0.03
    const colW = (w - pad * 3) / 2
    const cols = [
      { x: x0 + pad, head: pr.left, items: pr.leftItems, good: false, start: 0.35 },
      { x: x0 + pad * 2 + colW, head: pr.right, items: pr.rightItems, good: true, start: 0.35 + 0.35 * (rows + 1) },
    ]
    for (const c of cols) {
      const k = Math.min(1, popIn(env.t, c.start, 0.4))
      ctx.save()
      ctx.globalAlpha *= k
      // Column panel and header pill.
      ctx.fillStyle = c.good ? alpha(env.accent, 0.08) : '#f3f4f6'
      rrect(ctx, c.x, y, colW, h - (y - y0) - s * 0.03, s * 0.03)
      ctx.fill()
      const hy = y + s * 0.05
      ctx.fillStyle = c.good ? env.accent : '#9ca3af'
      rrect(ctx, c.x + s * 0.02, hy - s * 0.032, colW - s * 0.04, s * 0.064, s * 0.032)
      ctx.fill()
      ctx.fillStyle = c.good ? onColor(env.accent) : '#ffffff'
      ctx.textAlign = 'center'
      ctx.font = font(800, fitSize(ctx, c.head, colW - s * 0.08, s * 0.042, 800, env.heading), env.heading)
      ctx.fillText(c.head, c.x + colW / 2, hy + s * 0.002)
      ctx.restore()
      c.items.forEach((item, i) => {
        const at = c.start + 0.3 + i * 0.35
        const p = step(env.t, at, 0.35)
        if (p <= 0) return
        const cy = y + s * 0.11 + rh * i + rh / 2
        const r = rh * 0.24
        const cx = c.x + s * 0.035 + r
        ctx.save()
        ctx.globalAlpha *= Math.min(1, p * 1.5)
        if (c.good) check(ctx, cx, cy, r, p, env.accent)
        else {
          ctx.strokeStyle = '#9ca3af'
          ctx.lineWidth = r * 0.28
          ctx.lineCap = 'round'
          const d = r * 0.55
          ctx.beginPath()
          ctx.moveTo(cx - d, cy - d)
          ctx.lineTo(cx + d, cy + d)
          ctx.moveTo(cx + d, cy - d)
          ctx.lineTo(cx - d, cy + d)
          ctx.stroke()
        }
        const tx = cx + r * 1.8
        ctx.fillStyle = c.good ? '#111827' : '#6b7280'
        ctx.textAlign = 'left'
        ctx.font = font(
          c.good ? 700 : 500,
          fitSize(ctx, item, c.x + colW - s * 0.02 - tx, rh * 0.42, 700, env.body),
          env.body,
        )
        ctx.fillText(item, tx, cy)
        ctx.restore()
      })
    }
  },
  sounds: (pr) => {
    const rows = Math.max(pr.leftItems.length, pr.rightItems.length)
    const right = 0.35 + 0.35 * (rows + 1)
    return [
      ...pr.leftItems.map((_, i) => ({ t: 0.35 + 0.3 + i * 0.35, role: 'knock' as const })),
      ...pr.rightItems.map((_, i) => ({ t: right + 0.3 + i * 0.35, role: 'tick' as const })),
    ]
  },
}
