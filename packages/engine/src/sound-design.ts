import type { MediaClip, MotionClip, Project, Track } from '@frameloom/schema'
import { insertAsset, newId } from './commands'
import { cutsIn, overlayCuts, previousOverlay } from './creative'
import { isFullFrame, motionTemplate, parseMotionParams, spokenCues } from './motion'
import type { SfxRole } from './motion/types'
import { isSfxAsset, type SoundEffect, sfxAsset, soundEffect, takesOf } from './sfx'
import { clipEnd, findClip, sortClips } from './timeline'
import { timelineWords } from './transcript'

/**
 * Sound design that follows the picture, for any video: a whoosh on each moving transition, a soft
 * pop-in when a graphic card arrives, ticks as list items land, a confirm as a count or booking
 * completes, a hit on a full-screen end card. Each sound is placed by earshot's measured rules (a
 * tap leads its cue, a whoosh peaks just after the cut), runs keep their minimum spacing, and the
 * level sits under the voice when there is one. Everything lives on one "Sound design" track that
 * is rebuilt each time, so the user's own sounds elsewhere are never touched.
 */

export const SOUND_DESIGN_TRACK = 'Sound design'

/** Which built-in sound plays each role. */
const ROLE_SOUND: Record<SfxRole | 'whoosh' | 'whoosh-big' | 'swell' | 'glitch', string> = {
  tick: 'tick',
  pop: 'pop',
  land: 'land',
  confirm: 'confirm',
  ding: 'ding',
  bell: 'bell',
  knock: 'knock',
  key: 'key',
  hit: 'hit',
  whoosh: 'whoosh',
  'whoosh-big': 'whoosh-big',
  swell: 'swell',
  glitch: 'glitch',
}

/** Transitions that move the picture get a whoosh; soft ones (fades, dips, blur) stay quiet. */
const MOVING = new Set([
  'wipe-left',
  'wipe-right',
  'wipe-up',
  'slide-left',
  'slide-right',
  'push-up',
  'zoom-in',
  'zoom-out',
  'circle',
  'spin',
  'whip-pan',
  'zoom-blur',
  'swirl',
  'lens',
  'iris',
  'warp',
  'morph',
  'ripple',
  'rgb-split',
  'burn',
])
/** Transitions that bloom into light get a reverse swell peaking just after the cut; a glitch, its own. */
const SWELL = new Set(['light-leak', 'flash-white'])

export interface SoundCue {
  /** Timeline time of the moment (µs). */
  at: number
  role: keyof typeof ROLE_SOUND
  /** Higher wins when two cues crowd each other. */
  weight: number
}

/** Half a transition: how early a graphic that a transition brings in first shows. */
function leadIn(p: Project, track: Track, clip: MotionClip) {
  if (!clip.transition) return 0
  const prev = previousOverlay(p, track, clip)
  return prev ? Math.max(1, Math.min(clip.transition.duration, prev.duration, clip.duration)) / 2 : 0
}

/** The moments in the picture that deserve a sound. */
export function soundCues(p: Project): SoundCue[] {
  const cues: SoundCue[] = []
  // Transitions between pictures, and between graphics or titles.
  const cuts = [
    ...cutsIn(p, (t) => !t.hidden && (t.kind === 'video' || t.kind === 'overlay')).map(
      (c) => c.clip as MediaClip | MotionClip,
    ),
    ...overlayCuts(p).map((c) => c.clip),
  ]
  const enteredByTransition = new Set<string>()
  for (const c of cuts) {
    const tr = c.transition
    if (!tr) continue
    enteredByTransition.add(c.id)
    if (SWELL.has(tr.kind)) cues.push({ at: c.start, role: 'swell', weight: 3 })
    else if (tr.kind === 'glitch') cues.push({ at: c.start, role: 'glitch', weight: 3 })
    else if (MOVING.has(tr.kind)) {
      const big = tr.duration >= 900_000 || (c.type === 'motion' && isFullFrame(c))
      cues.push({ at: c.start, role: big ? 'whoosh-big' : 'whoosh', weight: 3 })
    }
  }
  // Graphics: arriving, then their own beats.
  for (const track of p.tracks) {
    if (track.hidden || (track.kind !== 'overlay' && track.kind !== 'text')) continue
    for (const c of track.clips) {
      if (c.type !== 'motion') continue
      const t = motionTemplate(c.template)
      if (!t || c.template === 'backdrop') continue
      if (!enteredByTransition.has(c.id))
        cues.push({ at: c.start, role: t.layout === 'full' ? 'hit' : 'land', weight: t.layout === 'full' ? 3 : 2 })
      if (!t.sounds) continue
      const pr = parseMotionParams(c.template, c.params) as Record<string, unknown>
      // Same timing as the drawing: cues from the narration when the graphic follows the speech.
      if (t.reveal && pr.cues === undefined) {
        const spoken = spokenCues(p, c)
        if (spoken) pr.cues = spoken
      }
      const origin = c.start - leadIn(p, track, c)
      for (const b of t.sounds(pr as never, c.duration / 1e6)) {
        const at = Math.round(origin + b.t * 1e6)
        // Beats while it is on screen (it shows from `origin`), not in its fade-out.
        if (at >= origin && at < clipEnd(c) - 150_000) cues.push({ at, role: b.role, weight: 1 })
      }
    }
  }
  return cues.sort((a, b) => a.at - b.at)
}

