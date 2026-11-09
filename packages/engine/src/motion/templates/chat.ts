import { z } from 'zod'
import { brandIcon } from '../icons'
import {
  appTile,
  card,
  cardIn,
  cues,
  font,
  hex,
  iconRef,
  list,
  onColor,
  outro,
  popIn,
  revealTimes,
  rrect,
  short,
  text,
  tint,
  typing,
  wrap,
} from '../kit'
import type { MotionTemplate } from '../types'

const Message = z.object({
  from: z.enum(['them', 'me']).catch('them').default('them'),
  text: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.replace(/\s+/g, ' ').slice(0, 140)),
})

const Params = z.object({
  /** Messaging app logo (optional: empty shows the contact's initial). */
  app: iconRef(''),
  contact: text('Alex', 40),
  messages: list(
    Message,
    [
      { from: 'them', text: 'Hi! Is this still available?' },
      { from: 'me', text: 'Yes! Want me to reserve one for you?' },
      { from: 'them', text: 'Perfect, thank you 👍' },
    ],
    6,
  ),
  accent: hex,
  cues,
})
type Params = z.infer<typeof Params>

/** Card size: as tall as the conversation needs (estimated from text length), within limits. */
function dims(s: number, messages: { text: string }[]) {
  const w = s * 0.62
  const fs = s * 0.032
  const perLine = Math.max(8, Math.floor((w * 0.72 - fs * 1.5) / (fs * 0.52)))
  const body = messages.reduce(
    (a, m) => a + Math.min(4, Math.ceil([...m.text].length / perLine)) * fs * 1.3 + fs * 1.7,
    0,
  )
  return { w, h: Math.min(s * 0.84, Math.max(s * 0.5, s * 0.12 + fs * 1.6 + body)) }
}

