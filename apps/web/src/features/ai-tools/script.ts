import {
  addAsset,
  addMotion,
  addSoundDesign,
  addText,
  applyBrand,
  type BrandApply,
  buildCaptions,
  contentArea,
  duckMusic,
  findClip,
  fitAllOverlays,
  fitMotionInto,
  fitOverlay,
  insertAsset,
  isFullFrame,
  motionTemplate,
  narrationCues,
  projectDuration,
  setAnimation,
  setKeyframe,
  setTransition,
  shortEdge,
  updateClip,
} from '@frameloom/engine'
import { type AspectKey, type Asset, emptyProject, type Project, type TranscriptWord, US } from '@frameloom/schema'
import { produce } from 'immer'
import type { Scene } from '@/server/ai-tools'

/** Pause after each narrated scene's voice. */
export const SCENE_BREATH = 350_000

export interface StoryScene extends Scene {
  /** Library media matched to the scene's visual keywords. */
  media: (Asset & { thumbnail?: string | null }) | null
  /** Generated voiceover for the narration (filled during build). */
  /** The recorded voice, with the provider's word timings when it gave them. */
  voice?: (Asset & { words?: TranscriptWord[] }) | null
}

/** Score library items against a scene's keywords (names and tags). */
export function matchMedia<T extends { id: string; name: string; tags: string[]; kind: string }>(
  scenes: { visual: string }[],
  library: T[],
): (T | null)[] {
  const visual = library.filter((a) => a.kind === 'video' || a.kind === 'image')
  const used = new Map<string, number>()
  return scenes.map((s) => {
    const words = s.visual
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 1)
    let best: T | null = null
    let bestScore = 0
    for (const a of visual) {
      const hay = `${a.name.toLowerCase()} ${a.tags.join(' ')}`
      let score = 0
      for (const w of words) if (hay.includes(w)) score += a.tags.includes(w) ? 3 : 2
      score -= (used.get(a.id) ?? 0) * 1.5
      if (score > bestScore) {
        bestScore = score
        best = a
      }
    }
    if (best) used.set(best.id, (used.get(best.id) ?? 0) + 1)
    return best
  })
}

/** Spread narration words evenly over a voice clip (for captions). */
function voiceWords(text: string, durationUs: number): [string, number, number][] {
  const words = text.split(/\s+/).filter(Boolean)
  const lead = 150_000
  const per = Math.max(120_000, (durationUs - lead - 200_000) / Math.max(1, words.length))
  return words.map((w, i) => [w, Math.round(lead + i * per), Math.round(lead + (i + 0.85) * per)])
}

