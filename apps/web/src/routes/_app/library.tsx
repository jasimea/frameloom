import { formatTime, newId } from '@frameloom/engine'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  ChevronDown,
  ChevronRight,
  FileAudio,
  Image as ImageIcon,
  Loader2,
  Music,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Page, PageHeader } from '@/components/app/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { uploadToLibrary } from '@/features/media/uploader'
import { timeAgo } from '@/features/projects/project-card'
import { cn } from '@/lib/utils'
import {
  deleteAsset,
  deleteUnusedGeneratedFiles,
  generatedSummary,
  getAssetDetail,
  type LibraryAsset,
  listLibrary,
  updateAsset,
} from '@/server/library'

export const Route = createFileRoute('/_app/library')({
  head: () => ({ meta: [{ title: 'Library · Frameloom' }] }),
  component: Library,
})

type Kind = 'all' | 'video' | 'audio' | 'image'
const KINDS: { id: Kind; label: string }[] = [
  { id: 'all', label: 'All media' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'image', label: 'Images' },
]

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

type PendingUpload = { id: string; name: string; progress: number; error?: string }

/** Probe and upload files straight into the workspace library. */
export function useLibraryUpload(onDone: () => void) {
  const [uploads, setUploads] = useState<PendingUpload[]>([])
  const set = (id: string, patch: Partial<PendingUpload>) =>
    setUploads((u) => u.map((x) => (x.id === id ? { ...x, ...patch } : x)))
  async function upload(files: File[]) {
    let ok = 0
    for (const file of files) {
      const id = newId('ast')
      setUploads((u) => [...u, { id, name: file.name, progress: 0 }])
      try {
        await uploadToLibrary(file, (progress) => set(id, { progress }))
        ok++
        setUploads((u) => u.filter((x) => x.id !== id))
      } catch (e) {
        set(id, { error: e instanceof Error ? e.message : 'Upload failed' })
      }
    }
    if (ok) toast.success(`Added ${ok} file${ok > 1 ? 's' : ''} to the library`)
    onDone()
  }
  return { uploads, upload, dismiss: (id: string) => setUploads((u) => u.filter((x) => x.id !== id)) }
}

export function KindIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = kind === 'video' ? Video : kind === 'audio' ? Music : ImageIcon
  return <Icon className={className} />
}

