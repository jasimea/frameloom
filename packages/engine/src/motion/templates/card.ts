import { z } from 'zod'
import { easeOutCubic } from '../../looks'
import {
  alpha,
  appTile,
  cardIn,
  countUp,
  card as drawCard,
  fitSize,
  font,
  glyphBadge,
  hex,
  iconRef,
  list,
  onColor,
  outro,
  popIn,
  rrect,
  short,
  step,
  text,
  wrap,
} from '../kit'
import type { MotionEnv, MotionTemplate } from '../types'

/**
 * A card the AI (or the user) composes from blocks when no other graphic fits. The model only says
 * what goes in it; sizes, spacing, fonts, colours and animation come from here, so any combination
 * looks designed and stays on brand.
 */
export const BLOCK_TYPES = ['heading', 'text', 'icon', 'number', 'list', 'badge', 'image', 'divider'] as const
type BlockType = (typeof BLOCK_TYPES)[number]

const Block = z.object({
  type: z.enum(BLOCK_TYPES).catch('text'),
  /** heading/text/badge: the words; number: "92%"; list: items separated by ";" or new lines. */
  text: text('', 160),
  /** icon/image: "icon:<name>", a brand slug or "asset:<id>"; also a small icon beside a heading. */
  icon: iconRef(''),
})
type Block = z.infer<typeof Block>

const Params = z.object({
  layout: z.enum(['stack', 'row', 'grid']).catch('stack').default('stack'),
  align: z.enum(['center', 'left']).catch('center').default('center'),
  style: z.enum(['card', 'accent', 'plain']).catch('card').default('card'),
  blocks: list(
    Block,
    [
      { type: 'icon', text: '', icon: 'icon:sparkles' },
      { type: 'heading', text: 'Your headline here', icon: '' },
      { type: 'text', text: 'A short supporting line that explains it.', icon: '' },
    ],
    8,
  ),
  accent: hex,
})
type Params = z.infer<typeof Params>

const items = (t: string) =>
  t
    .split(/\s*(?:;|\n|•|·)\s*/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 6)

/** Lines a block of text needs in `width` at font size `fs` (estimate, same cap as drawing). */
const lines = (t: string, width: number, fs: number, max: number, bold = false) =>
  Math.max(1, Math.min(max, Math.ceil((t.length * fs * (bold ? 0.6 : 0.52)) / Math.max(1, width))))

const FS = { heading: 0.064, text: 0.04, list: 0.04, badge: 0.034 }
const MAX_LINES = { heading: 3, text: 4 }

/** Height of a block in a column `cw` wide (k scales type in narrow columns). */
function blockHeight(b: Block, s: number, cw: number, k: number): number {
  switch (b.type) {
    case 'heading':
      return lines(b.text, cw, s * FS.heading * k, MAX_LINES.heading, true) * s * FS.heading * k * 1.18
    case 'text':
      return lines(b.text, cw, s * FS.text * k, MAX_LINES.text) * s * FS.text * k * 1.35
    case 'list':
      return Math.max(1, items(b.text).length) * s * FS.list * k * 1.6
    case 'icon':
      return s * 0.14 * k
    case 'number':
      return s * 0.16 * k
    case 'badge':
      return s * 0.07 * k
    case 'image':
      return s * 0.3 * k
    case 'divider':
      return s * 0.02
  }
}

interface Cell {
  b: Block
  x: number
  y: number
  w: number
  h: number
  k: number
  i: number
}

const leads = (b: Block) => b.type === 'icon' || b.type === 'image' || b.type === 'number'

/**
 * Which blocks share a column in a row or grid. An icon, image or number starts a column and the
 * blocks after it sit under it (icon, label, icon, label…). Written the other way round (all the
 * icons first) the other blocks are dealt under the icons in turn. Without such blocks,
 * each block is its own column. A stack is one column.
 */
function columnsOf(blocks: Block[], layout: Params['layout']): Block[][] {
  if (layout === 'stack') return [blocks]
  const k = blocks.filter(leads).length
  if (k < 2) return blocks.map((b) => [b])
  if (blocks.slice(0, k).every(leads)) {
    // All the icons first: the rest go under them in turn (label 1 under icon 1, …).
    const cols = blocks.slice(0, k).map((b) => [b])
    for (const [m, b] of blocks.slice(k).entries()) cols[m % k]!.push(b)
    return cols
  }
  const out: Block[][] = []
  for (const b of blocks) {
    if (leads(b) || !out.length) out.push([b])
    else out.at(-1)!.push(b)
  }
  return out
}

