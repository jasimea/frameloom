import type { CaptionClip, CaptionStyle, Clip, MediaClip, Project, Track } from '@frameloom/schema'
import { CaptionStyle as CaptionStyleSchema, defaultTransform } from '@frameloom/schema'
import { envelopeAt } from './audio-analysis'
import { clipExtras, idPrefix, newId } from './commands'
import { shiftKeyframes } from './looks'
import { clipEnd, sortClips } from './timeline'

/** A transcript word placed on the timeline (µs). */
export interface TimelineWord {
  id: string
  text: string
  start: number
  end: number
  clipId: string
  assetId: string
}

const FILLERS = new Set([
  'um',
  'umm',
  'uh',
  'uhh',
  'erm',
  'er',
  'ah',
  'hmm',
  'mm',
  'like',
  'basically',
  'actually',
  'literally',
])
const FILLER_PHRASES = [
  ['you', 'know'],
  ['i', 'mean'],
  ['sort', 'of'],
  ['kind', 'of'],
]

export const normalizeWord = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')

/** Clips whose transcript drives captions: main video track + audio tracks (audible media). */
export function speechClips(p: Project): { track: Track; clip: MediaClip }[] {
  const out: { track: Track; clip: MediaClip }[] = []
  for (const track of p.tracks) {
    if (track.kind !== 'video' && track.kind !== 'audio' && track.kind !== 'overlay') continue
    for (const clip of track.clips) {
      if (clip.type !== 'media' || clip.muted) continue
      const a = p.assets[clip.assetId]
      if (a?.hasAudio && p.transcripts[clip.assetId]) out.push({ track, clip })
    }
  }
  return out
}

/** Map an asset transcript into timeline time for one clip (only words fully inside the clip). */
export function clipWords(p: Project, clip: MediaClip): TimelineWord[] {
  const t = p.transcripts[clip.assetId]
  if (!t) return []
  const srcEnd = clip.inPoint + clip.duration * clip.speed
  const out: TimelineWord[] = []
  t.words.forEach(([text, s, e], i) => {
    const mid = (s + e) / 2
    if (mid < clip.inPoint || mid >= srcEnd) return
    const start = Math.max(clip.start, Math.round(clip.start + (s - clip.inPoint) / clip.speed))
    const end = Math.min(clipEnd(clip), Math.round(clip.start + (e - clip.inPoint) / clip.speed))
    if (end <= start) return
    out.push({ id: `${clip.id}:${i}`, text: text.trim(), start, end, clipId: clip.id, assetId: clip.assetId })
  })
  return out
}

/** Every spoken word on the timeline in time order (dedupes overlapping sources by preferring the earliest track). */
export function timelineWords(p: Project): TimelineWord[] {
  const all = speechClips(p).flatMap(({ clip }) => clipWords(p, clip))
  all.sort((a, b) => a.start - b.start)
  const out: TimelineWord[] = []
  for (const w of all) {
    const last = out.at(-1)
    if (last && w.start < last.end - 20_000) continue
    out.push(w)
  }
  return out
}

/** Words spoken on camera (from clips with video), where covering the picture would hide the speaker. */
export function onCameraWords(p: Project): TimelineWord[] {
  return timelineWords(p).filter((w) => p.assets[w.assetId]?.hasVideo)
}

/**
 * The earliest start ≥ `start` at which something `duration` long covers no on-camera speech: a
 * full-screen card asked for over someone talking moves to just after their last overlapping word.
 */
export function clearOfSpeech(p: Project, start: number, duration: number, gapUs = 200_000) {
  const words = onCameraWords(p)
  let s = start
  for (let guard = 0; guard < 100; guard++) {
    const hit = words.filter((w) => w.start < s + duration && w.end > s)
    if (!hit.length) return s
    s = Math.max(...hit.map((w) => w.end)) + gapUs
  }
  return s
}

// ── Correct a transcript with the script that was actually read ──────────
const lev = (a: string, b: string) => {
  if (a === b) return 0
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
  }
  return row[b.length]!
}
/** 0 = same word, 1 = unrelated (normalised edit distance). */
const wordCost = (a: string, b: string) => {
  const x = normalizeWord(a)
  const y = normalizeWord(b)
  if (!x || !y) return 1
  return lev(x, y) / Math.max(x.length, y.length)
}

