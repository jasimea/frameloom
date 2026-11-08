import type { Asset, Background, MediaClip } from '@frameloom/schema'
import type { CanvasSink as CanvasSinkT, Input, InputVideoTrack, WrappedCanvas } from 'mediabunny'
import { CanvasSink } from 'mediabunny'
import { LruBudget } from '../lru'
import type { FrameImage } from '../render'
import { openInput, type SourceResolver } from './media'

const AHEAD = 3
const EPS = 1e-4
const STILL_CACHE = 24

/**
 * Per-frame pixel processing (background removal, chroma key). Draws `src` processed into
 * `target` (already sized w×h). May be async (e.g. a segmentation model).
 */
export type FrameProcessor = (
  src: CanvasImageSource,
  w: number,
  h: number,
  target: OffscreenCanvas,
  timestampMs: number,
) => Promise<void> | void

/** Factory for processors by clip background setting. Return null for "no processing". */
export type ProcessorFactory = (bg: Background) => FrameProcessor | null

export const backgroundKey = (bg: Background | null | undefined) =>
  !bg ? '' : bg.mode === 'chroma' ? `chroma:${bg.color}:${bg.similarity.toFixed(2)}` : 'remove'

/** Hex colour → [r, g, b]. */
function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Green/blue-screen keying in YCbCr space with a soft edge and simple spill suppression. */
export function chromaKeyProcessor(bg: Background): FrameProcessor {
  const [kr, kg, kb] = rgb(bg.color)
  const kcb = -0.168736 * kr - 0.331264 * kg + 0.5 * kb
  const kcr = 0.5 * kr - 0.418688 * kg - 0.081312 * kb
  const inner = 10 + bg.similarity * 110
  const outer = inner + 28
  const greenKey = kg >= kr && kg >= kb
  return (src, w, h, target) => {
    const c = target.getContext('2d', { willReadFrequently: true })!
    c.clearRect(0, 0, w, h)
    c.drawImage(src, 0, 0, w, h)
    const img = c.getImageData(0, 0, w, h)
    const d = img.data
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]!
      const g = d[i + 1]!
      const b = d[i + 2]!
      const cb = -0.168736 * r - 0.331264 * g + 0.5 * b
      const cr = 0.5 * r - 0.418688 * g - 0.081312 * b
      const dist = Math.hypot(cb - kcb, cr - kcr)
      if (dist < inner) d[i + 3] = 0
      else if (dist < outer) {
        d[i + 3] = Math.round((255 * (dist - inner)) / (outer - inner))
        // De-spill the fringe.
        if (greenKey && g > Math.max(r, b)) d[i + 1] = Math.max(r, b)
      }
    }
    c.putImageData(img, 0, 0)
  }
}

interface Entry {
  timestamp: number
  image: CanvasImageSource
}

/**
 * Sequential video frame reader for one asset (and one processing mode). Keeps a small queue of
 * upcoming frames so playback can read synchronously while decoding continues in the background.
 */
class VideoReader {
  private sink: CanvasSinkT | null = null
  private input: Input | null = null
  private ready: Promise<void>
  private iter: AsyncGenerator<WrappedCanvas, void, unknown> | null = null
  private queue: Entry[] = []
  private current: Entry | null = null
  private pumping = false
  private generation = 0
  private ended = false
  private ring: OffscreenCanvas[] = []
  private track: InputVideoTrack | null = null
  /** The (re)start in progress, and where the latest request wants to be. */
  private starting: Promise<void> | null = null
  private target = 0
  private failures = 0
  private failedAt = 0
  private ringAt = 0
  firstTimestamp = 0
  width = 0
  height = 0

  constructor(
    resolve: SourceResolver,
    readonly asset: Asset,
    private maxSize: number,
    private process: FrameProcessor | null,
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
    this.track = track
    this.sink = this.newSink()
  }

  private newSink() {
    return new CanvasSink(this.track!, { width: this.width, height: this.height, fit: 'fill', poolSize: AHEAD + 3 })
  }

  /** Wrap a decoded canvas, running the processor into our own ring of canvases when set. */
  private async entry(w: WrappedCanvas): Promise<Entry> {
    if (!this.process) return { timestamp: w.timestamp, image: w.canvas as CanvasImageSource }
    if (this.ring.length < AHEAD + 4) this.ring.push(new OffscreenCanvas(this.width, this.height))
    const target = this.ring[this.ringAt % this.ring.length]!
    this.ringAt++
    await this.process(w.canvas as CanvasImageSource, this.width, this.height, target, w.timestamp * 1000)
    return { timestamp: w.timestamp, image: target }
  }

