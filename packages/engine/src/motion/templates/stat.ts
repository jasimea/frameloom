import { z } from 'zod'
import { easeOutCubic } from '../../looks'
import {
  card,
  cardIn,
  countUp,
  fitSize,
  font,
  glyphBadge,
  hex,
  iconRef,
  outro,
  parseFigure,
  short,
  step,
  text,
  wrap,
} from '../kit'
import type { MotionTemplate } from '../types'

const Params = z.object({
  value: text('92%', 16),
  label: text('of new hires stay past their first year', 90),
  icon: iconRef(''),
  accent: hex,
})
type Params = z.infer<typeof Params>

const dims = (s: number, icon: boolean) => ({ w: s * 0.8, h: s * (icon ? 0.6 : 0.46) })

/** One striking figure that counts up, with a short label. */
export const stat: MotionTemplate<Params> = {
  id: 'stat',
  label: 'Big number',
  category: 'data',
  summary:
    'One striking figure that counts up with a short label. Use for a percentage, amount, price, count or duration the script says ("92% stay", "$1.2M saved", "3x faster", "10,000+ users").',
  params: Params,
  fields: [
    { key: 'value', label: 'Number', kind: 'text', max: 16 },
    { key: 'label', label: 'Label', kind: 'text', max: 90 },
    { key: 'icon', label: 'Icon', kind: 'icon' },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  defaultDuration: 3.5,
  layout: 'box',
  size: (p, pr) => dims(short(p), !!pr.icon),
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h } = dims(s, !!pr.icon)
    const enter = cardIn(env)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    card(ctx, -w / 2, -h / 2, w, h, { r: s * 0.045, fill: '#ffffff' })
    let y = -h / 2 + s * 0.05
    if (pr.icon) {
      glyphBadge(env, pr.icon, 0, y + s * 0.06, s * 0.12)
      y += s * 0.14
    }
    // The number counts up over its first 1.3 s.
    const shown = countUp(pr.value, easeOutCubic(step(env.t, 0.2, 1.3)))
    ctx.fillStyle = env.accent
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // Size from the final text, so the number doesn't jump as digits appear.
    const size = fitSize(ctx, pr.value, w - s * 0.1, s * 0.19, 800, env.heading)
    ctx.font = font(800, size, env.heading)
    ctx.fillText(shown, 0, y + s * 0.1)
    y += s * 0.21
    ctx.fillStyle = '#374151'
    ctx.font = font(600, s * 0.046, env.body)
    const lines = wrap(ctx, pr.label, w - s * 0.12, 2)
    for (const [i, l] of lines.entries()) ctx.fillText(l, 0, y + s * 0.03 + i * s * 0.058)
  },
  // The count lands.
  sounds: (pr) => (parseFigure(pr.value) ? [{ t: 1.5, role: 'confirm' }] : []),
}
