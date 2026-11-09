import type { Asset } from '@frameloom/schema'
import { SFX_DATA } from './sfx.data'

/**
 * Built-in sound effects, made in code by earshot (MIT, github.com/Leonxlnx/earshot) and shipped with
 * the app as static files (/sfx/<id>.wav). In a project they are ordinary audio assets whose id starts
 * with "sfx_": nothing is uploaded, and the media route sends them to the static file.
 */
export interface SoundEffect {
  id: string
  label: string
  group: string
  /** earshot bank id it was rendered from. */
  source: string
  /** Another take of the same sound (used for variety in runs of ticks or pops). */
  variantOf: string | null
  durationUs: number
  /** Measured: when the sound starts and when it is loudest, from the start of the file. */
  onsetUs: number
  peakUs: number
  channels: number
  /** The job it does in a film, and how it is placed (earshot's launch kit). */
  role: string | null
  align?: 'onset' | 'peak'
  /** Where the aligned point sits against its cue (negative: before). */
  offsetMs?: number
  /** Closest two of these may follow each other in a run. */
  gapMs?: number | null
  /** Relative level (dB): the loudest role is 0. */
  levelDb?: number
}

export const SOUND_EFFECTS = SFX_DATA as unknown as readonly SoundEffect[]
const byId = new Map(SOUND_EFFECTS.map((s) => [s.id, s]))
export const soundEffect = (id: string) => byId.get(id)

export const SFX_PREFIX = 'sfx_'
export const isSfxAsset = (assetId: string) => assetId.startsWith(SFX_PREFIX)
/** The built-in sound an asset id names, if any. */
export const sfxOfAsset = (assetId: string) =>
  isSfxAsset(assetId) ? byId.get(assetId.slice(SFX_PREFIX.length)) : undefined
/** Where the file is served (same origin). */
export const sfxUrl = (s: Pick<SoundEffect, 'id'>) => `/sfx/${s.id}.wav`

/** The asset record for a built-in sound (put it in `project.assets` before using it in a clip). */
export function sfxAsset(s: SoundEffect): Asset {
  return {
    id: `${SFX_PREFIX}${s.id}`,
    kind: 'audio',
    name: `${s.label}.wav`,
    mime: 'audio/wav',
    // 16-bit at 48 kHz.
    size: Math.round((s.durationUs / 1e6) * 48_000 * 2 * s.channels) + 44,
    duration: s.durationUs,
    width: 0,
    height: 0,
    hasAudio: true,
    hasVideo: false,
  }
}

/** Takes of a sound for a run: the sound and its variants, so repeated ticks are not identical. */
export function takesOf(id: string): SoundEffect[] {
  const base = byId.get(id)
  if (!base) return []
  return [base, ...SOUND_EFFECTS.filter((s) => s.variantOf === id)]
}

/** Library sounds by group, without the extra takes. */
export function soundEffectGroups(): { group: string; sounds: SoundEffect[] }[] {
  const out = new Map<string, SoundEffect[]>()
  for (const s of SOUND_EFFECTS) if (!s.variantOf) out.set(s.group, [...(out.get(s.group) ?? []), s])
  return [...out].map(([group, sounds]) => ({ group, sounds }))
}
