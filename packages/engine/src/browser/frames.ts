import type { Asset, MediaClip } from '@frameloom/schema'
import type { CanvasSink as CanvasSinkT, Input, WrappedCanvas } from 'mediabunny'
import { CanvasSink } from 'mediabunny'
import type { FrameImage } from '../render'
import { openInput, type SourceResolver } from './media'

const AHEAD = 3
const EPS = 1e-4

/**
 * Sequential video frame reader for one asset. Keeps a small queue of upcoming frames
 * so playback can read synchronously while decoding continues in the background.
 */
class VideoReader {
  private sink: CanvasSinkT | null = null
  private input: Input | null = null
  private ready: Promise<void>
  private iter: AsyncGenerator<WrappedCanvas, void, unknown> | null = null
  private queue: WrappedCanvas[] = []
  private current: WrappedCanvas | null = null
  private pumping = false
  private generation = 0
  private ended = false
  firstTimestamp = 0
  width = 0
  height = 0

  constructor(
    resolve: SourceResolver,
    readonly asset: Asset,
    private maxSize: number,
  ) {
    this.ready = this.init(resolve)
  }

  private async init(resolve: SourceResolver) {
    const src = await resolve(this.asset.id)
    this.input = openInput(src)
    const track = await this.input.getPrimaryVideoTrack()
    if (!track) throw new Error('No video track')
    const scale = Math.min(1, this.maxSize / Math.max(track.displayWidth, track.displayHeight))
    this.width = Math.round(track.displayWidth * scale)
    this.height = Math.round(track.displayHeight * scale)
    this.firstTimestamp = await this.input.getFirstTimestamp([track])
    this.sink = new CanvasSink(track, { width: this.width, height: this.height, fit: 'fill', poolSize: AHEAD + 3 })
  }

  private frameOf(w: WrappedCanvas): FrameImage {
    return { image: w.canvas as CanvasImageSource, width: this.width, height: this.height }
  }

  /** Synchronous: best frame for `sec` that is already decoded. Starts background work as needed. */
  peek(sec: number): FrameImage | null {
    const t = sec + this.firstTimestamp
    if (this.sink && this.needsRestart(t)) void this.restart(t)
    while (this.queue.length && this.queue[0]!.timestamp <= t + EPS) this.current = this.queue.shift()!
    if (!this.pumping) void this.pump()
    return this.current ? this.frameOf(this.current) : null
  }

  /** Async: exact frame for `sec` (used for seeking and export). */
  async get(sec: number): Promise<FrameImage | null> {
    await this.ready
    const t = sec + this.firstTimestamp
    if (this.needsRestart(t)) await this.restart(t)
    // Advance until the next frame would be after t.
    for (;;) {
      while (this.queue.length && this.queue[0]!.timestamp <= t + EPS) this.current = this.queue.shift()!
      if (this.queue.length || this.ended) break
      const gen = this.generation
      const next = await this.iter!.next()
      if (gen !== this.generation) continue
      if (next.done) {
        this.ended = true
        break
      }
      this.queue.push(next.value)
    }
    return this.current ? this.frameOf(this.current) : null
  }

  private needsRestart(t: number) {
    if (!this.iter) return true
    if (this.current && t < this.current.timestamp - EPS) return true
    const last = this.queue.at(-1) ?? this.current
    if (last && t > last.timestamp + 1.0) return true
    return false
  }

  private async restart(t: number) {
    await this.ready
    this.generation++
    const gen = this.generation
    void this.iter?.return?.()
    this.queue = []
    this.ended = false
    this.iter = this.sink!.canvases(t)
    const first = await this.iter.next()
    if (gen !== this.generation) return
    this.current = first.done ? await this.sink!.getCanvas(t) : first.value
    if (first.done) this.ended = true
  }

  private async pump() {
    if (this.pumping || !this.iter) return
    this.pumping = true
    try {
      while (this.iter && !this.ended && this.queue.length < AHEAD) {
        const gen = this.generation
        const next = await this.iter.next()
        if (gen !== this.generation) continue
        if (next.done) {
          this.ended = true
          break
        }
        this.queue.push(next.value)
      }
    } catch {
      // Decoder errors surface as missing frames; preview keeps the last good one.
    } finally {
      this.pumping = false
    }
  }

  dispose() {
    this.generation++
    void this.iter?.return?.()
    this.input?.dispose()
  }
}

/** Decoded frames for every asset in a project: video readers plus cached images. */
export class FrameStore {
  private videos = new Map<string, VideoReader>()
  private images = new Map<string, FrameImage | Promise<FrameImage | null>>()

  constructor(
    private resolve: SourceResolver,
    /** Longest edge for decoded frames (lower = faster preview). */
    private maxSize = 1280,
  ) {}

  private reader(asset: Asset) {
    let r = this.videos.get(asset.id)
    if (!r) {
      r = new VideoReader(this.resolve, asset, this.maxSize)
      this.videos.set(asset.id, r)
    }
    return r
  }

  private image(asset: Asset): FrameImage | Promise<FrameImage | null> | undefined {
    const hit = this.images.get(asset.id)
    if (hit) return hit
    const p = (async () => {
      try {
        const src = await this.resolve(asset.id)
        const blob = typeof src === 'string' ? await (await fetch(src)).blob() : src
        const bmp = await createImageBitmap(blob)
        const img: FrameImage = { image: bmp, width: bmp.width, height: bmp.height }
        this.images.set(asset.id, img)
        return img
      } catch {
        this.images.delete(asset.id)
        return null
      }
    })()
    this.images.set(asset.id, p)
    return p
  }

  /** Synchronous lookup for live preview. */
  peek = (asset: Asset | undefined, clip: MediaClip, sourceUs: number): FrameImage | null => {
    if (!asset) return null
    if (asset.kind === 'image') {
      const v = this.image(asset)
      return v && !(v instanceof Promise) ? v : null
    }
    if (!asset.hasVideo) return null
    void clip
    return this.reader(asset).peek(sourceUs / 1e6)
  }

  /** Exact frame (awaits decoding). */
  async get(asset: Asset | undefined, sourceUs: number): Promise<FrameImage | null> {
    if (!asset) return null
    if (asset.kind === 'image') return (await this.image(asset)) ?? null
    if (!asset.hasVideo) return null
    return this.reader(asset).get(sourceUs / 1e6)
  }

  forget(assetId: string) {
    this.videos.get(assetId)?.dispose()
    this.videos.delete(assetId)
    this.images.delete(assetId)
  }

  dispose() {
    for (const r of this.videos.values()) r.dispose()
    this.videos.clear()
    this.images.clear()
  }
}
