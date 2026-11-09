import { formatTime, isSfxAsset } from '@frameloom/engine'
import { AlertTriangle, AudioLines, Layers, Library, Loader2, Music, Plus, Upload, Volume1 } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { LibraryPicker } from '@/features/media/library-picker'
import { cn } from '@/lib/utils'
import { useDoc, useEditor, useUI } from '../context'
import { SoundEffects } from './sound-effects'

export function MediaPanel({ kind }: { kind: 'visual' | 'audio' }) {
  const ed = useEditor()
  const { doc } = useDoc()
  const thumbs = useUI((s) => s.thumbs)
  const uploads = useUI((s) => s.uploads)
  const input = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  const [picking, setPicking] = useState(false)

  // Built-in sound effects are listed in their own section, not as project files.
  const assets = Object.values(doc.assets).filter(
    (a) => !isSfxAsset(a.id) && (kind === 'audio' ? a.kind === 'audio' : a.kind !== 'audio'),
  )
  const failed = Object.values(uploads).filter((u) => u.status === 'error')
  const pending = Object.values(uploads).filter((u) => u.status === 'probing')
  const used = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => (c.type === 'media' ? c.assetId : ''))))

  async function onFiles(list: FileList | null) {
    if (!list?.length) return
    const ids = await ed.importFiles([...list])
    if (ids.length) toast.success(`Imported ${ids.length} file${ids.length > 1 ? 's' : ''}`)
  }

  return (
    <section
      aria-label={kind === 'audio' ? 'Audio library' : 'Media library'}
      className={cn(
        'flex flex-1 flex-col gap-4 p-4',
        drag && 'bg-primary/5 outline-2 -outline-offset-4 outline-dashed outline-primary/50',
      )}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        void onFiles(e.dataTransfer.files)
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{kind === 'audio' ? 'Audio' : 'Media'}</h2>
        <div className="flex gap-1.5">
          {!ed.shared && (
            <Button size="xs" variant="ghost" onClick={() => setPicking(true)} data-testid="from-library">
              <Library />
              Library
            </Button>
          )}
          <Button size="xs" variant="secondary" onClick={() => input.current?.click()}>
            <Upload />
            Import
          </Button>
        </div>
        <LibraryPicker
          open={picking}
          onOpenChange={setPicking}
          kind={kind === 'audio' ? 'audio' : undefined}
          kinds={kind === 'audio' ? ['audio'] : ['video', 'image']}
          added={new Set(Object.keys(doc.assets))}
          title={kind === 'audio' ? 'Add audio from the library' : 'Add media from the library'}
          onPick={(a) => {
            ed.addFromLibrary(a)
            toast.success(`Added ${a.name}`)
          }}
        />
        <input
          ref={input}
          type="file"
          multiple
          hidden
          data-testid={kind === 'audio' ? 'audio-input' : 'media-input'}
          accept={kind === 'audio' ? 'audio/*' : 'video/*,image/*,audio/*'}
          onChange={(e) => {
            void onFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {!assets.length && !pending.length && (
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground hover:bg-accent/40"
        >
          <Upload className="size-5" />
          <span className="font-medium text-foreground">Drop files here or click to import</span>
          <span>{kind === 'audio' ? 'MP3, M4A, WAV, OGG' : 'MP4, MOV (H.264), WebM, JPG, PNG'}</span>
        </button>
      )}

      {failed.map((u) => (
        <div
          key={u.assetId}
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/40 p-2 text-xs text-destructive"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <b className="font-medium">{u.name}</b>: {u.error}
          </span>
        </div>
      ))}

      <div className={cn('grid gap-3', kind === 'audio' ? 'grid-cols-1' : 'grid-cols-2')} data-testid="asset-grid">
        {pending.map((u) => (
          <div
            key={u.assetId}
            className="flex h-[76px] items-center justify-center rounded-lg border text-xs text-muted-foreground"
          >
            Reading {u.name}…
          </div>
        ))}
        {assets.map((a) => {
          const up = uploads[a.id]
          return (
            <div key={a.id} className="group flex flex-col gap-1.5" data-testid="asset-card">
              <button
                type="button"
                onClick={() => ed.addToTimeline(a.id)}
                className={cn(
                  'relative overflow-hidden rounded-lg border bg-muted text-left',
                  kind === 'audio' ? 'flex h-12 items-center gap-3 px-3' : 'h-[76px]',
                )}
              >
                {/* The accessible name is built from visible text in order (voice control users say what they see). */}
                {kind === 'audio' ? (
                  <>
                    <Music className="size-4 text-track-music" />
                    <span className="truncate text-sm">
                      <span className="sr-only">Add </span>
                      {a.name}
                      <span className="sr-only"> to timeline </span>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="sr-only">Add {a.name} to timeline </span>
                    {thumbs[a.id] && <img src={thumbs[a.id]} alt="" className="size-full object-cover" />}
                  </>
                )}
                <span className="absolute right-1.5 bottom-1.5 rounded bg-black/65 px-1 font-mono text-[10px] text-white">
                  {a.kind === 'image' ? 'IMG' : formatTime(a.duration)}
                </span>
                {used.has(a.id) && kind !== 'audio' && (
                  <span className="absolute top-1.5 left-1.5 rounded bg-black/65 px-1 text-[10px] text-white">
                    In timeline
                  </span>
                )}
                <span className="absolute inset-0 hidden items-center justify-center bg-black/40 group-hover:flex">
                  <Plus className="size-5 text-white" />
                </span>
              </button>
              {kind !== 'audio' && (
                <div className="flex items-center gap-1">
                  <span className="min-w-0 flex-1 truncate text-xs text-sidebar-foreground">{a.name}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Add ${a.name} as overlay`}
                    title="Add as overlay (picture-in-picture)"
                    onClick={() => ed.addOverlay(a.id)}
                  >
                    <Layers />
                  </Button>
                </div>
              )}
              {kind === 'audio' && doc.beats[a.id] && (
                <span className="text-[11px] text-muted-foreground">{doc.beats[a.id]!.length} beats detected</span>
              )}
              {up && up.status === 'uploading' && (
                <Progress value={up.progress * 100} className="h-1" aria-label={`Uploading ${a.name}`} />
              )}
            </div>
          )
        })}
      </div>
      {kind === 'audio' && <SoundEffects />}
      {kind === 'audio' && <MusicTools />}
    </section>
  )
}

/** Beat sync and ducking: the two things people do with music under a talking video. */
function MusicTools() {
  const ed = useEditor()
  const { doc } = useDoc()
  const [busy, setBusy] = useState<null | 'beats' | 'duck'>(null)
  const hasMusic = doc.tracks.some(
    (t) => t.kind === 'audio' && t.clips.some((c) => c.type === 'media' && !isSfxAsset(c.assetId)),
  )
  const ducked = doc.tracks.some(
    (t) => t.kind === 'audio' && t.clips.some((c) => c.type === 'media' && c.volumeEnvelope.length),
  )
  const run = async (kind: 'beats' | 'duck', fn: () => Promise<void>) => {
    setBusy(kind)
    try {
      await fn()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="mt-auto flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
      <h3 className="text-xs font-medium text-muted-foreground">Music tools</h3>
      <Button
        variant="ai"
        size="sm"
        disabled={!hasMusic || busy !== null}
        data-testid="beat-sync"
        onClick={() =>
          run('beats', async () => {
            const r = await ed.beatSync()
            if ('error' in r) toast.error(r.error)
            else
              toast.success(
                r.changed
                  ? `Synced ${r.changed} cut${r.changed === 1 ? '' : 's'} to the beat`
                  : `Found ${r.beats} beats; cuts already on the beat`,
                { action: { label: 'Undo', onClick: () => ed.undo() } },
              )
          })
        }
      >
        {busy === 'beats' ? <Loader2 className="animate-spin" /> : <AudioLines />}
        Sync cuts to the beat
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={!hasMusic || busy !== null}
        data-testid="duck-music"
        onClick={() =>
          run('duck', async () => {
            const r = await ed.duckMusic()
            if ('error' in r) toast.error(r.error)
            else
              toast.success(`Music lowered under ${r.ranges} stretches of speech`, {
                action: { label: 'Undo', onClick: () => ed.undo() },
              })
          })
        }
      >
        {busy === 'duck' ? <Loader2 className="animate-spin" /> : <Volume1 />}
        {ducked ? 'Re-duck music under voice' : 'Duck music under voice'}
      </Button>
      {!hasMusic && <p className="text-xs text-muted-foreground">Add a song to the timeline to use these.</p>}
    </div>
  )
}
