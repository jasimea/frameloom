import { clearCaptions } from '@frameloom/engine'
import { CAPTION_PRESETS, type CaptionPreset } from '@frameloom/schema'
import { AlertTriangle, Loader2, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  LANGUAGES,
  MODELS,
  type ModelKey,
  setTranscriptionPlace,
  type TranscriptionPlace,
  transcriptionPlace,
} from '@/features/captions/transcriber'
import { cn } from '@/lib/utils'
import { useDoc, useEditor, useUI } from '../context'

const PRESET_LABEL: Record<CaptionPreset, string> = {
  'bold-pop': 'Bold Pop',
  karaoke: 'Karaoke',
  minimal: 'Minimal',
  boxed: 'Boxed',
  neon: 'Neon',
  typewriter: 'Typewriter',
}

function PresetSample({ preset, highlight }: { preset: CaptionPreset; highlight: string }) {
  switch (preset) {
    case 'bold-pop':
      return (
        <span className="rounded px-1 text-sm font-extrabold text-zinc-950" style={{ background: highlight }}>
          MORNINGS
        </span>
      )
    case 'karaoke':
      return (
        <span className="text-sm font-bold">
          <span style={{ color: highlight }}>my</span> <span className="text-white">mornings</span>
        </span>
      )
    case 'minimal':
      return <span className="text-sm font-semibold text-white">my mornings</span>
    case 'boxed':
      return <span className="rounded bg-black px-1.5 py-0.5 text-sm font-bold text-white">my mornings</span>
    case 'neon':
      return (
        <span className="text-sm font-extrabold" style={{ color: highlight, textShadow: `0 0 8px ${highlight}` }}>
          MORNINGS
        </span>
      )
    case 'typewriter':
      return <span className="font-mono text-sm text-white">my morn_</span>
  }
}

const HIGHLIGHTS = ['#facc15', '#f97316', '#4ade80', '#60a5fa', '#f472b6']
const STAGE_LABEL = {
  audio: 'Reading audio',
  download: 'Downloading speech model (first time only)',
  transcribe: 'Transcribing',
} as const

