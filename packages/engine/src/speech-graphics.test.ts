import { type Asset, emptyProject, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { addAsset, insertAsset } from './commands'
import { addMotion } from './creative'
import { faceBoxes } from './faces'
import { layoutIssues } from './layout'
import { cleanGraphicPlan, placeSpeechGraphics, speechLines } from './speech-graphics'

const cam: Asset = {
  id: 'ast_cam',
  kind: 'video',
  name: 'cam.mov',
  mime: 'video/mp4',
  size: 1,
  duration: 20 * US,
  width: 1920,
  height: 1080,
  hasAudio: true,
  hasVideo: true,
}

/** Someone talking on camera for 20 s, with word timings. */
function talking() {
  const p = emptyProject('p', 'T', '9:16')
  addAsset(p, cam)
  insertAsset(p, cam.id, { at: 0 })
  const text =
    'Hi, this is our new app. You plan the week, invite the team, and track every task. Book a call with us today.'
  const words = text.split(' ')
  p.transcripts[cam.id] = {
    language: 'en',
    engine: 'test',
    words: words.map((w, i) => [w, i * 700_000, i * 700_000 + 500_000] as [string, number, number]),
  }
  p.faces[cam.id] = [0, 5, 10, 15].map(
    (s) => [s * US, 0.44, 0.15, 0.12, 0.25] as [number, number, number, number, number],
  )
  return p
}

describe('speechLines', () => {
  it('splits the speech into sentences with their times', () => {
    const lines = speechLines(talking())
    expect(lines.map((l) => l.t)).toEqual([
      'Hi, this is our new app.',
      'You plan the week, invite the team, and track every task.',
      'Book a call with us today.',
    ])
    expect(lines[1]!.s).toBeCloseTo(4.2)
    for (let i = 1; i < lines.length; i++) expect(lines[i]!.s).toBeGreaterThan(lines[i - 1]!.e)
  })
})

describe('cleanGraphicPlan', () => {
  const said = 'You plan the week in Notion and chat on WhatsApp'
  it('drops unknown templates, unnamed logos and model colours; keeps graphics inside the video and apart', () => {
    const plan = cleanGraphicPlan(
      [
        { start: 1, end: 5, template: 'checklist', params: { items: ['Plan', 'Invite'], accent: '#f00' } },
        { start: 3, end: 6, template: 'checklist', params: { items: ['Overlaps the first'] } },
        { start: 7, end: 40, template: 'app-grid', params: { apps: ['notion', 'whatsapp', 'tiktok'] } },
        { start: 9, end: 12, template: 'not-a-template', params: {} },
        { start: 25, end: 26, template: 'end-card', params: { headline: 'Go' } },
      ],
      20,
      said,
    )
    expect(plan.map((g) => g.template)).toEqual(['checklist', 'app-grid', 'end-card'])
    expect(plan[0]!.params.accent).not.toBe('#f00')
    expect(plan[1]!.params.apps).toEqual(['notion', 'whatsapp'])
    expect(plan[1]!.end - plan[1]!.start).toBeLessThanOrEqual(10)
    for (const g of plan) {
      expect(g.start).toBeGreaterThanOrEqual(0)
      expect(g.end).toBeLessThanOrEqual(20)
      expect(g.end - g.start).toBeGreaterThanOrEqual(2 - 1e-6)
    }
  })

  it('drops a graphic that loses what it needs (an app grid with no named apps)', () => {
    expect(
      cleanGraphicPlan([{ start: 1, end: 4, template: 'app-grid', params: { apps: ['tiktok'] } }], 20, said),
    ).toEqual([])
  })
})

describe('placeSpeechGraphics', () => {
  it('replaces the old graphics, keeps backgrounds, and places the new ones off the face', () => {
    const p = talking()
    const old = addMotion(p, 'calendar', 0, { duration: 3 * US })!
    const bg = addMotion(p, 'backdrop', 0, { duration: 20 * US, background: true })
    const ids = placeSpeechGraphics(
      p,
      [
        {
          start: 4.2,
          end: 10,
          template: 'checklist',
          params: { items: ['Plan the week', 'Invite the team', 'Track tasks'] },
        },
        { start: 15, end: 18, template: 'end-card', params: { headline: 'Book a call today' } },
      ],
      { replace: true },
    )
    const motions = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'motion')
    expect(motions.map((c) => c.id)).not.toContain(old)
    if (bg) expect(motions.map((c) => c.id)).toContain(bg)
    expect(ids).toHaveLength(2)
    expect(layoutIssues(p)).toEqual([])
    // The checklist starts with the sentence it illustrates.
    const list = motions.find((c) => c.id === ids[0])!
    expect(list.start).toBe(4_200_000)
    expect(faceBoxes(p, list.start, list.start + 1).length).toBe(1)
  })
})
