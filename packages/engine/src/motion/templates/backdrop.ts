import { z } from 'zod'
import { alpha, hex, tint } from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  style: z.enum(['aurora', 'glow', 'grid']).catch('aurora').default('aurora'),
  accent: hex,
})
type Params = z.infer<typeof Params>

/**
 * A soft, slowly moving background in the brand colour. Script-to-video puts it behind scenes that
 * have no footage, so nothing sits on a flat empty colour. Subtle on purpose: text stays readable.
 */
export const backdrop: MotionTemplate<Params> = {
  id: 'backdrop',
  label: 'Moving background',
  category: 'brand',
  summary:
    'A subtle animated background in the brand colour, for scenes without footage. Full screen, behind everything.',
  params: Params,
  fields: [
    {
      key: 'style',
      label: 'Style',
      kind: 'enum',
      options: [
        { value: 'aurora', label: 'Aurora' },
        { value: 'glow', label: 'Glow' },
        { value: 'grid', label: 'Grid' },
      ],
    },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  defaultDuration: 4,
  layout: 'full',
  size: (p) => ({ w: p.canvas.width, h: p.canvas.height }),
  draw: (env, pr) => {
    const { ctx, w, h, s, t } = env
    const base = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2)
    base.addColorStop(0, tint(env.accent, -0.6))
    base.addColorStop(1, tint(env.accent, -0.82))
    ctx.fillStyle = base
    ctx.fillRect(-w / 2, -h / 2, w, h)

    // Slow drifting light: positions are pure functions of t (no randomness), so every render matches.
    const blobs =
      pr.style === 'glow'
        ? [{ x: 0, y: -0.1, r: 0.7, a: 0.6, sx: 0.07, sy: 0.05, p: 0 }]
        : [
            { x: -0.3, y: -0.25, r: 0.6, a: 0.55, sx: 0.12, sy: 0.08, p: 0 },
            { x: 0.32, y: 0.2, r: 0.55, a: 0.45, sx: 0.1, sy: 0.13, p: 2.1 },
            { x: 0.05, y: 0.45, r: 0.5, a: 0.38, sx: 0.14, sy: 0.09, p: 4.2 },
          ]
    for (const b of blobs) {
      const cx = (b.x + Math.sin(t * 0.35 + b.p) * b.sx) * w
      const cy = (b.y + Math.cos(t * 0.28 + b.p) * b.sy) * h
      const r = b.r * Math.max(w, h)
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
      g.addColorStop(0, alpha(tint(env.accent, 0.3), b.a))
      g.addColorStop(1, alpha(env.accent, 0))
      ctx.fillStyle = g
      ctx.fillRect(-w / 2, -h / 2, w, h)
    }

    if (pr.style === 'grid') {
      ctx.save()
      ctx.strokeStyle = 'rgba(255,255,255,0.06)'
      ctx.lineWidth = Math.max(1, s * 0.0015)
      const step = s * 0.09
      const off = (t * s * 0.01) % step
      ctx.beginPath()
      for (let x = -w / 2 - off; x <= w / 2; x += step) {
        ctx.moveTo(x, -h / 2)
        ctx.lineTo(x, h / 2)
      }
      for (let y = -h / 2 - off; y <= h / 2; y += step) {
        ctx.moveTo(-w / 2, y)
        ctx.lineTo(w / 2, y)
      }
      ctx.stroke()
      ctx.restore()
    }
    // Gentle vignette keeps the edges calm and the middle readable.
    const v = ctx.createRadialGradient(0, 0, Math.min(w, h) * 0.35, 0, 0, Math.max(w, h) * 0.75)
    v.addColorStop(0, 'rgba(0,0,0,0)')
    v.addColorStop(1, 'rgba(0,0,0,0.35)')
    ctx.fillStyle = v
    ctx.fillRect(-w / 2, -h / 2, w, h)
  },
}
