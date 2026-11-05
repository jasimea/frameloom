import {
  addAsset,
  addText,
  applyBrand,
  applyReframe,
  type BrandApply,
  buildCaptions,
  type FocusSample,
  findClip,
  insertAsset,
  projectDuration,
  reframeKeyframes,
  setAnimation,
  shortEdge,
} from '@frameloom/engine'
import { FrameStore } from '@frameloom/engine/browser'
import {
  type AspectKey,
  type Asset,
  type CaptionPreset,
  emptyProject,
  type Project,
  type Transcript,
} from '@frameloom/schema'
import { produce } from 'immer'
import { focusPoint, visionProcessors } from '@/features/vision/vision'
import type { Highlight } from '@/server/ai-tools'
import { docThumbnail, remoteResolve } from './common'

export interface ShortOptions {
  aspect: AspectKey
  captionPreset: CaptionPreset
  reframe: boolean
  /** Optional brand kit to apply (assets must be included in `brandAssets`). */
  brand?: BrandApply | null
  brandAssets?: Asset[]
}

/** Snap a highlight to whole words so clips never start or end mid-word. */
export function snapToWords(t: Transcript, startSec: number, endSec: number) {
  const s = startSec * 1e6
  const e = endSec * 1e6
  const inside = t.words.filter((w) => w[1] >= s - 300_000 && w[2] <= e + 300_000)
  if (!inside.length) return { start: Math.round(s), end: Math.round(e) }
  return { start: Math.max(0, inside[0]![1] - 120_000), end: inside.at(-1)![2] + 250_000 }
}

/** Sample subject positions across a source range (on device) for smart reframe. */
async function focusSamples(asset: Asset, start: number, end: number, frames: FrameStore, signal?: AbortSignal) {
  const dur = end - start
  const n = Math.max(2, Math.min(40, Math.ceil(dur / 750_000)))
  const out: FocusSample[] = []
  let found = 0
  for (let i = 0; i < n; i++) {
    if (signal?.aborted) break
    const rel = Math.round((dur * i) / (n - 1))
    const f = await frames.get(asset, Math.min(start + rel, end - 1))
    if (!f) continue
    const p = await focusPoint(f.image, f.width, f.height, i / (n - 1))
    if (p) found++
    const prev = out.at(-1)
    out.push({ t: rel, ...(p ?? (prev ? { cx: prev.cx, cy: prev.cy } : { cx: 0.5, cy: 0.5 })) })
  }
  return { samples: out, found }
}

/** Build one short's project document from a highlight of a long video. */
export async function buildShortDoc(
  asset: Asset,
  transcript: Transcript,
  h: Highlight,
  o: ShortOptions,
  frames: FrameStore,
  signal?: AbortSignal,
): Promise<Project> {
  const { start, end } = snapToWords(transcript, h.start, h.end)
  const words = transcript.words.filter((w) => w[2] > start && w[1] < end)
  const samples = o.reframe && asset.kind === 'video' ? await focusSamples(asset, start, end, frames, signal) : null
  return produce(emptyProject('draft', h.title.slice(0, 80), o.aspect), (d) => {
    const doc = d as Project
    addAsset(doc, asset)
    for (const a of o.brandAssets ?? []) addAsset(doc, a)
    // Audio-only sources (podcasts) become "audiograms": the audio on a calm card with big captions.
    const audioOnly = asset.kind === 'audio'
    if (audioOnly) doc.canvas.background = '#111827'
    const id = insertAsset(doc, asset.id, audioOnly ? { at: 0 } : {})
    const clip = findClip(doc, id)!.clip
    if (clip.type === 'media') {
      clip.inPoint = start
      clip.duration = Math.max(500_000, end - start)
    }
    doc.transcripts[asset.id] = { ...transcript, words }
    doc.captionStyle = audioOnly
      ? { ...doc.captionStyle, preset: o.captionPreset, position: 'middle', size: 0.085 }
      : { ...doc.captionStyle, preset: o.captionPreset, position: 'bottom' }
    buildCaptions(doc)
    // Hook title for the first seconds.
    const title = addText(doc, {
      text: h.title,
      at: 0,
      duration: Math.min(3_000_000, clip.duration),
      y: -Math.round(doc.canvas.height * 0.3),
      style: {
        fontSize: Math.round(shortEdge(doc) * 0.075),
        fontWeight: 800,
        background: '#facc15',
        color: '#0a0a0a',
      },
    })
    setAnimation(doc, title, { in: { kind: 'pop', duration: 400_000 }, out: { kind: 'fade', duration: 300_000 } })
    if (samples) {
      const keys = reframeKeyframes(samples.samples, { width: asset.width, height: asset.height }, doc.canvas)
      applyReframe(doc, id, keys)
    }
    if (o.brand) applyBrand(doc, o.brand)
  })
}

export interface BuiltShort {
  doc: Project
  durationUs: number
  thumbnail: string | null
}

/** Build several shorts from one long video, reporting progress per short. */
export async function buildShorts(
  asset: Asset,
  transcript: Transcript,
  highlights: Highlight[],
  o: ShortOptions,
  progress: (p: number, stage: string) => void,
  signal?: AbortSignal,
): Promise<BuiltShort[]> {
  const frames = new FrameStore(remoteResolve, { maxSize: 640, processors: visionProcessors })
  try {
    const out: BuiltShort[] = []
    for (const [i, h] of highlights.entries()) {
      progress(i / highlights.length, `Building short ${i + 1} of ${highlights.length}: ${h.title}`)
      const doc = await buildShortDoc(asset, transcript, h, o, frames, signal)
      out.push({ doc, durationUs: projectDuration(doc), thumbnail: await docThumbnail(doc, frames) })
    }
    return out
  } finally {
    frames.dispose()
  }
}