/**
 * Put the script's words onto the transcript's timing. Returns one text per transcript word ('' =
 * drop it): matched words take the script's spelling, misheard runs ("a frame -done" for
 * "Frameloom") collapse onto their best-matching word, and script words the recognizer missed join
 * the nearest timed word. Classic edit-distance alignment with a similarity-weighted substitution.
 */
export function alignScript(heard: string[], script: string): string[] {
  const said = script.split(/\s+/).filter(Boolean)
  const n = heard.length
  const m = said.length
  if (!n) return []
  if (!m) return heard.map(() => '')
  const GAP = 0.7
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = 1; i <= n; i++) cost[i]![0] = i * GAP
  for (let j = 1; j <= m; j++) cost[0]![j] = j * GAP
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      cost[i]![j] = Math.min(
        cost[i - 1]![j - 1]! + wordCost(heard[i - 1]!, said[j - 1]!) * 1.4,
        cost[i - 1]![j]! + GAP,
        cost[i]![j - 1]! + GAP,
      )
  // Walk back: each heard word gets the script words aligned to it.
  const out: string[][] = heard.map(() => [])
  const orphans: { at: number; word: string }[] = []
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && cost[i]![j] === cost[i - 1]![j - 1]! + wordCost(heard[i - 1]!, said[j - 1]!) * 1.4) {
      out[i - 1]!.unshift(said[j - 1]!)
      i--
      j--
    } else if (i > 0 && (j === 0 || cost[i]![j] === cost[i - 1]![j]! + GAP)) i--
    else {
      // A script word nobody heard: attach it to the timed word before it (or the first one).
      orphans.push({ at: Math.max(0, i - 1), word: said[j - 1]! })
      j--
    }
  }
  // Orphans were collected back to front; attach in reading order.
  for (const o of orphans.reverse()) out[o.at]!.push(o.word)
  return out.map((ws) => ws.join(' '))
}

/**
 * Replace the words of every transcript on the timeline with the script (in timeline order), keeping
 * the recognizer's timings. Words the script doesn't contain are dropped.
 */
export function applyScript(p: Project, script: string) {
  const order = speechClips(p)
    .sort((a, b) => a.clip.start - b.clip.start)
    .map((x) => x.clip.assetId)
  const assets = [...new Set(order)]
  const all = assets.flatMap((id) => p.transcripts[id]!.words.map((w) => ({ id, w })))
  const texts = alignScript(
    all.map((x) => x.w[0]),
    script,
  )
  for (const id of assets) {
    const t = p.transcripts[id]!
    t.words = all
      .map((x, k) => ({ ...x, text: texts[k]! }))
      .filter((x) => x.id === id && x.text)
      .map((x) => [x.text, x.w[1], x.w[2]] as [string, number, number])
    t.engine = `${t.engine}+script`
  }
  return all.length
}

/** Group words into caption phrases. */
export function groupPhrases(words: TimelineWord[], opts: { maxWords: number; maxDurUs?: number; gapUs?: number }) {
  const maxDur = opts.maxDurUs ?? 3_000_000
  const gap = opts.gapUs ?? 600_000
  const phrases: TimelineWord[][] = []
  let cur: TimelineWord[] = []
  for (const w of words) {
    const prev = cur.at(-1)
    const breakHere =
      cur.length >= opts.maxWords ||
      (prev && w.start - prev.end > gap) ||
      (cur.length > 0 && w.end - cur[0]!.start > maxDur) ||
      (prev && /[.!?]$/.test(prev.text))
    if (breakHere && cur.length) {
      phrases.push(cur)
      cur = []
    }
    cur.push(w)
  }
  if (cur.length) phrases.push(cur)
  return phrases
}

function captionTrack(p: Project): Track {
  let t = p.tracks.find((x) => x.kind === 'caption')
  if (!t) {
    t = { id: newId('trk'), kind: 'caption', name: 'Captions', muted: false, hidden: false, locked: false, clips: [] }
    const audioAt = p.tracks.findIndex((x) => x.kind === 'audio')
    p.tracks.splice(audioAt < 0 ? p.tracks.length : audioAt, 0, t)
  }
  return t
}