function Library() {
  const qc = useQueryClient()
  const [kind, setKind] = useState<Kind>('all')
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDq(q), 250)
    return () => clearTimeout(t)
  }, [q])
  const [openId, setOpenId] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // "mine": what people uploaded; "generated": files the app made for a video (AI voiceovers).
  const [view, setView] = useState<'mine' | 'generated'>('mine')
  const filters = {
    kind: kind === 'all' ? undefined : kind,
    q: dq || undefined,
    generated: view === 'generated' ? ('only' as const) : ('exclude' as const),
  }
  const { data, isLoading } = useQuery({
    queryKey: ['library', filters],
    queryFn: () => listLibrary({ data: filters }),
  })
  const { data: gen } = useQuery({ queryKey: ['library', 'generated-summary'], queryFn: () => generatedSummary() })
  const refresh = () => qc.invalidateQueries({ queryKey: ['library'] })
  const { uploads, upload, dismiss } = useLibraryUpload(() => void refresh())

  return (
    <Page>
      <PageHeader
        title="Library"
        description={
          view === 'generated'
            ? 'Files the app made for your videos, like AI voiceovers, grouped by video. They are deleted with their video.'
            : 'Your media in this workspace. Use it in any video.'
        }
        actions={
          <>
            <Button onClick={() => input.current?.click()} data-testid="library-upload">
              <Upload />
              Upload
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              accept="video/*,image/*,audio/*"
              data-testid="library-input"
              onChange={(e) => {
                if (e.target.files?.length) void upload([...e.target.files])
                e.target.value = ''
              }}
            />
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Media type">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              role="tab"
              aria-selected={kind === k.id}
              onClick={() => setKind(k.id)}
              className={cn(
                'h-8 rounded-full border px-3 text-sm transition-colors hover:bg-accent',
                kind === k.id ? 'border-primary/50 bg-primary/10 text-primary-text' : 'text-muted-foreground',
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
        {(gen?.total ?? 0) > 0 && (
          <button
            type="button"
            aria-pressed={view === 'generated'}
            onClick={() => setView(view === 'generated' ? 'mine' : 'generated')}
            data-testid="show-generated"
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors hover:bg-accent',
              view === 'generated' ? 'border-primary/50 bg-primary/10 text-primary-text' : 'text-muted-foreground',
            )}
          >
            <Sparkles className="size-3.5" />
            AI-generated
            <span className="text-xs opacity-70">{gen?.total}</span>
          </button>
        )}
        <div className="flex-1" />
        <label className="flex h-9 w-full max-w-xs items-center gap-2 rounded-md border border-input px-3 text-muted-foreground">
          <Search className="size-4" />
          <span className="sr-only">Search media</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search names and tags"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
          />
        </label>
      </div>

      {uploads.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border p-3" data-testid="library-uploads">
          {uploads.map((u) => (
            <div key={u.id} className="flex items-center gap-3 text-sm">
              {u.error ? <X className="size-4 text-destructive" /> : <Loader2 className="size-4 animate-spin" />}
              <span className="w-48 truncate">{u.name}</span>
              {u.error ? (
                <span className="flex-1 text-destructive">{u.error}</span>
              ) : (
                <Progress aria-label="Upload progress" value={u.progress * 100} className="h-1.5 flex-1" />
              )}
              {u.error && (
                <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => dismiss(u.id)}>
                  <X />
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      <section
        aria-label="Media"
        className={cn('rounded-xl', drag && 'outline-2 outline-offset-4 outline-dashed outline-primary/60')}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          if (e.dataTransfer.files.length) void upload([...e.dataTransfer.files])
        }}
      >
        {isLoading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-40 rounded-xl" />
            ))}
          </div>
        ) : data?.length && view === 'generated' ? (
          <GeneratedGroups items={data} onOpen={setOpenId} onChanged={() => void refresh()} />
        ) : data?.length ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" data-testid="library-grid">
            {data.map((a) => (
              <AssetCard key={a.id} a={a} onOpen={() => setOpenId(a.id)} />
            ))}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="grid w-full place-items-center gap-2 rounded-xl border border-dashed p-12 text-center hover:bg-accent/30"
            data-testid="empty-library"
          >
            <Upload className="size-6 text-muted-foreground" />
            <span className="font-medium">
              {q || kind !== 'all'
                ? 'Nothing matches'
                : view === 'generated'
                  ? 'No AI-generated files'
                  : 'Your library is empty'}
            </span>
            <span className="text-sm text-muted-foreground">
              Drop files here or click to upload. Media you import in the editor shows up here too.
            </span>
          </button>
        )}
      </section>

      <AssetSheet id={openId} onClose={() => setOpenId(null)} onChanged={() => void refresh()} />
    </Page>
  )
}

