import { formatTime } from '@frameloom/engine'
import type { Asset, CaptionPreset, Transcript } from '@frameloom/schema'
import { CAPTION_PRESETS } from '@frameloom/schema'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Check, Film, Library, Loader2, RotateCcw, Scissors, Sparkles, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { Page, PageHeader } from '@/components/app/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { aiMock, phrasesFromWords, transcribeAsset } from '@/features/ai-tools/common'
import { buildShorts } from '@/features/ai-tools/shorts'
import { type JobResult, startJob, useJobs } from '@/features/jobs/store'
import { AssetThumb, LibraryPicker } from '@/features/media/library-picker'
import { uploadToLibrary } from '@/features/media/uploader'
import { InProjectBar, useProject, useProjectKit } from '@/features/projects/in-project'
import { cn } from '@/lib/utils'
import { createProjectFromDoc, findHighlights, type Highlight } from '@/server/ai-tools'
import { listBrandKits } from '@/server/brand'
import { getLibraryAssets, type LibraryAsset } from '@/server/library'
import { createFolder } from '@/server/projects'

export const Route = createFileRoute('/_app/ai/shorts')({
  /** `folder`: the project to save the shorts in (its brand kit is preselected). */
  validateSearch: z.object({ folder: z.string().optional() }),
  head: () => ({ meta: [{ title: 'Long video to shorts · Frameloom' }] }),
  component: Shorts,
})

const LENGTHS = {
  short: { label: '15–30 s', min: 15, max: 30 },
  medium: { label: '30–60 s', min: 30, max: 60 },
  long: { label: '60–90 s', min: 60, max: 90 },
} as const
type LengthKey = keyof typeof LENGTHS

interface ShortsState {
  source: (Asset & { thumbnail: string | null }) | null
  transcript: Transcript | null
  highlights: (Highlight & { selected: boolean })[]
  jobId: string | null
  created: JobResult[]
}
/** Lives outside the page so a running job and its results survive navigation. */
const store = createStore<ShortsState>(() => ({
  source: null,
  transcript: null,
  highlights: [],
  jobId: null,
  created: [],
}))

const PRESET_LABEL: Record<CaptionPreset, string> = {
  'bold-pop': 'Bold Pop',
  karaoke: 'Karaoke',
  minimal: 'Minimal',
  boxed: 'Boxed',
  neon: 'Neon',
  typewriter: 'Typewriter',
}