/** Replace all captions with fresh ones generated from transcripts. Returns the number of caption clips. */
export function buildCaptions(p: Project, style?: Partial<CaptionStyle>) {
  if (style) p.captionStyle = CaptionStyleSchema.parse({ ...p.captionStyle, ...style })
  const words = timelineWords(p)
  const track = captionTrack(p)
  track.clips = []
  const phrases = groupPhrases(words, { maxWords: p.captionStyle.wordsPerLine })
  phrases.forEach((ph, i) => {
    const start = ph[0]!.start
    // Hold each caption until the next one starts (max +0.4 s after the last word).
    const nextStart = phrases[i + 1]?.[0]?.start ?? Number.POSITIVE_INFINITY
    const end = Math.min(nextStart, ph.at(-1)!.end + 400_000)
    const clip: CaptionClip = {
      id: newId('cap'),
      type: 'caption',
      name: ph.map((w) => w.text).join(' '),
      start,
      duration: Math.max(1, end - start),
      fadeIn: 0,
      fadeOut: 0,
      transform: defaultTransform(),
      ...clipExtras(),
      words: ph.map((w) => ({
        text: w.text,
        start: w.start - start,
        end: Math.max(w.start - start + 1, w.end - start),
      })),
    }
    track.clips.push(clip)
  })
  sortClips(track)
  return track.clips.length
}

export function clearCaptions(p: Project) {
  p.tracks = p.tracks.filter((t) => t.kind !== 'caption')
}

/** Edit the words of one caption, re-timing them evenly inside the clip. */
export function setCaptionText(p: Project, clipId: string, text: string) {
  for (const t of p.tracks)
    for (const c of t.clips) {
      if (c.id !== clipId || c.type !== 'caption') continue
      const parts = text.trim().split(/\s+/).filter(Boolean)
      if (!parts.length) return
      const step = c.duration / parts.length
      c.words = parts.map((w, i) => ({ text: w, start: Math.round(i * step), end: Math.round((i + 1) * step) }))
      c.name = parts.join(' ')
    }
}

export function setCaptionStyle(p: Project, style: Partial<CaptionStyle>) {
  p.captionStyle = CaptionStyleSchema.parse({ ...p.captionStyle, ...style })
}

/** Filler words and phrases (returns word ids). */
export function findFillers(words: TimelineWord[]): Set<string> {
  const out = new Set<string>()
  const norm = words.map((w) => normalizeWord(w.text))
  norm.forEach((w, i) => {
    if (FILLERS.has(w)) {
      // "like" is only a filler when not followed by a noun-ish word... keep it simple: only when surrounded by pauses or commas.
      if (w === 'like' || w === 'actually' || w === 'basically' || w === 'literally') {
        if (!/,$/.test(words[i]!.text) && !/,$/.test(words[i - 1]?.text ?? '')) return
      }
      out.add(words[i]!.id)
    }
    for (const ph of FILLER_PHRASES) {
      if (ph.every((p, k) => norm[i + k] === p) && /,$/.test(words[i + ph.length - 1]!.text)) {
        for (let k = 0; k < ph.length; k++) out.add(words[i + k]!.id)
      }
    }
  })
  return out
}

/** Gaps between consecutive words longer than minGap → ranges to shorten to keepUs. */
export function findPauses(
  words: TimelineWord[],
  minGapUs = 700_000,
  keepUs = 250_000,
): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = []
  for (let i = 1; i < words.length; i++) {
    const gap = words[i]!.start - words[i - 1]!.end
    if (gap > minGapUs) out.push({ start: words[i - 1]!.end + keepUs / 2, end: words[i]!.start - keepUs / 2 })
  }
  return out
}

/** Merge overlapping/adjacent ranges. */
export function mergeRanges(ranges: { start: number; end: number }[], join = 1_000) {
  const sorted = [...ranges].filter((r) => r.end > r.start).sort((a, b) => a.start - b.start)
  const out: { start: number; end: number }[] = []
  for (const r of sorted) {
    const last = out.at(-1)
    if (last && r.start <= last.end + join) last.end = Math.max(last.end, r.end)
    else out.push({ ...r })
  }
  return out
}

