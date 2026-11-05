import { type AspectKey, type Asset, emptyProject, type Project, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { addAsset, addText, insertAsset, setAspect } from './commands'
import { addMotion, addSticker } from './creative'
import { faceBoxes } from './faces'
import { captionBand, fitAllOverlays, overlayBox, placeBox, safeArea, shortEdge } from './layout'
import { findClip } from './timeline'
import { buildCaptions } from './transcript'

const voice: Asset = {
  id: 'ast_voice',
  kind: 'audio',
  name: 'voice.wav',
  mime: 'audio/wav',
  size: 1000,
  duration: 4 * US,
  width: 0,
  height: 0,
  hasAudio: true,
  hasVideo: false,
}

/** A narrated project with captions, like the script tool makes. */
function narrated(aspect: AspectKey) {
  const p = emptyProject('p1', 'Test', aspect)
  addAsset(p, voice)
  insertAsset(p, voice.id, { at: 0 })
  p.transcripts[voice.id] = {
    language: 'en',
    engine: 'test',
    words: [
      ['Six', 0, 400_000],
      ['apps', 400_000, 800_000],
      ['to', 800_000, 1_200_000],
      ['run', 1_200_000, 1_600_000],
    ],
  }
  buildCaptions(p)
  return p
}

function inside(p: Project, id: string) {
  const c = findClip(p, id)!.clip
  const b = overlayBox(p, c)!
  const s = safeArea(p)
  return (
    b.x - b.w / 2 >= s.left - 1 &&
    b.x + b.w / 2 <= s.right + 1 &&
    b.y - b.h / 2 >= s.top - 1 &&
    b.y + b.h / 2 <= s.bottom + 1
  )
}

function overlapsCaptions(p: Project, id: string) {
  const b = overlayBox(p, findClip(p, id)!.clip)!
  const band = captionBand(p)!
  return b.y + b.h / 2 > band.top && b.y - b.h / 2 < band.bottom
}

describe('placeBox', () => {
  it('pulls an off-screen box back inside the safe area', () => {
    const p = emptyProject('p', 'x', '16:9')
    const at = placeBox(p, { x: 0, y: -700, w: 200, h: 200 })
    expect(at.y - 100).toBeGreaterThanOrEqual(safeArea(p).top)
  })

  it('moves a box off the caption band (above it when there is room)', () => {
    const p = narrated('16:9')
    const band = captionBand(p)!
    const at = placeBox(p, { x: 0, y: (band.top + band.bottom) / 2, w: 300, h: 200 })
    expect(at.y + 100).toBeLessThanOrEqual(band.top)
  })
})

describe('setAspect reflow', () => {
  it('keeps a 9:16 title and stickers on screen after switching to 16:9 (the off-screen bug)', () => {
    const p = narrated('9:16')
    const H = p.canvas.height
    const title = addText(p, { text: '6 apps. 1 deal.', at: 0, y: -Math.round(H * 0.3), style: { fontSize: 86 } })
    const top = addSticker(p, 'emoji:💬', 0, { x: 302, y: -576 })
    const bottom = addSticker(p, 'emoji:📨', 0, { x: -302, y: 422 })
    fitAllOverlays(p)

    setAspect(p, '16:9')
    expect(p.canvas).toMatchObject({ width: 1920, height: 1080 })
    for (const id of [title, top, bottom]) {
      expect(inside(p, id)).toBe(true)
      expect(overlapsCaptions(p, id)).toBe(false)
    }
    // Relative placement survives: the title is still in the top part of the frame.
    expect(findClip(p, title)!.clip.transform.y).toBeLessThan(-H * 0.1 * (1080 / 1920))
  })

  it('keeps text the same size relative to the short edge', () => {
    const p = emptyProject('p', 'x', '9:16')
    const id = addText(p, { text: 'Hi', at: 0, style: { fontSize: 90 } })
    setAspect(p, '1:1')
    const c = findClip(p, id)!.clip
    expect(c.type === 'text' && c.style.fontSize).toBe(Math.round(90 * (shortEdge(p) / 1080)))
  })

  it('scales position keyframes with the frame', () => {
    const p = emptyProject('p', 'x', '9:16')
    const id = addText(p, { text: 'Hi', at: 0 })
    const c = findClip(p, id)!.clip
    c.keyframes.y = [
      { t: 0, v: -800, ease: 'ease' },
      { t: US, v: 800, ease: 'ease' },
    ]
    setAspect(p, '16:9')
    expect(c.keyframes.y?.map((k) => k.v)).toEqual([-450, 450])
  })
})

describe('overlays shown together do not overlap', () => {
  const clear = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
    Math.abs(a.x - b.x) * 2 >= a.w + b.w || Math.abs(a.y - b.y) * 2 >= a.h + b.h

  it.each(['9:16', '16:9', '1:1'] as const)(
    'a sticker and a graphic added on a title move clear of it (%s)',
    (aspect) => {
      const p = narrated(aspect)
      const H = p.canvas.height
      const title = addText(p, { text: 'Feel better', at: 0, y: -Math.round(H * 0.3), style: { fontSize: 86 } })
      fitAllOverlays(p)
      const titleAt = { ...findClip(p, title)!.clip.transform }
      const stk = addSticker(p, 'emoji:✨', 0, { x: 0, y: -Math.round(H * 0.3) })
      const mot = addMotion(p, 'checklist', 0, { y: -Math.round(H * 0.3) })!
      fitAllOverlays(p)
      const box = (id: string) => overlayBox(p, findClip(p, id)!.clip)!
      // The title is the anchor: it does not move for them.
      expect(findClip(p, title)!.clip.transform).toMatchObject({ x: titleAt.x, y: titleAt.y })
      expect(clear(box(stk), box(title))).toBe(true)
      expect(clear(box(mot), box(title))).toBe(true)
      expect(clear(box(stk), box(mot))).toBe(true)
    },
  )

  it('overlays at different times may share a spot', () => {
    const p = emptyProject('p', 'x', '9:16')
    const a = addSticker(p, 'emoji:✨', 0, { duration: US })
    const b = addSticker(p, 'emoji:🔥', 2 * US, { duration: US })
    fitAllOverlays(p)
    expect(findClip(p, a)!.clip.transform.y).toBe(findClip(p, b)!.clip.transform.y)
  })
})

describe('overlays keep off faces', () => {
  function talkingHead(aspect: AspectKey) {
    const p = narrated(aspect)
    addAsset(p, {
      id: 'ast_cam',
      kind: 'video',
      name: 'cam.mov',
      mime: 'video/mp4',
      size: 1,
      duration: 6 * US,
      width: 1920,
      height: 1080,
      hasAudio: true,
      hasVideo: true,
    })
    const id = insertAsset(p, 'ast_cam', { at: 0 })
    const c = findClip(p, id)!.clip
    if (c.type === 'media') c.fill = true
    // A face in the upper middle of the frame, a little to the left, across the clip.
    p.faces.ast_cam = [0, 2, 4].map((s) => [s * US, 0.42, 0.12, 0.16, 0.4] as [number, number, number, number, number])
    return p
  }
  const apart = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
    Math.abs(a.x - b.x) * 2 >= a.w + b.w || Math.abs(a.y - b.y) * 2 >= a.h + b.h

  it.each(['9:16', '16:9'] as const)('a graphic and a sticker added on a face move off it (%s)', (aspect) => {
    const p = talkingHead(aspect)
    const [face] = faceBoxes(p, 0, 3 * US)
    expect(face).toBeDefined()
    const mot = addMotion(p, 'checklist', 0, { duration: 3 * US, y: face!.y })!
    const stk = addSticker(p, 'emoji:✨', 0, { duration: 3 * US, x: face!.x, y: face!.y })
    fitAllOverlays(p)
    expect(apart(overlayBox(p, findClip(p, mot)!.clip)!, face!)).toBe(true)
    expect(apart(overlayBox(p, findClip(p, stk)!.clip)!, face!)).toBe(true)
  })

  it('maps faces through reframing (position and scale)', () => {
    const p = talkingHead('9:16')
    const before = faceBoxes(p, 0, US)[0]!
    const id = p.tracks.find((t) => t.kind === 'video')!.clips[0]!.id
    const c = findClip(p, id)!.clip
    c.transform.x += 100
    c.transform.scale = 1.5
    const after = faceBoxes(p, 0, US)[0]!
    expect(after.w).toBeGreaterThan(before.w)
    expect(after.x).not.toBe(before.x)
  })
})
