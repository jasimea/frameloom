import { z } from 'zod'
import { brandIcon } from '../icons'
import {
  alpha,
  appTile,
  bookedSlot,
  card,
  check,
  fitSize,
  font,
  hex,
  iconRef,
  onColor,
  outro,
  popIn,
  rrect,
  short,
  slideIn,
  step,
  text,
} from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  app: iconRef(''),
  month: text('JUN', 12),
  day: text('14', 4),
  weekday: text('Saturday', 16),
  slots: z
    .array(z.string().transform((s) => s.trim().slice(0, 12)))
    .min(1)
    .max(5)
    .catch(['10:00', '11:00', '12:00'])
    .default(['10:00', '11:00', '12:00']),
  /** The booked time itself, e.g. "10:00" or "10am". */
  booked: z
    .union([z.string().max(12), z.number()])
    .catch('10:00')
    .default('10:00'),
  /** Older documents: 1-based slot number. */
  pick: z.coerce.number().int().min(1).max(5).optional().catch(undefined),
  event: text('Meeting', 48),
  badge: text('Booked', 20),
  accent: hex,
})
type Params = z.infer<typeof Params>

const dims = (s: number) => ({ w: s * 0.8, h: s * 0.52 })

/** A calendar card: a time slot fills in and gets a "Booked ✓" stamp. */
export const calendar: MotionTemplate<Params> = {
  id: 'calendar',
  label: 'Calendar booking',
  category: 'data',
  summary:
    'A calendar card where a time slot gets booked with a check badge. Use for appointments, viewings, meetings.',
  params: Params,
  fields: [
    { key: 'app', label: 'App', kind: 'icon' },
    { key: 'month', label: 'Month', kind: 'text', max: 12 },
    { key: 'day', label: 'Day', kind: 'text', max: 4 },
    { key: 'weekday', label: 'Weekday', kind: 'text', max: 16 },
    { key: 'slots', label: 'Time slots', kind: 'list', max: 5, item: 'Time' },
    { key: 'booked', label: 'Booked time', kind: 'text', max: 12 },
    { key: 'event', label: 'Event', kind: 'text', max: 48 },
    { key: 'badge', label: 'Badge', kind: 'text', max: 20 },
    { key: 'accent', label: 'Accent', kind: 'color' },
  ],
  defaultDuration: 3.5,
  layout: 'box',
  size: (p) => dims(short(p)),
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h } = dims(s)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = slideIn(env.t, 0, 0.45)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    const brand = brandIcon(pr.app)
    const accent = !env.customAccent && brand ? `#${brand.hex}` : env.accent
    const r = s * 0.04
    card(ctx, x0, y0, w, h, { r, fill: '#ffffff' })

    // Date block.
    const dw = w * 0.32
    ctx.save()
    rrect(ctx, x0, y0, w, h, r)
    ctx.clip()
    ctx.fillStyle = '#f3f4f6'
    ctx.fillRect(x0, y0, dw, h)
    ctx.fillStyle = accent
    ctx.fillRect(x0, y0, dw, h * 0.22)
    ctx.restore()
    ctx.fillStyle = onColor(accent)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = font(800, fitSize(ctx, pr.month.toUpperCase(), dw * 0.8, h * 0.11, 800, env.heading), env.heading)
    ctx.fillText(pr.month.toUpperCase(), x0 + dw / 2, y0 + h * 0.11)
    ctx.fillStyle = '#111827'
    ctx.font = font(800, fitSize(ctx, pr.day, dw * 0.85, h * 0.36, 800, env.heading), env.heading)
    ctx.fillText(pr.day, x0 + dw / 2, y0 + h * 0.52)
    ctx.fillStyle = '#6b7280'
    ctx.font = font(600, fitSize(ctx, pr.weekday, dw * 0.85, h * 0.075, 600, env.body), env.body)
    ctx.fillText(pr.weekday, x0 + dw / 2, y0 + h * 0.8)
    if (pr.app) appTile(env, pr.app, x0 + dw - h * 0.08, y0 + h - h * 0.08, h * 0.12)

    // Slots: they appear, then the chosen one fills with the accent.
    const { slots, index: pick } = bookedSlot(pr.slots, pr.pick && pr.booked === '10:00' ? pr.pick : pr.booked)
    const n = slots.length
    const sx = x0 + dw + w * 0.05
    const sw = w - dw - w * 0.1
    const sh = Math.min(h * 0.17, (h * 0.78) / n - h * 0.03)
    const top = y0 + (h - (n * sh + (n - 1) * h * 0.035)) / 2
    const fillAt = Math.min(1.0, env.dur * 0.3)
    slots.forEach((label, i) => {
      const k = popIn(env.t, 0.25 + i * 0.1, 0.35)
      if (k <= 0) return
      const y = top + i * (sh + h * 0.035)
      const chosen = i === pick
      const f = chosen ? step(env.t, fillAt, 0.4) : 0
      ctx.save()
      ctx.globalAlpha *= Math.min(1, k)
      ctx.fillStyle = chosen ? alpha(accent, 0.12 + 0.88 * f) : '#f3f4f6'
      rrect(ctx, sx, y, sw, sh, sh * 0.25)
      ctx.fill()
      ctx.fillStyle = f > 0.5 ? onColor(accent) : '#374151'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = font(700, sh * 0.4, env.body)
      ctx.fillText(label, sx + sh * 0.35, y + sh / 2)
      if (chosen && f > 0) {
        const ex = sx + sh * 0.35 + ctx.measureText(label).width + sh * 0.4
        ctx.font = font(600, fitSize(ctx, pr.event, sw - (ex - sx) - sh * 0.9, sh * 0.34, 600, env.body), env.body)
        ctx.globalAlpha *= f
        ctx.fillText(pr.event, ex, y + sh / 2)
      }
      ctx.restore()
    })

    // The stamp.
    const b = popIn(env.t, fillAt + 0.45, 0.45)
    if (b > 0) {
      const bh = h * 0.16
      ctx.font = font(800, bh * 0.45, env.heading)
      const bw = ctx.measureText(pr.badge).width + bh * 1.5
      const bx = x0 + w - bw * 0.55
      const by = y0 - bh * 0.25
      ctx.save()
      ctx.translate(bx, by)
      ctx.rotate(-0.08)
      ctx.scale(b, b)
      card(ctx, -bw / 2, -bh / 2, bw, bh, { r: bh / 2, fill: '#16a34a', shadow: bh * 0.3 })
      check(ctx, -bw / 2 + bh * 0.5, 0, bh * 0.28, 1, '#ffffff')
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = font(800, bh * 0.45, env.heading)
      ctx.fillText(pr.badge, -bw / 2 + bh * 0.9, bh * 0.02)
      ctx.restore()
    }
  },
}