/** Ranges covering the given words (plus a little padding to swallow breaths). */
export function rangesForWords(words: TimelineWord[], ids: Set<string>, padUs = 40_000) {
  const r: { start: number; end: number }[] = []
  words.forEach((w, i) => {
    if (!ids.has(w.id)) return
    const prevEnd = words[i - 1]?.end ?? 0
    const nextStart = words[i + 1]?.start ?? w.end + padUs
    r.push({ start: Math.max(prevEnd, w.start - padUs), end: Math.min(nextStart, w.end + padUs) })
  })
  return mergeRanges(r)
}

function cutClip(p: Project, track: Track, c: Clip, start: number, end: number): Clip[] {
  const cs = c.start
  const ce = clipEnd(c)
  const len = end - start
  if (ce <= start) return [c]
  if (cs >= end) {
    c.start -= len
    return [c]
  }
  const pieces: Clip[] = []
  if (cs < start) {
    const left = JSON.parse(JSON.stringify(c)) as Clip
    left.duration = start - cs
    left.fadeOut = 0
    if (left.type === 'caption')
      left.words = left.words
        .filter((w) => w.start < left.duration)
        .map((w) => ({ ...w, end: Math.min(w.end, left.duration) }))
    pieces.push(left)
  }
  if (ce > end) {
    const right = JSON.parse(JSON.stringify(c)) as Clip
    right.id = pieces.length ? newId(idPrefix(c)) : c.id
    const offset = end - cs
    right.start = start
    right.duration = ce - end
    right.fadeIn = 0
    if (right.type === 'media') {
      right.inPoint = Math.round(right.inPoint + offset * right.speed)
      if (pieces.length) right.transition = null
      if (right.volumeEnvelope.length) {
        const env = right.volumeEnvelope
        right.volumeEnvelope = [
          { t: 0, v: envelopeAt(env, offset) },
          ...env.filter((pt) => pt.t > offset).map((pt) => ({ ...pt, t: pt.t - offset })),
        ]
      }
    }
    if (right.type !== 'caption') shiftKeyframes(right.keyframes, offset)
    if (right.type === 'caption')
      right.words = right.words
        .filter((w) => w.end > offset)
        .map((w) => ({ ...w, start: Math.max(0, w.start - offset), end: w.end - offset }))
    pieces.push(right)
  }
  void p
  void track
  return pieces.filter((x) => x.duration > 0 && (x.type !== 'caption' || x.words.length > 0))
}

/** Remove a time range from every track and close the gap (ripple). */
export function cutRange(p: Project, start: number, end: number) {
  if (end <= start) return
  for (const track of p.tracks) {
    if (track.locked) continue
    const next: Clip[] = []
    for (const c of track.clips) next.push(...cutClip(p, track, c, start, end))
    track.clips = next
    sortClips(track)
  }
}

/** Cut many ranges (processed from the end so earlier times stay valid). Returns total removed µs. */
export function cutRanges(p: Project, ranges: { start: number; end: number }[]) {
  const merged = mergeRanges(ranges)
  let removed = 0
  for (let i = merged.length - 1; i >= 0; i--) {
    cutRange(p, merged[i]!.start, merged[i]!.end)
    removed += merged[i]!.end - merged[i]!.start
  }
  return removed
}

/** Silence ranges (seconds) from mono samples using an RMS gate. */
export function detectSilences(
  samples: Float32Array,
  sampleRate: number,
  opts: { thresholdDb?: number; minSilenceSec?: number; keepSec?: number } = {},
) {
  const threshold = 10 ** ((opts.thresholdDb ?? -38) / 20)
  const minSil = opts.minSilenceSec ?? 0.6
  const keep = opts.keepSec ?? 0.15
  const win = Math.max(1, Math.round(sampleRate * 0.02))
  const out: { start: number; end: number }[] = []
  let silentFrom: number | null = null
  for (let i = 0; i < samples.length; i += win) {
    let sum = 0
    const end = Math.min(samples.length, i + win)
    for (let j = i; j < end; j++) sum += samples[j]! * samples[j]!
    const rms = Math.sqrt(sum / (end - i))
    const t = i / sampleRate
    if (rms < threshold) silentFrom ??= t
    else if (silentFrom !== null) {
      if (t - silentFrom >= minSil) out.push({ start: silentFrom + keep, end: t - keep })
      silentFrom = null
    }
  }
  const total = samples.length / sampleRate
  if (silentFrom !== null && total - silentFrom >= minSil) out.push({ start: silentFrom + keep, end: total })
  return out.filter((r) => r.end > r.start)
}
