import { projectDuration, subtitleCues, toSubtitles } from '@frameloom/engine'
import {
  ExportCancelled,
  type ExportFormat,
  exportProject,
  exportSize,
  GIF_MAX_FPS,
  GIF_MAX_SHORT_EDGE,
} from '@frameloom/engine/browser'
import { Link, useRouteContext } from '@tanstack/react-router'
import { CheckCircle2, Copy, Download, FileText, Loader2, Sparkles } from 'lucide-react'
import { useRef, useState } from 'react'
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
import { visionProcessors } from '@/features/vision/vision'
import { copyText } from '@/lib/clipboard'
import { planOf } from '@/lib/plans'
import { cn } from '@/lib/utils'
import { useDoc, useEditor } from './context'

export function useExportDialog() {
  const [isOpen, setOpen] = useState(false)
  return { isOpen, setOpen, open: () => setOpen(true) }
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'running'; label: string; progress: number; eta: number | null }
  | { kind: 'done'; url: string; size: number; name: string }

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
  const abort = useRef<AbortController | null>(null)
  const gif = format === 'gif'
  const audioOnly = format === 'audio'
  const size = exportSize(doc, gif ? Math.min(res, GIF_MAX_SHORT_EDGE) : res)
  const empty = projectDuration(doc) <= 0

  async function run() {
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
    if (!open) setPhase({ kind: 'idle' })
    setOpen(open)
  }

  return (
    <Dialog open={isOpen} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg" data-testid="export-dialog">
        <DialogHeader>
          <DialogTitle>Export</DialogTitle>
          <DialogDescription>Renders in your browser. Nothing is uploaded.</DialogDescription>
        </DialogHeader>

        {phase.kind === 'done' ? (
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
                      <SelectItem key={f.id} value={f.id}>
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

        {phase.kind !== 'done' && (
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
                  {empty ? 'Timeline is empty' : audioOnly ? 'Export audio' : gif ? 'Export GIF' : 'Export video'}
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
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