const dbToGain = (db: number) => 10 ** (db / 20)

/**
 * Lay the sounds for the picture on the "Sound design" track (replacing what was there). `level`
 * is the overall loudness in dB; by default -9 under a voice, -4 without one. Returns how many.
 */
export function addSoundDesign(p: Project, o: { level?: number } = {}): number {
  removeSoundDesign(p)
  const cues = soundCues(p)
  if (!cues.length) return 0
  const speech = timelineWords(p).length > 0
  const master = o.level ?? (speech ? -9 : -4)
  // Crowding: a stronger cue within 120 ms silences a weaker one; a role keeps its own run spacing.
  const kept: SoundCue[] = []
  const lastOf = new Map<string, number>()
  for (const cue of cues) {
    const s = soundEffect(ROLE_SOUND[cue.role])
    if (!s) continue
    const clash = kept.find((k) => Math.abs(k.at - cue.at) < 120_000)
    if (clash) {
      if (clash.weight >= cue.weight) continue
      kept.splice(kept.indexOf(clash), 1)
    }
    const gap = (s.gapMs ?? 80) * 1000
    const last = lastOf.get(cue.role)
    if (last !== undefined && cue.at - last < gap) continue
    lastOf.set(cue.role, cue.at)
    kept.push(cue)
  }
  const used = new Map<string, number>()
  let count = 0
  for (const cue of kept) {
    const takes = takesOf(ROLE_SOUND[cue.role])
    const n = used.get(cue.role) ?? 0
    used.set(cue.role, n + 1)
    // Alternate takes in a run, so ticks or pops in a row are not identical.
    const s = takes[n % takes.length]!
    placeSound(p, s, cue.at, dbToGain(master + (s.levelDb ?? 0)))
    count++
  }
  return count
}

/**
 * Put a built-in sound on a sound design track so its aligned point (onset or peak) sits on `at`
 * (µs). Overlapping sounds go on "Sound design 2", 3… so the whole design stays in its own tracks.
 */
export function placeSound(p: Project, s: SoundEffect, at: number, volume = 1, trackName = SOUND_DESIGN_TRACK): string {
  const asset = sfxAsset(s)
  if (!p.assets[asset.id]) p.assets[asset.id] = asset
  const anchor = s.align === 'peak' ? s.peakUs : s.onsetUs
  const start = Math.max(0, Math.round(at + (s.offsetMs ?? 0) * 1000 - anchor))
  const track = freeTrack(p, trackName, start, s.durationUs)
  const id = insertAsset(p, asset.id, { at: start, trackId: track.id })
  const clip = findClip(p, id)!.clip
  if (clip.type === 'media') {
    clip.name = s.label
    clip.volume = Math.min(2, Math.max(0, volume))
  }
  return id
}

const isDesignTrack = (t: Track, name = SOUND_DESIGN_TRACK) =>
  t.kind === 'audio' && (t.name === name || new RegExp(`^${name} \\d+$`).test(t.name))

function freeTrack(p: Project, name: string, start: number, duration: number): Track {
  const mine = p.tracks.filter((t) => isDesignTrack(t, name))
  const free = mine.find((t) => !t.clips.some((c) => c.start < start + duration && clipEnd(c) > start))
  if (free) return free
  const t: Track = {
    id: newId('trk'),
    kind: 'audio',
    name: mine.length ? `${name} ${mine.length + 1}` : name,
    muted: false,
    hidden: false,
    locked: false,
    clips: [],
  }
  p.tracks.push(t)
  return t
}

/** Take the sound design out (its track and the built-in sounds nothing else uses). */
export function removeSoundDesign(p: Project) {
  p.tracks = p.tracks.filter((t) => !isDesignTrack(t))
  const still = new Set(p.tracks.flatMap((t) => t.clips.map((c) => (c.type === 'media' ? c.assetId : ''))))
  for (const id of Object.keys(p.assets)) if (isSfxAsset(id) && !still.has(id)) delete p.assets[id]
  for (const t of p.tracks) sortClips(t)
}

/** Is there sound design on the timeline? */
export const hasSoundDesign = (p: Project) => p.tracks.some((t) => isDesignTrack(t) && t.clips.length > 0)
