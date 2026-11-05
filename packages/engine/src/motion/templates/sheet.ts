import { z } from 'zod'
import { brandIcon } from '../icons'
import {
  alpha,
  appTile,
  card,
  fitSize,
  font,
  hex,
  iconRef,
  list,
  outro,
  rrect,
  short,
  slideIn,
  step,
  text,
  typed,
} from '../kit'
import type { MotionTemplate } from '../types'

const cell = z.string().transform((s) => s.trim().slice(0, 24))
const row = z.array(cell).min(1).max(5)

const Params = z.object({
  /** Spreadsheet/CRM logo (optional). */
  app: iconRef(''),
  title: text('Orders', 32),
  columns: z
    .array(cell)
    .min(1)
    .max(5)
    .catch(['Customer', 'Amount', 'Status'])
    .default(['Customer', 'Amount', 'Status']),
  rows: list(
    row,
    [
      ['Sam', '$120', 'Shipped'],
      ['Priya', '$85', 'Packed'],
    ],
    4,
  ),
  newRow: row.catch(['Jordan', '$240', 'Paid ✓']).default(['Jordan', '$240', 'Paid ✓']),
  accent: hex,
})
type Params = z.infer<typeof Params>

const dims = (s: number, rows: number) => {
  const rh = s * 0.085
  return { w: s * 0.88, h: s * 0.13 + rh * (rows + 2) + s * 0.04, rh }
}

/** A spreadsheet where a new row slides in and its cells fill, then the last cell flashes. */
export const sheet: MotionTemplate<Params> = {
  id: 'sheet',
  label: 'Sheet update',
  category: 'data',
  summary:
    'A spreadsheet/CRM table where a new row slides in and fills itself. Use for leads, orders, records being logged.',
  params: Params,
  fields: [
    { key: 'app', label: 'App', kind: 'icon' },
    { key: 'title', label: 'Sheet name', kind: 'text', max: 32 },
    { key: 'columns', label: 'Columns', kind: 'list', max: 5, item: 'Column' },
    { key: 'newRow', label: 'New row', kind: 'list', max: 5, item: 'Cell' },
    { key: 'accent', label: 'Accent', kind: 'color' },
  ],
  defaultDuration: 3.5,
  layout: 'box',
  size: (p, pr) => {
    const d = dims(short(p), pr.rows.length)
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h, rh } = dims(s, pr.rows.length)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = slideIn(env.t, 0, 0.45)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    const brand = brandIcon(pr.app)
    const accent = !env.customAccent && brand ? `#${brand.hex}` : env.accent
    card(ctx, x0, y0, w, h, { r: s * 0.03, fill: '#ffffff' })

    // Title bar.
    const th = s * 0.11
    if (pr.app) appTile(env, pr.app, x0 + th * 0.55, y0 + th / 2, th * 0.55)
    ctx.fillStyle = '#111827'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.font = font(700, s * 0.04, env.body)
    ctx.fillText(pr.title, pr.app ? x0 + th : x0 + s * 0.035, y0 + th / 2)

    // Show only the columns the data fills (a heading over an always-empty column looks broken).
    const used = Math.max(0, pr.newRow.length, ...pr.rows.map((r) => r.length))
    const columns = pr.columns.slice(0, Math.max(1, Math.min(pr.columns.length, used || pr.columns.length)))
    const cols = columns.length
    const gx = x0 + s * 0.03
    const gw = w - s * 0.06
    const cw = gw / cols
    let y = y0 + th + s * 0.01
    const cellText = (str: string, i: number, yy: number, weight: number, color: string) => {
      ctx.fillStyle = color
      ctx.font = font(weight, fitSize(ctx, str, cw - rh * 0.4, rh * 0.36, weight, env.body), env.body)
      ctx.fillText(str, gx + i * cw + rh * 0.2, yy + rh / 2)
    }
    // Header row.
    ctx.fillStyle = '#f3f4f6'
    ctx.fillRect(gx, y, gw, rh)
    columns.forEach((c, i) => {
      cellText(c, i, y, 700, '#6b7280')
    })
    y += rh
    // Existing rows.
    for (const r of pr.rows) {
      ctx.strokeStyle = '#e5e7eb'
      ctx.lineWidth = Math.max(1, s * 0.002)
      ctx.beginPath()
      ctx.moveTo(gx, y)
      ctx.lineTo(gx + gw, y)
      ctx.stroke()
      columns.forEach((_, i) => {
        cellText(r[i] ?? '', i, y, 500, '#374151')
      })
      y += rh
    }
    // The new row: slides in, cells type one after another, last cell flashes.
    const at = Math.min(0.7, env.dur * 0.2)
    const k = slideIn(env.t, at, 0.4)
    if (k > 0) {
      ctx.save()
      ctx.globalAlpha *= k
      ctx.translate(0, (1 - k) * rh * 0.8)
      ctx.fillStyle = alpha(accent, 0.1)
      ctx.fillRect(gx, y, gw, rh)
      ctx.fillStyle = accent
      ctx.fillRect(gx, y, s * 0.006, rh)
      const per = Math.max(0.25, (env.dur - at - 1.2) / cols)
      columns.forEach((_, i) => {
        const str = pr.newRow[i] ?? ''
        const p = step(env.t, at + 0.35 + i * per, per * 0.8)
        if (p <= 0) return
        const last = i === cols - 1
        const flash = last ? step(env.t, at + 0.35 + cols * per, 0.3) : 0
        if (flash > 0) {
          ctx.fillStyle = alpha(accent, 0.85 * flash)
          rrect(ctx, gx + i * cw + rh * 0.08, y + rh * 0.12, cw - rh * 0.16, rh * 0.76, rh * 0.2)
          ctx.fill()
        }
        cellText(typed(str, p), i, y, 700, flash > 0.5 ? '#ffffff' : '#111827')
      })
      ctx.restore()
    }
  },
}
