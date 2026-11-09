import { z } from 'zod'
import {
  appTile,
  card,
  cardIn,
  cues,
  fitSize,
  font,
  hex,
  iconName,
  iconRef,
  list,
  outro,
  revealTimes,
  rrect,
  short,
  slideIn,
  text,
  wrap,
} from '../kit'
import type { MotionTemplate } from '../types'

const Note = z.object({
  /** App logo (optional: empty shows the title's initial). */
  app: iconRef(''),
  title: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.replace(/\s+/g, ' ').slice(0, 40)),
  body: text('', 90),
})

const Params = z.object({
  time: text('9:41', 8),
  notifications: list(
    Note,
    [
      { app: '', title: 'New message', body: 'Hi! Is this still available?' },
      { app: '', title: 'Order confirmed', body: 'Your order #1024 is on its way.' },
      { app: '', title: 'Reminder', body: 'Meeting in 10 minutes' },
    ],
    4,
  ),
  accent: hex,
  cues,
})
type Params = z.infer<typeof Params>

const dims = (s: number) => ({ w: s * 0.5, h: s * 0.92 })

/** A phone lock screen where notifications drop in one by one. */
export const notification: MotionTemplate<Params> = {
  id: 'notification',
  label: 'Phone notifications',
  category: 'apps',
  summary:
    'A phone lock screen where app notifications drop in one after another. Use for alerts, messages arriving, automations firing.',
  params: Params,
  fields: [
    { key: 'time', label: 'Clock', kind: 'text', max: 8 },
    {
      key: 'notifications',
      label: 'Notifications',
      kind: 'records',
      max: 4,
      fields: [
        { key: 'app', label: 'App', kind: 'icon' },
        { key: 'title', label: 'Title', kind: 'text', max: 40 },
        { key: 'body', label: 'Text', kind: 'text', max: 90 },
      ],
    },
    { key: 'accent', label: 'Wallpaper', kind: 'color' },
  ],
  reveal: { key: 'notifications', say: (x) => String((x as { title?: unknown }).title ?? '') },
  defaultDuration: 4,
  layout: 'box',
  size: (p) => dims(short(p)),
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h } = dims(s)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = cardIn(env, 0.5)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.08)
    // Device.
    const bezel = s * 0.014
    const r = s * 0.07
    card(ctx, x0, y0, w, h, { r, fill: '#0b0b0f', shadow: s * 0.05 })
    ctx.save()
    rrect(ctx, x0 + bezel, y0 + bezel, w - bezel * 2, h - bezel * 2, r - bezel)
    ctx.clip()
    const g = ctx.createLinearGradient(0, y0, 0, y0 + h)
    g.addColorStop(0, env.accent)
    g.addColorStop(1, '#0b1020')
    ctx.fillStyle = g
    ctx.fillRect(x0, y0, w, h)
    // Notch and clock.
    ctx.fillStyle = '#000000'
    rrect(ctx, -w * 0.16, y0 + bezel + s * 0.012, w * 0.32, s * 0.03, s * 0.015)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = font(300, fitSize(ctx, pr.time, w * 0.8, s * 0.13, 300, env.heading), env.heading)
    ctx.fillText(pr.time, 0, y0 + h * 0.17)

    // Banners: newest on top, older ones slide down.
    const n = pr.notifications.length
    const times = revealTimes(n, pr.cues, 0.5, Math.max(0.45, (env.dur - 0.8) / n))
    const bw = w - bezel * 2 - s * 0.03
    const bh = s * 0.11
    const gap = s * 0.015
    const top = y0 + h * 0.3
    let shownCount = 0
    for (let i = 0; i < n; i++) if (env.t >= times[i]!) shownCount++
    for (let i = 0; i < n; i++) {
      const at = times[i]!
      const k = slideIn(env.t, at, 0.4)
      if (k <= 0) continue
      const nt = pr.notifications[i]!
      // Position from the top: index among shown, newest first.
      const slot = shownCount - 1 - i
      const settle = slideIn(env.t, at, 0.4)
      const y = top + slot * (bh + gap) - (1 - settle) * bh * 1.2
      ctx.save()
      ctx.globalAlpha *= Math.min(1, k * 1.5)
      card(ctx, -bw / 2, y, bw, bh, { r: bh * 0.28, fill: 'rgba(255,255,255,0.92)', shadow: s * 0.01 })
      const icon = bh * 0.42
      appTile(env, nt.app, -bw / 2 + bh * 0.42, y + bh / 2, icon, nt.title)
      const tx = -bw / 2 + bh * 0.8
      const tw = bw / 2 - tx - bh * 0.2
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      ctx.fillStyle = '#6b7280'
      ctx.font = font(600, bh * 0.15, env.body)
      ctx.fillText((nt.app ? iconName(nt.app) : 'Now').toUpperCase(), tx, y + bh * 0.3)
      ctx.fillStyle = '#111827'
      ctx.font = font(700, fitSize(ctx, nt.title, tw, bh * 0.2, 700, env.body), env.body)
      ctx.fillText(nt.title, tx, y + bh * 0.55)
      if (nt.body) {
        ctx.fillStyle = '#374151'
        ctx.font = font(500, bh * 0.17, env.body)
        ctx.fillText(wrap(ctx, nt.body, tw, 1)[0] ?? '', tx, y + bh * 0.8)
      }
      ctx.restore()
    }
    ctx.restore()
  },
  sounds: (pr, dur) =>
    revealTimes(pr.notifications.length, pr.cues, 0.5, Math.max(0.45, (dur - 0.8) / pr.notifications.length)).map(
      (t) => ({ t, role: 'ding' as const }),
    ),
}
