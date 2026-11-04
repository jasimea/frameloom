/// <reference lib="webworker" />
import { type AutomaticSpeechRecognitionPipeline, env, pipeline } from '@huggingface/transformers'

env.allowLocalModels = false
// The ONNX runtime wasm is too big to ship as a Workers asset (see vite.config.ts): load it
// from jsDelivr at exactly the version bundled with this build.
declare const __ORT_VERSION__: string
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } }
if (onnx.wasm)
  onnx.wasm.wasmPaths = {
    wasm: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${__ORT_VERSION__}/dist/ort-wasm-simd-threaded.asyncify.wasm`,
  }

type In = { type: 'run'; id: number; model: string; audio: Float32Array; language: string | null }
export type WorkerOut =
  | { type: 'progress'; id: number; stage: 'download' | 'transcribe'; progress: number; file?: string }
  | { type: 'result'; id: number; words: { text: string; start: number; end: number }[]; language: string | null }
  | { type: 'error'; id: number; message: string }

const loaded = new Map<string, Promise<AutomaticSpeechRecognitionPipeline>>()

function load(model: string, id: number) {
  let p = loaded.get(model)
  if (!p) {
    const files = new Map<string, { loaded: number; total: number }>()
    p = pipeline('automatic-speech-recognition', model, {
      dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
      device: 'wasm',
      progress_callback: (e: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (e.status === 'progress' && e.file && e.total) {
          files.set(e.file, { loaded: e.loaded ?? 0, total: e.total })
          let l = 0
          let t = 0
          for (const f of files.values()) {
            l += f.loaded
            t += f.total
          }
          postMessage({
            type: 'progress',
            id,
            stage: 'download',
            progress: t ? l / t : 0,
            file: e.file,
          } satisfies WorkerOut)
        }
      },
    }) as Promise<AutomaticSpeechRecognitionPipeline>
    loaded.set(model, p)
    p.catch(() => loaded.delete(model))
  }
  return p
}

self.onmessage = async (ev: MessageEvent<In>) => {
  const m = ev.data
  if (m.type !== 'run') return
  try {
    const asr = await load(m.model, m.id)
    postMessage({ type: 'progress', id: m.id, stage: 'transcribe', progress: 0 } satisfies WorkerOut)
    const out = (await asr(m.audio, {
      return_timestamps: 'word',
      chunk_length_s: 30,
      stride_length_s: 5,
      ...(m.language ? { language: m.language, task: 'transcribe' } : {}),
    })) as { text: string; chunks?: { text: string; timestamp: [number, number | null] }[] }
    const words = (out.chunks ?? [])
      .map((c) => ({
        text: c.text.trim(),
        start: c.timestamp[0] ?? 0,
        end: c.timestamp[1] ?? (c.timestamp[0] ?? 0) + 0.3,
      }))
      .filter((w) => w.text.length > 0)
    postMessage({ type: 'result', id: m.id, words, language: m.language } satisfies WorkerOut)
  } catch (e) {
    postMessage({ type: 'error', id: m.id, message: e instanceof Error ? e.message : String(e) } satisfies WorkerOut)
  }
}
