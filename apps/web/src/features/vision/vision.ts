import type { FrameProcessor, ProcessorFactory } from '@frameloom/engine/browser'

/**
 * On-device vision with MediaPipe Tasks: person segmentation (background removal) and face
 * detection (smart reframe). The wasm runtime is bundled with the app; the small models
 * (~250 KB each) are fetched once from Google's model storage and cached by the browser.
 *
 * Tests can swap in a deterministic fake with localStorage 'frameloom:vision' = 'mock'.
 */

const SEGMENTER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite'
const FACE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite'

const mock = () => typeof localStorage !== 'undefined' && localStorage.getItem('frameloom:vision') === 'mock'

type Tasks = typeof import('@mediapipe/tasks-vision')
let tasks: Promise<{ mp: Tasks; fileset: { wasmLoaderPath: string; wasmBinaryPath: string } }> | null = null

function load() {
  tasks ??= (async () => {
    const [mp, loader, binary] = await Promise.all([
      import('@mediapipe/tasks-vision'),
      import('@mediapipe/tasks-vision/vision_wasm_internal.js?url'),
      import('@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'),
    ])
    return { mp, fileset: { wasmLoaderPath: loader.default, wasmBinaryPath: binary.default } }
  })().catch((e) => {
    tasks = null
    throw e
  })
  return tasks
}

type Segmenter = import('@mediapipe/tasks-vision').ImageSegmenter
type FaceDetector = import('@mediapipe/tasks-vision').FaceDetector
let segmenter: Promise<Segmenter> | null = null
let faces: Promise<FaceDetector> | null = null

async function createWithFallback<T>(make: (delegate: 'GPU' | 'CPU') => Promise<T>) {
  try {
    return await make('GPU')
  } catch {
    return make('CPU')
  }
}

function getSegmenter() {
  segmenter ??= (async () => {
    const { mp, fileset } = await load()
    return createWithFallback((delegate) =>
      mp.ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: SEGMENTER_MODEL, delegate },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      }),
    )
  })().catch((e) => {
    segmenter = null
    throw e
  })
  return segmenter
}

function getFaceDetector() {
  faces ??= (async () => {
    const { mp, fileset } = await load()
    return createWithFallback((delegate) =>
      mp.FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: FACE_MODEL, delegate },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.5,
      }),
    )
  })().catch((e) => {
    faces = null
    throw e
  })
  return faces
}

/** Warm up the background-removal model (download + init) and report whether it works here. */
export async function prepareBackgroundRemoval() {
  if (mock()) return
  await getSegmenter()
}

/** Multiply the drawn frame's alpha by a 0–1 mask (mask may be lower resolution than the frame). */
function applyAlpha(target: OffscreenCanvas, w: number, h: number, mask: Float32Array, mw: number, mh: number) {
  const c = target.getContext('2d', { willReadFrequently: true })!
  const img = c.getImageData(0, 0, w, h)
  const d = img.data
  const sx = mw / w
  const sy = mh / h
  for (let y = 0; y < h; y++) {
    const row = Math.min(mh - 1, Math.floor(y * sy)) * mw
    for (let x = 0; x < w; x++) {
      const m = mask[row + Math.min(mw - 1, Math.floor(x * sx))]!
      // Soft threshold keeps hair edges while cleaning the background.
      const a = m <= 0.2 ? 0 : m >= 0.6 ? 1 : (m - 0.2) / 0.4
      const i = (y * w + x) * 4 + 3
      d[i] = Math.round(d[i]! * a)
    }
  }
  c.putImageData(img, 0, 0)
}

const removeBackground: FrameProcessor = async (src, w, h, target) => {
  const c = target.getContext('2d', { willReadFrequently: true })!
  c.clearRect(0, 0, w, h)
  c.drawImage(src, 0, 0, w, h)
  if (mock()) {
    // Keep a centred ellipse: enough to verify the pipeline end to end.
    c.globalCompositeOperation = 'destination-in'
    c.beginPath()
    c.ellipse(w / 2, h / 2, w * 0.3, h * 0.42, 0, 0, Math.PI * 2)
    c.fill()
    c.globalCompositeOperation = 'source-over'
    return
  }
  const seg = await getSegmenter()
  let mask: { data: Float32Array; w: number; h: number } | null = null
  seg.segment(target, (res: import('@mediapipe/tasks-vision').ImageSegmenterResult) => {
    const m = res.confidenceMasks?.[0]
    if (m) mask = { data: m.getAsFloat32Array().slice(), w: m.width, h: m.height }
  })
  const got = mask as { data: Float32Array; w: number; h: number } | null
  if (got) applyAlpha(target, w, h, got.data, got.w, got.h)
}

/** Processor factory for FrameStore/exporter: `background: remove` → person segmentation. */
export const visionProcessors: ProcessorFactory = (bg) => (bg.mode === 'remove' ? removeBackground : null)

/**
 * Subject centre (0–1) in a frame: the largest face, or null if none.
 * `t` (0–1 through the clip) only drives the mock.
 */
export async function focusPoint(image: CanvasImageSource, w: number, h: number, t: number) {
  if (mock()) return { cx: 0.2 + 0.6 * t, cy: 0.45 }
  const det = await getFaceDetector()
  const source = image instanceof OffscreenCanvas || image instanceof ImageBitmap ? image : null
  let input: TexImageSource
  if (source) input = source
  else {
    const c = new OffscreenCanvas(w, h)
    c.getContext('2d')!.drawImage(image, 0, 0, w, h)
    input = c
  }
  const res = det.detect(input)
  let best: { cx: number; cy: number; area: number } | null = null
  for (const d of res.detections) {
    const b = d.boundingBox
    if (!b) continue
    const area = b.width * b.height
    if (!best || area > best.area)
      best = { cx: (b.originX + b.width / 2) / w, cy: (b.originY + b.height / 2) / h, area }
  }
  return best ? { cx: best.cx, cy: best.cy } : null
}

/**
 * Every face in a frame as [x, y, w, h], fractions (0–1) of the frame. Used to keep graphics, stickers
 * and titles off people. The mock (tests) finds one face in the upper middle.
 */
export async function detectFaces(
  image: CanvasImageSource,
  w: number,
  h: number,
): Promise<[number, number, number, number][]> {
  if (mock()) return [[0.4, 0.12, 0.2, 0.35]]
  const det = await getFaceDetector()
  let input: TexImageSource
  if (image instanceof OffscreenCanvas || image instanceof ImageBitmap) input = image
  else {
    const c = new OffscreenCanvas(w, h)
    c.getContext('2d')!.drawImage(image, 0, 0, w, h)
    input = c
  }
  const out: [number, number, number, number][] = []
  for (const d of det.detect(input).detections) {
    const b = d.boundingBox
    if (b) out.push([b.originX / w, b.originY / h, b.width / w, b.height / h])
  }
  return out
}
