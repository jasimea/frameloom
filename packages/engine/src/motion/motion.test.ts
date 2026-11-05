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
    expect(MOTION_TEMPLATES.length).toBe(8)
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
    expect(text.length).toBeLessThan(6000)
  })
})