export function buildScriptDoc(
  title: string,
  scenes: StoryScene[],
  o: {
    aspect: AspectKey
    music?: Asset | null
    brand?: BrandApply | null
    brandAssets?: Asset[]
    /** Sounds that follow the picture (whooshes, pops, ticks), placed last over the finished layout. */
    soundDesign?: boolean
  },
): Project {
  return produce(emptyProject('draft', title.slice(0, 80) || 'Script draft', o.aspect), (d) => {
    const doc = d as Project
    const H = doc.canvas.height
    // Scenes without footage sit on a calm dark card instead of pure black.
    if (scenes.some((x) => !x.media)) doc.canvas.background = '#111827'
    let t = 0
    let prevMedia: string | null = null
    /** Motion graphics to fit once captions exist, and whether their scene has a title above. */
    const graphics: { id: string; title: boolean }[] = []
    /** Full-screen graphics (end cards): captions are hidden under them. */
    const fullRanges: [number, number][] = []
    /** The running moving background, extended across back-to-back scenes without footage. */
    let backdrop: string | null = null
    for (const s of scenes) {
      const voice = s.voice ?? null
      // A narrated scene lasts as long as its voice plus a short breath, so there is no dead air
      // (the model's seconds are an estimate). Without a voice, the planned length is used.
      const dur = Math.round(voice ? voice.duration + SCENE_BREATH : s.seconds * US)
      // Visual
      let clipId: string | null = null
      if (s.media) {
        if (!doc.assets[s.media.id]) {
          const { thumbnail: _t, ...a } = s.media
          addAsset(doc, a)
        }
        clipId = insertAsset(doc, s.media.id, { at: t, trackId: doc.tracks.find((x) => x.kind === 'video')!.id })
        const c = findClip(doc, clipId)!.clip
        if (c.type === 'media') {
          c.fill = true
          c.volume = 0.15
          if (s.media.kind === 'image') c.duration = dur
          else if (s.media.duration < dur) {
            // Slow the footage down (no lower than half speed) rather than leave a black gap.
            c.speed = Math.max(0.5, s.media.duration / dur)
            c.duration = Math.min(dur, Math.round(s.media.duration / c.speed))
          } else c.duration = dur
          if (s.media.kind === 'image') {
            // Ken Burns: a slow push in.
            setKeyframe(doc, clipId, 'scale', 0, 1)
            setKeyframe(doc, clipId, 'scale', c.duration, 1.12)
          }
          if (prevMedia && t > 0) setTransition(doc, clipId, { kind: 'dissolve', duration: 400_000 })
        }
        prevMedia = clipId
      } else prevMedia = null
      // No footage: a soft moving background in the brand colour instead of a flat empty one, one
      // continuous clip across consecutive scenes so its motion never restarts at a cut.
      if (!s.media) {
        const prev = backdrop ? findClip(doc, backdrop)?.clip : null
        if (prev && prev.start + prev.duration === t) prev.duration += dur
        else backdrop = addMotion(doc, 'backdrop', t, { duration: dur, background: true, fit: false })
      } else backdrop = null
      // Motion graphic for the whole scene (full-screen ones replace the title: they carry their own).
      const g = s.graphic && motionTemplate(s.graphic.template) ? s.graphic : null
      const full = !!g && isFullFrame(g)
      const titled = !!s.title.trim() && !full
      if (g) {
        // One heading per scene: a titled scene's graphic drops its own heading.
        const heading = motionTemplate(g.template)?.heading
        let params = titled && heading ? { ...g.params, [heading]: '' } : g.params
        // List items appear when the voice says them (the graphic and the voice both start at t).
        const said = voice ? (voice.words?.length ? voice.words : voiceWords(s.narration, voice.duration)) : null
        const cues = said ? narrationCues(g.template, params, said) : undefined
        if (cues) params = { ...params, cues }
        const id = addMotion(doc, g.template, t, { duration: dur, params, fit: false })
        if (id) graphics.push({ id, title: titled })
        if (full) fullRanges.push([t, t + dur])
      }
      // Scene title. With nothing else to look at (no footage, no graphic), the title is the visual:
      // centred, larger, on screen for the whole scene. Otherwise a short title at the top.
      if (titled) {
        const textOnly = !s.media && !g
        const id = addText(doc, {
          text: s.title,
          at: t,
          duration: textOnly ? dur : Math.min(dur, 3 * US),
          y: textOnly ? 0 : -Math.round(H * 0.3),
          style: { fontSize: Math.round(shortEdge(doc) * (textOnly ? 0.11 : 0.08)), fontWeight: 800 },
        })
        setAnimation(doc, id, {
          in: { kind: textOnly ? 'slide-up' : 'pop', duration: textOnly ? 500_000 : 400_000 },
          out: { kind: 'fade', duration: 300_000 },
        })
      }
      // Voice (captions come from it) or the narration as on-screen text.
      if (voice) {
        const { words: spoken, ...voiceAsset } = voice
        addAsset(doc, voiceAsset)
        const vid = insertAsset(doc, voice.id, { at: t })
        updateClip(doc, vid, { name: 'Voiceover' })
        doc.transcripts[voice.id] = {
          language: 'auto',
          engine: 'script',
          // The voice provider's own word timings when it gives them; otherwise spread evenly.
          words: spoken?.length ? spoken : voiceWords(s.narration, voice.duration),
        }
      } else if (s.narration.trim()) {
        const id = addText(doc, {
          text: s.narration,
          at: t,
          duration: dur,
          y: Math.round(H * 0.24),
          style: { fontSize: Math.round(shortEdge(doc) * 0.045), fontWeight: 600, background: '#0a0a0aCC' },
        })
        setAnimation(doc, id, { in: { kind: 'fade', duration: 300_000 } })
      }
      t += dur
    }
    if (scenes.some((s) => s.voice)) {
      doc.captionStyle = { ...doc.captionStyle, preset: 'bold-pop', position: 'bottom' }
      buildCaptions(doc)
      // A full-screen end card already shows its message; captions under it would repeat it.
      if (fullRanges.length)
        for (const track of doc.tracks)
          if (track.kind === 'caption')
            track.clips = track.clips.filter((c) => {
              const mid = c.start + c.duration / 2
              return !fullRanges.some(([a, b]) => mid >= a && mid < b)
            })
    }
    if (o.music) {
      addAsset(doc, o.music)
      const mid = insertAsset(doc, o.music.id, { at: 0 })
      const m = findClip(doc, mid)!.clip
      if (m.type === 'media') {
        m.duration = Math.min(m.duration, Math.max(1, t))
        m.volume = 0.5
        m.fadeOut = Math.min(1_500_000, m.duration)
      }
      const voice = doc.tracks
        .filter((x) => x.kind === 'audio')
        .flatMap((x) => x.clips)
        .filter((c) => c.name === 'Voiceover')
        .map((c) => ({ start: c.start, end: c.start + c.duration }))
      if (voice.length) duckMusic(doc, voice, 0.22)
    }
    for (const a of o.brandAssets ?? []) if (!doc.assets[a.id]) addAsset(doc, a)
    if (o.brand) applyBrand(doc, o.brand)
    // Keep titles inside the frame and off the captions; graphics go between the title and captions.
    fitAllOverlays(doc)
    for (const g of graphics) {
      const c = findClip(doc, g.id)?.clip
      if (c?.type !== 'motion') continue
      fitMotionInto(doc, c, contentArea(doc, { title: g.title }))
      // Then clear of any text shown with it (the narration, when there is no voiceover).
      fitOverlay(doc, c)
    }
    if (o.soundDesign) addSoundDesign(doc)
  })
}

export const scriptDuration = (doc: Project) => projectDuration(doc)
