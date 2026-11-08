import { type AspectKey, emptyProject, type Project, parseProject, US } from '@frameloom/schema'
import { beforeAll, describe, expect, it } from 'vitest'
import { addAsset, insertAsset, setAspect } from '../commands'
import { addMotion } from '../creative'
import { captionBand, overlayBox, safeArea } from '../layout'
import { frameRequests, renderPlan } from '../render'
import { findClip } from '../timeline'
import { buildCaptions } from '../transcript'
import {
  BRAND_ICONS,
  brandIcon,
  describeMotionCatalog,
  drawMotionClip,
  MOTION_TEMPLATES,
  motionAssetIds,
  motionDefaults,
  motionSize,
  parseMotionParams,
} from '.'

// Node has no canvas: a context that records every drawing call.
type Call = [string, ...unknown[]]
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = { font: '10px sans-serif', globalAlpha: 1 }
  const grad = { addColorStop: () => {} }
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop]
      if (prop === 'measureText')
        return (s: string) => {
          const size = Number(/(\d+(?:\.\d+)?)px/.exec(String(target.font))?.[1] ?? 10)
          return { width: [...s].length * size * 0.55 }
        }
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => grad
      return (...args: unknown[]) => {
        calls.push([prop, ...args])
      }
    },
    set(target, prop: string, v) {
      target[prop] = v
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

beforeAll(() => {
  // Brand logos are Path2D objects; a stub is enough for recording.
  ;(globalThis as { Path2D?: unknown }).Path2D ??= class {
    constructor(readonly d?: string) {}
  }
})

function draw(p: Project, template: string, tSec: number, params: Record<string, unknown> = {}) {
  const id = addMotion(p, template, 0, { params, fit: false })!
  const clip = findClip(p, id)!.clip
  if (clip.type !== 'motion') throw new Error('not motion')
  const r = recorder()
  drawMotionClip(r.ctx, p, clip, tSec * US, () => null)
  return r.calls
}

const nums = (calls: Call[]) => calls.flatMap((c) => c.slice(1).filter((x): x is number => typeof x === 'number'))

describe('motion templates', () => {
  it('every template has defaults, a summary and fields', () => {
    expect(MOTION_TEMPLATES.length).toBe(18)
    for (const t of MOTION_TEMPLATES) {
      expect(t.summary.length).toBeGreaterThan(20)
      expect(Object.keys(motionDefaults(t.id)).length).toBeGreaterThan(0)
      // Every field has a default (the optional accent colour is absent until set).
      for (const f of t.fields) if (f.key !== 'accent') expect(motionDefaults(t.id)).toHaveProperty(f.key)
    }
  })

  it.each(MOTION_TEMPLATES.map((t) => [t.id]))('%s draws at start, middle and end, in every aspect', (id) => {
    for (const aspect of ['9:16', '16:9', '1:1'] as AspectKey[]) {
      const p = emptyProject('p', 'x', aspect)
      const t = MOTION_TEMPLATES.find((x) => x.id === id)!
      for (const at of [0, t.defaultDuration / 2, t.defaultDuration - 0.01]) {
        const calls = draw(p, id, at)
        // Mid-clip something visible is drawn; nothing is NaN.
        if (at > 0) expect(calls.some((c) => /^fill|stroke|drawImage/.test(c[0]))).toBe(true)
        expect(nums(calls).every(Number.isFinite)).toBe(true)
      }
    }
  })

  it.each(MOTION_TEMPLATES.map((t) => [t.id]))('%s is deterministic', (id) => {
    const a = draw(emptyProject('p', 'x', '9:16'), id, 1.3)
    const b = draw(emptyProject('p', 'x', '9:16'), id, 1.3)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })

  it.each(MOTION_TEMPLATES.filter((t) => t.layout === 'box').map((t) => [t.id]))(
    '%s draws text inside its own box',
    (id) => {
      const p = emptyProject('p', 'x', '16:9')
      const t = MOTION_TEMPLATES.find((x) => x.id === id)!
      const calls = draw(p, id, t.defaultDuration * 0.8)
      const { w, h } = motionSize(p, { template: id, params: motionDefaults(id) })
      for (const c of calls.filter((x) => x[0] === 'fillText')) {
        const [, , x, y] = c as [string, string, number, number]
        // Text positions are in local (pre-translate) space for most draws; allow a margin.
        expect(Math.abs(x)).toBeLessThanOrEqual(w * 0.75)
        expect(Math.abs(y)).toBeLessThanOrEqual(h * 0.75)
      }
    },
  )

  it('bad params fall back to defaults instead of failing', () => {
    expect(parseMotionParams('chat', { messages: 'nope', contact: 42 })).toEqual(motionDefaults('chat'))
    const pr = parseMotionParams('chat', {
      messages: [{ from: 'me', text: 'Hello' }, { bogus: true }, 'x'],
    }) as { messages: { from: string; text: string }[] }
    expect(pr.messages).toEqual([{ from: 'me', text: 'Hello' }])
    expect(parseMotionParams('app-grid', { apps: Array(20).fill('whatsapp') }).apps).toHaveLength(12)
    expect(parseMotionParams('nope', {})).toEqual({})
  })
})

describe('logos', () => {
  it('has the common apps with their colours', () => {
    for (const slug of ['whatsapp', 'googlecalendar', 'googlesheets', 'googledrive', 'gmail', 'instagram'])
      expect(brandIcon(slug)?.path.length).toBeGreaterThan(50)
    expect(brandIcon('WhatsApp')?.hex).toBe('25D366')
    expect(BRAND_ICONS.length).toBeGreaterThan(80)
  })

  it('finds uploaded logos so renders load them', () => {
    const p = emptyProject('p', 'x', '9:16')
    addAsset(p, {
      id: 'ast_logo',
      kind: 'image',
      name: 'logo.png',
      mime: 'image/png',
      size: 10,
      duration: 0,
      width: 100,
      height: 100,
      hasAudio: false,
      hasVideo: false,
    })
    const id = addMotion(p, 'app-grid', 0, { params: { apps: ['whatsapp', 'asset:ast_logo'] } })!
    const clip = findClip(p, id)!.clip
    expect(clip.type === 'motion' && motionAssetIds(clip)).toEqual(['ast_logo'])
    const reqs = frameRequests(p, 500_000)
    expect(reqs.map((r) => r.clip.assetId)).toContain('ast_logo')
    expect(renderPlan(p, 500_000).some((i) => i.kind === 'clip' && i.clip.type === 'motion')).toBe(true)
  })
})

describe('placement', () => {
  function captioned(aspect: AspectKey) {
    const p = emptyProject('p', 'x', aspect)
    addAsset(p, {
      id: 'ast_v',
      kind: 'audio',
      name: 'v.wav',
      mime: 'audio/wav',
      size: 1,
      duration: 4 * US,
      width: 0,
      height: 0,
      hasAudio: true,
      hasVideo: false,
    })
    insertAsset(p, 'ast_v', { at: 0 })
    p.transcripts.ast_v = { language: 'en', engine: 'test', words: [['Hello', 0, 500_000]] }
    buildCaptions(p)
    return p
  }

  it.each(
    MOTION_TEMPLATES.filter((t) => t.layout === 'box').flatMap((t) =>
      (['9:16', '16:9', '1:1'] as const).map((a) => [t.id, a]),
    ),
  )('%s in %s fits inside the frame and off the captions', (id, aspect) => {
    const p = captioned(aspect as AspectKey)
    const clipId = addMotion(p, id as string, 0)!
    const c = findClip(p, clipId)!.clip
    const b = overlayBox(p, c)!
    const s = safeArea(p)
    const band = captionBand(p)!
    expect(b.x - b.w / 2).toBeGreaterThanOrEqual(s.left - 1)
    expect(b.x + b.w / 2).toBeLessThanOrEqual(s.right + 1)
    expect(b.y - b.h / 2).toBeGreaterThanOrEqual(s.top - 1)
    expect(b.y + b.h / 2).toBeLessThanOrEqual(band.top + 1)
  })

  it('reflows on aspect change and survives a save/load round trip', () => {
    const p = captioned('9:16')
    const id = addMotion(p, 'chat', 0)!
    setAspect(p, '16:9')
    const c = findClip(p, id)!.clip
    const b = overlayBox(p, c)!
    expect(b.y + b.h / 2).toBeLessThanOrEqual(captionBand(p)!.top + 1)
    const back = parseProject(JSON.parse(JSON.stringify(p)))
    expect(findClip(back, id)!.clip).toMatchObject({ type: 'motion', template: 'chat' })
  })
})

describe('catalog for the AI', () => {
  it('lists every template with an example and the logo slugs', () => {
    const text = describeMotionCatalog()
    for (const t of MOTION_TEMPLATES) expect(text).toContain(`- ${t.id} `)
    expect(text).toContain('whatsapp')
    expect(text).toContain('params example: {')
    expect(text).toContain('icon:<name>')
    // About 2,500 tokens for 18 templates, the icon names and the logo slugs.
    expect(text.length).toBeLessThan(10_000)
  })
})

describe('generic template rules', () => {
  it('books a slot by its time, in any common format, and adds a time that is not listed', async () => {
    const { bookedSlot, parseClock } = await import('./kit')
    expect(parseClock('10am')).toBe(600)
    expect(parseClock('10:30 pm')).toBe(22 * 60 + 30)
    expect(parseClock('14h05')).toBe(14 * 60 + 5)
    expect(parseClock('soon')).toBeNull()
    const slots = ['09:00', '10:00', '11:00']
    expect(bookedSlot(slots, '10am')).toEqual({ slots, index: 1 })
    expect(bookedSlot(slots, '10:00')).toEqual({ slots, index: 1 })
    expect(bookedSlot(slots, 3)).toEqual({ slots, index: 2 })
    expect(bookedSlot(slots, '10:30')).toEqual({ slots: ['09:00', '10:00', '10:30', '11:00'], index: 2 })
    // Never more than 5 slots, and the booked one is always kept.
    const many = bookedSlot(['08:00', '09:00', '10:00', '11:00', '12:00'], '13:00')
    expect(many.slots).toHaveLength(5)
    expect(many.slots[many.index]).toBe('13:00')
  })

  it('draws no third-party logo unless one is named', () => {
    for (const id of ['chat', 'calendar', 'sheet', 'notification']) {
      const pr = motionDefaults(id) as Record<string, unknown>
      const refs = JSON.stringify(pr)
      for (const b of ['whatsapp', 'googlecalendar', 'googlesheets', 'gmail']) expect(refs).not.toContain(b)
    }
  })

  it('a sheet shows only the columns its rows fill', () => {
    const p = emptyProject('p', 'x', '16:9')
    const calls = draw(p, 'sheet', 3, {
      columns: ['Item', 'Cost', 'Price'],
      rows: [['Mat', 'Free']],
      newRow: ['Tea', 'Free'],
    })
    const texts = calls.filter((c) => c[0] === 'fillText').map((c) => c[1])
    expect(texts).toContain('Cost')
    expect(texts).not.toContain('Price')
  })

  it('backdrops go on a Background track under every other overlay', () => {
    const p = emptyProject('p', 'x', '9:16')
    addMotion(p, 'chat', 0)
    addMotion(p, 'backdrop', 0, { background: true, duration: 4 * US })
    const overlays = p.tracks.filter((t) => t.kind === 'overlay').map((t) => t.name)
    expect(overlays[0]).toBe('Background')
    expect(p.tracks.findIndex((t) => t.name === 'Background')).toBeLessThan(
      p.tracks.findIndex((t) => t.name === 'Graphics'),
    )
  })
})

describe('logos only for brands the script names', () => {
  it('keeps named brands and uploads, drops the rest, and drops a logo graphic left empty', async () => {
    const { keepNamedLogos } = await import('.')
    const text = 'We answer on WhatsApp and log orders in Google Sheets.'
    expect(
      keepNamedLogos('app-grid', { apps: ['whatsapp', 'googlesheets', 'tiktok', 'asset:ast_1'] }, text)?.apps,
    ).toEqual(['whatsapp', 'googlesheets', 'asset:ast_1'])
    expect(keepNamedLogos('chat', { app: 'telegram' }, text)?.app).toBe('')
    expect(keepNamedLogos('chat', { app: 'whatsapp' }, text)?.app).toBe('whatsapp')
    expect(keepNamedLogos('app-grid', { apps: ['tiktok', 'instagram'] }, text)).toBeNull()
    const n = keepNamedLogos('notification', { notifications: [{ app: 'gmail', title: 'Order' }] }, text) as {
      notifications: { app: string }[]
    }
    expect(n.notifications[0]!.app).toBe('')
  })
})

describe('colour helpers', () => {
  it('pick readable text on derived colours too', async () => {
    const { onColor, tint } = await import('./kit')
    expect(onColor(tint('#2563eb', 0.78))).toBe('#0b0f19')
    expect(onColor(tint('#2563eb', -0.4))).toBe('#ffffff')
    expect(onColor('rgba(255,255,255,0.9)')).toBe('#0b0f19')
  })
})

describe('calendar time ranges', () => {
  it('reads ranges in common forms and books every slot they cover', async () => {
    const { bookedRows, parseClockRange } = await import('./kit')
    expect(parseClockRange('9am to 12')).toMatchObject({ a: 540, b: 720 })
    expect(parseClockRange('9:00–12:00')).toMatchObject({ a: 540, b: 720 })
    expect(parseClockRange('14:00 - 16:30')).toMatchObject({ a: 840, b: 990 })
    expect(parseClockRange('10am')).toBeNull()
    const slots = ['9:00', '10:00', '11:00', '12:00']
    expect(bookedRows(slots, '9am to 12')).toMatchObject({ from: 0, to: 2, label: '9:00 – 12:00' })
    expect(bookedRows(slots, '11:00')).toMatchObject({ from: 2, to: 2 })
    // A range starting off the list is inserted in order.
    expect(bookedRows(['8:00', '9:00', '10:00'], '8:30 - 10:00')).toMatchObject({
      slots: ['8:00', '8:30', '9:00', '10:00'],
      from: 1,
      to: 2,
    })
  })
})

describe('reveals timed to the narration', () => {
  const said = (text: string) =>
    text.split(' ').map((w, i) => [w, i * 400_000, i * 400_000 + 300_000] as [string, number, number])

  it('finds when each item is spoken, in order, by its most distinctive word', async () => {
    const { narrationCues } = await import('.')
    const words = said('Pack a towel, some sunscreen, a few snacks and plenty of water before you go')
    const cues = narrationCues('checklist', { items: ['Beach towel', 'Sunscreen', 'Snack', 'Water bottle'] }, words)
    // towel (word 2), sunscreen (4), snacks (7, singular/plural match), water (11, "bottle" unsaid).
    expect(cues).toEqual([0.8, 1.6, 2.8, 4.4])
  })

  it('marks unheard items and returns nothing when no item is heard', async () => {
    const { narrationCues } = await import('.')
    const words = said('We open early and close late every day')
    expect(narrationCues('checklist', { items: ['Open early', 'Free parking'] }, words)).toEqual([0.4, -1])
    expect(narrationCues('checklist', { items: ['Free parking'] }, words)).toBeUndefined()
    expect(narrationCues('end-card', {}, words)).toBeUndefined()
  })

  it('templates use cues and space the rest evenly, never going back in time', async () => {
    const { revealTimes } = await import('./kit')
    expect(revealTimes(3, undefined, 0.5, 1)).toEqual([0.5, 1.5, 2.5])
    expect(revealTimes(3, [2, -1, 3], 0.5, 1)).toEqual([2, 2.5, 3])
    expect(revealTimes(3, [2, 1, -1], 0.5, 1)).toEqual([2, 2, 3])
  })
})

describe('graphics and on-camera speech', () => {
  function talking(kind: 'video' | 'audio') {
    const p = emptyProject('p', 'x', '9:16')
    addAsset(p, {
      id: 'ast_talk',
      kind,
      name: 'talk',
      mime: kind === 'video' ? 'video/mp4' : 'audio/wav',
      size: 1,
      duration: 10 * US,
      width: kind === 'video' ? 1920 : 0,
      height: kind === 'video' ? 1080 : 0,
      hasAudio: true,
      hasVideo: kind === 'video',
    })
    insertAsset(p, 'ast_talk', { at: 0 })
    // Speech from 1 s to 9 s: "pack a towel and some snacks" then more talking.
    const text = 'pack a towel and some snacks and then we keep talking until the end'.split(' ')
    p.transcripts.ast_talk = {
      language: 'en',
      engine: 'test',
      words: text.map((w, i) => [w, US + i * 500_000, US + i * 500_000 + 400_000] as [string, number, number]),
    }
    return p
  }

  it('a full-screen card asked for over someone talking on camera starts after their last word', () => {
    const p = talking('video')
    const id = addMotion(p, 'end-card', 6 * US, { duration: 3 * US })!
    // The 14th word starts at 1 s + 13 × 0.5 s = 7.5 s and ends at 7.9 s; plus a 0.2 s gap.
    expect(findClip(p, id)!.clip.start).toBe(8.1 * US)
  })

  it('a voiceover (no picture) does not push it', () => {
    const p = talking('audio')
    const id = addMotion(p, 'end-card', 6 * US, { duration: 3 * US })!
    expect(findClip(p, id)!.clip.start).toBe(6 * US)
  })

  it('graphics added by hand or by the assistant are timed to the speech under them', async () => {
    const { spokenCues } = await import('.')
    const p = talking('video')
    const id = addMotion(p, 'checklist', 0.5 * US, { duration: 4 * US, params: { items: ['Towel', 'Snacks'] } })!
    const clip = findClip(p, id)!.clip
    if (clip.type !== 'motion') throw new Error('not motion')
    // towel at 2 s, snacks at 3.5 s on the timeline → relative to the clip start (0.5 s).
    expect(spokenCues(p, clip)).toEqual([1.5, 3])
  })
})
