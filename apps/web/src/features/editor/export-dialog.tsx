import { layoutIssues, projectDuration, subtitleCues, toSubtitles } from '@frameloom/engine'
import {
  ExportCancelled,
  type ExportFormat,
  exportProject,
  exportSize,
  GIF_MAX_FPS,
  GIF_MAX_SHORT_EDGE,
} from '@frameloom/engine/browser'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useRouteContext } from '@tanstack/react-router'
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  FileText,
  Laptop,
  Loader2,
  Sparkles,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { type FrameCheckResult, runFrameCheck } from '@/features/ai-tools/frame-check'
import { formatSize, RENDERS_KEY, renderFileUrl, useCancelRender, useCloudRenders } from '@/features/jobs/cloud-renders'
import { visionProcessors } from '@/features/vision/vision'
import { copyText } from '@/lib/clipboard'
import { planOf } from '@/lib/plans'
import { MAX_RENDER_MINUTES, type RenderOptions, type RenderSummary } from '@/lib/render'
import { cn } from '@/lib/utils'
import { aiCapabilities } from '@/server/ai-tools'
import { startCloudRender } from '@/server/renders'
import { useDoc, useEditor } from './context'

export function useExportDialog() {
  const [isOpen, setOpen] = useState(false)
  return { isOpen, setOpen, open: () => setOpen(true) }
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'running'; label: string; progress: number; eta: number | null }
  | { kind: 'done'; url: string; size: number; name: string }
  | { kind: 'cloud'; id: string }

const RES = [480, 720, 1080, 1440, 2160] as const
const RES_LABEL: Record<(typeof RES)[number], string> = {
  480: '480p',
  720: '720p',
  1080: '1080p',
  1440: '2K',
  2160: '4K',
}
const FORMATS: { id: ExportFormat; label: string }[] = [
  { id: 'mp4', label: 'MP4 (H.264)' },
  { id: 'webm', label: 'WebM (VP9)' },
  { id: 'gif', label: 'GIF (no sound)' },
  { id: 'audio', label: 'Audio only' },
]

function download(url: string, file: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = file
  a.click()
}

function slug(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'frameloom-export'
  )
}

