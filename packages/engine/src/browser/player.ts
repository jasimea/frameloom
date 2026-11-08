import type { MediaClip, Project } from '@frameloom/schema'
import type { InputAudioTrack } from 'mediabunny'
import { AudioBufferSink } from 'mediabunny'
import { envelopeAt } from '../audio-analysis'
import { LruBudget } from '../lru'
import { renderFrame, upcomingRequests } from '../render'
import { audibleClips, clipEnd, projectDuration, sourceTimeAt } from '../timeline'
import { decodeFrames } from './exact'
import { type FrameStore, memoryLimits } from './frames'
import { openInput, type SourceRef, type SourceResolver } from './media'

const LOOKAHEAD = 1.2 // seconds of audio scheduled ahead
const START_AHEAD = 2_000_000 // µs before a clip starts that its audio begins decoding
const VIDEO_AHEAD = 1_000_000 // µs before a clip (or transition) shows that its video begins decoding

type AudioSource = { track: InputAudioTrack | null; ready: Promise<void>; dispose?: () => void }

/** Volume, fades and the volume envelope for a clip, as gain automation in context time. */
function clipGain(ctx: BaseAudioContext, destination: AudioNode, clip: MediaClip, fromUs: number, ctxStart: number) {
  const begin = Math.max(fromUs, clip.start)
  const end = clipEnd(clip)
  const gain = ctx.createGain()
  // Envelope (ducking / volume rides) on its own node so it composes with volume and fades.
  const env = ctx.createGain()
  env.connect(destination)
  gain.connect(env)

  // Volume + fades as gain automation (in context time).
  const at = (tUs: number) => ctxStart + (tUs - fromUs) / 1e6
  const v = clip.volume
  gain.gain.setValueAtTime(v, Math.max(0, at(begin)))
  if (clip.fadeIn > 0 && begin < clip.start + clip.fadeIn) {
    gain.gain.setValueAtTime(v * Math.max(0, (begin - clip.start) / clip.fadeIn), Math.max(0, at(begin)))
    gain.gain.linearRampToValueAtTime(v, at(clip.start + clip.fadeIn))
  }
  if (clip.fadeOut > 0) {
    const fs = Math.max(begin, end - clip.fadeOut)
    gain.gain.setValueAtTime(v, at(fs))
    gain.gain.linearRampToValueAtTime(0, at(end))
  }

  const pts = clip.volumeEnvelope
  if (pts.length) {
    env.gain.setValueAtTime(envelopeAt(pts, begin - clip.start), Math.max(0, at(begin)))
    for (const pt of pts) {
      const tl = clip.start + pt.t
      if (tl > begin && tl <= end) env.gain.linearRampToValueAtTime(pt.v, at(tl))
    }
  }
  return gain
}

/**
 * Plays a clip from audio decoded in one piece: a single source node, so playback needs no work
 * on the main thread (streamed decoding could fall behind while the preview is busy drawing).
 */
export function scheduleBufferAudio(opts: {
  ctx: BaseAudioContext
  destination: AudioNode
  buffer: AudioBuffer
  clip: MediaClip
  fromUs: number
  ctxStart: number
  onNode?: (n: AudioScheduledSourceNode) => void
}) {
  const { ctx, clip, fromUs, ctxStart } = opts
  const begin = Math.max(fromUs, clip.start)
  const end = clipEnd(clip)
  if (begin >= end) return
  let when = ctxStart + (begin - fromUs) / 1e6
  let src = sourceTimeAt(clip, begin) / 1e6
  const srcEnd = Math.min(opts.buffer.duration, (clip.inPoint + clip.duration * clip.speed) / 1e6)
  if (when < ctx.currentTime) {
    src += (ctx.currentTime - when) * clip.speed
    when = ctx.currentTime
  }
  if (src >= srcEnd) return
  const node = ctx.createBufferSource()
  node.buffer = opts.buffer
  node.playbackRate.value = clip.speed
  node.connect(clipGain(ctx, opts.destination, clip, fromUs, ctxStart))
  node.start(when, src, srcEnd - src)
  opts.onNode?.(node)
}

