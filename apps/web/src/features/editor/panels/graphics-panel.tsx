import { MOTION_TEMPLATES, motionTemplate, type PlannedGraphic, speechLines } from '@frameloom/engine'
import { Loader2, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { aiMock } from '@/features/ai-tools/common'
import { MotionThumb } from '@/features/motion/motion-thumb'
import { useDoc, useEditor } from '../context'
import { PanelHeader, Tile } from './ui'

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`

/** "Match graphics to speech": the AI picks graphics for what is said, timed to the sentences. */
function MatchToSpeech() {
  const ed = useEditor()
  const { doc } = useDoc()
  const spoken = useMemo(() => speechLines(doc).length > 0, [doc])
  const [script, setScript] = useState('')
  const [showScript, setShowScript] = useState(false)
  const [replace, setReplace] = useState(true)
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<PlannedGraphic[] | null>(null)

  async function run() {
    setBusy(true)
    try {
      const p = await ed.matchGraphicsToSpeech({ script, replace, mock: aiMock() })
      setPlan(p)
      if (!p.length) toast.info('Nothing in the speech called for a graphic, so nothing changed.')
      else toast.success(`Added ${p.length} ${p.length === 1 ? 'graphic' : 'graphics'} that follow what you say`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not match graphics to the speech')
    } finally {
      setBusy(false)
    }
  }

  if (!spoken)
    return (
      <p className="rounded-md border p-3 text-xs text-muted-foreground" data-testid="match-speech-empty">
        To add graphics that follow what you say, add captions first (Captions panel).
      </p>
    )
  return (
    <div className="flex flex-col gap-3 rounded-md border p-3" data-testid="match-speech">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">Match graphics to speech</span>
        <span className="text-xs text-muted-foreground">
          AI reads what you say and adds a graphic where it shows something: lists, apps you name, bookings, messages,
          the closing call to action. Each one is timed to its sentence and kept off faces.
        </span>
      </div>
      {showScript ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="speech-script" className="text-xs">
            Your script (fixes misheard words and names)
          </Label>
          <Textarea
            id="speech-script"
            rows={5}
            value={script}
            onChange={(e) => setScript(e.target.value)}
            placeholder="Paste what you meant to say"
          />
        </div>
      ) : (
        <Button variant="link" size="sm" className="h-auto self-start p-0 text-xs" onClick={() => setShowScript(true)}>
          Add your script (optional)
        </Button>
      )}
      <div className="flex items-center gap-2">
        <Switch id="speech-replace" checked={replace} onCheckedChange={setReplace} />
        <Label htmlFor="speech-replace" className="text-xs">
          Replace the graphics already there
        </Label>
      </div>
      <Button variant="ai" size="sm" onClick={run} disabled={busy} data-testid="match-speech-run">
        {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
        {busy ? 'Reading what you say…' : plan ? 'Match again' : 'Match graphics to speech'}
      </Button>
      {plan && plan.length > 0 && (
        <ul className="flex flex-col gap-1.5 text-xs" data-testid="match-speech-plan">
          {plan.map((g) => (
            <li key={`${g.start}-${g.template}`}>
              <button
                type="button"
                className="w-full rounded px-1 py-0.5 text-left hover:bg-muted"
                onClick={() => ed.seek(Math.round(g.start * 1e6))}
              >
                <span className="font-medium tabular-nums">
                  {clock(g.start)}–{clock(g.end)} · {motionTemplate(g.template)?.label ?? g.template}
                </span>
                {g.quote && <span className="block text-muted-foreground">“{g.quote}”</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Gallery of motion-graphic templates. Click adds one at the playhead; edit it in the inspector. */
export function GraphicsPanel() {
  const ed = useEditor()
  const { doc } = useDoc()
  const [hover, setHover] = useState<string | null>(null)
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="graphics-panel">
      <PanelHeader
        title="Graphics"
        hint="Animated cards, chats and app logos. Click to add at the playhead, then edit the text and logos."
      />
      <MatchToSpeech />
      <div className="grid grid-cols-2 gap-2">
        {MOTION_TEMPLATES.map((t) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: hover only previews the animation
          <div
            key={t.id}
            onPointerEnter={() => setHover(t.id)}
            onPointerLeave={() => setHover((h) => (h === t.id ? null : h))}
            onFocus={() => setHover(t.id)}
            onBlur={() => setHover((h) => (h === t.id ? null : h))}
            title={t.summary}
          >
            <Tile
              label={t.label}
              testId={`graphic-${t.id}`}
              onClick={() => ed.addMotion(t.id)}
              ariaLabel={`Add ${t.label} graphic`}
            >
              <MotionThumb template={t.id} playing={hover === t.id} brand={doc.brand} />
            </Tile>
          </div>
        ))}
      </div>
    </div>
  )
}