function Shorts() {
  const s = useStore(store)
  const { jobs } = useJobs()
  const job = jobs.find((j) => j.id === s.jobId)
  const running = job?.status === 'running'
  const [picking, setPicking] = useState(false)
  const [uploading, setUploading] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [count, setCount] = useState('5')
  const [length, setLength] = useState<LengthKey>('short')
  const [preset, setPreset] = useState<CaptionPreset>('bold-pop')
  const [reframe, setReframe] = useState(true)
  const [kitId, setKitId] = useState<string>('none')
  const { data: kits } = useQuery({ queryKey: ['brand-kits'], queryFn: () => listBrandKits() })
  const project = useProject(Route.useSearch().folder)
  useProjectKit(project, kitId, setKitId)

  const choose = (a: Asset & { thumbnail: string | null }) =>
    store.setState({ source: a, transcript: null, highlights: [], created: [] })

  async function upload(file: File) {
    try {
      setUploading(0)
      const a = await uploadToLibrary(file, setUploading)
      const [full] = await getLibraryAssets({ data: { ids: [a.id] } })
      if (full) choose(full)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setUploading(null)
    }
  }

  function find() {
    const src = s.source
    if (!src) return
    const L = LENGTHS[length]
    const { id } = startJob('shorts', `Finding shorts in ${src.name}`, async (ctl) => {
      const transcript =
        store.getState().transcript ??
        (await transcribeAsset(src.id, { onProgress: (p, stage) => ctl.progress(p * 0.8, stage) }))
      store.setState({ transcript })
      const phrases = phrasesFromWords(transcript.words)
      if (!phrases.length) throw new Error('No speech was found in this video')
      ctl.progress(0.85, 'Finding the best moments…')
      const highlights = await findHighlights({
        data: { phrases, count: Number(count), minSec: L.min, maxSec: L.max, mock: aiMock() },
      })
      if (!highlights.length) throw new Error('No good standalone moments were found. Try a shorter length.')
      store.setState({ highlights: highlights.map((h) => ({ ...h, selected: true })) })
      return [{ label: `Review ${highlights.length} moments`, href: '/ai/shorts' }]
    })
    store.setState({ jobId: id, created: [] })
  }

  function create() {
    const src = s.source
    const picked = s.highlights.filter((h) => h.selected)
    if (!src || !s.transcript || !picked.length) return
    const kit = kits?.find((k) => k.id === kitId)
    const { id, done } = startJob('shorts', `Creating ${picked.length} shorts from ${src.name}`, async (ctl) => {
      const brandAssetIds = kit
        ? [kit.data.logoAssetId, kit.data.introAssetId, kit.data.outroAssetId].filter((x): x is string => !!x)
        : []
      const brandAssets = brandAssetIds.length ? await getLibraryAssets({ data: { ids: brandAssetIds } }) : []
      const has = (x: string | null) => !!x && brandAssets.some((a) => a.id === x)
      const built = await buildShorts(
        src,
        s.transcript!,
        picked,
        {
          aspect: '9:16',
          captionPreset: preset,
          reframe,
          brandAssets: brandAssets.map(({ thumbnail: _t, ...a }) => a),
          brand: kit
            ? {
                kitId: kit.id,
                name: kit.name,
                colors: kit.data.colors,
                headingFont: kit.data.headingFont,
                bodyFont: kit.data.bodyFont,
                voice: kit.data.voice,
                caption: { ...kit.data.caption, preset },
                logo:
                  kit.data.watermark.enabled && has(kit.data.logoAssetId)
                    ? { assetId: kit.data.logoAssetId!, ...kit.data.watermark }
                    : null,
                introAssetId: has(kit.data.introAssetId) ? kit.data.introAssetId : null,
                outroAssetId: has(kit.data.outroAssetId) ? kit.data.outroAssetId : null,
              }
            : null,
        },
        (p, stage) => ctl.progress(p * 0.85, stage),
        ctl.signal,
      )
      ctl.progress(0.88, 'Saving videos…')
      // Into the project it was started from, or a new project named after the source.
      const folder = project
        ? { id: project.id }
        : await createFolder({
            data: { name: `Shorts · ${src.name.replace(/\.[^.]+$/, '')}`.slice(0, 60), brandKitId: kit?.id ?? null },
          })
      const results: JobResult[] = []
      for (const [i, b] of built.entries()) {
        const { id: pid } = await createProjectFromDoc({
          data: { doc: b.doc, folderId: folder.id, durationUs: b.durationUs, thumbnail: b.thumbnail },
        })
        results.push({ label: b.doc.name, href: `/edit/${pid}` })
        ctl.progress(0.88 + (0.12 * (i + 1)) / built.length, `Saved ${i + 1} of ${built.length}`)
      }
      results.push({ label: 'Open project', href: `/projects?folder=${folder.id}` })
      return results
    })
    store.setState({ jobId: id })
    done.then((created) => store.setState({ created })).catch(() => {})
  }

  const selected = s.highlights.filter((h) => h.selected).length

  return (
    <Page>
      <PageHeader
        title="Long video to shorts"
        description="Find the best standalone moments in a long recording and turn them into vertical shorts with captions."
      />
      <InProjectBar project={project} />

      {/* 1. Source */}
      <section className="grid gap-4 rounded-xl border bg-card p-5 lg:grid-cols-[1fr_auto]">
        <div className="flex items-center gap-4">
          <span className="grid h-20 w-36 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted">
            {s.source ? <AssetThumb a={s.source} /> : <Film className="size-6 text-muted-foreground" />}
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">1 · Long recording</span>
            {s.source ? (
              <>
                <span className="truncate font-medium" data-testid="shorts-source">
                  {s.source.name}
                </span>
                <span className="text-sm text-muted-foreground">
                  {formatTime(s.source.duration)} ·{' '}
                  {s.transcript ? `${s.transcript.words.length} words transcribed` : 'not transcribed yet'}
                </span>
              </>
            ) : (
              <span className="text-sm text-muted-foreground">
                Choose a podcast, interview, talk or stream recording (video or audio).
              </span>
            )}
            {uploading !== null && (
              <Progress aria-label="Upload progress" value={uploading * 100} className="h-1 w-48" />
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setPicking(true)} disabled={running} data-testid="shorts-pick">
            <Library />
            From library
          </Button>
          <Button variant="outline" onClick={() => input.current?.click()} disabled={running || uploading !== null}>
            <Upload />
            Upload
          </Button>
          <input
            ref={input}
            type="file"
            hidden
            accept="video/*,audio/*"
            data-testid="shorts-input"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void upload(f)
              e.target.value = ''
            }}
          />
        </div>
      </section>

      {/* 2. Options */}
      <section className="flex flex-wrap items-end gap-4 rounded-xl border bg-card p-5">
        <span className="w-full text-xs font-medium text-muted-foreground">2 · What to make</span>
        <div className="grid gap-1.5">
          <Label>How many</Label>
          <Select value={count} onValueChange={setCount}>
            <SelectTrigger className="w-28" aria-label="Number of shorts">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {['3', '5', '8'].map((n) => (
                <SelectItem key={n} value={n}>
                  {n} shorts
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label>Length</Label>
          <Select value={length} onValueChange={(v) => setLength(v as LengthKey)}>
            <SelectTrigger className="w-32" aria-label="Short length">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(LENGTHS) as LengthKey[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {LENGTHS[k].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label>Captions</Label>
          <Select value={preset} onValueChange={(v) => setPreset(v as CaptionPreset)}>
            <SelectTrigger className="w-32" aria-label="Caption style">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CAPTION_PRESETS.map((p) => (
                <SelectItem key={p} value={p}>
                  {PRESET_LABEL[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label>Brand kit</Label>
          <Select value={kitId} onValueChange={setKitId}>
            <SelectTrigger className="w-40" aria-label="Brand kit">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              {kits?.map((k) => (
                <SelectItem key={k.id} value={k.id}>
                  {k.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex h-9 items-center gap-2 text-sm">
          <Switch id="shorts-reframe" checked={reframe} onCheckedChange={setReframe} />
          <Label htmlFor="shorts-reframe" className="font-normal">
            Follow the speaker (smart reframe)
          </Label>
        </div>
        <div className="flex-1" />
        <Button variant="ai-solid" onClick={find} disabled={!s.source || running} data-testid="find-highlights">
          {running && !s.highlights.length ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {s.highlights.length ? 'Find again' : 'Find the best moments'}
        </Button>
      </section>

      {job && (job.status === 'running' || job.status === 'error') && (
        <div className="flex flex-col gap-2 rounded-xl border p-4" data-testid="shorts-progress">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              {job.status === 'running' && <Loader2 className="size-4 animate-spin text-ai" />}
              {job.status === 'error' ? <span className="text-destructive">{job.error}</span> : job.stage}
            </span>
            {job.status === 'running' && <span className="font-mono text-xs">{Math.round(job.progress * 100)}%</span>}
          </div>
          {job.status === 'running' && (
            <Progress aria-label="Finding highlights progress" value={job.progress * 100} className="h-1.5" />
          )}
          {job.status === 'running' && (
            <span className="text-xs text-muted-foreground">
              Runs on this device. You can use other pages; progress stays in Activity.
            </span>
          )}
        </div>
      )}

      {/* 3. Review */}
      {s.highlights.length > 0 && (
        <section className="flex flex-col gap-4" aria-label="Moments">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold">3 · Pick your shorts</h2>
            <Badge variant="secondary">{selected} selected</Badge>
            <div className="flex-1" />
            <Button onClick={create} disabled={!selected || running} data-testid="create-shorts">
              {running && s.highlights.length ? <Loader2 className="animate-spin" /> : <Scissors />}
              Create {selected} short{selected === 1 ? '' : 's'}
            </Button>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="highlights">
            {s.highlights.map((h, i) => (
              <HighlightCard
                key={`${h.start}-${h.end}`}
                h={h}
                i={i}
                assetId={s.source!.id}
                audio={s.source!.kind === 'audio'}
              />
            ))}
          </div>
        </section>
      )}

      {s.created.length > 0 && (
        <section
          className="flex flex-col gap-3 rounded-xl border border-success/40 bg-success/5 p-5"
          data-testid="shorts-created"
        >
          <span className="flex items-center gap-2 font-medium">
            <Check className="size-4 text-success" />
            {s.created.length - 1} shorts created
          </span>
          <div className="flex flex-wrap gap-2">
            {s.created.map((r) => (
              <Button key={r.href} variant="outline" size="sm" asChild>
                <Link to={r.href}>{r.label}</Link>
              </Button>
            ))}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => store.setState({ source: null, transcript: null, highlights: [], created: [], jobId: null })}
          >
            <RotateCcw />
            Start over
          </Button>
        </section>
      )}

      <LibraryPicker
        open={picking}
        onOpenChange={setPicking}
        kinds={['video', 'audio']}
        title="Choose a long video or podcast"
        onPick={(a: LibraryAsset) => choose(a)}
      />
    </Page>
  )
}

function HighlightCard({
  h,
  i,
  assetId,
  audio,
}: {
  h: Highlight & { selected: boolean }
  i: number
  assetId: string
  audio?: boolean
}) {
  const video = useRef<HTMLVideoElement>(null)
  const update = (patch: Partial<Highlight & { selected: boolean }>) =>
    store.setState((s) => ({ highlights: s.highlights.map((x, j) => (j === i ? { ...x, ...patch } : x)) }))
  return (
    <div
      className={cn('flex flex-col gap-3 rounded-xl border bg-card p-3', h.selected && 'border-primary/50')}
      data-testid="highlight"
    >
      <div className="relative overflow-hidden rounded-lg bg-black">
        {audio ? (
          <div className="flex aspect-video w-full flex-col justify-end gap-3 bg-[linear-gradient(135deg,#1e293b,#111827)] p-3 pt-10">
            <p className="line-clamp-3 text-center text-lg font-bold text-white">{h.title}</p>
            {/* biome-ignore lint/a11y/useMediaCaption: preview of the user's own recording */}
            <audio
              src={`/api/media/${assetId}#t=${h.start},${h.end}`}
              controls
              preload="metadata"
              className="w-full"
              onTimeUpdate={(e) => {
                if (e.currentTarget.currentTime > h.end) e.currentTarget.pause()
              }}
            />
          </div>
        ) : (
          // biome-ignore lint/a11y/useMediaCaption: preview of the user's own footage
          <video
            ref={video}
            src={`/api/media/${assetId}#t=${h.start},${h.end}`}
            className="aspect-video w-full object-cover"
            controls
            preload="metadata"
            onTimeUpdate={(e) => {
              if (e.currentTarget.currentTime > h.end) e.currentTarget.pause()
            }}
          />
        )}
        <Badge variant="overlay" className="absolute top-2 left-2 font-mono">
          {formatTime(h.start * 1e6)}–{formatTime(h.end * 1e6)} · {Math.round(h.end - h.start)}s
        </Badge>
        <Badge variant="ai" className="absolute top-2 right-2 bg-black/70" data-testid="highlight-score">
          {Math.round(h.score)}
        </Badge>
      </div>
      <div className="flex items-start gap-2">
        <Checkbox
          checked={h.selected}
          onCheckedChange={(v) => update({ selected: v === true })}
          aria-label={`Use moment ${i + 1}`}
          className="mt-2.5"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Input
            value={h.title}
            onChange={(e) => update({ title: e.target.value })}
            aria-label={`Title for moment ${i + 1}`}
            className="font-medium"
          />
          {h.hook && <p className="line-clamp-2 text-sm text-muted-foreground">“{h.hook}”</p>}
          {h.reason && <p className="text-xs text-muted-foreground">{h.reason}</p>}
        </div>
      </div>
    </div>
  )
}
