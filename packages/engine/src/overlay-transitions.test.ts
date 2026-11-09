import { emptyProject, parseProject, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { addText } from './commands'
import { addMotion, overlayCuts, setOverlayTransitionAll, setTransition } from './creative'
import { renderPlan } from './render'
import { findClip } from './timeline'

function twoGraphics() {
  const p = emptyProject('p', 'x', '9:16')
  const a = addMotion(p, 'stat', 0, { duration: 3 * US })!
  const b = addMotion(p, 'steps', 3 * US, { duration: 3 * US })!
  return { p, a, b }
}

describe('transitions between graphics and titles', () => {
  it('graphics that touch on one track form a cut; a transition can go on it', () => {
    const { p, a, b } = twoGraphics()
    expect(overlayCuts(p).map((c) => [c.prev.id, c.clip.id])).toEqual([[a, b]])
    expect(setTransition(p, b, { kind: 'slide-left', duration: 800_000 })).toBe(true)
    expect(findClip(p, b)!.clip).toMatchObject({ transition: { kind: 'slide-left', duration: 800_000 } })
    // The first one has nothing before it.
    expect(setTransition(p, a, { kind: 'dissolve', duration: 500_000 })).toBe(false)
  })

  it('the plan draws one blended item across the cut, and each clip alone outside it', () => {
    const { p, a, b } = twoGraphics()
    setTransition(p, b, { kind: 'dissolve', duration: US })
    const at = (t: number) => renderPlan(p, t).filter((i) => i.kind !== 'clip' || i.clip.type === 'motion')
    expect(at(2 * US)).toEqual([expect.objectContaining({ kind: 'clip', clip: expect.objectContaining({ id: a }) })])
    for (const [t, progress] of [
      [2.5 * US, 0],
      [3 * US, 0.5],
      [3.4 * US, 0.9],
    ] as const) {
      const items = at(t)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({ kind: 'overlay-transition', progress: expect.closeTo(progress, 5) })
    }
    expect(at(4 * US)).toEqual([expect.objectContaining({ kind: 'clip', clip: expect.objectContaining({ id: b }) })])
  })

  it('titles too, and "apply to all" covers every graphic or title cut', () => {
    const p = emptyProject('p', 'x', '16:9')
    addText(p, { text: 'One', at: 0, duration: 2 * US })
    addText(p, { text: 'Two', at: 2 * US, duration: 2 * US })
    addText(p, { text: 'Three', at: 4 * US, duration: 2 * US })
    expect(setOverlayTransitionAll(p, 'wipe-left', 600_000)).toBe(2)
    const texts = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text')
    expect(texts.map((c) => (c as { transition: unknown }).transition)).toEqual([
      null,
      { kind: 'wipe-left', duration: 600_000 },
      { kind: 'wipe-left', duration: 600_000 },
    ])
    expect(setOverlayTransitionAll(p, null)).toBe(2)
  })

  it('a transition is never longer than the shorter clip, and gaps are not cuts', () => {
    const p = emptyProject('p', 'x', '9:16')
    addMotion(p, 'stat', 0, { duration: 500_000 })
    const b = addMotion(p, 'quote', 500_000, { duration: 3 * US })!
    setTransition(p, b, { kind: 'dissolve', duration: 2 * US })
    expect((findClip(p, b)!.clip as { transition: { duration: number } }).transition.duration).toBe(500_000)
    const gap = addMotion(p, 'chart', 5 * US, { duration: 2 * US })!
    expect(setTransition(p, gap, { kind: 'dissolve', duration: US })).toBe(false)
  })

  it('older projects load with no transition on graphics or titles', () => {
    const { p, b } = twoGraphics()
    const raw = JSON.parse(JSON.stringify(p))
    for (const t of raw.tracks) for (const c of t.clips) delete c.transition
    expect((findClip(parseProject(raw), b)!.clip as { transition: unknown }).transition).toBeNull()
  })
})

describe('GPU shader transitions', () => {
  it('are transition kinds like any other, and render as a plain dissolve where there is no WebGL', async () => {
    const { SHADER_TRANSITIONS, isShaderTransition, renderShaderTransition } = await import('./shader-transitions')
    expect(SHADER_TRANSITIONS).toHaveLength(14)
    const { p, b } = twoGraphics()
    for (const kind of SHADER_TRANSITIONS) {
      expect(isShaderTransition(kind)).toBe(true)
      expect(setTransition(p, b, { kind: kind as never, duration: US })).toBe(true)
    }
    // Node has no WebGL: the GPU path reports it can't, and the renderer falls back.
    expect(renderShaderTransition('glitch', null, null, 10, 10, 0.5)).toBeNull()
    expect(renderPlan(p, 3 * US).some((i) => i.kind === 'overlay-transition')).toBe(true)
  })
})