export function ExportDialog({ isOpen, setOpen }: ReturnType<typeof useExportDialog>) {
  const ed = useEditor()
  const { doc } = useDoc()
  const { session } = useRouteContext({ from: '__root__' })
  const plan = planOf(session?.workspace?.plan)
  const [res, setRes] = useState<(typeof RES)[number]>(1080)
  const [fps, setFps] = useState(String(doc.canvas.fps))
  const [format, setFormat] = useState<ExportFormat>('mp4')
  const [burn, setBurn] = useState(true)
  const cues = subtitleCues(doc).length
  const [name, setName] = useState(() => slug(doc.name))
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [where, setWhere] = useState<'device' | 'cloud'>('device')
  const qc = useQueryClient()
  const abort = useRef<AbortController | null>(null)
  const cloud = where === 'cloud'
  const cloudBlocked = !plan.cloudRender
    ? 'Cloud render is part of the Pro and Team plans'
    : ed.access === 'view'
      ? 'You can view this project but not render it'
      : projectDuration(doc) > MAX_RENDER_MINUTES * 60e6
        ? `Cloud render takes videos up to ${MAX_RENDER_MINUTES} minutes`
        : null
  const gif = format === 'gif'
  const audioOnly = format === 'audio'
  const size = exportSize(doc, gif ? Math.min(res, GIF_MAX_SHORT_EDGE) : res)
  const empty = projectDuration(doc) <= 0

  async function runCloud() {
    ed.player?.pause()
    setPhase({ kind: 'running', label: 'Saving your project…', progress: 0, eta: null })
    try {
      await ed.saveNow()
      const ui = ed.ui.getState()
      if (ui.save !== 'saved') throw new Error('Your latest changes aren’t saved yet. Try again in a moment.')
      const uploading = Object.values(ui.uploads).filter((u) => u.status === 'probing' || u.status === 'uploading')
      if (uploading.length)
        throw new Error(
          uploading.length === 1
            ? 'One file is still uploading. Cloud render can start when it finishes.'
            : `${uploading.length} files are still uploading. Cloud render can start when they finish.`,
        )
      const r = await startCloudRender({
        data: {
          projectId: doc.id,
          name,
          options: {
            height: res,
            fps: Number(fps) as RenderOptions['fps'],
            format: format === 'webm' ? 'webm' : 'mp4',
            burnCaptions: burn,
          },
        },
      })
      qc.setQueryData<RenderSummary[]>(RENDERS_KEY, (old) => [r, ...(old ?? []).filter((x) => x.id !== r.id)])
      void qc.invalidateQueries({ queryKey: RENDERS_KEY })
      setPhase({ kind: 'cloud', id: r.id })
    } catch (e) {
      setPhase({ kind: 'idle' })
      toast.error(e instanceof Error ? e.message : 'Could not start the cloud render')
    }
  }

  async function run() {
    if (cloud) return runCloud()
    ed.player?.pause()
    abort.current = new AbortController()
    setPhase({ kind: 'running', label: 'Preparing…', progress: 0, eta: null })
    try {
      const out = await exportProject(doc, ed.resolve, {
        height: res,
        fps: Number(fps),
        format,
        burnCaptions: burn,
        processors: visionProcessors,
        watermark: plan.watermark ? 'Made with Frameloom' : undefined,
        signal: abort.current.signal,
        onProgress: (p) =>
          setPhase({
            kind: 'running',
            label:
              p.phase === 'audio' ? 'Mixing audio…' : p.phase === 'finalizing' ? 'Finishing file…' : 'Rendering video…',
            progress: p.phase === 'video' ? p.progress : p.phase === 'finalizing' ? 1 : 0,
            eta: p.etaSec,
          }),
      })
      const file = `${name || 'frameloom-export'}.${out.extension}`
      if (!out.blob) throw new Error('Export produced no file')
      const url = URL.createObjectURL(out.blob)
      setPhase({ kind: 'done', url, size: out.blob.size, name: file })
      download(url, file)
    } catch (e) {
      if (e instanceof ExportCancelled) setPhase({ kind: 'idle' })
      else {
        setPhase({ kind: 'idle' })
        toast.error(e instanceof Error ? e.message : 'Export failed')
      }
    }
  }

  function close(open: boolean) {
    if (!open && phase.kind === 'running') return
    if (!open && phase.kind === 'done') URL.revokeObjectURL(phase.url)
    // Cloud renders keep going on the server; closing only hides the progress.
    if (!open) setPhase({ kind: 'idle' })
    setOpen(open)
  }

  return (
    <Dialog open={isOpen} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg" data-testid="export-dialog">
        <DialogHeader>
          <DialogTitle>Export</DialogTitle>
          <DialogDescription>
            {cloud
              ? 'Renders on our servers from your saved project. You can close this and keep working.'
              : 'Renders in your browser. Nothing is uploaded.'}
          </DialogDescription>
        </DialogHeader>

        {phase.kind === 'cloud' ? (
          <CloudStatus id={phase.id} onClose={() => close(false)} />
        ) : phase.kind === 'done' ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <CheckCircle2 className="size-10 text-success" />
            <p className="font-medium">Export ready</p>
            <p className="text-sm text-muted-foreground" data-testid="export-result">
              {phase.name} · {(phase.size / 1024 / 1024).toFixed(1)} MB
            </p>
            <Button asChild>
              <a href={phase.url} download={phase.name}>
                <Download />
                Download again
              </a>
            </Button>
            <PostText />
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <LayoutCheck onShow={() => close(false)} />
            <div className="grid gap-2">
              <span className="text-sm font-medium">Render on</span>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Render on">
                {(
                  [
                    { id: 'device', label: 'This device', Icon: Laptop },
                    { id: 'cloud', label: 'Cloud', Icon: Cloud },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <Button
                    key={id}
                    type="button"
                    variant="outline"
                    role="radio"
                    aria-checked={where === id}
                    disabled={phase.kind === 'running' || (id === 'cloud' && !!cloudBlocked)}
                    title={id === 'cloud' ? (cloudBlocked ?? undefined) : undefined}
                    className={cn(where === id && 'border-primary/50 bg-primary/10 text-primary-text')}
                    onClick={() => {
                      setWhere(id)
                      if (id === 'cloud' && (format === 'gif' || format === 'audio')) {
                        if (format === 'gif') setFps(String(doc.canvas.fps))
                        setFormat('mp4')
                      }
                    }}
                  >
                    <Icon />
                    {label}
                  </Button>
                ))}
              </div>
              <span className="text-xs text-muted-foreground" data-testid="render-on-note">
                {cloudBlocked && plan.cloudRender === false
                  ? 'Cloud render (for long videos and slow devices) is part of Pro and Team.'
                  : cloud
                    ? 'Best for long videos, 4K, or phones. We’ll notify you when the file is ready to download.'
                    : 'Fastest for short videos on a recent computer.'}
              </span>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="export-name">File name</Label>
              <Input
                id="export-name"
                value={name}
                onChange={(e) => setName(slug(e.target.value))}
                disabled={phase.kind === 'running'}
              />
            </div>
            <div className="grid gap-2">
              <span className="text-sm font-medium">Resolution</span>
              <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label="Resolution">
                {RES.map((r) => (
                  <Button
                    key={r}
                    type="button"
                    variant="outline"
                    role="radio"
                    aria-checked={res === r}
                    disabled={
                      phase.kind === 'running' || audioOnly || (gif && r > GIF_MAX_SHORT_EDGE) || r > plan.maxExport
                    }
                    title={r > plan.maxExport ? `${RES_LABEL[r]} export needs the Pro plan` : undefined}
                    className={cn('px-0', res === r && 'border-primary/50 bg-primary/10 text-primary-text')}
                    onClick={() => setRes(r)}
                  >
                    {RES_LABEL[r]}
                  </Button>
                ))}
              </div>
              <span className="font-mono text-xs text-muted-foreground">
                {audioOnly
                  ? 'Audio only: AAC (.m4a), or WAV where AAC isn’t available'
                  : `${size.width} × ${size.height}${gif ? ` · GIFs are capped at ${GIF_MAX_SHORT_EDGE}p, ${GIF_MAX_FPS} fps` : res >= 2160 ? ' · 4K needs a browser with 4K encoding' : ''}`}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>Frame rate</Label>
                <Select value={fps} onValueChange={setFps} disabled={phase.kind === 'running' || audioOnly}>
                  <SelectTrigger className="w-full" aria-label="Frame rate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(gif ? ['10', '12', '15'] : ['24', '25', '30', '60']).map((f) => (
                      <SelectItem key={f} value={f}>
                        {f} fps
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label>Format</Label>
                <Select
                  value={format}
                  onValueChange={(v) => {
                    const f = v as ExportFormat
                    setFormat(f)
                    if (f === 'gif') {
                      setFps(String(GIF_MAX_FPS))
                      setRes((r) => (r > GIF_MAX_SHORT_EDGE ? 480 : r))
                    } else if (format === 'gif') setFps(String(doc.canvas.fps))
                  }}
                  disabled={phase.kind === 'running'}
                >
                  <SelectTrigger className="w-full" aria-label="Format">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FORMATS.map((f) => (
                      <SelectItem key={f.id} value={f.id} disabled={cloud && (f.id === 'gif' || f.id === 'audio')}>
                        {f.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {(plan.watermark || plan.maxExport < 2160) && !audioOnly && (
              <p className="text-xs text-muted-foreground" data-testid="plan-export-note">
                {plan.name} plan: up to {plan.maxExport}p
                {plan.watermark ? ' with a small “Made with Frameloom” mark' : ''}.{' '}
                <Link to="/settings/billing" className="text-primary-text underline underline-offset-2">
                  Upgrade
                </Link>{' '}
                for 4K without it.
              </p>
            )}
            {cues > 0 && (
              <div className="flex flex-col gap-3 rounded-lg border p-3">
                {!audioOnly && (
                  <div className="flex items-center justify-between text-sm">
                    <Label htmlFor="burn-captions">Burn captions into the video</Label>
                    <Switch
                      id="burn-captions"
                      checked={burn}
                      onCheckedChange={setBurn}
                      disabled={phase.kind === 'running'}
                    />
                  </div>
                )}
                <div className="flex items-center gap-2 text-sm">
                  <FileText className="size-4 text-muted-foreground" />
                  <span className="flex-1">Subtitle file ({cues} cues)</span>
                  {(['srt', 'vtt'] as const).map((f) => (
                    <Button
                      key={f}
                      variant="outline"
                      size="xs"
                      data-testid={`download-${f}`}
                      onClick={() => {
                        const url = URL.createObjectURL(
                          new Blob([toSubtitles(doc, f)], { type: f === 'srt' ? 'application/x-subrip' : 'text/vtt' }),
                        )
                        download(url, `${name || 'frameloom-export'}.${f}`)
                        setTimeout(() => URL.revokeObjectURL(url), 5000)
                      }}
                    >
                      .{f.toUpperCase()}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            {phase.kind === 'idle' && (
              <RecentCloudRenders projectId={doc.id} onOpen={(id) => setPhase({ kind: 'cloud', id })} />
            )}
            {phase.kind === 'running' && (
              <div className="flex flex-col gap-2" data-testid="export-progress">
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2">
                    <Loader2 className="size-4 animate-spin" />
                    {phase.label}
                  </span>
                  <span className="font-mono">{Math.round(phase.progress * 100)}%</span>
                </div>
                <Progress aria-label="Export progress" value={phase.progress * 100} />
                {phase.eta !== null && (
                  <span className="text-xs text-muted-foreground">About {Math.ceil(phase.eta)}s left</span>
                )}
              </div>
            )}
          </div>
        )}

        {phase.kind !== 'done' && phase.kind !== 'cloud' && (
          <DialogFooter>
            {phase.kind === 'running' ? (
              <Button variant="outline" onClick={() => abort.current?.abort()}>
                Cancel export
              </Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => close(false)}>
                  Cancel
                </Button>
                <Button onClick={run} disabled={empty} data-testid="start-export">
                  {empty
                    ? 'Timeline is empty'
                    : cloud
                      ? 'Render in the cloud'
                      : audioOnly
                        ? 'Export audio'
                        : gif
                          ? 'Export GIF'
                          : 'Export video'}
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** This project's cloud renders from the last day, so a render started earlier is easy to find again. */
function RecentCloudRenders({ projectId, onOpen }: { projectId: string; onOpen: (id: string) => void }) {
  const { data } = useCloudRenders()
  const recent = (data ?? [])
    .filter((r) => r.projectId === projectId && Date.now() - r.createdAt < 86_400_000)
    .slice(0, 3)
  if (!recent.length) return null
  return (
    <div className="flex flex-col gap-1.5" data-testid="recent-cloud-renders">
      <span className="text-sm font-medium">Cloud renders</span>
      {recent.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => onOpen(r.id)}
          className="flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-accent"
        >
          <Cloud className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{r.fileName}</span>
          <span className="text-xs text-muted-foreground">
            {r.status === 'done'
              ? formatSize(r.size)
              : r.status === 'queued' || r.status === 'running'
                ? `${Math.round(r.progress * 100)}%`
                : r.status === 'cancelled'
                  ? 'Cancelled'
                  : 'Failed'}
          </span>
        </button>
      ))}
    </div>
  )
}

/** Live status of a cloud render, polled from the server. */
function CloudStatus({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useCloudRenders()
  const cancel = useCancelRender()
  const r = data?.find((x) => x.id === id)
  if (!r)
    return (
      <div className="grid place-items-center py-8">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    )
  return (
    <div className="flex flex-col gap-4" data-testid="cloud-render" data-status={r.status} data-render-id={r.id}>
      {r.status === 'done' ? (
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <CheckCircle2 className="size-10 text-success" />
          <p className="font-medium">Cloud render ready</p>
          <p className="text-sm text-muted-foreground" data-testid="cloud-render-result">
            {r.fileName} · {formatSize(r.size)}
          </p>
          <Button asChild>
            <a href={renderFileUrl(r)} download={r.fileName} data-testid="cloud-download">
              <Download />
              Download
            </a>
          </Button>
          <p className="text-xs text-muted-foreground">Kept for 7 days. It’s also in Activity.</p>
        </div>
      ) : r.status === 'error' || r.status === 'cancelled' ? (
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <XCircle className="size-10 text-destructive" />
          <p className="font-medium">{r.status === 'cancelled' ? 'Cloud render cancelled' : 'Cloud render failed'}</p>
          {r.error && <p className="text-sm text-muted-foreground">{r.error}</p>}
        </div>
      ) : (
        <div className="flex flex-col gap-2 py-2" data-testid="cloud-progress">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              <Loader2 className="size-4 animate-spin" />
              {r.stage}…
            </span>
            <span className="font-mono">{Math.round(r.progress * 100)}%</span>
          </div>
          <Progress aria-label="Cloud render progress" value={r.progress * 100} />
          <span className="text-xs text-muted-foreground">
            You can close this window or leave the editor. We’ll notify you when it’s ready.
          </span>
        </div>
      )}
      <DialogFooter>
        {(r.status === 'queued' || r.status === 'running') && (
          <Button variant="outline" onClick={() => cancel.mutate(r.id)} disabled={cancel.isPending}>
            Cancel render
          </Button>
        )}
        <Button variant={r.status === 'done' ? 'outline' : 'default'} onClick={onClose}>
          Close
        </Button>
      </DialogFooter>
    </div>
  )
}

const PLATFORMS = [
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'youtube', label: 'YouTube Shorts' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'x', label: 'X' },
] as const

/** AI post caption + hashtags for sharing the export (uses the brand voice when a kit is applied). */
function PostText() {
  const ed = useEditor()
  const { doc } = useDoc()
  const [platform, setPlatform] = useState<(typeof PLATFORMS)[number]['id']>('tiktok')
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  async function write() {
    setBusy(true)
    try {
      const { writePostText } = await import('@/server/ai-tools')
      const { aiMock } = await import('@/features/ai-tools/common')
      const transcript = ed
        .words()
        .map((w) => w.text)
        .join(' ')
        .slice(0, 8000)
      const r = await writePostText({
        data: { title: doc.name, transcript, platform, voice: doc.brand?.voice || undefined, mock: aiMock() },
      })
      setText(`${r.caption}\n\n${r.hashtags.map((h) => `#${h.replace(/^#/, '').replace(/\s+/g, '')}`).join(' ')}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not write the post text')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-2 flex w-full flex-col gap-2 border-t pt-4 text-left" data-testid="post-text">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-sm font-medium">Post text</span>
        <Select value={platform} onValueChange={(v) => setPlatform(v as typeof platform)}>
          <SelectTrigger size="sm" className="w-36" aria-label="Platform">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PLATFORMS.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="ai" size="sm" onClick={write} disabled={busy} data-testid="write-post">
          {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {text ? 'Rewrite' : 'Write'}
        </Button>
      </div>
      {text && (
        <>
          <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-label="Post text" />
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={async () => {
              if (!(await copyText(text))) return
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }}
          >
            {copied ? <CheckCircle2 /> : <Copy />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </>
      )}
    </div>
  )
}

const clock = (us: number) => {
  const s = Math.floor(us / 1e6)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Layout check before exporting: titles and graphics that run off the frame, cover a face, overlap or
 * sit on the captions (exact, from the timeline). Optionally a vision model looks at the frames too.
 */
function LayoutCheck({ onShow }: { onShow: () => void }) {
  const ed = useEditor()
  const { doc } = useDoc()
  const issues = useMemo(() => layoutIssues(doc), [doc])
  const { data: caps } = useQuery({ queryKey: ['ai-caps'], queryFn: () => aiCapabilities() })
  const [vision, setVision] = useState<
    { kind: 'idle' } | { kind: 'running'; done: number; total: number } | { kind: 'done'; results: FrameCheckResult[] }
  >({ kind: 'idle' })
  const [more, setMore] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  async function askVision() {
    abort.current = new AbortController()
    setVision({ kind: 'running', done: 0, total: 0 })
    try {
      const { aiMock } = await import('@/features/ai-tools/common')
      const results = await runFrameCheck(doc, ed.frames, {
        mock: aiMock(),
        signal: abort.current.signal,
        onProgress: (done, total) => setVision({ kind: 'running', done, total }),
      })
      setVision({ kind: 'done', results })
    } catch (e) {
      setVision({ kind: 'idle' })
      if (!abort.current?.signal.aborted) toast.error(e instanceof Error ? e.message : 'Could not check the frames')
    }
  }
  const show = (t: number, clipId?: string) => {
    ed.seek(t)
    if (clipId) ed.select([clipId])
    onShow()
  }

  if (projectDuration(doc) <= 0) return null
  const shown = more ? issues : issues.slice(0, 3)
  const seen = vision.kind === 'done' ? vision.results.filter((r) => r.problems.length) : []
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3" data-testid="layout-check">
      {issues.length ? (
        <>
          <p className="flex items-center gap-2 text-sm font-medium">
            <AlertTriangle className="size-4 text-amber-500" />
            {issues.length === 1 ? '1 layout problem' : `${issues.length} layout problems`}
          </p>
          <ul className="flex flex-col gap-1.5" data-testid="layout-issues">
            {shown.map((i) => (
              <li key={`${i.clipId}:${i.kind}:${i.t}`} className="flex items-center gap-2 text-sm">
                <span className="w-9 shrink-0 text-xs text-muted-foreground tabular-nums">{clock(i.t)}</span>
                <span className="flex-1">{i.message}</span>
                <Button variant="ghost" size="sm" onClick={() => show(i.t, i.clipId)}>
                  Show
                </Button>
                <Button variant="outline" size="sm" onClick={() => ed.fixLayout(i.clipId)}>
                  Fix
                </Button>
              </li>
            ))}
          </ul>
          {issues.length > 3 && (
            <Button variant="link" size="sm" className="self-start px-0" onClick={() => setMore(!more)}>
              {more ? 'Show fewer' : `Show all ${issues.length}`}
            </Button>
          )}
        </>
      ) : (
        <p className="flex items-center gap-2 text-sm" data-testid="layout-clear">
          <CheckCircle2 className="size-4 text-success" />
          Layout looks good: nothing is cut off, on a face, or on the captions.
        </p>
      )}

      {caps?.vision && (
        <div className="flex flex-col gap-1.5 border-t pt-2" data-testid="frame-check">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-xs text-muted-foreground">
              {vision.kind === 'running'
                ? vision.total
                  ? `Vision model: checking frame ${Math.min(vision.done + 1, vision.total)} of ${vision.total}…`
                  : 'Vision model: preparing…'
                : vision.kind === 'done'
                  ? seen.length
                    ? 'Vision model (can be wrong, so check before changing anything):'
                    : `Vision model found nothing in ${vision.results.length} frames.`
                  : 'Ask the vision model to look at the frames too (slow on a laptop, and it can be wrong).'}
            </span>
            {vision.kind === 'running' ? (
              <Button variant="outline" size="sm" onClick={() => abort.current?.abort()}>
                Stop
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={askVision} data-testid="check-frames">
                {vision.kind === 'done' ? 'Again' : 'Look'}
              </Button>
            )}
          </div>
          {seen.map((r) => (
            <div key={r.t} className="flex items-start gap-2 text-sm">
              <span className="w-9 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">{clock(r.t)}</span>
              <div className="flex-1">
                {r.problems.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </div>
              <Button variant="ghost" size="sm" onClick={() => show(r.t)}>
                Show
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
