import type { Project } from '@frameloom/schema'
import { clipEnd } from './timeline'

/** Caption clips as subtitle cues, sorted by start (µs). */
export function subtitleCues(p: Project) {
  const cues: { start: number; end: number; text: string }[] = []
  for (const t of p.tracks) {
    if (t.kind !== 'caption' || t.hidden) continue
    for (const c of t.clips) {
      if (c.type !== 'caption' || !c.words.length) continue
      const text = c.words
        .map((w) => w.text)
        .join(' ')
        .trim()
      if (text) cues.push({ start: c.start, end: clipEnd(c), text })
    }
  }
  return cues.sort((a, b) => a.start - b.start)
}

function stamp(us: number, sep: ',' | '.') {
  const ms = Math.max(0, Math.round(us / 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`
}

/** SubRip (.srt) or WebVTT (.vtt) text for the project's captions. */
export function toSubtitles(p: Project, format: 'srt' | 'vtt') {
  const cues = subtitleCues(p)
  if (format === 'vtt')
    return `WEBVTT\n\n${cues.map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text}\n`).join('\n')}`
  return cues.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}\n`).join('\n')
}
