import * as cmd from '@frameloom/engine'
import { findClip, History, newId, projectDuration, renderFrame, sourceTimeAt, visualClipsAt } from '@frameloom/engine'
import {
  assetFromProbe,
  computePeaks,
  FrameStore,
  filmstrip,
  Player,
  type ProbeResult,
  probeFile,
  type SourceRef,
} from '@frameloom/engine/browser'
import type { Asset, Project } from '@frameloom/schema'
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval'
import { createStore } from 'zustand/vanilla'
import { createAssetUpload } from '@/server/assets'
import { saveProject } from '@/server/projects'

export type SaveState = 'saved' | 'saving' | 'unsaved' | 'error' | 'conflict'

export interface UploadState {
  assetId: string
  name: string
  progress: number
  status: 'probing' | 'uploading' | 'done' | 'error'
  error?: string
}

export interface EditorUI {
  time: number
  playing: boolean
  selection: string[]
  /** Pixels per second on the timeline. */
  zoom: number
  snap: boolean
  safeZones: boolean
  panel: 'media' | 'audio' | 'text' | 'clip'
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
    save: 'saved',
    uploads: {},
    thumbs: {},
    strips: {},
    peaks: {},
    assistantOpen: false,
  }))
  player: Player | null = null
  private revision: number
  private savedRevision: number
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private saving: Promise<void> | null = null
  private localBlobs = new Map<string, Blob>()
  private lastThumbAt = 0
  private unsub: () => void

  constructor(doc: Project, serverRevision: number) {
    this.history = new History(doc)
    this.revision = serverRevision
    this.savedRevision = this.history.revision
    this.frames = new FrameStore(this.resolve, 1280)
    this.unsub = this.history.subscribe(() => this.onDocChange())
    for (const a of Object.values(doc.assets)) void this.prepareAsset(a)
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
    if (a.kind === 'image' && !s.thumbs[a.id]) {
      const src = await this.resolve(a.id)
      const url = typeof src === 'string' ? src : URL.createObjectURL(src)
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
      const res = await createAssetUpload({
        data: {
          id: asset.id,
          projectId: this.doc.id,
          kind: asset.kind,
          name: asset.name,
          mime: asset.mime,
          size: asset.size,
          durationUs: asset.duration,
          width: asset.width,
          height: asset.height,
          hasAudio: asset.hasAudio,
          hasVideo: asset.hasVideo,
          thumbnail: thumbnail && thumbnail.length < 80_000 ? thumbnail : null,
        },
      })
      if (res.status === 'ready') {
        this.setUpload(asset.id, { status: 'done', progress: 1 })
        return
      }
      const parts: { partNumber: number; etag: string }[] = []
      const total = Math.max(1, Math.ceil(file.size / res.partSize))
      for (let i = 0; i < total; i++) {
        const chunk = file.slice(i * res.partSize, (i + 1) * res.partSize)
        const r = await fetch(`/api/media/${asset.id}?uploadId=${encodeURIComponent(res.uploadId!)}&part=${i + 1}`, {
          method: 'PUT',
          body: chunk,
        })
        if (!r.ok) throw new Error(`Upload failed (${r.status})`)
        parts.push(await r.json())
        this.setUpload(asset.id, { progress: (i + 1) / total })
      }
      const done = await fetch(`/api/media/${asset.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ uploadId: res.uploadId, parts }),
      })
      if (!done.ok) throw new Error(`Upload failed (${done.status})`)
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
    const id = this.history.apply('Add text', (d) => cmd.addText(d, { text, at: this.ui.getState().time, style }))
    this.select([id])
    void this.player?.renderExact()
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
    if (this.history.revision === this.savedRevision) return
    if (!this.ui.getState().playing) void this.player?.renderExact()
    this.ui.setState({ save: 'unsaved' })
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => void this.saveNow(), 1200)
  }

  async saveNow(): Promise<void> {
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
      const frames = new Map<string, Awaited<ReturnType<FrameStore['get']>>>()
      for (const { clip } of visualClipsAt(doc, t)) {
        if (clip.type === 'media')
          frames.set(clip.id, await this.frames.get(doc.assets[clip.assetId], sourceTimeAt(clip, t)))
      }
      renderFrame(ctx, doc, t, (c) => frames.get(c.id) ?? null, { width: w, height: h })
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
