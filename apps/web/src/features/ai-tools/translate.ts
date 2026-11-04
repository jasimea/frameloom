import { addAsset, isFree, mediaExtras, newId } from '@frameloom/engine'
import {
  type Asset,
  type CaptionClip,
  defaultAdjust,
  defaultTransform,
  type Project,
  type Track,
} from '@frameloom/schema'
import { produce } from 'immer'

export const TARGET_LANGUAGES = [
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'it', name: 'Italian' },
  { code: 'ar', name: 'Arabic' },
  { code: 'hi', name: 'Hindi' },
  { code: 'ur', name: 'Urdu' },
  { code: 'ja', name: 'Japanese' },
  { code: 'zh', name: 'Chinese (Simplified)' },
  { code: 'en', name: 'English' },
] as const

/** Caption clips in time order (the lines we translate). */
export function captionClips(doc: Project): CaptionClip[] {
  return doc.tracks
    .filter((t) => t.kind === 'caption')
    .flatMap((t) => t.clips)
    .filter((c): c is CaptionClip => c.type === 'caption')
    .sort((a, b) => a.start - b.start)
}

export const captionText = (c: CaptionClip) => c.words.map((w) => w.text).join(' ')

/** Spread a translated line over a caption's duration (word timing is estimated, weighted by length). */
function wordsFor(line: string, duration: number) {
  const words = line.split(/\s+/).filter(Boolean)
  if (!words.length) return []
  // Languages without spaces (Japanese, Chinese) come back as one "word": still one caption.
  const weights = words.map((w) => Math.max(2, [...w].length))
  const total = weights.reduce((a, b) => a + b, 0)
  let t = 0
  return words.map((text, i) => {
    const len = Math.round((duration * 0.95 * weights[i]!) / total)
    const w = { text, start: Math.round(t), end: Math.round(t + len * 0.92) }
    t += len
    return w
  })
}

/**
 * A translated copy of a project: same edit, captions in the target language, and (when `dub` is
 * given) AI voice lines on a "Dub" track with the original speech turned down.
 */
export function buildTranslatedDoc(
  doc: Project,
  lines: string[],
  lang: { code: string; name: string },
  dub?: { voices: (Asset | null)[]; originalVolume?: number },
): Project {
  return produce(doc, (d) => {
    const p = d as Project
    p.name = `${doc.name} (${lang.name})`
    const clips = captionClips(p)
    clips.forEach((c, i) => {
      const line = lines[i]
      if (!line) return
      c.words = wordsFor(line, c.duration)
      c.name = line.slice(0, 40)
    })
    // Keep these captions: a later "Regenerate captions" would rebuild them from the original speech.
    if (!dub) return
    const speaking = new Set(Object.keys(p.transcripts))
    for (const t of p.tracks)
      for (const c of t.clips) if (c.type === 'media' && speaking.has(c.assetId)) c.volume = dub.originalVolume ?? 0.12
    // Dub lines go on their own tracks: sped up a little (max 1.35×) to fit before the next line;
    // anything still too long goes to an extra dub track rather than being cut off.
    const dubTracks: Track[] = []
    const dubTrack = () => {
      const t: Track = {
        id: newId('trk'),
        kind: 'audio',
        name: dubTracks.length ? `Dub ${lang.code} ${dubTracks.length + 1}` : `Dub ${lang.code}`,
        muted: false,
        hidden: false,
        locked: false,
        clips: [],
      }
      p.tracks.push(t)
      dubTracks.push(t)
      return t
    }
    dub.voices.forEach((v, i) => {
      const cap = clips[i]
      if (!v || !cap) return
      if (!p.assets[v.id]) addAsset(p, v)
      const next = clips[i + 1]?.start ?? Number.POSITIVE_INFINITY
      const room = Math.max(300_000, next - cap.start)
      const speed = v.duration > room ? Math.min(1.35, v.duration / room) : 1
      const duration = Math.round(v.duration / speed)
      const track = dubTracks.find((t) => isFree(t, cap.start, duration)) ?? dubTrack()
      track.clips.push({
        id: newId('clp'),
        type: 'media',
        assetId: v.id,
        name: `Dub ${lang.code}`,
        start: cap.start,
        duration,
        inPoint: 0,
        speed,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
        transform: defaultTransform(),
        adjust: defaultAdjust(),
        ...mediaExtras(),
      })
    })
  })
}
