/// <reference path="./gifenc.d.ts" />
import type { Project } from '@frameloom/schema'
import { applyPalette, GIFEncoder, quantize } from 'gifenc'
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  canEncodeAudio,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  StreamTarget,
  type StreamTargetChunk,
  WavOutputFormat,
  WebMOutputFormat,
} from 'mediabunny'
import { type FrameLookup, renderFrame } from '../render'
import { audibleClips, projectDuration } from '../timeline'
import { decodeFrames } from './exact'
import { FrameStore, type ProcessorFactory } from './frames'
import { openInput, type SourceResolver } from './media'
import { scheduleClipAudio } from './player'

export type ExportFormat = 'mp4' | 'webm' | 'gif' | 'audio'

export interface ExportOptions {
  /** Short-edge resolution, e.g. 720 or 1080. */
  height: number
  fps?: number
  format?: ExportFormat
  /** Draw captions into the picture (default true). */
  burnCaptions?: boolean
  /** Processors for AI background removal (chroma key is built in). */
  processors?: ProcessorFactory
  /** Small text mark in the corner (e.g. on free plans). */
  watermark?: string
  signal?: AbortSignal
  /**
   * Write MP4/WebM output here instead of memory (e.g. an OPFS file), so hour-long renders don't need
   * the whole file in RAM. The result's `blob` is then null.
   */
  writable?: WritableStream<StreamTargetChunk>
  onProgress?: (p: { phase: 'audio' | 'video' | 'finalizing'; progress: number; etaSec: number | null }) => void
}

export interface ExportResult {
  /** Null when the output went to `writable`. */
  blob: Blob | null
  mime: string
  extension: string
  width: number
  height: number
  durationSec: number
  videoCodec: string | null
  audioCodec: string | null
}

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled')
  }
}

/**
 * MP4s need AAC audio to play everywhere (iPhones, QuickTime, social uploads). Some browsers can't encode
 * AAC with WebCodecs (Chrome on Linux, which the cloud render machines run, and Firefox), so load a
 * WASM AAC encoder there, once, on first use.
 */
let aacReady: Promise<void> | null = null
export function ensureAacEncoder() {
  aacReady ??= (async () => {
    if (await canEncodeAudio('aac')) return
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
    registerAacEncoder()
  })().catch((e) => {
    aacReady = null
    throw e
  })
  return aacReady
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** Draw a small, semi-transparent text mark in the bottom-right corner. */
export function drawWatermark(ctx: OffscreenCanvasRenderingContext2D, width: number, height: number, text: string) {
  const size = Math.max(10, Math.round(Math.min(width, height) * 0.03))
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.font = `600 ${size}px "Geist Variable", system-ui, sans-serif`
  ctx.textAlign = 'right'
  ctx.textBaseline = 'bottom'
  ctx.globalAlpha = 0.75
  ctx.shadowColor = 'rgba(0,0,0,0.6)'
  ctx.shadowBlur = size * 0.3
  ctx.fillStyle = '#ffffff'
  ctx.fillText(text, width - size * 0.8, height - size * 0.7)
  ctx.restore()
}

/** `resolution` is the short edge (e.g. 1080 → 1080×1920 for a vertical project). */
export function exportSize(p: Project, resolution: number) {
  const k = resolution / Math.min(p.canvas.width, p.canvas.height)
  return { width: even(p.canvas.width * k), height: even(p.canvas.height * k) }
}

/** Limits per format: GIFs stay small, 4K only where the encoder allows it. */
export const GIF_MAX_SHORT_EDGE = 480
export const GIF_MAX_FPS = 15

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
  const format = o.format ?? 'mp4'
  const durationUs = projectDuration(p)
  if (durationUs <= 0) throw new Error('Nothing to export: the timeline is empty.')
  const durationSec = durationUs / 1e6
  if (format === 'audio') return exportAudio(p, resolve, o, durationSec)
  if (format === 'gif') return exportGif(p, resolve, o, durationUs)

  const fps = o.fps ?? p.canvas.fps
  const { width, height } = exportSize(p, o.height)
  const totalFrames = Math.max(1, Math.round(durationSec * fps))
  const webm = format === 'webm'

  const videoCodec = await getFirstEncodableVideoCodec(webm ? ['vp9', 'vp8', 'av1'] : ['avc', 'hevc', 'vp9', 'av1'], {
    width,
    height,
  })
  if (!videoCodec)
    throw new Error(
      `This browser cannot encode ${width}×${height} video. Try a lower resolution or a recent Chrome, Edge or Safari.`,
    )
  const hasAudio = audibleClips(p).length > 0
  if (hasAudio && !webm) await ensureAacEncoder()
  const audioCodec = hasAudio ? await getFirstEncodableAudioCodec(webm ? ['opus'] : ['aac', 'opus']) : null

  const target = o.writable ? new StreamTarget(o.writable, { chunked: true }) : new BufferTarget()
  const output = new Output({
    // Streaming to disk: moov goes at the end (no in-memory fast start), which every player handles.
    format: webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: o.writable ? false : 'in-memory' }),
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

  const frames = new FrameStore(resolve, { maxSize: Math.max(width, height), processors: o.processors })
  const started = performance.now()
  const check = async () => {
    if (o.signal?.aborted) {
      await output.cancel().catch(() => {})
      frames.dispose()
      throw new ExportCancelled()
    }
  }
  const skipCaptions = o.burnCaptions === false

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
      const lookup = await decodeFrames(p, t, frames, { skipCaptions })
      renderFrame(ctx, p, t, lookup, { width, height, skipCaptions })
      if (o.watermark) drawWatermark(ctx, width, height, o.watermark)
      await videoSource.add(i / fps, 1 / fps)
      if (i % 5 === 0 || i === totalFrames - 1) progress(o, started, (i + 1) / totalFrames)
    }
    videoSource.close()
    o.onProgress?.({ phase: 'finalizing', progress: 1, etaSec: 0 })
    await output.finalize()
  } finally {
    frames.dispose()
  }

  const mime = webm ? 'video/webm' : 'video/mp4'
  return {
    blob: target instanceof BufferTarget ? new Blob([target.buffer!], { type: mime }) : null,
    mime,
    extension: webm ? 'webm' : 'mp4',
    width,
    height,
    durationSec,
    videoCodec,
    audioCodec,
  }
}

