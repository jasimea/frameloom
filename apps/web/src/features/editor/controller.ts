import * as cmd from '@frameloom/engine'
import {
  buildCaptions,
  clipEnd,
  cutRanges,
  detectSilences,
  findClip,
  findFillers,
  findPauses,
  History,
  newId,
  projectDuration,
  rangesForWords,
  renderFrame,
  setCaptionStyle,
  speechClips,
  timelineWords,
} from '@frameloom/engine'
import {
  assetFromProbe,
  computePeaks,
  decodeFrames,
  extractMono,
  FrameStore,
  filmstrip,
  Player,
  type ProbeResult,
  probeFile,
  type SourceRef,
} from '@frameloom/engine/browser'
import type { Asset, CaptionStyle, KeyframeProp, Project, Transcript } from '@frameloom/schema'
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval'
import { createStore } from 'zustand/vanilla'
import { getTranscriber, type ModelKey, type TranscribeProgress } from '@/features/captions/transcriber'
import { uploadAsset } from '@/features/media/uploader'
import { detectFaces, focusPoint, prepareBackgroundRemoval, visionProcessors } from '@/features/vision/vision'
import { saveProject } from '@/server/projects'

export type SaveState = 'saved' | 'saving' | 'unsaved' | 'error' | 'conflict' | 'view'

export interface UploadState {
  assetId: string
  name: string
  progress: number
  status: 'probing' | 'uploading' | 'done' | 'error'
  error?: string
}

export interface CaptionJob {
  status: 'idle' | 'running' | 'done' | 'error'
  stage?: TranscribeProgress['stage']
  progress: number
  message?: string
}

export interface EditorUI {
  time: number
  playing: boolean
  selection: string[]
  /** Pixels per second on the timeline. */
  zoom: number
  snap: boolean
  safeZones: boolean
  panel:
    | 'media'
    | 'audio'
    | 'text'
    | 'captions'
    | 'stickers'
    | 'graphics'
    | 'effects'
    | 'transitions'
    | 'filters'
    | 'clip'
  view: 'timeline' | 'transcript'
  captionJob: CaptionJob
  save: SaveState
  uploads: Record<string, UploadState>
  thumbs: Record<string, string>
  strips: Record<string, string>
  peaks: Record<string, Uint8Array>
  assistantOpen: boolean
}

const blobKey = (id: string) => `frameloom:asset:${id}`

