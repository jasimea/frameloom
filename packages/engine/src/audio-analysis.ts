import type { VolumePoint } from '@frameloom/schema'
import { mergeRanges } from './transcript'

/**
 * Audio analysis that runs on plain PCM: beat tracking for beat sync and voice-activity
 * envelopes for music ducking. Pure functions so they can be unit-tested.
 */

export interface BeatResult {
  bpm: number
  /** Beat times in seconds. */
  beats: number[]
  /** How strongly onsets line up with the beat grid (speech ≈ 2–3, music with a clear beat ≫ 4). */
  confidence: number
}

/** Below this the audio has no clear beat (speech, ambience). */
export const MIN_BEAT_CONFIDENCE = 4

/** Onset-strength envelope: positive change in log energy per 10 ms hop. */
export function onsetEnvelope(samples: Float32Array, rate: number, hopSec = 0.01) {
  const hop = Math.max(1, Math.round(rate * hopSec))
  const n = Math.floor(samples.length / hop)
  const energy = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    const base = i * hop
    for (let j = 0; j < hop; j++) {
      const v = samples[base + j] ?? 0
      sum += v * v
    }
    energy[i] = Math.log1p(1000 * Math.sqrt(sum / hop))
  }
  const onset = new Float32Array(n)
  for (let i = 1; i < n; i++) onset[i] = Math.max(0, energy[i]! - energy[i - 1]!)
  return onset
}

/**
 * Beat tracking: tempo from the autocorrelation of the onset envelope (70–180 BPM, biased
 * towards ~120), phase from the best-aligned beat comb, then each beat nudged to its local peak.
 */
export function detectBeats(samples: Float32Array, rate: number): BeatResult {
  const hopSec = 0.01
  const onset = onsetEnvelope(samples, rate, hopSec)
  const n = onset.length
  if (n < 200) return { bpm: 0, beats: [], confidence: 0 }
  let mean = 0
  for (const v of onset) mean += v
  mean /= n
  if (mean < 1e-4) return { bpm: 0, beats: [], confidence: 0 }

  const minLag = Math.round(60 / 180 / hopSec)
  const maxLag = Math.round(60 / 70 / hopSec)
  let bestLag = 0
  let bestScore = -1
  for (let lag = minLag; lag <= maxLag; lag++) {
    let acc = 0
    for (let i = lag; i < n; i++) acc += onset[i]! * onset[i - lag]!
    acc /= n - lag
    const bpm = 60 / (lag * hopSec)
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2)
    const score = acc * prior
    if (score > bestScore) {
      bestScore = score
      bestLag = lag
    }
  }
  if (!bestLag) return { bpm: 0, beats: [], confidence: 0 }

  let bestPhase = 0
  let bestSum = -1
  for (let ph = 0; ph < bestLag; ph++) {
    let sum = 0
    for (let i = ph; i < n; i += bestLag) sum += onset[i]!
    if (sum > bestSum) {
      bestSum = sum
      bestPhase = ph
    }
  }

  const win = Math.max(1, Math.round(bestLag * 0.12))
  const beats: number[] = []
  for (let i = bestPhase; i < n; i += bestLag) {
    let at = i
    for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j++) if (onset[j]! > onset[at]!) at = j
    const sec = at * hopSec
    if (!beats.length || sec - beats[beats.length - 1]! > bestLag * hopSec * 0.5)
      beats.push(Math.round(sec * 1000) / 1000)
  }
  const onGrid = bestSum / Math.max(1, Math.ceil((n - bestPhase) / bestLag))
  const confidence = Math.round((onGrid / mean) * 100) / 100
  return { bpm: Math.round((60 / (bestLag * hopSec)) * 10) / 10, beats, confidence }
}

/**
 * Volume envelope (clip-relative) that dips to `level` wherever voice is active.
 * `voice` ranges are timeline µs; the clip spans [clipStart, clipStart+duration).
 */
export function duckEnvelope(
  clipStart: number,
  duration: number,
  voice: { start: number; end: number }[],
  level = 0.25,
  ramp = 250_000,
): VolumePoint[] {
  const merged = mergeRanges(voice, ramp * 2)
  const pts: VolumePoint[] = []
  const push = (t: number, v: number) => {
    const rel = Math.round(Math.max(0, Math.min(duration, t - clipStart)))
    const last = pts[pts.length - 1]
    if (last && rel <= last.t) {
      if (rel === last.t) last.v = Math.min(last.v, v)
      return
    }
    pts.push({ t: rel, v })
  }
  for (const r of merged) {
    if (r.end <= clipStart || r.start >= clipStart + duration) continue
    if (!pts.length) push(clipStart, r.start - ramp <= clipStart ? level : 1)
    push(r.start - ramp, 1)
    push(r.start, level)
    push(r.end, level)
    push(r.end + ramp, 1)
  }
  return pts
}

/** Gain multiplier from an envelope at clip-relative time (linear between points). */
export function envelopeAt(points: VolumePoint[], rel: number) {
  if (!points.length) return 1
  if (rel <= points[0]!.t) return points[0]!.v
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    if (rel < b.t) return a.v + ((b.v - a.v) * (rel - a.t)) / Math.max(1, b.t - a.t)
  }
  return points[points.length - 1]!.v
}

/** Complement of `silences` inside [0, total]. */
export function activeRanges(silences: { start: number; end: number }[], total: number, minLen = 0) {
  const out: { start: number; end: number }[] = []
  let cursor = 0
  for (const s of mergeRanges(silences)) {
    if (s.start > cursor) out.push({ start: cursor, end: Math.min(total, s.start) })
    cursor = Math.max(cursor, s.end)
  }
  if (cursor < total) out.push({ start: cursor, end: total })
  return out.filter((r) => r.end - r.start >= minLen)
}
