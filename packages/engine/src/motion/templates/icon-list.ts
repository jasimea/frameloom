import { z } from 'zod'
import {
  card,
  cardIn,
  cues,
  fitSize,
  font,
  glyphBadge,
  hex,
  iconRef,
  list,
  outro,
  popIn,
  revealTimes,
  short,
  text,
} from '../kit'
import type { MotionTemplate } from '../types'

const Item = z.object({ icon: iconRef('icon:circle-check'), text: text('Point', 48) })
const Params = z.object({
  title: text('', 48),
  items: list(
    Item,
    [
      { icon: 'icon:users', text: 'A mentor from day one' },
      { icon: 'icon:graduation-cap', text: 'Training paid for' },
      { icon: 'icon:heart-pulse', text: 'Health cover for your family' },
    ],
    6,
  ),
  accent: hex,
  cues,
})
type Params = z.infer<typeof Params>

const dims = (s: number, n: number, title: boolean) => {
  const ih = s * 0.125
  return { w: s * 0.84, h: (title ? s * 0.11 : 0) + n * ih + s * 0.05, ih }
}

/** Points that pop in one by one, each with an icon that shows what it is about. */
export const iconList: MotionTemplate<Params> = {
  id: 'icon-list',
  label: 'Icon list',
  category: 'lists',
  summary:
    'Points that pop in one by one, each with a fitting icon. Use for features, benefits, reasons, tips, what is included: any list on any topic. Pick an "icon:<name>" for each point.',
  params: Params,
  fields: [
    { key: 'title', label: 'Title', kind: 'text', max: 48 },
    {
      key: 'items',
      label: 'Points',
      kind: 'records',
      max: 6,
      fields: [
        { key: 'icon', label: 'Icon', kind: 'icon' },
        { key: 'text', label: 'Text', kind: 'text', max: 48 },
      ],
    },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  heading: 'title',
  reveal: { key: 'items', say: (x) => String((x as { text?: string }).text ?? '') },
  defaultDuration: 4.5,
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
    let y = y0 + s * 0.025
    if (pr.title) {
      ctx.fillStyle = '#111827'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = font(800, fitSize(ctx, pr.title, w - s * 0.1, s * 0.05, 800, env.heading), env.heading)
      ctx.fillText(pr.title, x0 + s * 0.05, y + s * 0.05)
      y += s * 0.11
    }
    const n = pr.items.length
    const times = revealTimes(n, pr.cues, 0.4, Math.max(0.35, (env.dur - 0.9) / n))
    pr.items.forEach((item, i) => {
      const k = popIn(env.t, times[i]! - 0.1, 0.4)
      if (k <= 0) return
      const cy = y + ih * i + ih / 2
      const size = ih * 0.74
      const cx = x0 + s * 0.045 + size / 2
      ctx.save()
      ctx.globalAlpha *= Math.min(1, k)
      ctx.translate(cx, cy)
      ctx.scale(k, k)
      glyphBadge(env, item.icon, 0, 0, size)
      ctx.restore()
      ctx.save()
      ctx.globalAlpha *= Math.min(1, k)
      const tx = cx + size * 0.75
      ctx.fillStyle = '#111827'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = font(700, fitSize(ctx, item.text, x0 + w - s * 0.04 - tx, ih * 0.34, 700, env.body), env.body)
      ctx.fillText(item.text, tx + (1 - Math.min(1, k)) * s * 0.03, cy)
      ctx.restore()
    })
  },
  sounds: (pr, dur) =>
    revealTimes(pr.items.length, pr.cues, 0.4, Math.max(0.35, (dur - 0.9) / pr.items.length)).map((t) => ({
      t: t - 0.1,
      role: 'pop',
    })),
}