async function toDataUrl(blob: Blob | null) {
  if (!blob) return null
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

/**
 * Everything the editor needs outside React: document history, decoding, playback,
 * local media cache, uploads and autosave.
 */
export class EditorController {
  readonly history: History
  readonly frames: FrameStore
  readonly ui = createStore<EditorUI>(() => ({
    time: 0,
    playing: false,
    selection: [],
    zoom: 60,
    snap: true,
    safeZones: true,
    panel: 'media',
    view: 'timeline',
    captionJob: { status: 'idle', progress: 0 },
    save: 'saved',
    uploads: {},
    thumbs: {},
    strips: {},
    peaks: {},
    assistantOpen: true,
  }))
  player: Player | null = null
  private revision: number
  private savedRevision: number
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private saving: Promise<void> | null = null
  private localBlobs = new Map<string, Blob>()
  private lastThumbAt = 0
  private unsub: () => void

  /** 'view' = shared with view access: edits stay local and are never saved. */
  readonly access: 'edit' | 'view'
  /** Opened through a share (not a member of the project's workspace). */
  readonly shared: boolean
  /** The project the video belongs to (for the breadcrumb). */
  readonly folder: { id: string; name: string } | null

  constructor(
    doc: Project,
    serverRevision: number,
    opts: { access?: 'edit' | 'view'; shared?: boolean; folder?: { id: string; name: string } | null } = {},
  ) {
    this.access = opts.access ?? 'edit'
    this.shared = !!opts.shared
    this.folder = opts.folder ?? null
    this.history = new History(doc)
    // The brand's logo watermark follows the video's length on every edit.
    this.history.normalize = (d, before) => void cmd.syncBrandWatermark(d as Project, before)
    this.revision = serverRevision
    this.savedRevision = this.history.revision
    this.frames = new FrameStore(this.resolve, { maxSize: 1280, processors: visionProcessors })
    this.unsub = this.history.subscribe(() => this.onDocChange())
    for (const a of Object.values(doc.assets)) void this.prepareAsset(a)
    if (this.access === 'view') this.ui.setState({ save: 'view' })
    else this.scheduleFaceScan()
  }

  // ── Faces (overlays keep clear of them) ─────────────────────────
  private faceScan: Promise<void> | null = null
  private faceTimer: ReturnType<typeof setTimeout> | null = null
  private faceTried = new Set<string>()

  /** Look for faces in videos on the timeline that haven't been scanned (in the background), once the project has graphics, stickers or titles. */
  private scheduleFaceScan() {
    if (this.access === 'view' || this.faceTimer || this.faceScan) return
    // Faces only matter once there is something to place over the footage.
    const hasOverlays = this.doc.tracks.some(
      (t) => (t.kind === 'overlay' || t.kind === 'text') && t.clips.some((c) => c.type !== 'media'),
    )
    if (!hasOverlays) return
    this.faceTimer = setTimeout(() => {
      this.faceTimer = null
      this.faceScan = this.scanFaces().finally(() => {
        this.faceScan = null
      })
    }, 1500)
  }

  private async scanFaces() {
    for (;;) {
      const d = this.doc
      const todo = [
        ...new Set(
          d.tracks
            .filter((t) => t.kind === 'video' || t.kind === 'overlay')
            .flatMap((t) => t.clips)
            .flatMap((c) => (c.type === 'media' ? [c.assetId] : [])),
        ),
      ].filter((id) => !d.faces[id] && !this.faceTried.has(id) && d.assets[id]?.hasVideo)
      if (!todo.length) return
      const id = todo[0]!
      this.faceTried.add(id)
      try {
        const samples = await this.findFaces(id)
        this.history.annotate((doc) => {
          doc.faces[id] = samples
        })
        if (samples.length) this.moveOverlaysOffFaces()
      } catch {
        // Face detection is a nicety: placement just won't know about faces for this video.
      }
    }
  }

  private async findFaces(assetId: string) {
    const a = this.doc.assets[assetId]!
    const n = Math.max(2, Math.min(30, Math.ceil(a.duration / 1e6)))
    const samples: [number, number, number, number, number][] = []
    for (let i = 0; i < n; i++) {
      const src = Math.round((a.duration * (i + 0.5)) / n)
      const frame = await this.frames.sample(a, src).catch(() => null)
      if (!frame) continue
      for (const [x, y, w, h] of await detectFaces(frame.image, frame.width, frame.height))
        samples.push([src, x, y, w, h])
    }
    this.frames.endSampling(assetId)
    return samples
  }

  /** Once faces are known, move any overlay sitting on one (one undoable step). */
  private moveOverlaysOffFaces() {
    const d = this.doc
    const covering = d.tracks
      .flatMap((t) => (t.kind === 'overlay' || t.kind === 'text' ? t.clips : []))
      .filter((c) => (c.type === 'motion' || c.type === 'sticker' || c.type === 'text') && !c.keyframes.x?.length)
      .filter((c) => {
        const b = cmd.overlayBox(d, c)
        return (
          b &&
          cmd
            .faceBoxes(d, c.start, c.start + c.duration)
            .some((f) => Math.abs(b.x - f.x) * 2 < b.w + f.w && Math.abs(b.y - f.y) * 2 < b.h + f.h)
        )
      })
      .map((c) => c.id)
    if (!covering.length) return
    this.history.apply('Move graphics off faces', (doc) => {
      for (const id of covering) {
        const c = findClip(doc, id)?.clip
        if (c) cmd.fitOverlay(doc, c)
      }
    })
    void this.player?.renderExact()
  }

  get doc() {
    return this.history.doc
  }

  // ── Media sources ───────────────────────────────────────────────
  resolve = async (assetId: string): Promise<SourceRef> => {
    const mem = this.localBlobs.get(assetId)
    if (mem) return mem
    try {
      const stored = await idbGet<Blob>(blobKey(assetId))
      if (stored) {
        this.localBlobs.set(assetId, stored)
        return stored
      }
    } catch {}
    return `/api/media/${assetId}`
  }

  /** Thumbnails, filmstrips and waveforms for the timeline UI. */
  private async prepareAsset(a: Asset) {
    const s = this.ui.getState()
    if (a.kind !== 'audio' && !s.strips[a.id] && a.kind === 'video') {
      void (async () => {
        try {
          const strip = await filmstrip(
            await this.resolve(a.id),
            Math.min(40, Math.max(4, Math.ceil(a.duration / 2e6))),
          )
          if (strip) this.ui.setState((u) => ({ strips: { ...u.strips, [a.id]: URL.createObjectURL(strip) } }))
        } catch {}
      })()
    }
    if (a.hasAudio && !s.peaks[a.id]) {
      void (async () => {
        try {
          const peaks = await computePeaks(await this.resolve(a.id))
          if (peaks) this.ui.setState((u) => ({ peaks: { ...u.peaks, [a.id]: peaks } }))
        } catch {}
      })()
    }
    if (a.kind === 'video' && !s.thumbs[a.id]) {
      // Import-time thumbnails live only in memory; rebuild one from the first frame after a reload.
      void (async () => {
        try {
          const still = await filmstrip(await this.resolve(a.id), 1, 180)
          if (still && !this.ui.getState().thumbs[a.id])
            this.ui.setState((u) => ({ thumbs: { ...u.thumbs, [a.id]: URL.createObjectURL(still) } }))
        } catch {}
      })()
    }
    if (a.kind === 'image' && !s.thumbs[a.id]) {
      const src = await this.resolve(a.id)
      const url = typeof src === 'string' ? src : src instanceof Blob ? URL.createObjectURL(src) : src.url
      this.ui.setState((u) => ({ thumbs: { ...u.thumbs, [a.id]: url } }))
    }
  }

  // ── Import ──────────────────────────────────────────────────────
  async importFiles(files: File[], opts: { addToTimeline?: boolean } = {}) {
    const added: string[] = []
    for (const file of files) {
      const id = newId('ast')
      this.setUpload(id, { assetId: id, name: file.name, progress: 0, status: 'probing' })
      let probe: ProbeResult
      try {
        probe = await probeFile(file)
      } catch (e) {
        this.setUpload(id, { status: 'error', error: e instanceof Error ? e.message : 'Unsupported file' })
        continue
      }
      this.localBlobs.set(id, file)
      void idbSet(blobKey(id), file).catch(() => {})
      const asset = assetFromProbe(id, file.name, probe)
      const thumb = await toDataUrl(probe.thumbnail)
      if (thumb) this.ui.setState((u) => ({ thumbs: { ...u.thumbs, [id]: thumb } }))
      this.history.apply(`Import ${file.name}`, (d) => {
        cmd.addAsset(d, asset)
        if (opts.addToTimeline) cmd.insertAsset(d, id, asset.kind === 'audio' ? { at: this.ui.getState().time } : {})
      })
      void this.prepareAsset(asset)
      added.push(id)
      void this.upload(file, asset, thumb)
    }
    return added
  }

  private setUpload(id: string, patch: Partial<UploadState>) {
    this.ui.setState((u) => ({ uploads: { ...u.uploads, [id]: { ...u.uploads[id]!, ...patch } } }))
  }

  private async upload(file: File, asset: Asset, thumbnail: string | null) {
    try {
      this.setUpload(asset.id, { status: 'uploading', progress: 0 })
      await uploadAsset(file, asset, {
        projectId: this.doc.id,
        thumbnail,
        onProgress: (progress) => this.setUpload(asset.id, { progress }),
      })
      this.setUpload(asset.id, { status: 'done', progress: 1 })
    } catch (e) {
      this.setUpload(asset.id, { status: 'error', error: e instanceof Error ? e.message : 'Upload failed' })
    }
  }

  // ── Editing helpers ─────────────────────────────────────────────
  /** Select clips. `openPanel` switches the left panel to Clip settings. */
  select(ids: string[], openPanel = true) {
    const panel = this.ui.getState().panel
    this.ui.setState({
      selection: ids,
      panel: ids.length ? (openPanel ? 'clip' : panel) : panel === 'clip' ? 'media' : panel,
    })
  }

  /**
   * Graphics that follow the speech: a text model reads the timed transcript (and the user's script,
   * when given, to correct misheard words) and plans graphics; they are placed in one undo step.
   */
  async matchGraphicsToSpeech(opts: { script?: string; replace: boolean; mock?: boolean }) {
    const lines = cmd.speechLines(this.doc)
    if (!lines.length) throw new Error('There is no speech to follow yet. Add captions first.')
    const { planSpeechGraphics } = await import('@/server/ai-tools')
    const plan = await planSpeechGraphics({
      data: {
        lines,
        total: cmd.projectDuration(this.doc) / 1e6,
        script: opts.script?.trim() || undefined,
        mock: opts.mock,
      },
    })
    if (plan.length)
      this.edit('Match graphics to speech', (d) => {
        const had = cmd.hasSoundDesign(d)
        cmd.placeSpeechGraphics(d, plan, { replace: opts.replace })
        // Sound design follows the new graphics.
        if (had) cmd.addSoundDesign(d)
      })
    return plan
  }

  /** Sounds that follow the picture (rebuilt each time, one undo step). Returns how many. */
  addSoundDesign() {
    return this.edit('Add sound design', (d) => cmd.addSoundDesign(d))
  }

  removeSoundDesign() {
    this.edit('Remove sound design', (d) => cmd.removeSoundDesign(d))
  }

  /** One built-in sound at the playhead, on the "Sound effects" track (kept when sound design is rebuilt). */
  addSoundEffect(id: string) {
    const s = cmd.soundEffect(id)
    if (!s) return null
    const at = this.ui.getState().time
    const clipId = this.edit(`Add ${s.label.toLowerCase()}`, (d) =>
      cmd.placeSound(d, s, at, 10 ** ((s.levelDb ?? 0) / 20 - 0.3), 'Sound effects'),
    )
    this.select([clipId])
    return clipId
  }

  /** Re-place one overlay that the layout check flagged (one undo step). */
  fixLayout(clipId: string) {
    this.history.apply('Fix layout', (d) => cmd.fixLayout(d, clipId))
  }

  selectedClip() {
    const id = this.ui.getState().selection[0]
    return id ? findClip(this.doc, id) : null
  }

  addToTimeline(assetId: string) {
    const a = this.doc.assets[assetId]
    if (!a) return
    const id = this.history.apply(`Add ${a.name}`, (d) =>
      cmd.insertAsset(d, assetId, a.kind === 'audio' ? { at: this.ui.getState().time } : {}),
    )
    this.select([id], false)
    void this.player?.renderExact()
  }

  split() {
    const { time, selection } = this.ui.getState()
    const created = this.history.apply('Split', (d) => cmd.splitAt(d, time, selection))
    if (created.length) this.select(created)
    return created.length
  }

  deleteSelection(ripple = true) {
    const { selection } = this.ui.getState()
    if (!selection.length) return
    this.history.apply(ripple ? 'Delete' : 'Delete (keep gap)', (d) => cmd.deleteClips(d, selection, ripple))
    this.select([])
  }

  duplicateSelection() {
    const id = this.ui.getState().selection[0]
    if (!id) return
    const copy = this.history.apply('Duplicate', (d) => cmd.duplicateClip(d, id))
    if (copy) this.select([copy])
  }

  addText(kind: 'heading' | 'subheading' | 'body') {
    const style =
      kind === 'heading'
        ? { fontSize: Math.round(this.doc.canvas.width * 0.085), fontWeight: 800 }
        : kind === 'subheading'
          ? { fontSize: Math.round(this.doc.canvas.width * 0.055), fontWeight: 600 }
          : { fontSize: Math.round(this.doc.canvas.width * 0.04), fontWeight: 400 }
    const text = kind === 'heading' ? 'Your title' : kind === 'subheading' ? 'A subheading' : 'Body text'
    const brand = this.doc.brand
    const fontFamily = brand ? (kind === 'body' ? brand.bodyFont : brand.headingFont) : undefined
    const id = this.history.apply('Add text', (d) =>
      cmd.addText(d, { text, at: this.ui.getState().time, style: { ...style, ...(fontFamily ? { fontFamily } : {}) } }),
    )
    this.select([id])
    void this.player?.renderExact()
  }

  /**
   * Change transform properties of a clip. Animated properties (with keyframes) get a keyframe at the
   * playhead instead, so dragging an animated clip edits its motion rather than breaking it.
   * `label` 'preview' updates without an undo step (live drag).
   */
  setTransform(id: string, patch: Partial<Record<KeyframeProp, number>>, label: string) {
    const run = (d: Project) => {
      const f = findClip(d, id)
      if (!f) return
      const rel = this.ui.getState().time - f.clip.start
      const statics: Partial<Record<KeyframeProp, number>> = {}
      for (const [k, v] of Object.entries(patch) as [KeyframeProp, number][]) {
        if (f.clip.type !== 'caption' && f.clip.keyframes[k]?.length) cmd.setKeyframe(d, id, k, rel, v)
        else statics[k] = v
      }
      if (Object.keys(statics).length) cmd.updateClip(d, id, { transform: statics })
    }
    if (label === 'preview') this.history.preview(run)
    else this.history.apply(label, run)
  }

  /** Toggle a keyframe for a property at the playhead (adds one with the current value, or removes it). */
  toggleKeyframe(id: string, prop: KeyframeProp) {
    const f = findClip(this.doc, id)
    if (!f || f.clip.type === 'caption') return
    const rel = this.ui.getState().time - f.clip.start
    if (rel < 0 || rel > f.clip.duration) return
    const existing = cmd.keyAt(f.clip.keyframes[prop], rel, cmd.frameUs(this.doc.canvas.fps) / 2)
    if (existing) this.history.apply('Remove keyframe', (d) => cmd.removeKeyframe(d, id, prop, existing.t))
    else {
      const v = cmd.keyedTransform(f.clip.transform, f.clip.keyframes, rel)[prop]
      this.history.apply('Add keyframe', (d) => cmd.setKeyframe(d, id, prop, rel, v))
    }
  }

  undo() {
    const l = this.history.undo()
    void this.player?.renderExact()
    return l
  }

  redo() {
    const l = this.history.redo()
    void this.player?.renderExact()
    return l
  }

  // ── Captions & transcript ───────────────────────────────────────
  /** Assets on the timeline with audio that still need a transcript. */
  untranscribed() {
    const ids = new Set<string>()
    for (const t of this.doc.tracks) {
      if (t.kind !== 'video' && t.kind !== 'audio' && t.kind !== 'overlay') continue
      for (const c of t.clips) {
        if (c.type !== 'media' || c.muted) continue
        const a = this.doc.assets[c.assetId]
        if (a?.hasAudio && !this.doc.transcripts[a.id]) ids.add(a.id)
      }
    }
    return [...ids]
  }

  /** Transcribe what's missing (on device) and rebuild captions in one undoable step. */
  async generateCaptions(opts: { language: string | null; model: ModelKey; captions?: boolean; fresh?: boolean }) {
    const job = (patch: Partial<CaptionJob>) => this.ui.setState((u) => ({ captionJob: { ...u.captionJob, ...patch } }))
    // `fresh`: transcribe again even what already has a transcript (e.g. after switching to the cloud).
    const todo = opts.fresh ? this.speechAssets() : this.untranscribed()
    const hasSpeech = this.doc.tracks.some((t) =>
      t.clips.some((c) => c.type === 'media' && this.doc.assets[c.assetId]?.hasAudio),
    )
    if (!hasSpeech) {
      job({ status: 'error', message: 'Add a video or audio clip with speech first.', progress: 0 })
      return 0
    }
    job({ status: 'running', progress: 0, stage: 'audio', message: undefined })
    const results: Record<string, Transcript> = {}
    try {
      const tr = getTranscriber()
      for (const [i, id] of todo.entries()) {
        results[id] = await tr.transcribe(await this.resolve(id), {
          language: opts.language,
          model: opts.model,
          onProgress: (p) => job({ stage: p.stage, progress: (i + p.progress) / todo.length }),
        })
      }
    } catch (e) {
      job({ status: 'error', message: e instanceof Error ? e.message : 'Transcription failed' })
      return 0
    }
    const withCaptions = opts.captions !== false
    const n = this.history.apply(withCaptions ? 'Generate captions' : 'Transcribe', (d) => {
      for (const [id, t] of Object.entries(results)) d.transcripts[id] = t
      return withCaptions ? buildCaptions(d) : timelineWords(d).length
    })
    job({ status: n ? 'done' : 'error', progress: 1, message: n ? undefined : 'No speech was found in this video.' })
    return n
  }

  /** Every asset with audio on the timeline (for a fresh transcription). */
  private speechAssets() {
    const ids = new Set<string>()
    for (const t of this.doc.tracks)
      for (const c of t.clips)
        if (c.type === 'media' && !c.muted && this.doc.assets[c.assetId]?.hasAudio) ids.add(c.assetId)
    return [...ids]
  }

  /** Put the script that was actually read onto the transcript timings, then rebuild captions. */
  applyScript(script: string) {
    if (!timelineWords(this.doc).length) return 0
    return this.edit('Fix captions from script', (d) => {
      cmd.applyScript(d, script)
      return buildCaptions(d)
    })
  }

  regenerateCaptions(style?: Partial<CaptionStyle>) {
    return this.history.apply('Regenerate captions', (d) => buildCaptions(d, style))
  }

  styleCaptions(patch: Partial<CaptionStyle>, preview = false) {
    if (preview) this.history.preview((d) => setCaptionStyle(d, patch))
    else this.history.apply('Caption style', (d) => setCaptionStyle(d, patch))
  }

  words() {
    return timelineWords(this.doc)
  }

  /** Cut the given transcript words out of the video. */
  deleteWords(ids: string[], label = 'Delete words') {
    const words = this.words()
    const ranges = rangesForWords(words, new Set(ids))
    if (!ranges.length) return 0
    const removed = this.history.apply(label, (d) => {
      const r = cutRanges(d, ranges)
      if (d.tracks.some((t) => t.kind === 'caption')) buildCaptions(d)
      return r
    })
    void this.player?.renderExact()
    return removed
  }

  removeFillers() {
    const words = this.words()
    const ids = [...findFillers(words)]
    return {
      count: ids.length,
      removed: ids.length ? this.deleteWords(ids, `Remove ${ids.length} filler word${ids.length === 1 ? '' : 's'}`) : 0,
    }
  }

  shortenPauses() {
    const pauses = findPauses(this.words())
    if (!pauses.length) return { count: 0, removed: 0 }
    const removed = this.history.apply(`Shorten ${pauses.length} pauses`, (d) => {
      const r = cutRanges(d, pauses)
      if (d.tracks.some((t) => t.kind === 'caption')) buildCaptions(d)
      return r
    })
    return { count: pauses.length, removed }
  }

  /** Find silent stretches on the main track (transcript gaps if available, else audio levels). */
  async findSilences(): Promise<{ start: number; end: number }[]> {
    if (speechClips(this.doc).length) return findPauses(this.words(), 600_000, 200_000)
    const out: { start: number; end: number }[] = []
    const cache = new Map<string, { start: number; end: number }[]>()
    const sources = this.doc.tracks.filter((t) => t.kind === 'video' || t.kind === 'audio').flatMap((t) => t.clips)
    for (const c of sources) {
      if (c.type !== 'media' || !this.doc.assets[c.assetId]?.hasAudio) continue
      let sil = cache.get(c.assetId)
      if (!sil) {
        const rate = 8000
        const mono = await extractMono(await this.resolve(c.assetId), rate)
        sil = mono ? detectSilences(mono, rate).map((r) => ({ start: r.start * 1e6, end: r.end * 1e6 })) : []
        cache.set(c.assetId, sil)
      }
      const srcEnd = c.inPoint + c.duration * c.speed
      for (const r of sil) {
        const s = Math.max(r.start, c.inPoint)
        const e = Math.min(r.end, srcEnd)
        if (e - s < 200_000) continue
        out.push({
          start: Math.round(c.start + (s - c.inPoint) / c.speed),
          end: Math.min(clipEnd(c), Math.round(c.start + (e - c.inPoint) / c.speed)),
        })
      }
    }
    return out
  }

  removeRanges(ranges: { start: number; end: number }[], label: string) {
    const removed = this.history.apply(label, (d) => {
      const r = cutRanges(d, ranges)
      if (d.tracks.some((t) => t.kind === 'caption')) buildCaptions(d)
      return r
    })
    void this.player?.renderExact()
    return removed
  }

  // ── Library & brand (phase 5) ───────────────────────────────────
  /** Bring library assets into this project's document (and their thumbnails into the UI). */
  private adopt(assets: (Asset & { thumbnail?: string | null })[], d: Project) {
    for (const a of assets) {
      const { thumbnail: _t, ...asset } = a
      if (!d.assets[asset.id]) cmd.addAsset(d, asset)
    }
  }

  private afterAdopt(assets: (Asset & { thumbnail?: string | null })[]) {
    for (const a of assets) {
      if (a.thumbnail && !this.ui.getState().thumbs[a.id])
        this.ui.setState((u) => ({ thumbs: { ...u.thumbs, [a.id]: a.thumbnail! } }))
      void this.prepareAsset(a)
    }
  }

  /** Use a library asset in this project (optionally putting it on the timeline). */
  addFromLibrary(asset: Asset & { thumbnail?: string | null }, toTimeline = true) {
    const id = this.edit(`Add ${asset.name} from library`, (d) => {
      this.adopt([asset], d)
      return toTimeline
        ? cmd.insertAsset(d, asset.id, asset.kind === 'audio' ? { at: this.ui.getState().time } : {})
        : null
    })
    this.afterAdopt([asset])
    if (id) this.select([id], false)
    return id
  }

  /** Apply a brand kit (fetches its logo/intro/outro from the library first). */
  async applyBrandKit(kit: {
    id: string
    name: string
    data: {
      colors: string[]
      headingFont: string
      bodyFont: string
      voice: string
      logoAssetId: string | null
      introAssetId: string | null
      outroAssetId: string | null
      caption: { preset: CaptionStyle['preset']; highlight: string; color: string }
      watermark: {
        enabled: boolean
        position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
        opacity: number
        size: number
      }
    }
  }) {
    const k = kit.data
    const ids = [k.logoAssetId, k.introAssetId, k.outroAssetId].filter((x): x is string => !!x)
    const { getLibraryAssets } = await import('@/server/library')
    const assets = ids.length ? await getLibraryAssets({ data: { ids } }) : []
    const has = (id: string | null) => !!id && assets.some((a) => a.id === id)
    const changes = this.edit(`Apply brand kit ${kit.name}`, (d) => {
      this.adopt(assets, d)
      return cmd.applyBrand(d, {
        kitId: kit.id,
        name: kit.name,
        colors: k.colors,
        headingFont: k.headingFont,
        bodyFont: k.bodyFont,
        voice: k.voice,
        caption: k.caption,
        logo: k.watermark.enabled && has(k.logoAssetId) ? { assetId: k.logoAssetId!, ...k.watermark } : null,
        introAssetId: has(k.introAssetId) ? k.introAssetId : null,
        outroAssetId: has(k.outroAssetId) ? k.outroAssetId : null,
      })
    })
    this.afterAdopt(assets)
    return changes
  }

  /**
   * B-roll from the library: the AI picks moments in the transcript that a library clip or image
   * illustrates, and they're laid over the main video (muted, cover-fit, quick fades).
   */
  async addBroll(max = 4, mock = false) {
    const words = this.words()
    if (!words.length)
      return { error: 'Add captions or a transcript first, so the AI knows what is said when.' as const }
    const phrases: { s: number; e: number; t: string }[] = []
    let cur: typeof words = []
    const flush = () => {
      if (cur.length)
        phrases.push({ s: cur[0]!.start / 1e6, e: cur.at(-1)!.end / 1e6, t: cur.map((w) => w.text).join(' ') })
      cur = []
    }
    for (const w of words) {
      cur.push(w)
      if (/[.!?]$/.test(w.text) || cur.length >= 14) flush()
    }
    flush()
    const { pickBroll } = await import('@/server/ai-tools')
    const { getLibraryAssets } = await import('@/server/library')
    const { picks } = await pickBroll({ data: { phrases, max, mock } })
    if (!picks.length) return { error: 'No library media matched what is being said. Tag your clips to help.' as const }
    const assets = await getLibraryAssets({ data: { ids: [...new Set(picks.map((p) => p.assetId))] } })
    const total = projectDuration(this.doc)
    let added = 0
    this.edit(`Add ${picks.length} B-roll`, (d) => {
      this.adopt(assets, d)
      let track = d.tracks.find((t) => t.name === 'B-roll')
      if (!track) {
        track = {
          id: newId('trk'),
          kind: 'overlay',
          name: 'B-roll',
          muted: false,
          hidden: false,
          locked: false,
          clips: [],
        }
        const at = d.tracks.findIndex((t) => t.kind !== 'video')
        d.tracks.splice(at < 0 ? d.tracks.length : at, 0, track)
      }
      for (const p of picks) {
        const a = d.assets[p.assetId]
        if (!a) continue
        const start = Math.max(0, Math.round(p.start * 1e6))
        const len = Math.min(Math.round((p.end - p.start) * 1e6), total - start, a.kind === 'image' ? 6e6 : a.duration)
        if (len < 500_000 || !cmd.isFree(track, start, len)) continue
        const id = cmd.insertAsset(d, a.id, { at: start, trackId: track.id, overlay: true })
        const c = cmd.findClip(d, id)!.clip
        if (c.type !== 'media') continue
        c.duration = len
        c.fill = true
        c.muted = true
        c.transform = { ...c.transform, scale: 1 }
        c.fadeIn = Math.min(200_000, len / 4)
        c.fadeOut = Math.min(200_000, len / 4)
        c.name = `B-roll: ${a.name}`
        added++
      }
    })
    this.afterAdopt(assets)
    return { added }
  }

  // ── Creative (phase 4) ──────────────────────────────────────────
  /** Set while an assistant tool runs, so its edits are labelled as AI changes. */
  aiActive = false

  /** Run an undoable step, then refresh the paused preview. */
  edit<T>(label: string, fn: (d: Project) => T): T {
    const r = this.history.apply(this.aiActive ? `AI: ${label}` : label, fn, this.aiActive ? 'ai' : 'user')
    void this.player?.renderExact()
    return r
  }

  addSticker(sticker: string, color?: string) {
    const id = this.edit('Add sticker', (d) => cmd.addSticker(d, sticker, this.ui.getState().time, { color }))
    this.select([id])
    return id
  }

  /** Add a motion graphic from the catalog at the playhead (fitted inside the frame, off captions). */
  addMotion(template: string, params?: Record<string, unknown>) {
    const label = cmd.motionTemplate(template)?.label ?? 'graphic'
    const id = this.edit(`Add ${label}`, (d) => cmd.addMotion(d, template, this.ui.getState().time, { params }))
    if (id) this.select([id])
    return id
  }

  /** Picture-in-picture: put a video/image above the main track at the playhead. */
  addOverlay(assetId: string) {
    const a = this.doc.assets[assetId]
    if (!a || a.kind === 'audio') return
    const id = this.edit(`Add ${a.name} as overlay`, (d) =>
      cmd.insertAsset(d, assetId, { at: this.ui.getState().time, overlay: true }),
    )
    this.select([id])
  }

  /** The clip effects/filters/transitions apply to: the selection, else the main-track clip under the playhead. */
  targetClip() {
    const sel = this.selectedClip()
    if (sel?.clip.type === 'media' && this.doc.assets[sel.clip.assetId]?.kind !== 'audio') return sel.clip
    const t = this.ui.getState().time
    const main = this.doc.tracks.find((tr) => tr.kind === 'video')
    const c = main?.clips.find((x) => t >= x.start && t < clipEnd(x))
    return c?.type === 'media' ? c : null
  }

  /** Detect beats in an audio asset (on device) and store them; audio without a clear beat stores none. */
  async detectBeats(assetId: string) {
    const mono = await extractMono(await this.resolve(assetId), 11025)
    if (!mono) return { bpm: 0, count: 0, confidence: 0 }
    const r = cmd.detectBeats(mono, 11025)
    const clear = r.confidence >= cmd.MIN_BEAT_CONFIDENCE
    this.edit('Detect beats', (d) => cmd.setBeats(d, assetId, clear ? r.beats.map((b) => b * 1e6) : []))
    return { bpm: clear ? r.bpm : 0, count: clear ? r.beats.length : 0, confidence: r.confidence }
  }

  /** Make every cut on the main track land on a beat (detects beats in the music first if needed). */
  async beatSync(every = 1) {
    const audio = [
      ...new Set(
        this.doc.tracks
          .filter((t) => t.kind === 'audio')
          .flatMap((t) => t.clips)
          // Sound effects are never the music.
          .flatMap((c) => (c.type === 'media' && !cmd.isSfxAsset(c.assetId) ? [c.assetId] : [])),
      ),
    ]
    if (!audio.length) return { error: 'Add a music track first.' as const }
    // Voice-overs have transcripts; prefer the other audio tracks as the music.
    const music = audio.filter((id) => !this.doc.transcripts[id])
    const candidates = music.length ? music : audio
    for (const id of candidates) if (!this.doc.beats[id]) await this.detectBeats(id)
    const beats = cmd.timelineBeats(this.doc, candidates)
    if (!beats.length) return { error: 'No clear beat was found in the music.' as const }
    const changed = this.edit('Beat sync', (d) => cmd.snapCutsToBeats(d, beats, { every }))
    return { changed, beats: beats.length }
  }

  /** Where someone is talking on the timeline (transcript if available, else audio levels). */
  async voiceRanges(): Promise<{ start: number; end: number }[]> {
    const words = this.words()
    if (words.length) return words.map((w) => ({ start: w.start, end: w.end }))
    const out: { start: number; end: number }[] = []
    for (const t of this.doc.tracks) {
      if (t.kind === 'audio') continue
      for (const c of t.clips) {
        if (c.type !== 'media' || c.muted || !this.doc.assets[c.assetId]?.hasAudio) continue
        const rate = 8000
        const mono = await extractMono(await this.resolve(c.assetId), rate)
        if (!mono) continue
        const silences = detectSilences(mono, rate, { minSilenceSec: 0.35, keepSec: 0 }).map((r) => ({
          start: r.start * 1e6,
          end: r.end * 1e6,
        }))
        const asset = this.doc.assets[c.assetId]!
        for (const r of cmd.activeRanges(silences, asset.duration, 150_000)) {
          const s = Math.max(r.start, c.inPoint)
          const e = Math.min(r.end, c.inPoint + c.duration * c.speed)
          if (e <= s) continue
          out.push({ start: c.start + (s - c.inPoint) / c.speed, end: c.start + (e - c.inPoint) / c.speed })
        }
      }
    }
    return out
  }

  /** Lower music under speech. */
  async duckMusic(level = 0.25) {
    if (!this.doc.tracks.some((t) => t.kind === 'audio' && t.clips.length))
      return { error: 'Add a music track first.' as const }
    const voice = await this.voiceRanges()
    if (!voice.length) return { error: 'No speech was found to duck under.' as const }
    const n = this.edit('Duck music under voice', (d) => cmd.duckMusic(d, voice, level))
    return { clips: n, ranges: voice.length }
  }

  /** Follow the main subject (face) with a cover-fit pan so wide video works in a vertical frame. */
  async smartReframe(clipId: string, onProgress?: (p: number) => void) {
    const f = findClip(this.doc, clipId)
    if (f?.clip.type !== 'media') return { error: 'Select a video clip.' as const }
    const clip = f.clip
    const asset = this.doc.assets[clip.assetId]
    if (!asset || asset.kind === 'audio') return { error: 'Select a video or image clip.' as const }
    const n = asset.kind === 'image' ? 1 : Math.max(2, Math.min(60, Math.ceil(clip.duration / 500_000)))
    const samples: cmd.FocusSample[] = []
    let found = 0
    for (let i = 0; i < n; i++) {
      const rel = n === 1 ? 0 : Math.round((clip.duration * i) / (n - 1))
      const src = cmd.sourceTimeAt(clip, clip.start + Math.min(rel, clip.duration - 1))
      const frame = await this.frames.get(asset, src)
      onProgress?.((i + 1) / n)
      if (!frame) continue
      const pt = await focusPoint(frame.image, frame.width, frame.height, n === 1 ? 0.5 : i / (n - 1))
      if (pt) found++
      const prev = samples[samples.length - 1]
      samples.push({ t: rel, ...(pt ?? (prev ? { cx: prev.cx, cy: prev.cy } : { cx: 0.5, cy: 0.5 })) })
    }
    const keys = cmd.reframeKeyframes(samples, { width: asset.width, height: asset.height }, this.doc.canvas)
    this.edit('Smart reframe', (d) => cmd.applyReframe(d, clipId, keys))
    void this.player?.renderExact()
    return { faces: found, samples: n, keys: keys.x.length + keys.y.length }
  }

  /** Remove the background of a clip (person segmentation on device) or key out a colour. */
  async setBackground(clipId: string, bg: Parameters<typeof cmd.setBackground>[2]) {
    if (bg?.mode === 'remove') await prepareBackgroundRemoval()
    this.edit(bg ? (bg.mode === 'remove' ? 'Remove background' : 'Chroma key') : 'Restore background', (d) =>
      cmd.setBackground(d, clipId, bg),
    )
  }

  // ── Playback ────────────────────────────────────────────────────
  attachCanvas(canvas: HTMLCanvasElement) {
    this.player?.dispose()
    this.player = new Player({
      canvas,
      frames: this.frames,
      resolve: this.resolve,
      getProject: () => this.doc,
      onTime: (t) => this.ui.setState({ time: t }),
      onPlayingChange: (p) => this.ui.setState({ playing: p }),
    })
    this.player.time = this.ui.getState().time
    void this.player.renderExact()
    return () => {
      this.player?.dispose()
      this.player = null
    }
  }

  seek(us: number) {
    const t = Math.max(0, Math.min(us, projectDuration(this.doc)))
    this.ui.setState({ time: t })
    if (this.player) void this.player.seek(t)
  }

  stepFrames(n: number) {
    this.player?.pause()
    this.seek(this.ui.getState().time + (n * 1e6) / this.doc.canvas.fps)
  }

  togglePlay() {
    this.player?.toggle()
  }

  // ── Autosave ────────────────────────────────────────────────────
  private onDocChange() {
    if (this.access === 'view') {
      if (!this.ui.getState().playing) void this.player?.renderExact()
      return
    }
    if (this.history.revision === this.savedRevision) return
    if (!this.ui.getState().playing) void this.player?.renderExact()
    this.scheduleFaceScan()
    this.ui.setState({ save: 'unsaved' })
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => void this.saveNow(), 1200)
  }

  async saveNow(): Promise<void> {
    if (this.access === 'view') return
    if (this.saving) {
      await this.saving
      if (this.history.revision === this.savedRevision) return
    }
    if (this.saveTimer) clearTimeout(this.saveTimer)
    const doc = this.doc
    const rev = this.history.revision
    if (rev === this.savedRevision) return
    this.ui.setState({ save: 'saving' })
    this.saving = (async () => {
      try {
        const thumbnail = Date.now() - this.lastThumbAt > 15_000 ? await this.projectThumbnail(doc) : undefined
        const res = await saveProject({
          data: { id: doc.id, doc, baseRevision: this.revision, durationUs: projectDuration(doc), thumbnail },
        })
        if (!res.ok) {
          this.ui.setState({ save: 'conflict' })
          return
        }
        if (thumbnail !== undefined) this.lastThumbAt = Date.now()
        this.revision = res.revision
        this.savedRevision = rev
        this.ui.setState({ save: this.history.revision === rev ? 'saved' : 'unsaved' })
      } catch {
        this.ui.setState({ save: 'error' })
      } finally {
        this.saving = null
      }
    })()
    await this.saving
    if (this.history.revision !== this.savedRevision && this.ui.getState().save === 'unsaved') {
      this.saveTimer = setTimeout(() => void this.saveNow(), 800)
    }
  }

  /** Small JPEG of the first visible frame, for project cards. */
  private async projectThumbnail(doc: Project): Promise<string | null> {
    try {
      const t = Math.min(1e6, Math.max(0, projectDuration(doc) / 2))
      const w = 240
      const h = Math.round((w * doc.canvas.height) / doc.canvas.width)
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')!
      renderFrame(ctx, doc, t, await decodeFrames(doc, t, this.frames), { width: w, height: h })
      return await toDataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 }))
    } catch {
      return null
    }
  }

  async removeLocalBlob(assetId: string) {
    this.localBlobs.delete(assetId)
    await idbDel(blobKey(assetId)).catch(() => {})
  }

  dispose() {
    this.unsub()
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.player?.dispose()
    this.frames.dispose()
    for (const u of Object.values(this.ui.getState().strips)) URL.revokeObjectURL(u)
  }
}