/** Generated files grouped under the video that uses them; files no video uses, with a clean-up. */
function GeneratedGroups({
  items,
  onOpen,
  onChanged,
}: {
  items: LibraryAsset[]
  onOpen: (id: string) => void
  onChanged: () => void
}) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const groups = new Map<string, { video: { id: string; name: string } | null; files: LibraryAsset[] }>()
  for (const a of items) {
    const v = a.usedIn[0] ?? null
    const key = v?.id ?? 'unused'
    const g = groups.get(key) ?? { video: v, files: [] }
    g.files.push(a)
    groups.set(key, g)
  }
  const list = [...groups.values()].sort((a, b) => (a.video ? 1 : 0) - (b.video ? 1 : 0))
  const clean = useMutation({
    mutationFn: () => deleteUnusedGeneratedFiles(),
    onSuccess: (r) => {
      toast.success(r.count ? `Deleted ${r.count} unused file${r.count > 1 ? 's' : ''}` : 'Nothing to delete yet')
      onChanged()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not delete'),
  })
  return (
    <div className="flex flex-col gap-3" data-testid="generated-groups">
      {list.map(({ video, files }) => {
        const key = video?.id ?? 'unused'
        const expanded = open.has(key)
        const total = files.reduce((n, f) => n + f.duration, 0)
        const kinds = [...new Set(files.map((f) => (f.tags.includes('voiceover') ? 'voiceover' : f.kind)))]
        return (
          <section key={key} className="rounded-xl border" data-testid="generated-group">
            <div className="flex items-center gap-3 p-3">
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={`${expanded ? 'Hide' : 'Show'} files for ${video?.name ?? 'unused files'}`}
                onClick={() =>
                  setOpen((s) => {
                    const n = new Set(s)
                    if (n.has(key)) n.delete(key)
                    else n.add(key)
                    return n
                  })
                }
                className="grid size-8 place-items-center rounded-md hover:bg-accent"
              >
                {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              </button>
              <div className="flex min-w-0 flex-1 flex-col">
                {video ? (
                  <Link
                    to="/edit/$projectId"
                    params={{ projectId: video.id }}
                    className="truncate font-medium hover:underline"
                  >
                    {video.name}
                  </Link>
                ) : (
                  <span className="font-medium">Not used by any video</span>
                )}
                <span className="text-xs text-muted-foreground">
                  {files.length} {kinds.length === 1 ? `${kinds[0]}${files.length > 1 ? 's' : ''}` : 'files'}
                  {total > 0 && ` · ${formatTime(total)}`}
                  {!video && ' · deleted automatically after 30 days'}
                </span>
              </div>
              {!video && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => clean.mutate()}
                  disabled={clean.isPending}
                  data-testid="delete-unused-generated"
                >
                  <Trash2 />
                  Delete unused
                </Button>
              )}
            </div>
            {expanded && (
              <ul className="flex flex-col border-t">
                {files.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      onClick={() => onOpen(f.id)}
                      className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-accent/40"
                      aria-label={`Open ${f.name}`}
                    >
                      <KindIcon kind={f.kind} className="size-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{f.name}</span>
                      {f.kind !== 'image' && (
                        <span className="font-mono text-xs text-muted-foreground">{formatTime(f.duration)}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}

function AssetCard({ a, onOpen }: { a: LibraryAsset; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex min-w-0 flex-col gap-2 text-left"
      data-testid="library-card"
      aria-label={`Open ${a.name}`}
    >
      <span className="relative grid h-28 w-full place-items-center overflow-hidden rounded-xl border bg-muted">
        {a.thumbnail ? (
          <img src={a.thumbnail} alt="" className="size-full object-cover transition-transform group-hover:scale-105" />
        ) : (
          <KindIcon kind={a.kind} className="size-6 text-muted-foreground" />
        )}
        <span className="absolute top-1.5 left-1.5">
          <Badge variant="overlay" className="h-5 gap-1 px-1.5 text-[10px] capitalize">
            <KindIcon kind={a.kind} className="size-3" />
            {a.kind}
          </Badge>
        </span>
        {a.kind !== 'image' && (
          <span className="absolute right-1.5 bottom-1.5 rounded bg-black/65 px-1 font-mono text-[10px] text-white">
            {formatTime(a.duration)}
          </span>
        )}
      </span>
      <span className="truncate text-sm font-medium">{a.name}</span>
      <span className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {a.uses ? `Used in ${a.uses}` : 'Not used yet'}
        {a.tags.slice(0, 2).map((t) => (
          <Badge key={t} variant="secondary" className="h-4 px-1.5 text-[10px]">
            {t}
          </Badge>
        ))}
      </span>
    </button>
  )
}

function AssetSheet({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const qc = useQueryClient()
  const { data: a } = useQuery({
    queryKey: ['asset', id],
    queryFn: () => getAssetDetail({ data: { id: id! } }),
    enabled: !!id,
  })
  const [name, setName] = useState('')
  const [tag, setTag] = useState('')
  useEffect(() => setName(a?.name ?? ''), [a?.name])
  const save = useMutation({
    mutationFn: (patch: { name?: string; tags?: string[] }) => updateAsset({ data: { id: id!, ...patch } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['asset', id] })
      onChanged()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save'),
  })
  const remove = useMutation({
    mutationFn: () => deleteAsset({ data: { id: id! } }),
    onSuccess: () => {
      toast.success('Deleted from the library')
      onChanged()
      onClose()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not delete'),
  })
  const src = id ? `/api/media/${id}` : ''
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-md" data-testid="asset-sheet">
        <SheetHeader>
          <SheetTitle className="truncate pr-6">{a?.name ?? 'Loading…'}</SheetTitle>
          <SheetDescription>{a ? `Uploaded by ${a.uploader} ${timeAgo(a.createdAt)}` : ' '}</SheetDescription>
        </SheetHeader>
        {a && (
          <div className="flex flex-col gap-6 px-4 pb-6">
            <div className="grid min-h-40 place-items-center overflow-hidden rounded-xl border bg-black">
              {a.kind === 'video' ? (
                // biome-ignore lint/a11y/useMediaCaption: user media preview
                <video src={src} controls className="max-h-64 w-full" poster={a.thumbnail ?? undefined} />
              ) : a.kind === 'audio' ? (
                <div className="flex w-full flex-col items-center gap-3 p-6">
                  <FileAudio className="size-8 text-muted-foreground" />
                  {/* biome-ignore lint/a11y/useMediaCaption: user media preview */}
                  <audio src={src} controls className="w-full" />
                </div>
              ) : (
                <img src={src} alt={a.name} className="max-h-64 object-contain" />
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Type</dt>
              <dd className="capitalize">{a.kind}</dd>
              <dt className="text-muted-foreground">Size</dt>
              <dd>{formatBytes(a.size)}</dd>
              {a.width > 0 && (
                <>
                  <dt className="text-muted-foreground">Resolution</dt>
                  <dd>
                    {a.width} × {a.height}
                  </dd>
                </>
              )}
              {a.kind !== 'image' && (
                <>
                  <dt className="text-muted-foreground">Duration</dt>
                  <dd>{formatTime(a.duration, true)}</dd>
                </>
              )}
            </dl>
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (name.trim() && name !== a.name) save.mutate({ name: name.trim() })
              }}
            >
              <Label htmlFor="asset-name">Name</Label>
              <div className="flex gap-2">
                <Input id="asset-name" value={name} onChange={(e) => setName(e.target.value)} />
                <Button type="submit" variant="outline" disabled={name === a.name}>
                  Save
                </Button>
              </div>
            </form>
            <div className="grid gap-2">
              <Label htmlFor="asset-tag">Tags</Label>
              <div className="flex flex-wrap gap-1.5" data-testid="asset-tags">
                {a.tags.map((t) => (
                  <Badge key={t} variant="secondary" className="gap-1 pr-1">
                    {t}
                    <button
                      type="button"
                      aria-label={`Remove tag ${t}`}
                      onClick={() => save.mutate({ tags: a.tags.filter((x) => x !== t) })}
                      className="rounded-sm hover:bg-background/60"
                    >
                      <X className="size-3" />
                    </button>
                  </Badge>
                ))}
                {!a.tags.length && <span className="text-xs text-muted-foreground">No tags yet</span>}
              </div>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  const t = tag.trim().toLowerCase()
                  if (t && !a.tags.includes(t)) save.mutate({ tags: [...a.tags, t] })
                  setTag('')
                }}
              >
                <Input
                  id="asset-tag"
                  placeholder="Add a tag, e.g. b-roll"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                />
                <Button type="submit" variant="outline">
                  Add
                </Button>
              </form>
            </div>
            <div className="grid gap-2">
              <span className="text-sm font-medium">Used in</span>
              {a.projects.length ? (
                <ul className="flex flex-col gap-1" data-testid="asset-usage">
                  {a.projects.map((p) => (
                    <li key={p.id}>
                      <Link
                        to="/edit/$projectId"
                        params={{ projectId: p.id }}
                        className="text-sm text-primary-text hover:underline"
                      >
                        {p.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-sm text-muted-foreground">Not used in any video.</span>
              )}
            </div>
            <Button
              variant="outline"
              className="self-start text-destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
              data-testid="delete-asset"
            >
              <Trash2 />
              Delete from library
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
