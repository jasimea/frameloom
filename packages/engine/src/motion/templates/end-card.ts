import { z } from 'zod'
import {
  appTile,
  card,
  fitSize,
  font,
  hex,
  iconRef,
  onColor,
  outro,
  popIn,
  slideIn,
  step,
  text,
  tint,
  wrap,
} from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  headline: text('Ready to get started?', 70),
  cta: text('Learn more', 32),
  logo: iconRef(''),
  handle: text('', 40),
  accent: hex,
})
type Params = z.infer<typeof Params>

/** A full-frame closing card: logo, headline and a call-to-action button that pulses. */
export const endCard: MotionTemplate<Params> = {
  id: 'end-card',
  label: 'End card',
  category: 'brand',
  summary:
    'A full-screen closing card with logo, headline and a call-to-action button. Use for the last scene (CTA, follow, visit, DM).',
  params: Params,
  fields: [
    { key: 'headline', label: 'Headline', kind: 'text', max: 70 },
    { key: 'cta', label: 'Button', kind: 'text', max: 32 },
    { key: 'logo', label: 'Logo', kind: 'icon' },
    { key: 'handle', label: 'Handle or website', kind: 'text', max: 40 },
    { key: 'accent', label: 'Background', kind: 'color' },
  ],
  defaultDuration: 3.5,
  layout: 'full',
  size: (p) => ({ w: p.canvas.width, h: p.canvas.height }),
  draw: (env, pr) => {
    const { ctx, s, w, h } = env
    const bg = step(env.t, 0, 0.4)
    ctx.globalAlpha *= outro(env, 0.25) * bg
    const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2)
    g.addColorStop(0, tint(env.accent, -0.25))
    g.addColorStop(1, tint(env.accent, -0.7))
    ctx.fillStyle = g
    ctx.fillRect(-w / 2, -h / 2, w, h)
    // Slow drifting glow, for depth.
    const gx = Math.sin(env.t * 0.6) * w * 0.15
    const glow = ctx.createRadialGradient(gx, -h * 0.1, 0, gx, -h * 0.1, s * 0.7)
    glow.addColorStop(0, 'rgba(255,255,255,0.18)')
    glow.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = glow
    ctx.fillRect(-w / 2, -h / 2, w, h)

    const maxW = Math.min(w * 0.84, s * 1.3)
    ctx.font = font(800, s * 0.085, env.heading)
    const size = fitSize(ctx, pr.headline, maxW * 2, s * 0.085, 800, env.heading)
    ctx.font = font(800, size, env.heading)
    const lines = wrap(ctx, pr.headline, maxW, 2)
    const lh = size * 1.15
    const logo = pr.logo ? s * 0.2 : 0
    const btnH = s * 0.1
    const handleH = pr.handle ? s * 0.06 : 0
    const total = logo + (logo ? s * 0.05 : 0) + lines.length * lh + s * 0.06 + btnH + handleH
    let y = -total / 2

    if (pr.logo) {
      const k = popIn(env.t, 0.15, 0.5)
      ctx.save()
      ctx.translate(0, y + logo / 2)
      ctx.scale(k, k)
      appTile(env, pr.logo, 0, 0, logo)
      ctx.restore()
      y += logo + s * 0.05
    }
    const k = slideIn(env.t, 0.35, 0.5)
    ctx.save()
    ctx.globalAlpha *= k
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = font(800, size, env.heading)
    lines.forEach((l, i) => {
      ctx.fillText(l, 0, y + lh / 2 + i * lh + (1 - k) * s * 0.04)
    })
    ctx.restore()
    y += lines.length * lh + s * 0.06

    const b = popIn(env.t, 0.7, 0.45)
    if (b > 0) {
      const pulse = 1 + Math.max(0, Math.sin((env.t - 1.2) * 4)) * 0.04 * step(env.t, 1.2, 0.2)
      ctx.font = font(800, btnH * 0.42, env.heading)
      const bw = Math.min(maxW, ctx.measureText(pr.cta).width + btnH * 1.4)
      ctx.save()
      ctx.translate(0, y + btnH / 2)
      ctx.scale(b * pulse, b * pulse)
      card(ctx, -bw / 2, -btnH / 2, bw, btnH, { r: btnH / 2, fill: '#ffffff', shadow: btnH * 0.4 })
      ctx.fillStyle = onColor('#ffffff')
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = font(800, fitSize(ctx, pr.cta, bw - btnH * 0.8, btnH * 0.42, 800, env.heading), env.heading)
      ctx.fillText(pr.cta, 0, btnH * 0.03)
      ctx.restore()
    }
    y += btnH
    if (pr.handle) {
      ctx.save()
      ctx.globalAlpha *= step(env.t, 1.0, 0.4)
      ctx.fillStyle = 'rgba(255,255,255,0.85)'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = font(600, s * 0.035, env.body)
      ctx.fillText(pr.handle, 0, y + handleH * 0.75)
      ctx.restore()
    }
  },
  // The button lands.
  sounds: () => [{ t: 0.7, role: 'pop' }],
}