/** Schedules a clip's audio into an AudioContext, starting at timeline time `fromUs`. */
export async function scheduleClipAudio(opts: {
  ctx: BaseAudioContext
  destination: AudioNode
  track: InputAudioTrack
  clip: MediaClip
  fromUs: number
  /** Context time that corresponds to timeline time `fromUs`. */
  ctxStart: number
  isCancelled: () => boolean
  onNode?: (n: AudioScheduledSourceNode) => void
  realtime: boolean
}) {
  const { ctx, clip, fromUs, ctxStart } = opts
  const begin = Math.max(fromUs, clip.start)
  const end = clipEnd(clip)
  if (begin >= end) return
  const srcStart = sourceTimeAt(clip, begin) / 1e6
  const srcEnd = (clip.inPoint + clip.duration * clip.speed) / 1e6
  const gain = clipGain(ctx, opts.destination, clip, fromUs, ctxStart)
  const at = (tUs: number) => ctxStart + (tUs - fromUs) / 1e6

  const sink = new AudioBufferSink(opts.track)
  for await (const { buffer, timestamp } of sink.buffers(srcStart, srcEnd)) {
    if (opts.isCancelled()) return
    // Timeline time of this buffer's first sample.
    const tl = clip.start + (timestamp * 1e6 - clip.inPoint) / clip.speed
    let when = at(tl)
    let offset = 0
    if (tl < begin) {
      offset = ((begin - tl) / 1e6) * clip.speed
      when = at(begin)
    }
    const remainSrc = srcEnd - (timestamp + offset)
    if (remainSrc <= 0) continue
    const node = ctx.createBufferSource()
    node.buffer = buffer
    node.playbackRate.value = clip.speed
    node.connect(gain)
    const playFor = Math.min(buffer.duration - offset, remainSrc)
    if (playFor <= 0) continue
    if (opts.realtime && when < ctx.currentTime) {
      const late = ctx.currentTime - when
      offset += late * clip.speed
      when = ctx.currentTime
      if (offset >= buffer.duration) continue
    }
    node.start(when, offset, playFor)
    opts.onNode?.(node)
    if (opts.realtime) {
      // Don't decode too far ahead of the playhead.
      while (!opts.isCancelled() && when - ctx.currentTime > LOOKAHEAD) await new Promise((r) => setTimeout(r, 100))
    }
  }
}

/** Bytes of a file's audio once decoded (float samples at the context's rate, up to stereo). */
const pcmBytes = (durationUs: number, rate: number) => (durationUs / 1e6) * rate * 2 * 4

async function bytesOf(src: SourceRef): Promise<ArrayBuffer> {
  if (src instanceof Blob) return src.arrayBuffer()
  const res = typeof src === 'string' ? await fetch(src) : await fetch(src.url, { headers: src.headers })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.arrayBuffer()
}

export interface PlayerOptions {
  canvas: HTMLCanvasElement
  frames: FrameStore
  resolve: SourceResolver
  getProject: () => Project
  onTime?: (us: number) => void
  onPlayingChange?: (playing: boolean) => void
}

/**
 * Real-time preview: audio clock drives the playhead; video frames are drawn every animation
 * frame from the FrameStore. Paused seeks render the exact frame.
 */
export class Player {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private audio = new Map<string, AudioSource>()
  /** Whole-file decoded audio per asset (null: not possible, use streaming). */
  private pcm = new LruBudget<string, AudioBuffer | null | Promise<AudioBuffer | null>>(
    memoryLimits().maxImageBytes,
    () => {},
    0,
  )
  private nodes = new Set<AudioScheduledSourceNode>()
  private session = 0
  private raf = 0
  private startUs = 0
  private startCtx = 0
  private seekToken = 0
  time = 0
  playing = false