  private frameOf(e: Entry): FrameImage {
    return { image: e.image, width: this.width, height: this.height }
  }

  /** Synchronous: best frame for `sec` that is already decoded. Starts background work as needed. */
  peek(sec: number): FrameImage | null {
    const t = sec + this.firstTimestamp
    if (this.sink && this.needsRestart(t)) void this.seekTo(t)
    while (this.queue.length && this.queue[0]!.timestamp <= t + EPS) this.current = this.queue.shift()!
    if (!this.pumping && !this.starting) void this.pump()
    return this.current ? this.frameOf(this.current) : null
  }

  /** Start decoding at `sec` ahead of time (before the clip shows), once. */
  warm(sec: number) {
    if (!this.sink) {
      void this.ready.then(() => this.warm(sec)).catch(() => {})
      return
    }
    if (!this.iter && !this.starting) void this.seekTo(sec + this.firstTimestamp).then(() => this.pump())
  }

  /** Async: exact frame for `sec` (used for seeking and export). */
  async get(sec: number): Promise<FrameImage | null> {
    await this.ready
    const t = sec + this.firstTimestamp
    if (this.starting) await this.starting
    if (this.needsRestart(t)) await this.seekTo(t, true)
    if (!this.iter) return this.current ? this.frameOf(this.current) : null
    // Advance until the next frame would be after t.
    for (;;) {
      while (this.queue.length && this.queue[0]!.timestamp <= t + EPS) this.current = this.queue.shift()!
      if (this.queue.length || this.ended) break
      const gen = this.generation
      let next: IteratorResult<WrappedCanvas, void>
      try {
        next = await this.iter!.next()
      } catch (e) {
        this.broke(e)
        break
      }
      if (gen !== this.generation) continue
      if (next.done) {
        this.ended = true
        break
      }
      const e = await this.entry(next.value)
      if (gen !== this.generation) continue
      this.queue.push(e)
    }
    return this.current ? this.frameOf(this.current) : null
  }

  private needsRestart(t: number) {
    if (this.starting) {
      // Already starting: only a big jump changes where it should go.
      if (Math.abs(t - this.target) > 1.0) this.target = t
      return false
    }
    // After a decoder error, wait a moment before trying again (and give up after a few tries).
    if (this.failures && (this.failures >= 4 || performance.now() - this.failedAt < 400)) return false
    if (!this.iter) return true
    if (this.current && t < this.current.timestamp - EPS) return true
    const last = this.queue.at(-1) ?? this.current
    if (last && t > last.timestamp + 1.0) return true
    return false
  }

  /**
   * Move the decoder to `t`. Only one start runs at a time; if requests moved on meanwhile, it
   * follows the latest one. `force` (exact seeks) always lands on `t`.
   */
  private seekTo(t: number, force = false): Promise<void> {
    this.target = t
    if (this.starting && !force) return this.starting
    const run = (async () => {
      if (this.starting) await this.starting.catch(() => {})
      let at: number
      do {
        at = force ? t : this.target
        await this.restart(at)
      } while (!force && Math.abs(this.target - at) > 1.0)
    })()
      .catch((e) => this.broke(e))
      .finally(() => {
        if (this.starting === run) this.starting = null
      })
    this.starting = run
    return run
  }

  /** A decoder error: drop this decoder and make a fresh one for the next attempt. */
  private broke(e: unknown) {
    this.failures++
    this.failedAt = performance.now()
    this.generation++
    void this.iter?.return?.()?.catch(() => {})
    this.iter = null
    this.queue = []
    if (this.track) this.sink = this.newSink()
    if (this.failures === 1) console.warn('Video decoder error; retrying with a new decoder.', e)
  }

