import { type Asset, emptyProject, parseProject, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { activeRanges, detectBeats, duckEnvelope, envelopeAt, MIN_BEAT_CONFIDENCE } from './audio-analysis'
import { addAsset, addText, insertAsset, splitAt, trimStart } from './commands'
import {
  addEffect,
  addSticker,
  applyBrand,
  applyReframe,
  clearDucking,
  duckMusic,
  reframeKeyframes,
  removeKeyframe,
  setAnimation,
  setBeats,
  setFilter,
  setKeyframe,
  setTransition,
  setTransitionAll,
  snapCutsToBeats,
  timelineBeats,
} from './creative'
import { History } from './history'
import { animAt, filterCss, keyedTransform, keyValue, splitKeyframes } from './looks'
import { frameRequests, renderPlan, upcomingRequests } from './render'
import { toSubtitles } from './subtitles'
import { findClip } from './timeline'
import { buildCaptions } from './transcript'

const video = (id: string, seconds: number): Asset => ({
  id,
  kind: 'video',
  name: `${id}.mp4`,
  mime: 'video/mp4',
  size: 1,
  duration: seconds * US,
  width: 1920,
  height: 1080,
  hasAudio: true,
  hasVideo: true,
})
const song: Asset = { ...video('song', 30), kind: 'audio', hasVideo: false, width: 0, height: 0 }

function setup() {
  const h = new History(emptyProject('p', 'T'))
  h.apply('assets', (d) => {
    addAsset(d, video('a', 10))
    addAsset(d, video('b', 6))
    addAsset(d, song)
  })
  return h
}
const main = (h: History) => h.doc.tracks.find((t) => t.kind === 'video')!

describe('schema defaults', () => {
  it('fills phase 4 fields when loading older documents', () => {
    const h = setup()
    h.apply('add', (d) => insertAsset(d, 'a'))
    const old = JSON.parse(JSON.stringify(h.doc))
    for (const t of old.tracks)
      for (const c of t.clips) {
        delete c.filter
        delete c.effects
        delete c.keyframes
        delete c.animation
        delete c.transition
      }
    delete old.beats
    const p = parseProject(old)
    const c = p.tracks[0]!.clips[0]!
    expect(c.type === 'media' && c.effects).toEqual([])
    expect(c.keyframes).toEqual({})
    expect(p.beats).toEqual({})
  })
})

describe('keyframes', () => {
  it('interpolates with easing and clamps outside the keys', () => {
    const keys = [
      { t: 0, v: 0, ease: 'linear' as const },
      { t: 1_000_000, v: 100, ease: 'hold' as const },
      { t: 2_000_000, v: 50, ease: 'ease' as const },
    ]
    expect(keyValue(keys, -5, 7)).toBe(0)
    expect(keyValue(keys, 500_000, 7)).toBe(50)
    expect(keyValue(keys, 1_500_000, 7)).toBe(100) // hold
    expect(keyValue(keys, 3_000_000, 7)).toBe(50)
    expect(keyValue(undefined, 0, 7)).toBe(7)
  })

  it('setKeyframe anchors the static value at the clip start, removeKeyframe bakes the last value', () => {
    const h = setup()
    const id = h.apply('add', (d) => insertAsset(d, 'a'))
    h.apply('key', (d) => setKeyframe(d, id, 'x', 2 * US, 300))
    let c = findClip(h.doc, id)!.clip
    expect(c.keyframes.x).toEqual([
      { t: 0, v: 0, ease: 'ease' },
      { t: 2 * US, v: 300, ease: 'ease' },
    ])
    expect(keyedTransform(c.transform, c.keyframes, US).x).toBeCloseTo(150)
    h.apply('rm', (d) => removeKeyframe(d, id, 'x', 0))
    h.apply('rm', (d) => removeKeyframe(d, id, 'x', 2 * US))
    c = findClip(h.doc, id)!.clip
    expect(c.keyframes.x).toBeUndefined()
    expect(c.transform.x).toBe(300)
  })

  it('split keeps motion continuous across both halves', () => {
    const h = setup()
    const id = h.apply('add', (d) => insertAsset(d, 'a'))
    h.apply('keys', (d) => {
      setKeyframe(d, id, 'scale', 0, 1)
      setKeyframe(d, id, 'scale', 4 * US, 2)
    })
    const [right] = h.apply('split', (d) => splitAt(d, 2 * US, [id]))
    const l = findClip(h.doc, id)!.clip
    const r = findClip(h.doc, right!)!.clip
    const before = keyValue(l.keyframes.scale, 2 * US - 1, 0)
    const after = keyValue(r.keyframes.scale, 0, 0)
    expect(after).toBeCloseTo(before, 3)
    expect(keyValue(r.keyframes.scale, 2 * US, 0)).toBeCloseTo(2)
    const [a, b] = splitKeyframes(
      {
        x: [
          { t: 0, v: 0, ease: 'linear' },
          { t: 10, v: 10, ease: 'linear' },
        ],
      },
      5,
    )
    expect(a.x?.at(-1)?.v).toBe(5)
    expect(b.x?.[0]).toEqual({ t: 0, v: 5, ease: 'linear' })
  })

  it('trimming the start shifts keyframes so motion stays in place on screen', () => {
    const h = setup()
    const id = h.apply('add', (d) => insertAsset(d, 'a'))
    h.apply('keys', (d) => setKeyframe(d, id, 'x', 4 * US, 400))
    h.apply('trim', (d) => trimStart(d, id, 2 * US))
    const c = findClip(h.doc, id)!.clip
    expect(keyValue(c.keyframes.x, 0, 0)).toBeCloseTo(200, 0)
    expect(keyValue(c.keyframes.x, 2 * US, 0)).toBeCloseTo(400, 0)
  })
})

describe('looks', () => {
  it('filter strings scale with intensity', () => {
    expect(filterCss({ id: 'mono', intensity: 1 })).toContain('grayscale(1.000)')
    expect(filterCss({ id: 'mono', intensity: 0.5 })).toContain('grayscale(0.500)')
    expect(filterCss({ id: 'vivid', intensity: 0 })).toBe('')
    expect(filterCss(null)).toBe('')
  })

  it('setFilter and addEffect only touch visual media, and effects stay unique per kind', () => {
    const h = setup()
    const v = h.apply('add', (d) => insertAsset(d, 'a'))
    const m = h.apply('add', (d) => insertAsset(d, 'song'))
    expect(h.apply('f', (d) => setFilter(d, [v, m], { id: 'warm', intensity: 0.8 }))).toBe(1)
    h.apply('fx', (d) => {
      addEffect(d, v, 'vignette', 0.4)
      addEffect(d, v, 'vignette', 0.9)
      addEffect(d, v, 'grain')
    })
    const c = findClip(h.doc, v)!.clip
    expect(c.type === 'media' && c.effects.map((e) => [e.kind, e.intensity])).toEqual([
      ['vignette', 0.9],
      ['grain', 0.6],
    ])
  })

  it('animations: in/out shape alpha and position, typewriter reveals', () => {
    const anim = {
      in: { kind: 'slide-up' as const, duration: 500_000 },
      out: { kind: 'fade' as const, duration: 500_000 },
      loop: null,
    }
    const canvas = { width: 1080, height: 1920 }
    const start = animAt(anim, 0, 3 * US, 0, canvas)
    expect(start.alpha).toBe(0)
    expect(start.dy).toBeGreaterThan(200)
    const mid = animAt(anim, 0, 3 * US, 1.5 * US, canvas)
    expect(mid).toMatchObject({ alpha: 1, dy: 0 })
    expect(animAt(anim, 0, 3 * US, 3 * US - 250_000, canvas).alpha).toBeGreaterThan(0)
    expect(animAt(anim, 0, 3 * US, 3 * US - 250_000, canvas).alpha).toBeLessThan(1)
    const tw = animAt({ in: { kind: 'typewriter', duration: US }, out: null, loop: null }, 0, 3 * US, 0.5 * US, canvas)
    expect(tw.reveal).toBeCloseTo(0.5)
  })

  it('stickers land on an overlay track with a pop-in', () => {
    const h = setup()
    const id = h.apply('s', (d) => addSticker(d, 'emoji:🔥', US))
    const f = findClip(h.doc, id)!
    expect(f.track.kind).toBe('overlay')
    expect(f.track.name).toBe('Stickers')
    expect(f.clip.animation.in?.kind).toBe('pop')
    h.apply('a', (d) => setAnimation(d, id, { loop: { kind: 'wiggle', speed: 1 } }))
    expect(findClip(h.doc, id)!.clip.animation).toMatchObject({ in: { kind: 'pop' }, loop: { kind: 'wiggle' } })
  })
})

describe('transitions', () => {
  it('only applies at cuts and is clamped to fit both clips', () => {
    const h = setup()
    const a = h.apply('a', (d) => insertAsset(d, 'a'))
    const b = h.apply('b', (d) => insertAsset(d, 'b'))
    expect(h.apply('t', (d) => setTransition(d, a, { kind: 'dissolve', duration: US }))).toBe(false)
    expect(h.apply('t', (d) => setTransition(d, b, { kind: 'dissolve', duration: 60 * US }))).toBe(true)
    const c = findClip(h.doc, b)!.clip
    expect(c.type === 'media' && c.transition).toEqual({ kind: 'dissolve', duration: 6 * US })
    expect(h.apply('all', (d) => setTransitionAll(d, 'wipe-left', 400_000))).toBe(1)
  })

  it('plans a transition centred on the cut, with real frames from the other file', () => {
    const h = setup()
    h.apply('a', (d) => insertAsset(d, 'a'))
    const b = h.apply('b', (d) => insertAsset(d, 'b'))
    h.apply('t', (d) => setTransition(d, b, { kind: 'dissolve', duration: US }))
    const cut = 10 * US
    expect(renderPlan(h.doc, cut - 600_000)[0]!.kind).toBe('clip')
    const before = renderPlan(h.doc, cut - 250_000)[0]!
    expect(before).toMatchObject({ kind: 'transition', progress: 0.25 })
    const after = renderPlan(h.doc, cut + 250_000)[0]!
    expect(after).toMatchObject({ kind: 'transition', progress: 0.75 })
    // B's pre-roll comes from before its in-point → no source there → held first frame.
    const reqs = frameRequests(h.doc, cut - 250_000)
    expect(reqs.map((r) => [r.clip.assetId, r.hold])).toEqual([
      ['a', false],
      ['b', true],
    ])
    // A continues playing past its out point (the file is long enough? no: it's 10 s) → held last frame.
    expect(frameRequests(h.doc, cut + 250_000).map((r) => r.hold)).toEqual([true, false])
    expect(renderPlan(h.doc, cut + 600_000)[0]!.kind).toBe('clip')
  })

  it('plays real frames on both sides when they come from the same file (split clip)', () => {
    const h = setup()
    const a = h.apply('a', (d) => insertAsset(d, 'a'))
    const [right] = h.apply('split', (d) => splitAt(d, 4 * US, [a]))
    h.apply('t', (d) => setTransition(d, right!, { kind: 'circle', duration: US }))
    // Each clip has its own decoder now, so the left clip keeps playing past the cut.
    const reqs = frameRequests(h.doc, 4 * US + 100_000)
    expect(reqs.map((r) => r.hold)).toEqual([false, false])
    expect(reqs[0]!.sourceUs).toBe(4 * US + 100_000)
  })

  it('lists the frames of a clip about to appear (so playback can decode them early)', () => {
    const h = setup()
    const a = h.apply('a', (d) => insertAsset(d, 'a'))
    const [right] = h.apply('split', (d) => splitAt(d, 4 * US, [a]))
    h.apply('t', (d) => setTransition(d, right!, { kind: 'dissolve', duration: US }))
    // The right clip shows from 3.5 s (half the transition before the cut).
    expect(upcomingRequests(h.doc, 2 * US, US)).toEqual([])
    const soon = upcomingRequests(h.doc, 3 * US, US)
    expect(soon.map((r) => [r.clip.id, r.sourceUs])).toEqual([[right, 3.5 * US]])
    expect(upcomingRequests(h.doc, 3.6 * US, US)).toEqual([])
  })
})

describe('reframe', () => {
  it('pans to follow the subject without exposing edges', () => {
    const keys = reframeKeyframes(
      [
        { t: 0, cx: 0.5, cy: 0.5 },
        { t: US, cx: 0.9, cy: 0.5 },
        { t: 2 * US, cx: 0.9, cy: 0.5 },
        { t: 3 * US, cx: 0.1, cy: 0.5 },
      ],
      { width: 1920, height: 1080 },
      { width: 1080, height: 1920 },
      { smoothing: 1 },
    )
    // Cover width = 1920 * (1920/1080) ≈ 3413 → max pan ≈ 1166.
    expect(keys.x[0]!.v).toBe(0)
    expect(Math.min(...keys.x.map((k) => k.v))).toBeGreaterThanOrEqual(-1167)
    expect(Math.max(...keys.x.map((k) => k.v))).toBeLessThanOrEqual(1167)
    expect(keys.x.find((k) => k.t === US)!.v).toBeLessThan(-1000)
    expect(keys.x.at(-1)!.v).toBeGreaterThan(1000)
    expect(keys.y).toEqual([])
  })

  it('applyReframe turns on cover fit and replaces position keys', () => {
    const h = setup()
    const id = h.apply('a', (d) => insertAsset(d, 'a'))
    h.apply('r', (d) => applyReframe(d, id, { x: [{ t: 0, v: 10, ease: 'ease' }], y: [] }))
    const c = findClip(h.doc, id)!.clip
    expect(c.type === 'media' && c.fill).toBe(true)
    expect(c.keyframes.x).toHaveLength(1)
  })
})

describe('audio analysis', () => {
  const rate = 8000
  function clickTrack(bpm: number, seconds: number) {
    const s = new Float32Array(rate * seconds)
    const period = (60 / bpm) * rate
    for (let b = Math.round(0.2 * rate); b < s.length; b += period) {
      for (let i = 0; i < 400 && b + i < s.length; i++) s[Math.floor(b) + i] = Math.sin(i / 3) * Math.exp(-i / 80)
    }
    return s
  }

  it('finds the tempo and beat positions of a click track', () => {
    const { bpm, beats } = detectBeats(clickTrack(120, 12), rate)
    expect(bpm).toBeGreaterThan(115)
    expect(bpm).toBeLessThan(125)
    expect(beats.length).toBeGreaterThan(18)
    const gaps = beats.slice(1).map((b, i) => b - beats[i]!)
    for (const g of gaps) expect(Math.abs(g - 0.5)).toBeLessThanOrEqual(0.011)
    expect(Math.abs(beats[0]! - 0.2)).toBeLessThanOrEqual(0.011)
    expect(detectBeats(clickTrack(120, 12), rate).confidence).toBeGreaterThan(MIN_BEAT_CONFIDENCE)
  })

  it('reports low confidence for irregular sound (speech-like bursts)', () => {
    const s = new Float32Array(rate * 10)
    let seed = 3
    const rnd = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    for (let t = 0.1; t < 9.5; t += 0.15 + rnd() * 0.5) {
      const at = Math.floor(t * rate)
      const len = Math.floor((0.08 + rnd() * 0.25) * rate)
      for (let i = 0; i < len && at + i < s.length; i++)
        s[at + i] = (rnd() * 2 - 1) * 0.4 * Math.sin((Math.PI * i) / len)
    }
    expect(detectBeats(s, rate).confidence).toBeLessThan(MIN_BEAT_CONFIDENCE)
  })

  it('returns nothing for silence', () => {
    expect(detectBeats(new Float32Array(rate * 5), rate).beats).toEqual([])
  })

  it('ducks under voice with ramps and recovers after', () => {
    const env = duckEnvelope(0, 10 * US, [{ start: 2 * US, end: 4 * US }], 0.2, 250_000)
    expect(envelopeAt(env, US)).toBe(1)
    expect(envelopeAt(env, 3 * US)).toBe(0.2)
    expect(envelopeAt(env, 6 * US)).toBe(1)
    expect(envelopeAt(env, 1_875_000)).toBeCloseTo(0.6, 1)
    expect(activeRanges([{ start: 1, end: 3 }], 10)).toEqual([
      { start: 0, end: 1 },
      { start: 3, end: 10 },
    ])
  })

  it('duckMusic writes envelopes on music clips only', () => {
    const h = setup()
    const v = h.apply('v', (d) => insertAsset(d, 'a'))
    const m = h.apply('m', (d) => insertAsset(d, 'song'))
    expect(h.apply('duck', (d) => duckMusic(d, [{ start: US, end: 2 * US }]))).toBe(1)
    const music = findClip(h.doc, m)!.clip
    const vid = findClip(h.doc, v)!.clip
    expect(music.type === 'media' && music.volumeEnvelope.length).toBeGreaterThan(2)
    expect(vid.type === 'media' && vid.volumeEnvelope).toEqual([])
    // A voice-over on an audio track (has a transcript) is never ducked under itself.
    h.apply('vo', (d) => {
      clearDucking(d)
      d.transcripts.song = { language: 'en', engine: 't', words: [['hi', 0, 100_000]] }
      expect(duckMusic(d, [{ start: US, end: 2 * US }])).toBe(0)
    })
    const vo = findClip(h.doc, m)!.clip
    expect(vo.type === 'media' && vo.volumeEnvelope).toEqual([])
  })

  it('beat sync ends every clip on a beat', () => {
    const h = setup()
    h.apply('add', (d) => {
      insertAsset(d, 'b') // 6 s
      insertAsset(d, 'b') // 6 s
      insertAsset(d, 'song', { at: 0 })
      setBeats(
        d,
        'song',
        Array.from({ length: 60 }, (_, i) => Math.round(i * 0.47 * US)),
      )
    })
    const beats = timelineBeats(h.doc)
    expect(beats[1]).toBe(470_000)
    expect(h.apply('sync', (d) => snapCutsToBeats(d, beats))).toBe(2)
    const clips = main(h).clips
    for (const c of clips) expect(beats).toContain(c.start + c.duration)
    expect(clips[1]!.start).toBe(clips[0]!.start + clips[0]!.duration)
  })
})

describe('subtitles', () => {
  it('writes SRT and VTT from captions', () => {
    const h = setup()
    h.apply('add', (d) => {
      insertAsset(d, 'a')
      d.transcripts.a = {
        language: 'en',
        engine: 'test',
        words: [
          ['Hello', 0, 400_000],
          ['world', 450_000, 900_000],
        ],
      }
      buildCaptions(d)
    })
    const srt = toSubtitles(h.doc, 'srt')
    expect(srt).toContain('1\n00:00:00,000 --> ')
    expect(srt).toContain('Hello world')
    expect(toSubtitles(h.doc, 'vtt').startsWith('WEBVTT')).toBe(true)
  })
})

describe('brand kits', () => {
  const logo: Asset = {
    ...video('logo', 0),
    kind: 'image',
    duration: 0,
    width: 400,
    height: 200,
    hasAudio: false,
    hasVideo: false,
  }
  const intro: Asset = { ...video('intro', 2), name: 'intro.mp4' }
  const kit = {
    kitId: 'k1',
    name: 'Acme',
    colors: ['#7c3aed'],
    headingFont: 'Impact',
    bodyFont: 'Georgia',
    caption: { preset: 'neon' as const, highlight: '#7c3aed', color: '#ffffff' },
    logo: { assetId: 'logo', position: 'top-right' as const, opacity: 0.8, size: 0.2 },
    introAssetId: 'intro',
    outroAssetId: 'b',
  }

  it('adds intro, outro, watermark and fonts, and re-applying does not duplicate them', () => {
    const h = setup()
    h.apply('assets', (d) => {
      addAsset(d, logo)
      addAsset(d, intro)
      insertAsset(d, 'a')
      addText(d, { text: 'Title', at: US, style: { fontWeight: 800 } })
    })
    const changes = h.apply('brand', (d) => applyBrand(d, kit))
    expect(changes).toEqual(['caption style', 'fonts on 1 text', 'intro', 'outro', 'logo watermark'])
    const d = h.doc
    const vids = main(h).clips
    expect(vids.map((c) => [c.name, c.start])).toEqual([
      ['Brand intro', 0],
      ['a.mp4', 2 * US],
      ['Brand outro', 12 * US],
    ])
    expect(d.tracks.find((t) => t.kind === 'text')!.clips[0]!.start).toBe(3 * US)
    const wm = d.tracks.find((t) => t.name === 'Watermark')!.clips[0]!
    expect(wm.duration).toBe(18 * US)
    expect(wm.transform.opacity).toBe(0.8)
    expect(wm.transform.x).toBeGreaterThan(0)
    expect(wm.transform.y).toBeLessThan(0)
    expect(d.captionStyle.preset).toBe('neon')
    expect(d.brand?.headingFont).toBe('Impact')
    const title = d.tracks.find((t) => t.kind === 'text')!.clips[0]!
    expect(title.type === 'text' && title.style.fontFamily).toBe('Impact')

    h.apply('again', (dd) => applyBrand(dd, kit))
    expect(main(h).clips.map((c) => c.name)).toEqual(['Brand intro', 'a.mp4', 'Brand outro'])
    expect(main(h).clips[1]!.start).toBe(2 * US)
    expect(h.doc.tracks.filter((t) => t.name === 'Watermark')).toHaveLength(1)
    expect(h.doc.tracks.find((t) => t.name === 'Watermark')!.clips).toHaveLength(1)
  })
})

describe('rtl captions', () => {
  it('detects right-to-left text', async () => {
    const { isRtlText } = await import('./render')
    expect(isRtlText('الذي لا يخبرك')).toBe(true)
    expect(isRtlText('یہ اردو ہے')).toBe(true)
    expect(isRtlText('שלום')).toBe(true)
    expect(isRtlText('Hello world')).toBe(false)
  })
})