/** A phone-style conversation: messages type in one by one. */
export const chat: MotionTemplate<Params> = {
  id: 'chat',
  label: 'Chat conversation',
  category: 'chat',
  summary:
    'A messaging conversation (WhatsApp-style) where bubbles type in one by one. Use for customer chats, bots replying, DMs.',
  params: Params,
  fields: [
    { key: 'app', label: 'App', kind: 'icon' },
    { key: 'contact', label: 'Contact name', kind: 'text', max: 40 },
    {
      key: 'messages',
      label: 'Messages',
      kind: 'records',
      max: 6,
      fields: [
        {
          key: 'from',
          label: 'From',
          kind: 'enum',
          options: [
            { value: 'them', label: 'Them' },
            { value: 'me', label: 'Me' },
          ],
        },
        { key: 'text', label: 'Text', kind: 'text', max: 140 },
      ],
    },
    { key: 'accent', label: 'Accent', kind: 'color' },
  ],
  reveal: { key: 'messages', say: (x) => String((x as { text?: unknown }).text ?? '') },
  defaultDuration: 5,
  layout: 'box',
  size: (p, pr) => dims(short(p), pr.messages),
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h } = dims(s, pr.messages)
    const x0 = -w / 2
    const y0 = -h / 2
    const enter = cardIn(env)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.06)

    const brand = brandIcon(pr.app)
    const head = brand ? `#${brand.hex}` : env.accent
    const meFill = pr.app === 'whatsapp' ? '#d9fdd3' : tint(env.accent, 0.78)
    // Body and header.
    card(ctx, x0, y0, w, h, { r: s * 0.045, fill: '#efeae2' })
    ctx.save()
    rrect(ctx, x0, y0, w, h, s * 0.045)
    ctx.clip()
    const hh = s * 0.12
    ctx.fillStyle = tint(head, -0.35)
    ctx.fillRect(x0, y0, w, hh)
    if (pr.app) appTile(env, pr.app, x0 + hh * 0.55, y0 + hh / 2, hh * 0.56)
    else {
      // No app named: an avatar with the contact's initial, like any messenger.
      ctx.fillStyle = tint(head, 0.25)
      ctx.beginPath()
      ctx.arc(x0 + hh * 0.55, y0 + hh / 2, hh * 0.3, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.font = font(700, hh * 0.3, env.body)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(([...pr.contact][0] ?? '•').toUpperCase(), x0 + hh * 0.55, y0 + hh / 2 + hh * 0.02)
    }
    ctx.fillStyle = '#ffffff'
    ctx.font = font(700, s * 0.04, env.body)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(pr.contact, x0 + hh * 1.0, y0 + hh * 0.42)
    ctx.font = font(500, s * 0.026, env.body)
    ctx.globalAlpha *= 0.8
    ctx.fillText('online', x0 + hh * 1.0, y0 + hh * 0.72)
    ctx.restore()

    // Messages: typing dots, then the bubble. Spread over the clip.
    const n = pr.messages.length
    const start = 0.5
    const per = Math.max(0.6, (env.dur - start - 0.6) / n)
    // A message's cue is when it is spoken: the bubble lands then, the typing dots just before.
    const spoken = pr.cues ? revealTimes(n, pr.cues, start, per) : null
    const fs = s * 0.032
    const padX = fs * 0.75
    const padY = fs * 0.55
    const maxW = w * 0.72
    ctx.font = font(500, fs, env.body)
    const laid = pr.messages.map((m) => {
      const lines = wrap(ctx, m.text, maxW - padX * 2, 4)
      const tw = Math.max(...lines.map((l) => ctx.measureText(l).width), fs)
      return { ...m, lines, bw: tw + padX * 2, bh: lines.length * fs * 1.3 + padY * 2 }
    })
    // Newest messages push older ones up when the card is full.
    const gap = fs * 0.6
    const top = y0 + hh + fs * 0.8
    const bottom = y0 + h - fs * 0.8
    let y = top
    const placed: { y: number; m: (typeof laid)[number]; k: number; dots: number }[] = []
    laid.forEach((m, i) => {
      const dotsFor = m.from === 'them' ? Math.min(0.55, per * 0.45) : 0.15
      const at = spoken ? Math.max(0, spoken[i]! - dotsFor) : start + i * per
      const k = popIn(env.t, at + dotsFor, 0.35)
      const dots = env.t >= at && env.t < at + dotsFor ? 1 : 0
      if (k <= 0 && !dots) return
      placed.push({ y, m, k, dots })
      y += (k > 0 ? m.bh : fs * 1.6) + gap
    })
    const overflow = Math.max(0, y - gap - bottom)
    ctx.save()
    rrect(ctx, x0, y0 + hh, w, h - hh, 0)
    ctx.clip()
    ctx.translate(0, -overflow)
    for (const { y: by, m, k, dots } of placed) {
      const mine = m.from === 'me'
      if (dots && k <= 0) {
        const bw = fs * 3.4
        const bx = mine ? -x0 - fs * 0.8 - bw : x0 + fs * 0.8
        card(ctx, bx, by, bw, fs * 1.6, { r: fs * 0.7, fill: mine ? meFill : '#ffffff', shadow: fs * 0.2 })
        typing(ctx, bx + bw / 2, by + fs * 0.8, fs * 0.28, env.t, '#8696a0')
        continue
      }
      const bx = mine ? -x0 - fs * 0.8 - m.bw : x0 + fs * 0.8
      ctx.save()
      const ox = mine ? bx + m.bw : bx
      ctx.translate(ox, by)
      ctx.scale(k, k)
      ctx.translate(-ox, -by)
      const fill = mine ? meFill : '#ffffff'
      card(ctx, bx, by, m.bw, m.bh, { r: fs * 0.7, fill, shadow: fs * 0.2 })
      ctx.fillStyle = onColor(fill)
      ctx.font = font(500, fs, env.body)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      m.lines.forEach((l, li) => {
        ctx.fillText(l, bx + padX, by + padY + li * fs * 1.3)
      })
      ctx.restore()
    }
    ctx.restore()
  },
  // Each bubble lands (when it is spoken, if the narration says it).
  sounds: (pr, dur) => {
    const n = pr.messages.length
    const start = 0.5
    const per = Math.max(0.6, (dur - start - 0.6) / n)
    const spoken = pr.cues ? revealTimes(n, pr.cues, start, per) : null
    return pr.messages.map((m, i) => {
      const dotsFor = m.from === 'them' ? Math.min(0.55, per * 0.45) : 0.15
      return { t: spoken ? spoken[i]! : start + i * per + dotsFor, role: 'pop' as const }
    })
  },
}
