import { emptyProject, type Project, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { addMotion, setTransition } from './creative'
import { SOUND_EFFECTS, sfxOfAsset, soundEffect } from './sfx'
import { addSoundDesign, hasSoundDesign, removeSoundDesign, soundCues } from './sound-design'

const sounds = (p: Project) =>
  p.tracks
    .filter((t) => t.kind === 'audio' && t.name.startsWith('Sound design'))
    .flatMap((t) => t.clips)
    .map((c) => ({ c, s: c.type === 'media' ? sfxOfAsset(c.assetId)! : null }))
    .sort((a, b) => a.c.start - b.c.start)

function story() {
  const p = emptyProject('p', 'x', '9:16')
  addMotion(p, 'stat', 0, { duration: 3 * US, params: { value: '92%' } })
  const list = addMotion(p, 'checklist', 3 * US, { duration: 4 * US, params: { items: ['One', 'Two', 'Three'] } })!
  setTransition(p, list, { kind: 'slide-left', duration: 600_000 })
  return { p, list }
}

describe('built-in sounds', () => {
  it('every sound has measured timing and the roles sound design uses exist', () => {
    expect(SOUND_EFFECTS.length).toBeGreaterThan(25)
    for (const s of SOUND_EFFECTS) {
      expect(s.durationUs).toBeGreaterThan(0)
      expect(s.peakUs).toBeGreaterThanOrEqual(s.onsetUs)
      expect(s.peakUs).toBeLessThan(s.durationUs)
    }
    for (const id of ['tick', 'pop', 'land', 'confirm', 'ding', 'knock', 'hit', 'whoosh', 'whoosh-big'])
      expect(soundEffect(id)).toBeDefined()
  })
})

describe('sound design', () => {
  it('finds the moments: a graphic arriving, its count landing, a moving transition, list items', () => {
    const { p } = story()
    const roles = soundCues(p).map((c) => `${c.role}@${(c.at / 1e6).toFixed(2)}`)
    expect(roles[0]).toBe('land@0.00')
    expect(roles).toContain('confirm@1.50')
    expect(roles).toContain('whoosh@3.00')
    // The list does not also "land" (the transition brings it in); its three items tick.
    expect(roles.filter((r) => r.startsWith('land'))).toHaveLength(1)
    expect(roles.filter((r) => r.startsWith('tick'))).toHaveLength(3)
    // The first tick lands 100 ms after the whoosh: placed, the stronger whoosh wins that moment.
  })

  it('places each sound by its measured point: a whoosh peaks just after the cut, a pop starts on cue', () => {
    const { p } = story()
    expect(addSoundDesign(p)).toBeGreaterThan(4)
    const all = sounds(p)
    const whoosh = all.find((x) => x.s?.id === 'whoosh')!
    expect(whoosh.c.start + whoosh.s!.peakUs).toBe(3 * US + 37_000)
    const land = all.find((x) => x.s?.id.startsWith('land'))!
    expect(land.c.start + land.s!.onsetUs).toBe(30_000)
    // Sounds in a run alternate takes.
    const ticks = all.filter((x) => x.s?.role === 'tick')
    expect(ticks.length).toBe(2)
    for (const t of ticks) expect(Math.abs(t.c.start - (whoosh.c.start + whoosh.s!.peakUs))).toBeGreaterThan(120_000)
  })

  it('rebuilds in place, keeps runs apart, and comes out cleanly', () => {
    const { p } = story()
    addSoundDesign(p)
    const n = sounds(p).length
    addSoundDesign(p)
    expect(sounds(p).length).toBe(n)
    expect(hasSoundDesign(p)).toBe(true)
    // Overlapping sounds use extra sound design tracks, never the user's audio tracks.
    expect(
      p.tracks.filter((t) => t.kind === 'audio' && !t.name.startsWith('Sound design')).flatMap((t) => t.clips),
    ).toHaveLength(0)
    removeSoundDesign(p)
    expect(hasSoundDesign(p)).toBe(false)
    expect(Object.keys(p.assets).filter((id) => id.startsWith('sfx_'))).toEqual([])
  })

  it('sits under a voice: quieter than without one', () => {
    const { p } = story()
    addSoundDesign(p)
    const loud = sounds(p).find((x) => x.s?.id === 'whoosh')!.c
    p.transcripts.v = { language: 'en', engine: 't', words: [['hi', 0, 300_000]] }
    p.assets.v = {
      id: 'v',
      kind: 'audio',
      name: 'v.wav',
      mime: 'audio/wav',
      size: 1,
      duration: 8 * US,
      width: 0,
      height: 0,
      hasAudio: true,
      hasVideo: false,
    }
    p.tracks
      .find((t) => t.kind === 'audio' && !t.name.startsWith('Sound'))!
      .clips.push({
        id: 'vc',
        type: 'media',
        assetId: 'v',
        name: 'voice',
        start: 0,
        duration: 8 * US,
        inPoint: 0,
        speed: 1,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
      } as never)
    addSoundDesign(p)
    const quiet = sounds(p).find((x) => x.s?.id === 'whoosh')!.c
    expect((quiet as { volume: number }).volume).toBeLessThan((loud as { volume: number }).volume)
  })

  it('a project with nothing to mark gets no sound', () => {
    expect(addSoundDesign(emptyProject('p', 'x', '9:16'))).toBe(0)
  })
})

describe('sounds for GPU transitions', () => {
  it('a light leak gets a reverse swell, a glitch its own sound, a whip pan a whoosh', () => {
    for (const [kind, role] of [
      ['light-leak', 'swell'],
      ['glitch', 'glitch'],
      ['whip-pan', 'whoosh'],
      ['heat', null],
    ] as const) {
      const { p, list } = story()
      setTransition(p, list, { kind, duration: 600_000 })
      const at3 = soundCues(p).filter((c) => c.at === 3 * US)
      expect(at3.map((c) => c.role)).toEqual(role ? [role] : [])
    }
  })
})
