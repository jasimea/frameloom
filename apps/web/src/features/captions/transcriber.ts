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
  return new WhisperTranscriber()
}
