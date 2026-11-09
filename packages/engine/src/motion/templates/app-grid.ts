import { z } from 'zod'
import {
  appTile,
  cues,
  fitSize,
  font,
  hex,
  iconName,
  iconRef,
  list,
  outro,
  popIn,
  revealTimes,
  short,
  text,
} from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  apps: list(
    iconRef('whatsapp'),
    ['googlecalendar', 'googlesheets', 'googledrive', 'gmail', 'whatsapp', 'instagram'],
    12,
  ),
  title: text('', 60),
  labels: z.enum(['names', 'logos']).catch('names').default('names'),
  accent: hex,
  cues,
})
type Params = z.infer<typeof Params>

function grid(n: number) {
  const cols = n <= 3 ? n : n === 4 ? 2 : n <= 6 ? 3 : 4
  return { cols, rows: Math.ceil(n / cols) }
}

function dims(s: number, pr: Params) {
  const { cols, rows } = grid(pr.apps.length)
  const tile = s * (pr.apps.length <= 4 ? 0.2 : 0.16)
  const gap = tile * 0.42
  const label = pr.labels === 'names' ? tile * 0.42 : 0
  const title = pr.title ? s * 0.1 : 0
  return {
    cols,
    rows,
    tile,
    gap,
    label,
    title,
    w: cols * tile + (cols - 1) * gap + tile * 0.5,
    h: title + rows * (tile + label) + (rows - 1) * gap * 0.6 + tile * 0.3,
  }
}

/** App logos pop into a grid one after another. */
export const appGrid: MotionTemplate<Params> = {
  id: 'app-grid',
  label: 'App grid',
  category: 'apps',
  summary: 'Logos of apps or tools pop in as a grid. Use when listing the tools/apps involved.',
  params: Params,
  fields: [
    { key: 'apps', label: 'Apps', kind: 'icons', max: 12 },
    { key: 'title', label: 'Title', kind: 'text', max: 60 },
    {
      key: 'labels',
      label: 'Names',
      kind: 'enum',
      options: [
        { value: 'names', label: 'Show names' },
        { value: 'logos', label: 'Logos only' },
      ],
    },
    { key: 'accent', label: 'Accent', kind: 'color' },
  ],
  heading: 'title',
  reveal: { key: 'apps', say: (x) => iconName(String(x)) },
  requires: ['apps'],
  defaultDuration: 3,
  layout: 'box',
  size: (p, pr) => {
    const d = dims(short(p), pr)
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx } = env
    const d = dims(env.s, pr)
    const fade = outro(env)
    ctx.globalAlpha *= fade
    let y = -d.h / 2 + d.tile * 0.15
    if (pr.title) {
      const size = fitSize(ctx, pr.title, d.w, env.s * 0.06, 800, env.heading)
      ctx.save()
      ctx.font = font(800, size, env.heading)
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.shadowColor = 'rgba(0,0,0,0.5)'
      ctx.shadowBlur = size * 0.3
      ctx.globalAlpha *= Math.min(1, popIn(env.t, 0, 0.4))
      ctx.fillText(pr.title, 0, y + d.title * 0.4)
      ctx.restore()
      y += d.title
    }
    const times = revealTimes(
      pr.apps.length,
      pr.cues,
      0.15,
      Math.min(0.14, (env.dur * 0.45) / Math.max(1, pr.apps.length)),
    )
    pr.apps.forEach((ref, i) => {
      const col = i % d.cols
      const row = Math.floor(i / d.cols)
      const inRow = Math.min(d.cols, pr.apps.length - row * d.cols)
      const rowW = inRow * d.tile + (inRow - 1) * d.gap
      const cx = -rowW / 2 + d.tile / 2 + col * (d.tile + d.gap)
      const cy = y + d.tile / 2 + row * (d.tile + d.label + d.gap * 0.6)
      const k = popIn(env.t, times[i]!)
      if (k <= 0) return
      // A gentle bob once in place.
      const bob = Math.sin(env.t * 2.2 + i) * env.s * 0.004
      ctx.save()
      ctx.translate(cx, cy + bob)
      ctx.scale(k, k)
      appTile(env, ref, 0, 0, d.tile)
      ctx.restore()
      if (pr.labels === 'names' && !ref.startsWith('asset:')) {
        const name = iconName(ref)
        const size = fitSize(ctx, name, d.tile + d.gap * 0.9, d.tile * 0.2, 600, env.body)
        ctx.save()
        ctx.globalAlpha *= Math.min(1, k)
        ctx.font = font(600, size, env.body)
        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        ctx.shadowColor = 'rgba(0,0,0,0.5)'
        ctx.shadowBlur = size * 0.4
        ctx.fillText(name, cx, cy + d.tile / 2 + d.tile * 0.1)
        ctx.restore()
      }
    })
  },
  sounds: (pr, dur) =>
    revealTimes(pr.apps.length, pr.cues, 0.15, Math.min(0.14, (dur * 0.45) / Math.max(1, pr.apps.length))).map((t) => ({
      t,
      role: 'tick' as const,
    })),
}
