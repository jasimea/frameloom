import { extractMono, type SourceRef } from '@frameloom/engine/browser'
import type { Transcript } from '@frameloom/schema'
import type { WorkerOut } from './whisper.worker'

export const MODELS = {
  base: { id: 'onnx-community/whisper-base_timestamped', label: 'Standard (≈80 MB, better accuracy)' },
  tiny: { id: 'onnx-community/whisper-tiny_timestamped', label: 'Fast (≈40 MB)' },
} as const
export type ModelKey = keyof typeof MODELS

export const LANGUAGES: { code: string | null; label: string }[] = [
  { code: null, label: 'Detect automatically' },
  { code: 'en', label: 'English' },
  { code: 'ar', label: 'Arabic' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ur', label: 'Urdu' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
]

export interface TranscribeProgress {
  stage: 'audio' | 'download' | 'transcribe'
  progress: number
}

export interface Transcriber {
  transcribe(
    src: SourceRef,
    opts: { language: string | null; model: ModelKey; onProgress?: (p: TranscribeProgress) => void },
  ): Promise<Transcript>
}

let worker: Worker | null = null
let seq = 0

class WhisperTranscriber implements Transcriber {
  async transcribe(
    src: SourceRef,
    opts: { language: string | null; model: ModelKey; onProgress?: (p: TranscribeProgress) => void },
  ) {
    const audio = await extractMono(src, 16_000, (p) => opts.onProgress?.({ stage: 'audio', progress: p }))
    if (!audio) throw new Error('This file has no audio we can read')
    worker ??= new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' })
    const id = ++seq
    const w = worker
    const words = await new Promise<{ text: string; start: number; end: number }[]>((resolve, reject) => {
      const onMsg = (e: MessageEvent<WorkerOut>) => {
        const m = e.data
        if (m.id !== id) return
        if (m.type === 'progress') opts.onProgress?.({ stage: m.stage, progress: m.progress })
        else {
          w.removeEventListener('message', onMsg)
          if (m.type === 'result') resolve(m.words)
          else reject(new Error(m.message))
        }
      }
      w.addEventListener('message', onMsg)
      w.postMessage({ type: 'run', id, model: MODELS[opts.model].id, audio, language: opts.language }, [audio.buffer])
    })
    return {
      language: opts.language ?? 'auto',
      engine: `whisper:${opts.model}`,
      words: words.map(
        (x) =>
          [x.text, Math.round(x.start * 1e6), Math.round(Math.max(x.end, x.start + 0.05) * 1e6)] as [
            string,
            number,
            number,
          ],
      ),
    }
  }
}

/** 16-bit PCM WAV for a mono Float32 signal (what the cloud transcriber accepts). */
export function wavBytes(samples: Float32Array, rate: number) {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const str = (o: number, v: string) => {
    for (let i = 0; i < v.length; i++) out.setUint8(o + i, v.charCodeAt(i))
  }
  str(0, 'RIFF')
  out.setUint32(4, 36 + samples.length * 2, true)
  str(8, 'WAVEfmt ')
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true)
  out.setUint16(22, 1, true)
  out.setUint32(24, rate, true)
  out.setUint32(28, rate * 2, true)
  out.setUint16(32, 2, true)
  out.setUint16(34, 16, true)
  str(36, 'data')
  out.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++)
    out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i]!)) * 0x7fff, true)
  return new Uint8Array(out.buffer)
}

/** The cloud can't be used (no key, no permission, offline): transcribe on the device instead. */
class CloudUnavailable extends Error {}

