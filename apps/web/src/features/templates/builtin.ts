import { addSticker, addText, projectDuration, setAnimation } from '@frameloom/engine'
import { type AspectKey, emptyProject, type Project, US } from '@frameloom/schema'
import { produce } from 'immer'

/**
 * Starter templates: layouts (titles, stickers, caption style, motion) without media.
 * "Use template" copies the layout into a new project; people then add their own clips.
 */
export interface BuiltinTemplate {
  id: string
  name: string
  category: 'Social' | 'Marketing' | 'YouTube' | 'Podcast'
  description: string
  aspect: AspectKey
  build: (p: Project) => void
}

const s = (sec: number) => Math.round(sec * US)

function title(
  p: Project,
  text: string,
  at: number,
  dur: number,
  o: {
    y?: number
    size?: number
    color?: string
    box?: string | null
    weight?: number
    anim?: string
    out?: string
  } = {},
) {
  const W = p.canvas.width
  const id = addText(p, {
    text,
    at: s(at),
    duration: s(dur),
    y: Math.round((o.y ?? -0.3) * p.canvas.height),
    style: {
      fontSize: Math.round(W * (o.size ?? 0.085)),
      fontWeight: o.weight ?? 800,
      color: o.color ?? '#ffffff',
      background: o.box ?? null,
    },
  })
  setAnimation(p, id, {
    in: { kind: (o.anim ?? 'pop') as never, duration: 450_000 },
    ...(o.out ? { out: { kind: o.out as never, duration: 350_000 } } : {}),
  })
  return id
}

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: 'builtin:talking-head',
    name: 'Talking head',
    category: 'Social',
    description: 'Hook title, bold captions and a follow sticker at the end.',
    aspect: '9:16',
    build: (p) => {
      p.captionStyle = { ...p.captionStyle, preset: 'bold-pop', highlight: '#facc15', position: 'bottom' }
      title(p, 'Your hook goes here', 0, 3, { box: '#facc15', color: '#0a0a0a', out: 'fade' })
      const f = addSticker(p, 'shape:follow', s(12), {
        duration: s(3),
        color: '#ef4444',
        y: Math.round(p.canvas.height * 0.3),
      })
      setAnimation(p, f, { loop: { kind: 'pulse', speed: 1.2 } })
    },
  },
  {
    id: 'builtin:product-promo',
    name: 'Product promo',
    category: 'Marketing',
    description: 'Launch title, three selling points, sale badge and call to action.',
    aspect: '9:16',
    build: (p) => {
      title(p, 'Introducing ✦ Your product', 0, 3, { anim: 'slide-up', out: 'fade' })
      const points = ['Point one: what it does', 'Point two: why it matters', 'Point three: proof']
      for (const [i, t] of points.entries())
        title(p, t, 3 + i * 2.5, 2.5, { y: 0.25, size: 0.06, weight: 700, anim: 'slide-left', box: '#0a0a0aCC' })
      const sale = addSticker(p, 'shape:sale', s(3), {
        duration: s(7.5),
        color: '#ef4444',
        x: Math.round(p.canvas.width * 0.26),
        y: -Math.round(p.canvas.height * 0.32),
      })
      setAnimation(p, sale, { loop: { kind: 'wiggle', speed: 1 } })
      title(p, 'Shop now →', 10.5, 3, { y: 0, size: 0.1, box: '#f97316', anim: 'zoom' })
    },
  },
  {
    id: 'builtin:quote-card',
    name: 'Quote card',
    category: 'Social',
    description: 'A typed-out quote with attribution on a dark card.',
    aspect: '4:5',
    build: (p) => {
      p.canvas.background = '#111827'
      title(p, '“Write the quote you want people to remember.”', 0.3, 7.7, {
        y: -0.05,
        size: 0.075,
        weight: 700,
        anim: 'typewriter',
      })
      title(p, '— Name, Role', 4, 4, { y: 0.28, size: 0.045, weight: 500, color: '#facc15', anim: 'fade' })
    },
  },
  {
    id: 'builtin:podcast-clip',
    name: 'Podcast clip',
    category: 'Podcast',
    description: 'Episode title bar with karaoke captions for a highlight.',
    aspect: '9:16',
    build: (p) => {
      p.captionStyle = { ...p.captionStyle, preset: 'karaoke', highlight: '#4ade80', position: 'middle', size: 0.07 }
      title(p, 'EP 12 · Guest name', 0, 30, { y: -0.36, size: 0.05, weight: 700, box: '#0a0a0aCC', anim: 'slide-down' })
      const mic = addSticker(p, 'emoji:🎙️', 0, { duration: s(30), y: Math.round(p.canvas.height * 0.33), scale: 0.6 })
      setAnimation(p, mic, { in: null, loop: { kind: 'float', speed: 1 } })
    },
  },
  {
    id: 'builtin:youtube-intro',
    name: 'YouTube intro',
    category: 'YouTube',
    description: 'Big zoom title, subtitle and a wiggling subscribe button.',
    aspect: '16:9',
    build: (p) => {
      title(p, 'CHANNEL NAME', 0, 4, { y: -0.08, size: 0.08, anim: 'zoom', out: 'fade' })
      title(p, 'New videos every week', 0.6, 3.4, { y: 0.1, size: 0.035, weight: 500, anim: 'slide-up', out: 'fade' })
      const sub = addSticker(p, 'shape:subscribe', s(1.2), {
        duration: s(2.8),
        color: '#ef4444',
        x: Math.round(p.canvas.width * 0.34),
        y: Math.round(p.canvas.height * 0.36),
        scale: 0.8,
      })
      setAnimation(p, sub, { loop: { kind: 'wiggle', speed: 1 } })
    },
  },
  {
    id: 'builtin:listicle',
    name: '3 quick tips',
    category: 'Social',
    description: 'Title card followed by three numbered tips.',
    aspect: '9:16',
    build: (p) => {
      title(p, '3 tips for ___', 0, 2.5, { box: '#facc15', color: '#0a0a0a', out: 'fade' })
      for (const [i, t] of ['1. First tip', '2. Second tip', '3. Third tip'].entries())
        title(p, t, 2.5 + i * 3, 3, { y: -0.25, size: 0.07, anim: 'slide-left', out: 'slide-right' })
      addSticker(p, 'shape:check', s(11.5), { duration: s(2), color: '#4ade80', y: Math.round(p.canvas.height * 0.15) })
    },
  },
]

export function builtinTemplate(id: string) {
  return BUILTIN_TEMPLATES.find((t) => t.id === id) ?? null
}

/** Build a template's document (new ids every time). */
export function buildTemplateDoc(t: BuiltinTemplate, id: string, name: string): Project {
  return produce(emptyProject(id, name, t.aspect), (d) => {
    t.build(d as Project)
  })
}

export function templateDuration(doc: Project) {
  return projectDuration(doc)
}
