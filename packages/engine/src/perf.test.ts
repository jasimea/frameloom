import { type Asset, emptyProject, parseProject, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { addAsset, addText, insertAsset, moveClip, trimEnd } from './commands'
import { History } from './history'
import { frameRequests, renderPlan } from './render'
import { projectDuration, snapPoints } from './timeline'

/**
 * Performance budgets (PLAN §13): the timeline must stay at 60 fps with 200 clips, so one drag
 * step (preview a move) and one frame plan must each fit well inside a 16 ms frame. Budgets are
 * generous multiples of what a laptop measures, so CI noise doesn't flake them; a real
 * regression (accidental O(n²), deep clones per frame) still blows straight through.
 */

const asset = (i: number, kind: Asset['kind'] = 'video'): Asset => ({
  id: `ast_${kind}${i}`,
  kind,
  name: `${kind}${i}`,
  mime: kind === 'audio' ? 'audio/mp4' : 'video/mp4',
  size: 1000,
  duration: 6 * US,
  width: kind === 'audio' ? 0 : 1920,
  height: kind === 'audio' ? 0 : 1080,
  hasAudio: true,
  hasVideo: kind !== 'audio',
})

function heavyProject() {
  const h = new History(emptyProject('perf', 'Perf'))
  h.apply('build', (d) => {
    for (let i = 0; i < 200; i++) {
      addAsset(d, asset(i))
      insertAsset(d, `ast_video${i}`, { at: i * 5 * US })
    }
    for (let i = 0; i < 100; i++) {
      addAsset(d, asset(i, 'audio'))
      insertAsset(d, `ast_audio${i}`, { at: i * 9 * US })
    }
    for (let i = 0; i < 60; i++) addText(d, { text: `Title ${i}`, at: i * 15 * US })
  })
  return h
}

function time(n: number, fn: (i: number) => void) {
  fn(0) // warm up
  const t0 = performance.now()
  for (let i = 0; i < n; i++) fn(i)
  return (performance.now() - t0) / n
}

describe('performance budgets (200+ clips)', () => {
  const h = heavyProject()
  const p = h.doc
  const clips = p.tracks.reduce((n, t) => n + t.clips.length, 0)
  const duration = projectDuration(p)

  it('builds the test project', () => {
    expect(clips).toBeGreaterThanOrEqual(360)
  })

  it('plans a frame in well under a millisecond', () => {
    const ms = time(600, (i) => {
      renderPlan(p, (((i * 7919) % 1000) / 1000) * duration)
      frameRequests(p, (((i * 104729) % 1000) / 1000) * duration)
    })
    console.log(`frame plan: ${ms.toFixed(3)} ms`)
    expect(ms).toBeLessThan(2)
  })

  it('previews a drag step inside a quarter frame', () => {
    const main = busiest(p.tracks)
    const mid = main.clips[Math.floor(main.clips.length / 2)]!
    const ms = time(120, (i) => {
      h.preview((d) => {
        moveClip(d, mid.id, mid.start + ((i % 10) - 5) * 10_000)
      })
    })
    h.cancelPreview()
    console.log(`drag step: ${ms.toFixed(3)} ms`)
    expect(ms).toBeLessThan(4)
  })

  it('computes snap points for a drag quickly', () => {
    const ms = time(200, () => snapPoints(p, new Set([p.tracks[0]!.clips[0]!.id])))
    console.log(`snap points: ${ms.toFixed(3)} ms`)
    expect(ms).toBeLessThan(2)
  })

  it('records, undoes and redoes edits quickly', () => {
    const hh = heavyProject()
    const ids = busiest(hh.doc.tracks)
      .clips.slice(0, 50)
      .map((c) => c.id)
    const ms = time(50, (i) => hh.apply('trim', (d) => trimEnd(d, ids[i % 50]!, findEnd(d, ids[i % 50]!) - 1000)))
    const undo = time(50, () => hh.undo())
    const redo = time(50, () => hh.redo())
    console.log(`apply ${ms.toFixed(3)} / undo ${undo.toFixed(3)} / redo ${redo.toFixed(3)} ms`)
    expect(ms).toBeLessThan(6)
    expect(undo).toBeLessThan(4)
    expect(redo).toBeLessThan(4)
  })

  it('opens a big project document fast', () => {
    const json = JSON.stringify(p)
    const ms = time(10, () => parseProject(JSON.parse(json)))
    console.log(`parse ${(json.length / 1024).toFixed(0)} KB: ${ms.toFixed(2)} ms`)
    expect(ms).toBeLessThan(60)
  })
})

function busiest<T extends { kind: string; clips: unknown[] }>(tracks: T[]) {
  return tracks.filter((t) => t.kind === 'video').sort((a, b) => b.clips.length - a.clips.length)[0]!
}

function findEnd(d: { tracks: { clips: { id: string; start: number; duration: number }[] }[] }, id: string) {
  for (const t of d.tracks) for (const c of t.clips) if (c.id === id) return c.start + c.duration
  return 0
}