/** ElevenLabs Speech to Text through our server: far better with names and accents. */
class CloudTranscriber implements Transcriber {
  async transcribe(
    src: SourceRef,
    opts: { language: string | null; model: ModelKey; onProgress?: (p: TranscribeProgress) => void },
  ) {
    const audio = await extractMono(src, 16_000, (p) => opts.onProgress?.({ stage: 'audio', progress: p }))
    if (!audio) throw new Error('This file has no audio we can read')
    opts.onProgress?.({ stage: 'transcribe', progress: 0.1 })
    const res = await fetch(
      `/api/ai/transcribe${opts.language ? `?language=${encodeURIComponent(opts.language)}` : ''}`,
      {
        method: 'POST',
        headers: { 'content-type': 'audio/wav' },
        body: wavBytes(audio, 16_000),
      },
    ).catch(() => null)
    if (!res || res.status === 503 || res.status === 401) throw new CloudUnavailable()
    if (!res.ok) {
      const msg = ((await res.json().catch(() => null)) as { error?: string } | null)?.error
      // A spending limit is a real answer; anything else (provider hiccup) falls back to the device.
      if (res.status === 402 || res.status === 429) throw new Error(msg ?? 'Transcription is not available right now')
      throw new CloudUnavailable(msg ?? `HTTP ${res.status}`)
    }
    const body = (await res.json()) as { language: string; words: [string, number, number][] }
    opts.onProgress?.({ stage: 'transcribe', progress: 1 })
    return { language: body.language || (opts.language ?? 'auto'), engine: 'elevenlabs:scribe', words: body.words }
  }
}

export type TranscriptionPlace = 'cloud' | 'device'
const PLACE_KEY = 'frameloom:transcription'
/** Where to transcribe: the cloud when the server offers it (default), or always on this device. */
export function transcriptionPlace(): TranscriptionPlace {
  try {
    return localStorage.getItem(PLACE_KEY) === 'device' ? 'device' : 'cloud'
  } catch {
    return 'cloud'
  }
}
export function setTranscriptionPlace(p: TranscriptionPlace) {
  try {
    localStorage.setItem(PLACE_KEY, p)
  } catch {}
}

let cloudDown = false
/** Cloud first, the on-device model when the cloud isn't available (remembered for this session). */
class AutoTranscriber implements Transcriber {
  async transcribe(
    src: SourceRef,
    opts: { language: string | null; model: ModelKey; onProgress?: (p: TranscribeProgress) => void },
  ) {
    if (!cloudDown && transcriptionPlace() === 'cloud') {
      try {
        return await new CloudTranscriber().transcribe(src, opts)
      } catch (e) {
        if (!(e instanceof CloudUnavailable)) throw e
        cloudDown = true
      }
    }
    return new WhisperTranscriber().transcribe(src, opts)
  }
}

/** Deterministic transcriber for tests: speaks a fixed script evenly across the audio. */
class MockTranscriber implements Transcriber {
  async transcribe(src: SourceRef, opts: { onProgress?: (p: TranscribeProgress) => void }) {
    const audio = await extractMono(src, 16_000)
    const dur = audio ? audio.length / 16_000 : 4
    const script = 'Um, so the coffee is the easy part. Honestly the whiteboard changed everything for us.'.split(' ')
    const step = Math.min(0.45, (dur * 0.9) / script.length)
    // Long files: keep repeating the sentence (with a pause between repeats) to fill the recording.
    const count = dur > (script.length * 0.45) / 0.9 ? Math.floor((dur - 0.3) / step) : script.length
    opts.onProgress?.({ stage: 'transcribe', progress: 1 })
    return {
      language: 'en',
      engine: 'mock',
      words: Array.from({ length: count }, (_, i) => {
        const t = i * step + Math.floor(i / script.length) * 0.3
        return [script[i % script.length]!, Math.round(t * 1e6), Math.round((t + step * 0.8) * 1e6)] as [
          string,
          number,
          number,
        ]
      }).filter((w) => w[2] <= dur * 1e6),
    }
  }
}

export function getTranscriber(): Transcriber {
  try {
    if (localStorage.getItem('frameloom:transcriber') === 'mock') return new MockTranscriber()
  } catch {}
  return new AutoTranscriber()
}
