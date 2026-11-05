import { type Asset, emptyProject, US } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { addAsset, insertAsset, setSpeed, splitAt } from './commands'
import { History } from './history'
import { projectDuration } from './timeline'
import {
  buildCaptions,
  clipWords,
  cutRange,
  cutRanges,
  detectSilences,
  findFillers,
  findPauses,
  groupPhrases,
  rangesForWords,
  setCaptionText,
  timelineWords,
} from './transcript'

const talk: Asset = {
  id: 'talk',
  kind: 'video',
  name: 'talk.mp4',
  mime: 'video/mp4',
  size: 1,
  duration: 10 * US,
  width: 1920,
  height: 1080,
  hasAudio: true,
  hasVideo: true,
}

// "Um, so the coffee is the easy part." spread over 0..4s, then a long pause, then "Honestly whiteboards." at 6..7s
const words: [string, number, number][] = [
  ['Um,', 0.0, 0.3],
  ['so', 0.4, 0.6],
  ['the', 0.7, 0.8],
  ['coffee', 0.9, 1.3],
  ['is', 1.4, 1.5],
  ['the', 1.6, 1.7],
  ['easy', 1.8, 2.2],
  ['part.', 2.3, 2.8],
  ['Honestly', 6.0, 6.5],
  ['whiteboards.', 6.6, 7.2],
].map(([t, s, e]) => [t as string, Math.round((s as number) * US), Math.round((e as number) * US)])

function setup() {
  const h = new History(emptyProject('p', 'T'))
  h.apply('init', (d) => {
    addAsset(d, talk)
    d.transcripts.talk = { language: 'en', engine: 'test', words }
    insertAsset(d, 'talk')
  })
  return h
}

describe('transcript mapping', () => {
  it('maps source words onto the timeline, respecting trims and speed', () => {
    const h = setup()
    expect(timelineWords(h.doc)).toHaveLength(10)
    const clip = h.doc.tracks[0]!.clips[0]!
    h.apply('speed', (d) => setSpeed(d, clip.id, 2))
    const w = timelineWords(h.doc)
    expect(w[3]!.text).toBe('coffee')
    expect(w[3]!.start).toBe(Math.round(0.45 * US))
  })

  it('split clips keep each word exactly once', () => {
    const h = setup()
    h.apply('split', (d) => splitAt(d, 2 * US))
    const w = timelineWords(h.doc)
    expect(w.map((x) => x.text)).toEqual(words.map((x) => x[0]))
  })

  it('only includes words inside the clip range', () => {
    const h = setup()
    const c = h.doc.tracks[0]!.clips[0]!
    expect(
      c.type === 'media' && clipWords(h.doc, { ...c, inPoint: 5 * US, duration: 3 * US }).map((w) => w.text),
    ).toEqual(['Honestly', 'whiteboards.'])
  })
})

describe('captions', () => {
  it('groups phrases by word count, sentence end and pauses', () => {
    const h = setup()
    const p = groupPhrases(timelineWords(h.doc), { maxWords: 3 })
    expect(p.map((x) => x.map((w) => w.text).join(' '))).toEqual([
      'Um, so the',
      'coffee is the',
      'easy part.',
      'Honestly whiteboards.',
    ])
  })

  it('builds a caption track with timed words and supports undo', () => {
    const h = setup()
    const n = h.apply('captions', (d) => buildCaptions(d, { wordsPerLine: 4 }))
    expect(n).toBe(3)
    const track = h.doc.tracks.find((t) => t.kind === 'caption')!
    const first = track.clips[0]!
    expect(first.type === 'caption' && first.words.map((w) => w.text)).toEqual(['Um,', 'so', 'the', 'coffee'])
    expect(first.start).toBe(0)
    // Regenerating replaces rather than duplicates.
    h.apply('again', (d) => buildCaptions(d))
    expect(h.doc.tracks.filter((t) => t.kind === 'caption')).toHaveLength(1)
    h.undo()
    h.undo()
    expect(h.doc.tracks.find((t) => t.kind === 'caption')).toBeUndefined()
  })

  it('edits caption text and re-times words evenly', () => {
    const h = setup()
    h.apply('captions', (d) => buildCaptions(d))
    const id = h.doc.tracks.find((t) => t.kind === 'caption')!.clips[0]!.id
    h.apply('edit', (d) => setCaptionText(d, id, 'So the coffee'))
    const c = h.doc.tracks.find((t) => t.kind === 'caption')!.clips[0]!
    expect(c.type === 'caption' && c.words.map((w) => w.text)).toEqual(['So', 'the', 'coffee'])
  })
})

describe('cutting', () => {
  it('cutRange removes time from every track and ripples', () => {
    const h = setup()
    h.apply('captions', (d) => buildCaptions(d))
    const before = projectDuration(h.doc)
    h.apply('cut', (d) => cutRange(d, 3 * US, 5 * US))
    expect(projectDuration(h.doc)).toBe(before - 2 * US)
    const main = h.doc.tracks[0]!.clips
    expect(main).toHaveLength(2)
    expect(main[1]!.start).toBe(3 * US)
    expect(main[1]!.type === 'media' && main[1]!.inPoint).toBe(5 * US)
    // Words after the cut move with the video.
    const w = timelineWords(h.doc)
    expect(w.find((x) => x.text === 'Honestly')!.start).toBe(4 * US)
  })

  it('removes filler words and long pauses', () => {
    const h = setup()
    const tw = timelineWords(h.doc)
    const fillers = findFillers(tw)
    expect([...fillers].map((id) => tw.find((w) => w.id === id)!.text)).toEqual(['Um,'])
    const pauses = findPauses(tw)
    expect(pauses).toHaveLength(1)
    const removed = h.apply('clean', (d) => cutRanges(d, [...rangesForWords(tw, fillers), ...pauses]))
    expect(removed).toBeGreaterThan(3 * US)
    expect(timelineWords(h.doc).map((w) => w.text)).toEqual([
      'so',
      'the',
      'coffee',
      'is',
      'the',
      'easy',
      'part.',
      'Honestly',
      'whiteboards.',
    ])
  })

  it('detects silences in audio', () => {
    const rate = 1000
    const s = new Float32Array(rate * 4)
    for (let i = 0; i < s.length; i++) {
      const t = i / rate
      s[i] = t < 1 || t > 2.5 ? 0.5 * Math.sin(i) : 0.0001
    }
    const r = detectSilences(s, rate, { minSilenceSec: 0.5, keepSec: 0.1 })
    expect(r).toHaveLength(1)
    expect(r[0]!.start).toBeCloseTo(1.1, 1)
    expect(r[0]!.end).toBeCloseTo(2.4, 1)
  })
})

describe('alignScript', () => {
  it('puts the script onto the recognised words: fixes misheard names, drops noise, keeps order', async () => {
    const { alignScript } = await import('./transcript')
    const heard = 'Hi I want to show you a frame done the video editor'.split(' ')
    const out = alignScript(heard, 'Hi! I want to show you Frameloom, the video editor.')
    // Every script word is placed once, in order, on the timed words.
    expect(out.filter(Boolean).join(' ')).toBe('Hi! I want to show you Frameloom, the video editor.')
    // The name lands on one of the misheard words; the others are dropped.
    expect(out.slice(6, 9).filter(Boolean)).toEqual(['Frameloom,'])
    expect(out[9]).toBe('the')
  })

  it('a script word the recogniser missed joins a neighbour', async () => {
    const { alignScript } = await import('./transcript')
    expect(alignScript(['make', 'video', 'fast'], 'make your video fast').filter(Boolean).join(' ')).toBe(
      'make your video fast',
    )
  })
})
