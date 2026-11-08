import { renderFrame } from '@frameloom/engine'
import { decodeFrames, type FrameStore } from '@frameloom/engine/browser'
import type { Project } from '@frameloom/schema'
import { blobToDataUrl } from '@/features/media/uploader'
import { type CheckMoment, checkMoments, screenTexts } from './frame-moments'

export { type CheckMoment, checkMoments, MAX_CHECK_FRAMES, screenTexts } from './frame-moments'

/** Long edge of the frames we send: enough to read titles, small enough for a laptop model. */
const CHECK_EDGE = 512

export interface FrameCheckResult extends CheckMoment {
  problems: string[]
}

/**
 * "Check frames": render a few telling moments of the project and ask a vision model whether
 * anything is cut off, covers a face, or overlaps. Moments come from the timeline itself (when each
 * graphic or title is fully on screen, and the middle of each shot), so it works for any project.
 */

export async function renderCheckFrame(p: Project, t: number, frames: FrameStore): Promise<string> {
  const scale = CHECK_EDGE / Math.max(p.canvas.width, p.canvas.height)
  const w = Math.max(2, Math.round(p.canvas.width * scale))
  const h = Math.max(2, Math.round(p.canvas.height * scale))
  const canvas = new OffscreenCanvas(w, h)
  renderFrame(canvas.getContext('2d')!, p, t, await decodeFrames(p, t, frames), { width: w, height: h })
  const url = await blobToDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }))
  if (!url) throw new Error('Could not capture the frame')
  return url
}

export async function checkFrame(image: string, texts: string[], opts: { mock?: boolean; signal?: AbortSignal }) {
  const res = await fetch('/api/ai/frame-check', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image, texts, mock: opts.mock }),
    signal: opts.signal,
  })
  const body = (await res.json().catch(() => null)) as { problems?: string[]; error?: string } | null
  if (!res.ok) throw new Error(body?.error ?? `The frame check failed (${res.status})`)
  return body?.problems ?? []
}

/** Render and check each moment in turn (one at a time: a local model can only do one anyway). */
export async function runFrameCheck(
  p: Project,
  frames: FrameStore,
  opts: { mock?: boolean; signal?: AbortSignal; onProgress?: (done: number, total: number) => void },
): Promise<FrameCheckResult[]> {
  const moments = checkMoments(p)
  const out: FrameCheckResult[] = []
  opts.onProgress?.(0, moments.length)
  for (const m of moments) {
    opts.signal?.throwIfAborted()
    const image = await renderCheckFrame(p, m.t, frames)
    out.push({ ...m, problems: await checkFrame(image, screenTexts(p, m.t), opts) })
    opts.onProgress?.(out.length, moments.length)
  }
  return out
}
