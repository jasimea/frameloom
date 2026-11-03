import type { Project } from '@frameloom/schema'
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  WebMOutputFormat,
} from 'mediabunny'
import { renderFrame } from '../render'
import { audibleClips, projectDuration, sourceTimeAt, visualClipsAt } from '../timeline'
import { FrameStore } from './frames'
import { openInput, type SourceResolver } from './media'
import { scheduleClipAudio } from './player'

export interface ExportOptions {
  /** Short-edge resolution, e.g. 720 or 1080. */
  height: number
  fps?: number
  format?: 'mp4' | 'webm'
  signal?: AbortSignal
  onProgress?: (p: { phase: 'audio' | 'video' | 'finalizing'; progress: number; etaSec: number | null }) => void
}

export interface ExportResult {
  blob: Blob
  mime: string
  width: number
  height: number
  durationSec: number
  videoCodec: string
  audioCodec: string | null
}

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled')
  }
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** `resolution` is the short edge (e.g. 1080 → 1080×1920 for a vertical project). */
export function exportSize(p: Project, resolution: number) {
  const k = resolution / Math.min(p.canvas.width, p.canvas.height)
  return { width: even(p.canvas.width * k), height: even(p.canvas.height * k) }
}

/** Mix every audible clip into one stereo buffer with an OfflineAudioContext. */
export async function mixAudio(p: Project, resolve: SourceResolver, durationSec: number, signal?: AbortSignal) {
  const clips = audibleClips(p)
  if (!clips.length || durationSec <= 0) return null
  const rate = 48_000
  const ctx = new OfflineAudioContext(2, Math.ceil(durationSec * rate), rate)
  for (const { clip } of clips) {
    if (signal?.aborted) throw new ExportCancelled()
    const input = openInput(await resolve(clip.assetId))
    const track = await input.getPrimaryAudioTrack()
    if (!track) continue
    await scheduleClipAudio({
      ctx,
      destination: ctx.destination,
      track,
      clip,
      fromUs: 0,
      ctxStart: 0,
      realtime: false,
      isCancelled: () => !!signal?.aborted,
    })
  }
  return ctx.startRendering()
}

export async function exportProject(p: Project, resolve: SourceResolver, o: ExportOptions): Promise<ExportResult> {
  const fps = o.fps ?? p.canvas.fps
  const { width, height } = exportSize(p, o.height)
  const durationUs = projectDuration(p)
  if (durationUs <= 0) throw new Error('Nothing to export: the timeline is empty.')
  const durationSec = durationUs / 1e6
  const totalFrames = Math.max(1, Math.round(durationSec * fps))
  const webm = o.format === 'webm'

  const videoCodec = await getFirstEncodableVideoCodec(webm ? ['vp9', 'vp8', 'av1'] : ['avc', 'vp9', 'av1'], {
    width,
    height,
  })
  if (!videoCodec) throw new Error('This browser cannot encode video. Use a recent Chrome, Edge, Safari or Firefox.')
  const hasAudio = audibleClips(p).length > 0
  const audioCodec = hasAudio ? await getFirstEncodableAudioCodec(webm ? ['opus'] : ['aac', 'opus']) : null

  const target = new BufferTarget()
  const output = new Output({
    format: webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  })
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { alpha: false })!
  const videoSource = new CanvasSource(canvas, { codec: videoCodec, bitrate: QUALITY_HIGH })
  output.addVideoTrack(videoSource, { frameRate: fps })
  let audioSource: AudioBufferSource | null = null
  if (audioCodec) {
    audioSource = new AudioBufferSource({ codec: audioCodec, bitrate: QUALITY_HIGH })
    output.addAudioTrack(audioSource)
  }

  const frames = new FrameStore(resolve, Math.max(width, height))
  const started = performance.now()
  const check = async () => {
    if (o.signal?.aborted) {
      await output.cancel().catch(() => {})
      frames.dispose()
      throw new ExportCancelled()
    }
  }

  try {
    await output.start()

    if (audioSource) {
      o.onProgress?.({ phase: 'audio', progress: 0, etaSec: null })
      const mixed = await mixAudio(p, resolve, durationSec, o.signal)
      await check()
      if (mixed) await audioSource.add(mixed)
      audioSource.close()
    }

    for (let i = 0; i < totalFrames; i++) {
      await check()
      const t = Math.round((i * 1e6) / fps)
      // Make sure every visible clip's exact frame is decoded first.
      const visible = visualClipsAt(p, t)
      const decoded = new Map<string, Awaited<ReturnType<FrameStore['get']>>>()
      for (const { clip } of visible) {
        if (clip.type === 'media') decoded.set(clip.id, await frames.get(p.assets[clip.assetId], sourceTimeAt(clip, t)))
      }
      renderFrame(ctx, p, t, (clip) => decoded.get(clip.id) ?? null, { width, height })
      await videoSource.add(i / fps, 1 / fps)
      if (i % 5 === 0 || i === totalFrames - 1) {
        const progress = (i + 1) / totalFrames
        const elapsed = (performance.now() - started) / 1000
        o.onProgress?.({
          phase: 'video',
          progress,
          etaSec: progress > 0.02 ? (elapsed / progress) * (1 - progress) : null,
        })
      }
    }
    videoSource.close()
    o.onProgress?.({ phase: 'finalizing', progress: 1, etaSec: 0 })
    await output.finalize()
  } finally {
    frames.dispose()
  }

  const mime = webm ? 'video/webm' : 'video/mp4'
  return {
    blob: new Blob([target.buffer!], { type: mime }),
    mime,
    width,
    height,
    durationSec,
    videoCodec,
    audioCodec,
  }
}
