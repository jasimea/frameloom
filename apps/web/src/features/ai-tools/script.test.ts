import type { Asset, Project } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { buildScriptDoc, SCENE_BREATH, type StoryScene } from './script'

// Rules for any script (none of this depends on the topic): no dead air, one continuous moving
// background, text-only scenes carry the title, one heading per scene, no captions under end cards.

const voice = (id: string, sec: number, text: string) =>
  ({
    id,
    kind: 'audio',
    name: `${id}.mp3`,
    mime: 'audio/mpeg',
    size: 1,
    duration: Math.round(sec * 1e6),
    width: 0,
    height: 0,
    hasAudio: true,
    hasVideo: false,
    words: text.split(' ').map((w, i) => [w, i * 300_000, i * 300_000 + 250_000] as [string, number, number]),
  }) as Asset & { words: [string, number, number][] }

const image: Asset = {
  id: 'ast_img',
  kind: 'image',
  name: 'photo.jpg',
  mime: 'image/jpeg',
  size: 1,
  duration: 0,
  width: 1080,
  height: 1920,
  hasAudio: false,
  hasVideo: false,
}

function scene(n: number, o: Partial<StoryScene> = {}): StoryScene {
  return {
    title: `Title ${n}`,
    narration: `Line ${n} of the story`,
    visual: '',
    seconds: 6,
    graphic: null,
    media: null,
    voice: voice(`ast_v${n}`, 2 + n * 0.5, `Line ${n} of the story`),
    ...o,
  }
}

const clips = (d: Project, kind?: string) => d.tracks.filter((t) => !kind || t.kind === kind).flatMap((t) => t.clips)
const motions = (d: Project, template?: string) =>
  clips(d).filter((c) => c.type === 'motion' && (!template || c.template === template))

describe('buildScriptDoc', () => {
  it('scenes last as long as their voice plus a short breath: no dead air', () => {
    const d = buildScriptDoc('T', [scene(1), scene(2), scene(3)], { aspect: '9:16' })
    const voices = clips(d, 'audio')
    expect(voices.map((v) => v.start)).toEqual([0, 2.5e6 + SCENE_BREATH, 2.5e6 + 3e6 + 2 * SCENE_BREATH])
  })

  it('one continuous moving background across scenes without footage', () => {
    const d = buildScriptDoc('T', [scene(1), scene(2), scene(3, { media: image }), scene(4)], { aspect: '9:16' })
    const bg = motions(d, 'backdrop')
    // Scenes 1–2 share one clip; scene 3 has footage; scene 4 starts a new one.
    expect(bg).toHaveLength(2)
    expect(bg[0]!.start).toBe(0)
    expect(bg[0]!.duration).toBe(2.5e6 + 3e6 + 2 * SCENE_BREATH)
  })

  it('a scene with nothing else to show gets a centred, scene-long title; others a short top title', () => {
    const d = buildScriptDoc(
      'T',
      [scene(1), scene(2, { graphic: { template: 'checklist', params: { items: ['A', 'B'] } } })],
      { aspect: '9:16' },
    )
    const [plain, withGraphic] = clips(d, 'text')
    expect(plain!.transform.y).toBe(0)
    expect(plain!.duration).toBe(2.5e6 + SCENE_BREATH)
    expect(withGraphic!.transform.y).toBeLessThan(0)
  })

  it('one heading per scene: a titled scene clears its graphic’s heading', () => {
    const graphic = { template: 'checklist', params: { title: 'Ingredients', items: ['A', 'B'] } }
    const d = buildScriptDoc('T', [scene(1, { graphic }), scene(2, { title: '', graphic })], { aspect: '9:16' })
    const [a, b] = motions(d, 'checklist') as { params: Record<string, unknown> }[]
    expect(a!.params.title).toBe('')
    expect(b!.params.title).toBe('Ingredients')
  })

  it('no captions under a full-screen end card', () => {
    const end = { template: 'end-card', params: { headline: 'Try it', cta: 'Go' } }
    const d = buildScriptDoc('T', [scene(1), scene(2, { graphic: end })], { aspect: '9:16' })
    const card = motions(d, 'end-card')[0]!
    const caps = clips(d, 'caption')
    expect(caps.length).toBeGreaterThan(0)
    expect(caps.every((c) => c.start + c.duration / 2 < card.start)).toBe(true)
  })

  it('list graphics are timed to when the voice says each item', () => {
    const graphic = { template: 'checklist', params: { items: ['Towel', 'Snacks'] } }
    const d = buildScriptDoc(
      'T',
      [
        scene(1, {
          narration: 'Bring a towel and some snacks',
          voice: voice('ast_v1', 2, 'Bring a towel and some snacks'),
          graphic,
        }),
      ],
      { aspect: '9:16' },
    )
    const [list] = motions(d, 'checklist') as { params: Record<string, unknown> }[]
    // Words are 0.3 s apart in the test voice: "towel" is word 2, "snacks" word 5.
    expect(list!.params.cues).toEqual([0.6, 1.5])
  })
})
