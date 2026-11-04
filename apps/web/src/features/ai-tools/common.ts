import { projectDuration, renderFrame } from '@frameloom/engine'
import { decodeFrames, type FrameStore } from '@frameloom/engine/browser'
import type { Project, Transcript, TranscriptWord } from '@frameloom/schema'
import { get as idbGet, set as idbSet } from 'idb-keyval'
import { getTranscriber, type ModelKey } from '@/features/captions/transcriber'
import { blobToDataUrl } from '@/features/media/uploader'

/** Tests use the keyless model: localStorage 'frameloom:ai' = 'mock'. */
export const aiMock = () => {
  try {
    return localStorage.getItem('frameloom:ai') === 'mock'
  } catch {
    return false
  }
}

/** Transcribe a library asset on this device, caching the result per asset (re-runs are instant). */
export async function transcribeAsset(
  assetId: string,
  opts: { language?: string | null; model?: ModelKey; onProgress?: (p: number, stage: string) => void },
): Promise<Transcript> {
  const key = `frameloom:transcript:${assetId}:${opts.language ?? 'auto'}`
  const cached = await idbGet<Transcript>(key).catch(() => undefined)
  if (cached && (cached.engine !== 'mock') === !isMockTranscriber()) return cached
  const t = await getTranscriber().transcribe(`/api/media/${assetId}`, {
    language: opts.language ?? null,
    model: opts.model ?? 'base',
    onProgress: (p) =>
      opts.onProgress?.(
        p.stage === 'audio'
          ? p.progress * 0.15
          : p.stage === 'download'
            ? 0.15 + p.progress * 0.15
            : 0.3 + p.progress * 0.7,
        p.stage === 'audio'
          ? 'Reading audio…'
          : p.stage === 'download'
            ? 'Downloading speech model (first time only)…'
            : 'Transcribing on this device…',
      ),
  })
  void idbSet(key, t).catch(() => {})
  return t
}

const isMockTranscriber = () => {
  try {
    return localStorage.getItem('frameloom:transcriber') === 'mock'
  } catch {
    return false
  }
}

export interface Phrase {
  /** Seconds. */
  s: number
  e: number
  t: string
}

/** Group transcript words into readable phrases (sentence ends, long pauses or ~14 words). */
export function phrasesFromWords(words: TranscriptWord[], maxWords = 14, pauseUs = 600_000): Phrase[] {
  const out: Phrase[] = []
  let cur: TranscriptWord[] = []
  const flush = () => {
    if (!cur.length) return
    out.push({ s: cur[0]![1] / 1e6, e: cur.at(-1)![2] / 1e6, t: cur.map((w) => w[0]).join(' ') })
    cur = []
  }
  words.forEach((w, i) => {
    const prev = words[i - 1]
    if (prev && w[1] - prev[2] > pauseUs) flush()
    cur.push(w)
    if (/[.!?]$/.test(w[0]) || cur.length >= maxWords) flush()
  })
  flush()
  return out
}

/** Small JPEG of a document frame (for project cards). */
export async function docThumbnail(doc: Project, frames: FrameStore, atUs = 1_000_000) {
  try {
    const t = Math.min(atUs, Math.max(0, projectDuration(doc) / 2))
    const w = 240
    const h = Math.round((w * doc.canvas.height) / doc.canvas.width)
    const canvas = new OffscreenCanvas(w, h)
    renderFrame(canvas.getContext('2d')!, doc, t, await decodeFrames(doc, t, frames), { width: w, height: h })
    return await blobToDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 }))
  } catch {
    return null
  }
}

/** Resolver for FrameStore outside the editor: media comes from the server. */
export const remoteResolve = async (assetId: string) => `/api/media/${assetId}`