  private async restart(t: number) {
    await this.ready
    this.generation++
    const gen = this.generation
    void this.iter?.return?.()?.catch(() => {})
    this.queue = []
    this.ended = false
    this.iter = this.sink!.canvases(t)
    const first = await this.iter.next()
    if (gen !== this.generation) return
    const w = first.done ? await this.sink!.getCanvas(t) : first.value
    if (first.done) this.ended = true
    const e = w ? await this.entry(w) : null
    if (gen !== this.generation) return
    this.current = e
    this.failures = 0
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
        const e = await this.entry(next.value)
        if (gen !== this.generation) continue
        this.queue.push(e)
      }
    } catch (e) {
      // Preview keeps showing the last good frame while a fresh decoder takes over.
      this.broke(e)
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

export interface FrameStoreOptions {
  /** Longest edge for decoded frames (lower = faster preview). */
  maxSize?: number
  /** Processors for `background: remove` (chroma key is built in). */
  processors?: ProcessorFactory
  /** Open video decoders kept at once (each holds a few decoded frames). Default 8. */
  maxReaders?: number
  /** Bytes of decoded still images kept. Default 256 MB. */
  maxImageBytes?: number
}

const MB = 1024 * 1024

/** Memory limits for the device: lower on phones and low-memory machines. */
export function memoryLimits(): Required<Pick<FrameStoreOptions, 'maxReaders' | 'maxImageBytes'>> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined
  const mem = nav?.deviceMemory ?? 8
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
  if (mem <= 2) return { maxReaders: 3, maxImageBytes: 64 * MB }
  if (mem <= 4 || coarse) return { maxReaders: 4, maxImageBytes: 128 * MB }
  return { maxReaders: 8, maxImageBytes: 256 * MB }
}

const imageBytes = (img: FrameImage) => img.width * img.height * 4

function release(v: FrameImage | Promise<FrameImage | null>) {
  if (v instanceof Promise) return
  const im = v.image as { close?: () => void }
  if (typeof ImageBitmap !== 'undefined' && v.image instanceof ImageBitmap) im.close?.()
}

/** Decoded frames for every asset in a project: video readers, held stills and cached images. */
export class FrameStore {
  private videos: LruBudget<string, VideoReader>
  private images: LruBudget<string, FrameImage | Promise<FrameImage | null>>
  private stills = new Map<string, FrameImage | Promise<FrameImage | null>>()
  private maxSize: number
  private processors?: ProcessorFactory
  /** Called when an async still/image becomes available (so preview can redraw). */
  onReady?: () => void

  constructor(
    private resolve: SourceResolver,
    opts: FrameStoreOptions | number = {},
  ) {
    const o = typeof opts === 'number' ? { maxSize: opts } : opts
    this.maxSize = o.maxSize ?? 1280
    this.processors = o.processors
    const limits = { ...memoryLimits(), ...o }
    this.videos = new LruBudget(limits.maxReaders, (r) => r.dispose())
    this.images = new LruBudget(limits.maxImageBytes, release)
  }

  /** What is held in memory right now (for diagnostics and tests). */
  stats() {
    return { readers: this.videos.size, imageBytes: this.images.cost, stills: this.stills.size }
  }

  private processor(bg: Background | null | undefined): FrameProcessor | null {
    if (!bg) return null
    if (bg.mode === 'chroma') return chromaKeyProcessor(bg)
    return this.processors?.(bg) ?? null
  }

  private key(asset: Asset, clip?: MediaClip | null) {
    const k = backgroundKey(clip?.background)
    return k ? `${asset.id}|${k}` : asset.id
  }

  /**
   * The decoder for a clip. Each clip gets its own, so two clips cut from one recording (or a
   * transition between them) never make one decoder jump back and forth.
   */
  private reader(asset: Asset, clip?: MediaClip | null, suffix = '') {
    const key = this.key(asset, clip) + (clip && !suffix ? `#${clip.id}` : suffix)
    let r = this.videos.get(key)
    if (!r) {
      r = new VideoReader(this.resolve, asset, this.maxSize, this.processor(clip?.background))
      this.videos.set(key, r)
    }
    return r
  }

  private image(asset: Asset, clip?: MediaClip | null): FrameImage | Promise<FrameImage | null> | undefined {
    const key = this.key(asset, clip)
    const hit = this.images.get(key)
    if (hit) return hit
    const process = this.processor(clip?.background)
    const p = (async () => {
      try {
        const src = await this.resolve(asset.id)
        const blob =
          src instanceof Blob
            ? src
            : typeof src === 'string'
              ? await (await fetch(src)).blob()
              : await (await fetch(src.url, { headers: src.headers })).blob()
        const bmp = await createImageBitmap(blob)
        let img: FrameImage = { image: bmp, width: bmp.width, height: bmp.height }
        if (process) {
          const target = new OffscreenCanvas(bmp.width, bmp.height)
          await process(bmp, bmp.width, bmp.height, target, 0)
          img = { image: target, width: bmp.width, height: bmp.height }
        }
        this.images.set(key, img, imageBytes(img))
        this.onReady?.()
        return img
      } catch {
        this.images.delete(key)
        return null
      }
    })()
    this.images.set(key, p)
    return p
  }