function progress(o: ExportOptions, started: number, value: number) {
  const elapsed = (performance.now() - started) / 1000
  o.onProgress?.({ phase: 'video', progress: value, etaSec: value > 0.02 ? (elapsed / value) * (1 - value) : null })
}

/** Animated GIF (no audio), capped to 480p and 15 fps to keep files shareable. */
async function exportGif(
  p: Project,
  resolve: SourceResolver,
  o: ExportOptions,
  durationUs: number,
): Promise<ExportResult> {
  const fps = Math.min(GIF_MAX_FPS, o.fps ?? GIF_MAX_FPS)
  const { width, height } = exportSize(p, Math.min(o.height, GIF_MAX_SHORT_EDGE))
  const total = Math.max(1, Math.round((durationUs / 1e6) * fps))
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!
  const frames = new FrameStore(resolve, { maxSize: Math.max(width, height), processors: o.processors })
  const gif = GIFEncoder()
  const started = performance.now()
  const skipCaptions = o.burnCaptions === false
  const delay = Math.round(1000 / fps)
  try {
    for (let i = 0; i < total; i++) {
      if (o.signal?.aborted) throw new ExportCancelled()
      const t = Math.round((i * 1e6) / fps)
      const lookup: FrameLookup = await decodeFrames(p, t, frames, { skipCaptions })
      renderFrame(ctx, p, t, lookup, { width, height, skipCaptions })
      if (o.watermark) drawWatermark(ctx, width, height, o.watermark)
      const { data } = ctx.getImageData(0, 0, width, height)
      const palette = quantize(data, 256)
      gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay })
      if (i % 3 === 0 || i === total - 1) progress(o, started, (i + 1) / total)
      // Yield so the UI stays responsive while quantizing.
      if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0))
    }
  } finally {
    frames.dispose()
  }
  o.onProgress?.({ phase: 'finalizing', progress: 1, etaSec: 0 })
  gif.finish()
  const bytes = gif.bytes()
  return {
    blob: new Blob([bytes.slice().buffer], { type: 'image/gif' }),
    mime: 'image/gif',
    extension: 'gif',
    width,
    height,
    durationSec: durationUs / 1e6,
    videoCodec: 'gif',
    audioCodec: null,
  }
}

/** Audio only: AAC in .m4a where the browser can encode it, otherwise WAV. */
async function exportAudio(
  p: Project,
  resolve: SourceResolver,
  o: ExportOptions,
  durationSec: number,
): Promise<ExportResult> {
  if (!audibleClips(p).length) throw new Error('There is no audio on the timeline to export.')
  o.onProgress?.({ phase: 'audio', progress: 0, etaSec: null })
  const mixed = await mixAudio(p, resolve, durationSec, o.signal)
  if (!mixed) throw new Error('There is no audio on the timeline to export.')
  await ensureAacEncoder()
  const aac = await getFirstEncodableAudioCodec(['aac'])
  const target = new BufferTarget()
  const output = new Output({
    format: aac ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WavOutputFormat(),
    target,
  })
  const source = new AudioBufferSource(aac ? { codec: 'aac', bitrate: QUALITY_HIGH } : { codec: 'pcm-s16' })
  output.addAudioTrack(source)
  await output.start()
  await source.add(mixed)
  source.close()
  o.onProgress?.({ phase: 'finalizing', progress: 1, etaSec: 0 })
  await output.finalize()
  const mime = aac ? 'audio/mp4' : 'audio/wav'
  return {
    blob: new Blob([target.buffer!], { type: mime }),
    mime,
    extension: aac ? 'm4a' : 'wav',
    width: 0,
    height: 0,
    durationSec,
    videoCodec: null,
    audioCodec: aac ? 'aac' : 'pcm-s16',
  }
}
