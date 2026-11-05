import { z } from 'zod'
import { easeOutCubic } from '../../looks'
import { appTile, fitSize, font, hex, iconName, iconRef, list, outro, popIn, short, step, text } from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  apps: list(iconRef('gmail'), ['googlecalendar', 'googlesheets', 'googledrive', 'gmail', 'instagram'], 8),
  into: iconRef('whatsapp'),
  label: text('', 60),
  accent: hex,
})
type Params = z.infer<typeof Params>

const dims = (s: number) => ({ w: s * 0.86, h: s * 0.74, r: s * 0.27, tile: s * 0.13, hub: s * 0.24 })

/** Many app logos fly into one: "everything in one place". */
export const appMerge: MotionTemplate<Params> = {
  id: 'app-merge',
  label: 'Apps into one',
  category: 'apps',
  summary: 'Several app logos circle, then fly into one hub logo. Use for "all in one place" or replacing many tools.',
  params: Params,
  fields: [
    { key: 'apps', label: 'Apps', kind: 'icons', max: 8 },
    { key: 'into', label: 'Into', kind: 'icon' },
    { key: 'label', label: 'Caption', kind: 'text', max: 60 },
    { key: 'accent', label: 'Accent', kind: 'color' },
  ],
  requires: ['apps', 'into'],
  defaultDuration: 3.5,
  layout: 'box',
  size: (p) => {
    const d = dims(short(p))
    return { w: d.w, h: d.h }
  },
  draw: (env, pr) => {
    const { ctx } = env
    const d = dims(env.s)
    ctx.globalAlpha *= outro(env)
    const cy = pr.label ? -d.h * 0.07 : 0
    const n = pr.apps.length
    // Timeline (scaled to the clip): orbit in, gather, hub pops.
    const k = Math.min(1, env.dur / 3.5)
    const gather = 1.0 * k
    const hubAt = 1.55 * k
    const into = hubAt + 0.1

    // Ring that pulses when the hub lands.
    const ring = step(env.t, into, 0.8)
    if (ring > 0 && ring < 1) {
      ctx.save()
      ctx.strokeStyle = `rgba(255,255,255,${(0.55 * (1 - ring)).toFixed(3)})`
      ctx.lineWidth = d.hub * 0.06
      ctx.beginPath()
      ctx.arc(0, cy, d.hub * (0.55 + ring * 0.9), 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    }

    pr.apps.forEach((ref, i) => {
      const appear = popIn(env.t, 0.05 + i * 0.08, 0.4)
      if (appear <= 0) return
      const a0 = -Math.PI / 2 + (i / n) * Math.PI * 2
      const spin = env.t * 0.5
      const fly = easeOutCubic(step(env.t, gather + i * 0.05, 0.55))
      if (fly >= 1) return
      const r = d.r * (1 - fly)
      const x = Math.cos(a0 + spin) * r
      const y = cy + Math.sin(a0 + spin) * r
      ctx.save()
      ctx.globalAlpha *= 1 - fly * fly
      ctx.translate(x, y)
      const sc = appear * (1 - fly * 0.6)
      ctx.scale(sc, sc)
      appTile(env, ref, 0, 0, d.tile)
      ctx.restore()
    })

    const hub = popIn(env.t, hubAt, 0.5)
    if (hub > 0) {
      ctx.save()
      ctx.translate(0, cy)
      ctx.scale(hub, hub)
      appTile(env, pr.into, 0, 0, d.hub)
      ctx.restore()
    }
    if (pr.label) {
      const p = step(env.t, hubAt + 0.25, 0.4)
      if (p > 0) {
        const size = fitSize(ctx, pr.label, d.w, env.s * 0.058, 800, env.heading)
        ctx.save()
        ctx.globalAlpha *= p
        ctx.font = font(800, size, env.heading)
        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.shadowColor = 'rgba(0,0,0,0.5)'
        ctx.shadowBlur = size * 0.3
        ctx.fillText(pr.label, 0, cy + d.hub * 0.5 + d.h * 0.13 + (1 - p) * size * 0.4)
        ctx.restore()
      }
    } else if (hub >= 1 && !pr.into.startsWith('asset:')) {
      // Name the hub when there's no caption.
      const name = iconName(pr.into)
      const size = env.s * 0.04
      ctx.save()
      ctx.globalAlpha *= step(env.t, hubAt + 0.3, 0.3)
      ctx.font = font(700, size, env.body)
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.fillText(name, 0, cy + d.hub * 0.62)
      ctx.restore()
    }
  },
}
