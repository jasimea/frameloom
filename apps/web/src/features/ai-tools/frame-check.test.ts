import { addMotion, addText } from '@frameloom/engine'
import { emptyProject, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { cleanProblems } from '../../server/frame-check'
import { checkMoments, MAX_CHECK_FRAMES, screenTexts } from './frame-moments'

describe('checkMoments', () => {
  it('looks at each graphic once it has settled, inside the project, at most MAX_CHECK_FRAMES', () => {
    const p = emptyProject('p', 'T', '9:16')
    const ids = Array.from({ length: 12 }, (_, i) => addMotion(p, 'checklist', i * 3 * US, { duration: 2 * US })!)
    const m = checkMoments(p)
    expect(m.length).toBe(MAX_CHECK_FRAMES)
    expect(m.map((x) => x.t)).toEqual([...m.map((x) => x.t)].sort((a, b) => a - b))
    for (const x of m) {
      const clip = p.tracks.flatMap((t) => t.clips).find((c) => x.t >= c.start && x.t < c.start + c.duration)
      expect(clip && ids.includes(clip.id)).toBe(true)
      // Not during the entrance animation.
      expect(x.t - clip!.start).toBeGreaterThanOrEqual(1_000_000)
    }
  })

  it('merges moments closer than a second and skips hidden tracks', () => {
    const p = emptyProject('p', 'T', '16:9')
    addText(p, { text: 'One', at: 0, duration: 2 * US })
    addText(p, { text: 'Two', at: 300_000, duration: 2 * US })
    expect(checkMoments(p)).toHaveLength(1)
    for (const t of p.tracks) if (t.kind === 'text') t.hidden = true
    expect(checkMoments(p)).toEqual([])
  })
})

describe('screenTexts', () => {
  it('lists titles and graphic text on screen at t, not other moments', () => {
    const p = emptyProject('p', 'T', '9:16')
    addText(p, { text: 'Hello  world', at: 0, duration: 2 * US })
    addMotion(p, 'checklist', 0, { duration: 2 * US, params: { title: 'Plan', items: ['Cut', 'Caption'] } })
    addMotion(p, 'checklist', 5 * US, { duration: 2 * US, params: { title: 'Later', items: ['x'] } })
    const at = screenTexts(p, US)
    expect(at).toEqual(expect.arrayContaining(['Hello world', 'Plan', 'Cut', 'Caption']))
    expect(at).not.toContain('Later')
  })
})

describe('cleanProblems', () => {
  it('keeps short specific sentences and drops echoes, placeholders and duplicates', () => {
    expect(
      cleanProblems([
        'The checklist is cut off at the right edge.',
        'the checklist is cut off at the right edge.',
        'one short specific sentence',
        'None',
        '',
        { element: 'Badge', where: 'top edge' },
        42,
      ]),
    ).toEqual(['The checklist is cut off at the right edge.', 'Badge: top edge'])
  })
})