export function CaptionsPanel() {
  const ed = useEditor()
  const { doc } = useDoc()
  const job = useUI((s) => s.captionJob)
  const [language, setLanguage] = useState<string>('auto')
  const [model, setModel] = useState<ModelKey>('base')
  const [place, setPlace] = useState<TranscriptionPlace>(() => transcriptionPlace())
  const [script, setScript] = useState('')
  const st = doc.captionStyle
  const captionTrack = doc.tracks.find((t) => t.kind === 'caption')
  const count = captionTrack?.clips.length ?? 0
  const words = captionTrack?.clips.reduce((n, c) => n + (c.type === 'caption' ? c.words.length : 0), 0) ?? 0
  const running = job.status === 'running'

  async function generate(fresh = false) {
    const n = await ed.generateCaptions({ language: language === 'auto' ? null : language, model, fresh })
    if (n) toast.success(`Added ${n} captions`)
  }

  return (
    <div className="flex flex-col gap-6 p-4" data-testid="captions-panel">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Captions</h2>
        {count > 0 && (
          <span
            className="rounded-md border border-ai/30 bg-ai/10 px-2 py-0.5 text-xs font-medium text-ai-text"
            data-testid="caption-count"
          >
            {words} words
          </span>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <div className="grid gap-2">
          <Label>Spoken language</Label>
          <Select value={language} onValueChange={setLanguage} disabled={running}>
            <SelectTrigger className="w-full" aria-label="Spoken language">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code ?? 'auto'} value={l.code ?? 'auto'}>
                  {l.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label>Transcribe with</Label>
          <Select
            value={place}
            onValueChange={(v) => {
              setPlace(v as TranscriptionPlace)
              setTranscriptionPlace(v as TranscriptionPlace)
            }}
            disabled={running}
          >
            <SelectTrigger className="w-full" aria-label="Transcribe with">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cloud">Cloud: most accurate (uses AI credits)</SelectItem>
              <SelectItem value="device">This device: private and free</SelectItem>
            </SelectContent>
          </Select>
          {place === 'cloud' && (
            <span className="text-xs text-muted-foreground">
              Falls back to this device if the server has no speech-to-text set up.
            </span>
          )}
        </div>
        <div className={cn('grid gap-2', place === 'cloud' && 'hidden')}>
          <Label>Accuracy</Label>
          <Select value={model} onValueChange={(v) => setModel(v as ModelKey)} disabled={running}>
            <SelectTrigger className="w-full" aria-label="Speech model">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(MODELS) as ModelKey[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {MODELS[k].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {count === 0 ? (
          <Button variant="ai-solid" onClick={() => generate()} disabled={running} data-testid="generate-captions">
            {running ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {running ? 'Working…' : 'Generate captions'}
          </Button>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ai" size="sm" onClick={() => generate(true)} disabled={running}>
              <RefreshCw />
              Regenerate
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={running}
              onClick={() => ed.history.apply('Remove captions', (d) => clearCaptions(d))}
            >
              <Trash2 />
              Remove
            </Button>
          </div>
        )}
        {running && (
          <div
            className="flex flex-col gap-2 rounded-lg border border-ai/30 bg-ai/10 p-3"
            data-testid="caption-progress"
          >
            <div className="flex items-center justify-between text-xs text-ai-text">
              <span>{STAGE_LABEL[job.stage ?? 'audio']}</span>
              <span className="font-mono">{Math.round(job.progress * 100)}%</span>
            </div>
            <Progress aria-label="Caption progress" value={job.progress * 100} className="h-1 [&>div]:bg-ai" />
            <span className="text-xs text-muted-foreground">
              {place === 'cloud'
                ? 'Audio is sent to the transcription service.'
                : 'Runs on your device. Nothing is uploaded.'}
            </span>
          </div>
        )}
        {job.status === 'error' && (
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            {job.message}
          </p>
        )}
      </div>

      {count > 0 && (
        <>
          <Separator />
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">Fix words with your script</h3>
            <p className="text-xs text-muted-foreground">
              Paste what you meant to say. Captions take your exact words (names and spelling) and keep their timing.
            </p>
            <Textarea
              rows={4}
              value={script}
              onChange={(e) => setScript(e.target.value)}
              placeholder="Paste your script…"
              aria-label="Your script"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={!script.trim() || running}
              data-testid="apply-script"
              onClick={() => {
                const n = ed.applyScript(script)
                if (n) toast.success('Captions now use your script')
                else toast.error('Generate captions first')
              }}
            >
              Apply script
            </Button>
          </section>
        </>
      )}

      <Separator />
      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">Style</h3>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Caption style">
          {CAPTION_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={st.preset === p}
              aria-label={PRESET_LABEL[p]}
              onClick={() => ed.styleCaptions({ preset: p })}
              className={cn(
                'flex h-[68px] flex-col items-center justify-center gap-1 rounded-lg border bg-zinc-950',
                st.preset === p && 'border-2 border-primary',
              )}
            >
              <PresetSample preset={p} highlight={st.highlight} />
              <span className="text-xs text-zinc-400">{PRESET_LABEL[p]}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">Highlight color</h3>
        <div className="flex gap-2">
          {HIGHLIGHTS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Highlight ${c}`}
              aria-pressed={st.highlight === c}
              onClick={() => ed.styleCaptions({ highlight: c })}
              className={cn(
                'size-7 rounded-full',
                st.highlight === c && 'ring-2 ring-foreground ring-offset-2 ring-offset-background',
              )}
              style={{ background: c }}
            />
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">Layout</h3>
        <div
          className="grid h-9 grid-cols-3 rounded-lg border bg-muted p-[3px]"
          role="radiogroup"
          aria-label="Caption position"
        >
          {(['top', 'middle', 'bottom'] as const).map((pos) => (
            <button
              key={pos}
              type="button"
              role="radio"
              aria-checked={st.position === pos}
              onClick={() => ed.styleCaptions({ position: pos })}
              className={cn(
                'rounded-md text-[13px] font-medium capitalize text-muted-foreground',
                st.position === pos && 'bg-background text-foreground shadow-sm',
              )}
            >
              {pos === 'bottom' ? 'Lower third' : pos}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-sm">
            <label htmlFor="wpl">Words per line</label>
            <span className="font-mono text-xs text-muted-foreground">{st.wordsPerLine}</span>
          </div>
          <input
            id="wpl"
            type="range"
            min={1}
            max={8}
            value={st.wordsPerLine}
            className="accent-primary"
            onChange={(e) => ed.regenerateCaptions({ wordsPerLine: Number(e.target.value) })}
          />
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-sm">
            <label htmlFor="csize">Size</label>
            <span className="font-mono text-xs text-muted-foreground">{Math.round(st.size * 1000) / 10}%</span>
          </div>
          <input
            id="csize"
            type="range"
            min={30}
            max={120}
            value={Math.round(st.size * 1000)}
            className="accent-primary"
            onChange={(e) => ed.styleCaptions({ size: Number(e.target.value) / 1000 }, true)}
            onPointerUp={(e) => ed.styleCaptions({ size: Number((e.target as HTMLInputElement).value) / 1000 })}
          />
        </div>
        <div className="flex items-center justify-between text-sm">
          <Label htmlFor="cupper">Uppercase</Label>
          <Switch id="cupper" checked={st.uppercase} onCheckedChange={(uppercase) => ed.styleCaptions({ uppercase })} />
        </div>
      </section>
    </div>
  )
}
