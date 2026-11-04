import type { MediaClip, Project } from '@frameloom/schema'
import type { InputAudioTrack } from 'mediabunny'
import { AudioBufferSink } from 'mediabunny'
import { envelopeAt } from '../audio-analysis'
import { renderFrame } from '../render'
import { audibleClips, clipEnd, projectDuration, sourceTimeAt } from '../timeline'
import { decodeFrames } from './exact'
import type { FrameStore } from './frames'
import { openInput, type SourceResolver } from './media'

const LOOKAHEAD = 1.2 // seconds of audio scheduled ahead

type AudioSource = { track: InputAudioTrack | null; ready: Promise<void> }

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
  const gain = ctx.createGain()
  // Envelope (ducking / volume rides) on its own node so it composes with volume and fades.
  const env = ctx.createGain()
  env.connect(opts.destination)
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

  private audioTrack(assetId: string): AudioSource {
    let s = this.audio.get(assetId)
    if (!s) {
      const entry: AudioSource = { track: null, ready: Promise.resolve() }
      entry.ready = (async () => {
        const input = openInput(await this.o.resolve(assetId))
        entry.track = await input.getPrimaryAudioTrack()
      })().catch(() => {
        entry.track = null
      })
      this.audio.set(assetId, entry)
      s = entry
    }
    return s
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
    for (const { clip } of audibleClips(p)) {
      if (clipEnd(clip) <= this.startUs) continue
      const src = this.audioTrack(clip.assetId)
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
    const tick = () => {
      if (!this.playing || session !== this.session) return
      const now = Math.max(0, ctx.currentTime - this.startCtx)
      this.time = Math.min(dur, this.startUs + now * 1e6)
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
    void this.ctx?.close()
    this.ctx = null
  }
}