/** Where every block goes, centred on the origin. Pure: the same params always give the same layout. */
function layoutCard(s: number, pr: Params) {
  const pad = s * 0.055
  const gap = s * 0.024
  const blocks = pr.blocks.length ? pr.blocks : [{ type: 'text' as BlockType, text: ' ', icon: '' }]
  const groups = columnsOf(blocks, pr.layout)
  const cols = pr.layout === 'stack' ? 1 : Math.min(pr.layout === 'grid' ? 2 : 4, groups.length)
  const w = pr.layout === 'stack' ? s * 0.8 : s * 0.9
  const cw = (w - pad * 2 - gap * (cols - 1)) / cols
  const k = cols === 1 ? 1 : Math.max(0.62, Math.sqrt(cw / (s * 0.7)))
  const cells: Cell[] = []
  let y = 0
  let order = 0
  // Groups fill rows of `cols`; inside a group, blocks stack.
  for (let r = 0; r * cols < groups.length; r++) {
    const row = groups.slice(r * cols, r * cols + cols)
    // The n-th block of every column in a row gets the same height, so icons and labels line up.
    const depth = Math.max(...row.map((g) => g.length))
    const slot = Array.from({ length: depth }, (_, d) =>
      Math.max(...row.map((g) => (g[d] ? blockHeight(g[d]!, s, cw, k) : 0))),
    )
    row.forEach((g, c) => {
      let gy = y
      g.forEach((b, d) => {
        cells.push({ b, x: pad + c * (cw + gap), y: gy, w: cw, h: slot[d]!, k, i: order++ })
        gy += slot[d]! + gap * 0.5
      })
    })
    y += slot.reduce((a, b) => a + b, 0) + gap * 0.5 * (depth - 1) + gap
  }
  const h = y - gap + pad * 2
  for (const c of cells) {
    c.x -= w / 2
    c.y += pad - h / 2
  }
  return { w, h, cells }
}

