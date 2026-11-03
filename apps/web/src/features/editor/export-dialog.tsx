import { projectDuration } from '@frameloom/engine'
import { ExportCancelled, exportProject, exportSize } from '@frameloom/engine/browser'
import { CheckCircle2, Download, Loader2 } from 'lucide-react'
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

const RES = [480, 720, 1080] as const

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
  const [res, setRes] = useState<(typeof RES)[number]>(1080)
  const [fps, setFps] = useState(String(doc.canvas.fps))
  const [format, setFormat] = useState<'mp4' | 'webm'>('mp4')
  const [name, setName] = useState(() => slug(doc.name))
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const abort = useRef<AbortController | null>(null)
  const size = exportSize(doc, res)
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
      const file = `${name || 'frameloom-export'}.${format}`
      const url = URL.createObjectURL(out.blob)
      setPhase({ kind: 'done', url, size: out.blob.size, name: file })
      const a = document.createElement('a')
      a.href = url
      a.download = file
      a.click()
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
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Resolution">
                {RES.map((r) => (
                  <Button
                    key={r}
                    type="button"
                    variant="outline"
                    role="radio"
                    aria-checked={res === r}
                    disabled={phase.kind === 'running'}
                    className={cn(res === r && 'border-primary/50 bg-primary/10 text-primary-text')}
                    onClick={() => setRes(r)}
                  >
                    {r}p
                  </Button>
                ))}
              </div>
              <span className="font-mono text-xs text-muted-foreground">
                {size.width} × {size.height}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>Frame rate</Label>
                <Select value={fps} onValueChange={setFps} disabled={phase.kind === 'running'}>
                  <SelectTrigger className="w-full" aria-label="Frame rate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {['24', '25', '30', '60'].map((f) => (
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
                  onValueChange={(v) => setFormat(v as 'mp4' | 'webm')}
                  disabled={phase.kind === 'running'}
                >
                  <SelectTrigger className="w-full" aria-label="Format">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mp4">MP4 (H.264)</SelectItem>
                    <SelectItem value="webm">WebM (VP9)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {phase.kind === 'running' && (
              <div className="flex flex-col gap-2" data-testid="export-progress">
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2">
                    <Loader2 className="size-4 animate-spin" />
                    {phase.label}
                  </span>
                  <span className="font-mono">{Math.round(phase.progress * 100)}%</span>
                </div>
                <Progress value={phase.progress * 100} />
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
                  {empty ? 'Timeline is empty' : 'Export video'}
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
