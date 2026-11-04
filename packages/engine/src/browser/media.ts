import type { Asset, AssetKind } from '@frameloom/schema'
import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input, UrlSource } from 'mediabunny'

/**
 * Where an asset's bytes come from: a local Blob (fast) or a URL (streamed with range requests),
 * optionally with request headers (the cloud render machine authenticates with one).
 */
export type SourceRef = Blob | string | { url: string; headers: Record<string, string> }
export type SourceResolver = (assetId: string) => Promise<SourceRef>

export function openInput(src: SourceRef) {
  return new Input({
    formats: ALL_FORMATS,
    source:
      typeof src === 'string'
        ? new UrlSource(src)
        : src instanceof Blob
          ? new BlobSource(src)
          : new UrlSource(src.url, { requestInit: { headers: src.headers } }),
  })
}

export class UnsupportedMediaError extends Error {}

export interface ProbeResult {
  kind: AssetKind
  mime: string
  size: number
  duration: number
  width: number
  height: number
  hasAudio: boolean
  hasVideo: boolean
  thumbnail: Blob | null
}

const THUMB = 320

async function canvasToBlob(c: HTMLCanvasElement | OffscreenCanvas): Promise<Blob | null> {
  if ('convertToBlob' in c) return c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
  return new Promise((r) => (c as HTMLCanvasElement).toBlob(r, 'image/jpeg', 0.8))
}

function scaledCanvas(w: number, h: number, max: number) {
  const s = Math.min(1, max / Math.max(w, h))
  return new OffscreenCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)))
}

/** Read metadata and a poster thumbnail from a local file. */
export async function probeFile(file: File): Promise<ProbeResult> {
  const mime = file.type || 'application/octet-stream'
  if (mime.startsWith('image/')) {
    const bmp = await createImageBitmap(file)
    const c = scaledCanvas(bmp.width, bmp.height, THUMB)
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
    const res: ProbeResult = {
      kind: 'image',
      mime,
      size: file.size,
      duration: 0,
      width: bmp.width,
      height: bmp.height,
      hasAudio: false,
      hasVideo: true,
      thumbnail: await canvasToBlob(c),
    }
    bmp.close()
    return res
  }

  const input = openInput(file)
  try {
    if (!(await input.canRead())) throw new UnsupportedMediaError(`${file.name} is not a supported media file`)
    const video = await input.getPrimaryVideoTrack()
    const audio = await input.getPrimaryAudioTrack()
    const videoOk = video ? await video.canDecode() : false
    const audioOk = audio ? await audio.canDecode() : false
    if (!videoOk && !audioOk) {
      throw new UnsupportedMediaError(`This browser can't decode ${file.name}. Try MP4 (H.264) or WebM.`)
    }
    const durationSec = await input.computeDuration()
    let width = 0
    let height = 0
    let thumbnail: Blob | null = null
    if (video && videoOk) {
      width = video.displayWidth
      height = video.displayHeight
      try {
        const sink = new CanvasSink(video, { width: Math.min(THUMB, width), fit: 'contain', poolSize: 1 })
        const first = await input.getFirstTimestamp([video])
        const frame = await sink.getCanvas(first + Math.min(1, durationSec * 0.1))
        if (frame) thumbnail = await canvasToBlob(frame.canvas)
      } catch {
        thumbnail = null
      }
    }
    return {
      kind: video && videoOk ? 'video' : 'audio',
      mime,
      size: file.size,
      duration: Math.round(durationSec * 1_000_000),
      width,
      height,
      hasAudio: !!audio && audioOk,
      hasVideo: !!video && videoOk,
      thumbnail,
    }
  } finally {
    input.dispose()
  }
}

export function assetFromProbe(id: string, name: string, p: ProbeResult): Asset {
  return {
    id,
    kind: p.kind,
    name,
    mime: p.mime,
    size: p.size,
    duration: p.duration,
    width: p.width,
    height: p.height,
    hasAudio: p.hasAudio,
    hasVideo: p.hasVideo,
  }
}