  /** A still frame copied out of the decoder (so it survives the reader moving on). */
  private still(asset: Asset, clip: MediaClip | null | undefined, sourceUs: number) {
    const key = `${this.key(asset, clip)}@${Math.round(sourceUs / 1000)}`
    const hit = this.stills.get(key)
    if (hit) return hit
    const p = (async () => {
      try {
        const f = await this.reader(asset, clip, '#still').get(sourceUs / 1e6)
        if (!f) throw new Error('no frame')
        const copy = new OffscreenCanvas(f.width, f.height)
        copy.getContext('2d')!.drawImage(f.image, 0, 0)
        const img: FrameImage = { image: copy, width: f.width, height: f.height }
        this.stills.set(key, img)
        if (this.stills.size > STILL_CACHE) this.stills.delete(this.stills.keys().next().value!)
        this.onReady?.()
        return img
      } catch {
        this.stills.delete(key)
        return null
      }
    })()
    this.stills.set(key, p)
    return p
  }

  /** Synchronous lookup for live preview. */
  peek = (asset: Asset | undefined, clip: MediaClip, sourceUs: number, hold = false): FrameImage | null => {
    if (!asset) return null
    if (asset.kind === 'image') {
      const v = this.image(asset, clip)
      return v && !(v instanceof Promise) ? v : null
    }
    if (!asset.hasVideo) return null
    if (hold) {
      const v = this.still(asset, clip, sourceUs)
      return v instanceof Promise ? null : v
    }
    return this.reader(asset, clip).peek(sourceUs / 1e6)
  }

  /** Begin decoding a frame that will be needed soon (playback calls this ahead of cuts). */
  warm = (asset: Asset | undefined, clip: MediaClip, sourceUs: number, hold = false) => {
    if (!asset) return
    if (asset.kind === 'image') return void this.image(asset, clip)
    if (!asset.hasVideo) return
    if (hold) return void this.still(asset, clip, sourceUs)
    this.reader(asset, clip).warm(sourceUs / 1e6)
  }

  /**
   * Frames for analysis (face detection and the like) on a decoder of their own, so a scan never
   * moves the one playback is reading from. Call `endSampling` when done.
   */
  async sample(asset: Asset, sourceUs: number): Promise<FrameImage | null> {
    if (asset.kind === 'image') return (await this.image(asset)) ?? null
    if (!asset.hasVideo) return null
    return this.reader(asset, null, '#sample').get(sourceUs / 1e6)
  }

  endSampling(assetId: string) {
    const k = `${assetId}#sample`
    this.videos.get(k)?.dispose()
    this.videos.delete(k)
  }

  /** Exact frame (awaits decoding). */
  async get(
    asset: Asset | undefined,
    sourceUs: number,
    clip?: MediaClip | null,
    hold = false,
  ): Promise<FrameImage | null> {
    if (!asset) return null
    if (asset.kind === 'image') return (await this.image(asset, clip)) ?? null
    if (!asset.hasVideo) return null
    if (hold) return (await this.still(asset, clip, sourceUs)) ?? null
    return this.reader(asset, clip).get(sourceUs / 1e6)
  }

  forget(assetId: string) {
    const mine = (k: string) => k === assetId || k.startsWith(`${assetId}|`) || k.startsWith(`${assetId}#`)
    for (const k of [...this.videos.keys()]) {
      if (!mine(k)) continue
      this.videos.get(k)?.dispose()
      this.videos.delete(k)
    }
    for (const k of [...this.images.keys()]) {
      if (!mine(k)) continue
      const v = this.images.get(k)
      if (v) release(v)
      this.images.delete(k)
    }
    for (const k of [...this.stills.keys()]) if (k.startsWith(assetId)) this.stills.delete(k)
  }

  dispose() {
    for (const r of this.videos.values()) r.dispose()
    for (const v of this.images.values()) release(v)
    this.videos.clear()
    this.images.clear()
    this.stills.clear()
  }
}