function drawBlock(env: MotionEnv, pr: Params, c: Cell, ink: string, sub: string) {
  const { ctx, s } = env
  const { b, x, y, w, h, k } = c
  const center = pr.align === 'center' || pr.layout !== 'stack'
  const tx = center ? x + w / 2 : x
  ctx.textAlign = center ? 'center' : 'left'
  ctx.textBaseline = 'middle'
  switch (b.type) {
    case 'heading':
    case 'text': {
      const heading = b.type === 'heading'
      const base = s * (heading ? FS.heading : FS.text) * k
      const lh = base * (heading ? 1.18 : 1.35)
      // The block's height was planned for `room` lines: shrink the type until the text fits them.
      const room = Math.max(1, Math.round(h / lh))
      let fs = base
      let ls: string[] = []
      for (let i = 0; i < 6; i++) {
        ctx.font = font(heading ? 800 : 500, fs, heading ? env.heading : env.body)
        ls = wrap(ctx, b.text, w, 99)
        if (ls.length <= room) break
        fs *= 0.9
      }
      if (ls.length > room) ls = wrap(ctx, b.text, w, room)
      ctx.fillStyle = heading ? ink : sub
      const step = h / Math.max(1, ls.length)
      for (const [i, l] of ls.entries()) ctx.fillText(l, tx, y + step * (i + 0.5))
      return
    }
    case 'list': {
      const fs = s * FS.list * k
      const lh = fs * 1.6
      ctx.font = font(600, fs, env.body)
      items(b.text).forEach((it, i) => {
        const cy = y + lh * (i + 0.5)
        const dotX = center ? tx - Math.min(w, ctx.measureText(it).width) / 2 - fs * 0.8 : x + fs * 0.35
        // Bullets in the accent, or in the text colour on an accent card.
        ctx.fillStyle = pr.style === 'accent' ? ink : env.accent
        ctx.beginPath()
        ctx.arc(dotX, cy, fs * 0.22, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = ink
        const lx = center ? tx : x + fs * 1.1
        ctx.font = font(600, fitSize(ctx, it, w - fs * 1.4, fs, 600, env.body), env.body)
        ctx.fillText(it, lx, cy)
      })
      return
    }
    case 'icon': {
      const size = h * 0.95
      glyphBadge(env, b.icon || 'icon:sparkles', center ? tx : x + size / 2, y + h / 2, size)
      return
    }
    case 'number': {
      const p = easeOutCubic(step(env.t, 0.3 + c.i * 0.12, 1.2))
      ctx.fillStyle = pr.style === 'accent' ? ink : env.accent
      ctx.font = font(800, fitSize(ctx, b.text || '0', w, h * 0.85, 800, env.heading), env.heading)
      ctx.fillText(countUp(b.text || '0', p), tx, y + h / 2)
      return
    }
    case 'badge': {
      const fs = s * FS.badge * k
      ctx.font = font(800, fs, env.heading)
      const bw = Math.min(w, ctx.measureText(b.text).width + fs * 1.6)
      const bx = center ? tx - bw / 2 : x
      ctx.fillStyle = pr.style === 'accent' ? alpha(ink, 0.18) : env.accent
      rrect(ctx, bx, y + h * 0.1, bw, h * 0.8, h * 0.4)
      ctx.fill()
      ctx.fillStyle = pr.style === 'accent' ? ink : onColor(env.accent)
      ctx.textAlign = 'center'
      ctx.font = font(800, fitSize(ctx, b.text, bw - fs, fs, 800, env.heading), env.heading)
      ctx.fillText(b.text, bx + bw / 2, y + h / 2)
      return
    }
    case 'image': {
      const ref = b.icon
      if (ref.startsWith('asset:')) {
        const img = env.image(ref.slice(6))
        ctx.save()
        rrect(ctx, x, y, w, h, s * 0.025)
        ctx.fillStyle = '#e5e7eb'
        ctx.fill()
        if (img) {
          ctx.clip()
          // Cover the cell.
          const sc = Math.max(w / img.width, h / img.height)
          ctx.drawImage(
            img.image,
            x + (w - img.width * sc) / 2,
            y + (h - img.height * sc) / 2,
            img.width * sc,
            img.height * sc,
          )
        }
        ctx.restore()
      } else if (ref) {
        const size = Math.min(w, h) * 0.8
        appTile(env, ref, x + w / 2, y + h / 2, size)
      }
      return
    }
    case 'divider': {
      ctx.fillStyle = alpha(ink, 0.15)
      ctx.fillRect(center ? x + w * 0.3 : x, y + h / 2 - s * 0.002, center ? w * 0.4 : w * 0.3, s * 0.004)
      return
    }
  }
}

export const customCard: MotionTemplate<Params> = {
  id: 'card',
  label: 'Custom card',
  category: 'brand',
  summary:
    'A card composed from blocks when no other graphic fits. "blocks" in order, each {"type","text","icon"}: heading, text, icon (icon:<name>), number ("92%"), list (items separated by ";"), badge (short label), image (asset or icon), divider. "layout": stack (one column), row (side by side, e.g. 3 icons with labels) or grid (2 columns); "style": card, accent or plain.',
  params: Params,
  fields: [
    {
      key: 'layout',
      label: 'Layout',
      kind: 'enum',
      options: [
        { value: 'stack', label: 'Stack' },
        { value: 'row', label: 'Row' },
        { value: 'grid', label: 'Grid' },
      ],
    },
    {
      key: 'align',
      label: 'Align',
      kind: 'enum',
      options: [
        { value: 'center', label: 'Centre' },
        { value: 'left', label: 'Left' },
      ],
    },
    {
      key: 'style',
      label: 'Style',
      kind: 'enum',
      options: [
        { value: 'card', label: 'White card' },
        { value: 'accent', label: 'Brand colour' },
        { value: 'plain', label: 'No background' },
      ],
    },
    {
      key: 'blocks',
      label: 'Blocks',
      kind: 'records',
      max: 8,
      fields: [
        {
          key: 'type',
          label: 'Type',
          kind: 'enum',
          options: BLOCK_TYPES.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) })),
        },
        { key: 'text', label: 'Text', kind: 'text', max: 160 },
        { key: 'icon', label: 'Icon or image', kind: 'icon' },
      ],
    },
    { key: 'accent', label: 'Colour', kind: 'color' },
  ],
  defaultDuration: 4,
  layout: 'box',
  size: (p, pr) => {
    const { w, h } = layoutCard(short(p), pr)
    return { w, h }
  },
  draw: (env, pr) => {
    const { ctx, s } = env
    const { w, h, cells } = layoutCard(s, pr)
    const enter = cardIn(env)
    ctx.globalAlpha *= outro(env) * Math.min(1, enter * 1.4)
    ctx.translate(0, (1 - enter) * s * 0.05)
    if (pr.style !== 'plain')
      drawCard(ctx, -w / 2, -h / 2, w, h, { r: s * 0.045, fill: pr.style === 'accent' ? env.accent : '#ffffff' })
    const ink = pr.style === 'accent' ? onColor(env.accent) : pr.style === 'plain' ? '#ffffff' : '#111827'
    const sub = pr.style === 'card' ? '#4b5563' : alpha(ink, 0.82)
    if (pr.style === 'plain') {
      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = s * 0.012
    }
    for (const c of cells) {
      // Blocks arrive one after another.
      const k = Math.min(1, popIn(env.t, 0.2 + c.i * 0.14, 0.4))
      if (k <= 0) continue
      ctx.save()
      ctx.globalAlpha *= k
      ctx.translate(0, (1 - k) * s * 0.02)
      drawBlock(env, pr, c, ink, sub)
      ctx.restore()
    }
  },
  sounds: (pr) => pr.blocks.slice(0, 4).map((_, i) => ({ t: 0.2 + i * 0.14, role: 'pop' as const })),
}