/** Peak envelope for waveform drawing: values 0..255, `perSecond` buckets per second. */
export async function computePeaks(src: SourceRef, perSecond = 50): Promise<Uint8Array | null> {
  const input = openInput(src)
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) return null
    const dur = await input.computeDuration([track])
    const n = Math.max(1, Math.ceil(dur * perSecond))
    const peaks = new Float32Array(n)
    const sink = new AudioBufferSink(track)
    for await (const { buffer, timestamp } of sink.buffers()) {
      const data = buffer.getChannelData(0)
      const rate = buffer.sampleRate
      const step = Math.max(1, Math.floor(rate / perSecond / 8))
      for (let i = 0; i < data.length; i += step) {
        const b = Math.floor((timestamp + i / rate) * perSecond)
        if (b < 0 || b >= n) continue
        const v = Math.abs(data[i]!)
        if (v > peaks[b]!) peaks[b] = v
      }
    }
    let max = 0
    for (const v of peaks) max = Math.max(max, v)
    const out = new Uint8Array(n)
    if (max > 0) for (let i = 0; i < n; i++) out[i] = Math.round((peaks[i]! / max) * 255)
    return out
  } finally {
    input.dispose()
  }
}

/** A horizontal strip of evenly spaced thumbnails, for timeline clips. */
export async function filmstrip(src: SourceRef, count: number, height = 56): Promise<Blob | null> {
  const input = openInput(src)
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) return null
    const dur = await input.computeDuration([track])
    const first = await input.getFirstTimestamp([track])
    const w = Math.max(1, Math.round((track.displayWidth / track.displayHeight) * height))
    const sink = new CanvasSink(track, { width: w, height, fit: 'cover' })
    const strip = new OffscreenCanvas(w * count, height)
    const ctx = strip.getContext('2d')!
    const times = Array.from({ length: count }, (_, i) => first + (dur * (i + 0.5)) / count)
    let i = 0
    for await (const f of sink.canvasesAtTimestamps(times)) {
      if (f) ctx.drawImage(f.canvas, i * w, 0, w, height)
      i++
    }
    return strip.convertToBlob({ type: 'image/jpeg', quality: 0.7 })
  } finally {
    input.dispose()
  }
}

/** Decode an asset's audio to mono Float32 at `rate` Hz (Whisper wants 16 kHz). Resamples in 30 s chunks. */
export async function extractMono(
  src: SourceRef,
  rate = 16_000,
  onProgress?: (p: number) => void,
): Promise<Float32Array | null> {
  const input = openInput(src)
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) return null
    const dur = await input.computeDuration([track])
    const out = new Float32Array(Math.ceil(dur * rate))
    const sink = new AudioBufferSink(track)
    const CHUNK = 30
    let srcRate = 0
    let chunk: Float32Array<ArrayBuffer> | null = null
    let chunkStart = 0
    let filled = 0

    const flush = async () => {
      if (!chunk || filled === 0) return
      const len = Math.ceil((filled / srcRate) * rate)
      const ctx = new OfflineAudioContext(1, len, rate)
      const buf = ctx.createBuffer(1, filled, srcRate)
      buf.copyToChannel(chunk.slice(0, filled) as Float32Array<ArrayBuffer>, 0)
      const node = ctx.createBufferSource()
      node.buffer = buf
      node.connect(ctx.destination)
      node.start()
      const data = (await ctx.startRendering()).getChannelData(0)
      const at = Math.round(chunkStart * rate)
      if (at < out.length) out.set(data.subarray(0, Math.min(data.length, out.length - at)), at)
      onProgress?.(Math.min(1, (chunkStart + filled / srcRate) / dur))
    }

    for await (const { buffer, timestamp } of sink.buffers()) {
      if (!chunk) {
        srcRate = buffer.sampleRate
        chunk = new Float32Array(Math.ceil(CHUNK * srcRate) + buffer.length)
        chunkStart = Math.max(0, timestamp)
      }
      const offset = Math.round((timestamp - chunkStart) * srcRate)
      if (offset + buffer.length > chunk.length) {
        await flush()
        chunkStart = Math.max(0, timestamp)
        filled = 0
        chunk.fill(0)
      }
      const o = Math.max(0, Math.round((timestamp - chunkStart) * srcRate))
      const ch = buffer.numberOfChannels
      for (let c = 0; c < ch; c++) {
        const d = buffer.getChannelData(c)
        for (let i = 0; i < d.length && o + i < chunk.length; i++) chunk[o + i]! += d[i]! / ch
      }
      filled = Math.max(filled, o + buffer.length)
    }
    await flush()
    return out
  } finally {
    input.dispose()
  }
}