  constructor(private o: PlayerOptions) {}

  private audioCtx() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.master = this.ctx.createGain()
      this.master.connect(this.ctx.destination)
    }
    return this.ctx
  }

  setVolume(v: number) {
    if (this.master) this.master.gain.value = v
  }

  /**
   * One audio reader per clip, not per file: when a recording is split, both halves would otherwise
   * share one decoder and the later clip's reader starves the earlier one (silent playback).
   */
  private audioTrack(assetId: string, clipId: string): AudioSource {
    const key = `${assetId}#${clipId}`
    let s = this.audio.get(key)
    if (!s) {
      const entry: AudioSource = { track: null, ready: Promise.resolve() }
      entry.ready = (async () => {
        const input = openInput(await this.o.resolve(assetId))
        entry.dispose = () => input.dispose()
        entry.track = await input.getPrimaryAudioTrack()
      })().catch(() => {
        entry.track = null
      })
      this.audio.set(key, entry)
      s = entry
    }
    return s
  }

  /**
   * Audio decoded in one piece by the browser (off the main thread), for files small enough to keep
   * in memory. Returns it when ready; otherwise starts decoding and returns null (stream meanwhile).
   */
  private decodedAudio(assetId: string): AudioBuffer | null {
    const hit = this.pcm.get(assetId)
    if (hit !== undefined) return hit instanceof Promise ? null : hit
    const asset = this.o.getProject().assets[assetId]
    const ctx = this.audioCtx()
    if (!asset?.hasAudio || !asset.duration) return null
    const bytes = pcmBytes(asset.duration, ctx.sampleRate)
    // Too big to hold (long recordings): stream it instead.
    if (bytes > memoryLimits().maxImageBytes / 2 || asset.size > 512 * 1024 * 1024) {
      this.pcm.set(assetId, null, 0)
      return null
    }
    const job = (async () => {
      try {
        const buf = await ctx.decodeAudioData(await bytesOf(await this.o.resolve(assetId)))
        this.pcm.set(assetId, buf, pcmBytes(buf.duration * 1e6, buf.sampleRate))
        return buf
      } catch {
        this.pcm.set(assetId, null, 0)
        return null
      }
    })()
    this.pcm.set(assetId, job, bytes)
    return null
  }

  /** Start decoding the audio the project plays, so the first play has it ready. */
  prepareAudio() {
    for (const { clip } of audibleClips(this.o.getProject())) this.decodedAudio(clip.assetId)
  }

  async play() {
    if (this.playing) return
    const p = this.o.getProject()
    const dur = projectDuration(p)
    if (dur <= 0) return
    if (this.time >= dur - 1000) this.time = 0
    const ctx = this.audioCtx()
    if (ctx.state === 'suspended') await ctx.resume()
    this.playing = true
    this.o.onPlayingChange?.(true)
    const session = ++this.session
    this.startUs = this.time
    this.startCtx = ctx.currentTime + 0.08
    // Clips start decoding shortly before they're heard, so the one playing now gets the decoder
    // time (scheduling every clip at once made later clips compete with the current one).
    const audible = audibleClips(p).map((a) => a.clip)
    // Readers for clips that were deleted or re-split.
    const live = new Set(audible.map((c) => `${c.assetId}#${c.id}`))
    for (const [k, s] of this.audio)
      if (!live.has(k)) {
        s.dispose?.()
        this.audio.delete(k)
      }
    const waiting = audible.filter((c) => clipEnd(c) > this.startUs)
    const due = (atUs: number) => {
      for (let i = waiting.length - 1; i >= 0; i--) {
        const clip = waiting[i]!
        if (clip.start > atUs + START_AHEAD) continue
        waiting.splice(i, 1)
        const whole = this.decodedAudio(clip.assetId)
        if (whole) {
          scheduleBufferAudio({
            ctx,
            destination: this.master!,
            buffer: whole,
            clip,
            fromUs: this.startUs,
            ctxStart: this.startCtx,
            onNode: (n) => {
              this.nodes.add(n)
              n.onended = () => this.nodes.delete(n)
            },
          })
          continue
        }
        const src = this.audioTrack(clip.assetId, clip.id)
        void src.ready.then(() => {
          if (!src.track || session !== this.session) return
          return scheduleClipAudio({
            ctx,
            destination: this.master!,
            track: src.track,
            clip,
            fromUs: this.startUs,
            ctxStart: this.startCtx,
            realtime: true,
            isCancelled: () => session !== this.session,
            onNode: (n) => {
              this.nodes.add(n)
              n.onended = () => this.nodes.delete(n)
            },
          })
        })
      }
      // Open the next clips' files early (cheap), so their audio is ready when they're due.
      for (const c of waiting)
        if (c.start <= atUs + START_AHEAD * 3 && !this.decodedAudio(c.assetId)) void this.audioTrack(c.assetId, c.id)
    }
    due(this.startUs)
    this.preparedAt = -1
    this.prepare(p)
    const tick = () => {
      if (!this.playing || session !== this.session) return
      const now = Math.max(0, ctx.currentTime - this.startCtx)
      this.time = Math.min(dur, this.startUs + now * 1e6)
      if (waiting.length) due(this.time)
      this.prepare(p)
      this.draw()
      this.o.onTime?.(this.time)
      if (this.time >= dur) {
        this.pause()
        return
      }
      this.raf = requestAnimationFrame(tick)
    }
    this.raf = requestAnimationFrame(tick)
  }

  pause() {
    if (!this.playing) return
    this.playing = false
    this.session++
    cancelAnimationFrame(this.raf)
    for (const n of this.nodes) {
      try {
        n.stop()
      } catch {}
    }
    this.nodes.clear()
    this.o.onPlayingChange?.(false)
    void this.renderExact()
  }

  toggle() {
    if (this.playing) this.pause()
    else void this.play()
  }

  /** Jump to a time. While playing, playback restarts from there. */
  async seek(us: number) {
    const p = this.o.getProject()
    this.time = Math.max(0, Math.min(us, projectDuration(p)))
    this.o.onTime?.(this.time)
    if (this.playing) {
      this.pause()
      await this.play()
    } else await this.renderExact()
  }

  private preparedAt = -1
  /** Start decoding the clips that are about to appear (a few times a second is plenty). */
  private prepare(p: Project) {
    if (Math.abs(this.time - this.preparedAt) < 100_000) return
    this.preparedAt = this.time
    for (const r of upcomingRequests(p, this.time, VIDEO_AHEAD))
      this.o.frames.warm(p.assets[r.clip.assetId], r.clip, r.sourceUs, r.hold)
  }

  /** Draw immediately with whatever frames are decoded. */
  draw() {
    const p = this.o.getProject()
    const c = this.o.canvas
    const ctx = c.getContext('2d')
    if (!ctx) return
    renderFrame(ctx, p, this.time, (clip, src, hold) => this.o.frames.peek(p.assets[clip.assetId], clip, src, hold), {
      width: c.width,
      height: c.height,
    })
  }

  /** Decode the exact frames for the current time, then draw. */
  async renderExact() {
    this.prepareAudio()
    const token = ++this.seekToken
    const p = this.o.getProject()
    const t = this.time
    const lookup = await decodeFrames(p, t, this.o.frames)
    if (token !== this.seekToken || this.playing) return
    const c = this.o.canvas
    const ctx = c.getContext('2d')
    if (ctx) renderFrame(ctx, this.o.getProject(), t, lookup, { width: c.width, height: c.height })
  }

  dispose() {
    this.pause()
    this.session++
    cancelAnimationFrame(this.raf)
    for (const s of this.audio.values()) s.dispose?.()
    this.audio.clear()
    void this.ctx?.close()
    this.ctx = null
  }
}
