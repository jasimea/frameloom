import { hasSoundDesign, type SoundEffect, sfxUrl, soundEffectGroups } from '@frameloom/engine'
import { Pause, Play, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useDoc, useEditor } from '../context'

const GROUPS = soundEffectGroups()

/** Built-in sound effects (made in code with earshot): automatic sound design, or one at the playhead. */
export function SoundEffects() {
  const ed = useEditor()
  const { doc } = useDoc()
  const designed = hasSoundDesign(doc)
  const [playing, setPlaying] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  useEffect(() => () => audio.current?.pause(), [])

  const preview = (s: SoundEffect) => {
    audio.current?.pause()
    if (playing === s.id) return setPlaying(null)
    const a = new Audio(sfxUrl(s))
    audio.current = a
    a.onended = () => setPlaying((p) => (p === s.id ? null : p))
    setPlaying(s.id)
    void a.play().catch(() => setPlaying(null))
  }

  const design = () => {
    const n = ed.addSoundDesign()
    if (n) toast.success(`Added ${n} sound${n === 1 ? '' : 's'} that follow the picture`)
    else toast.info('Nothing to put a sound on yet: add graphics, or transitions between clips, then try again.')
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3" data-testid="sound-effects">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">Sound effects</h3>
        <p className="text-xs text-muted-foreground">
          Sound design adds sounds that match the picture: a whoosh on transitions, a pop as graphics arrive, ticks as
          list items appear. It sits under the voice.
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="ai" size="sm" onClick={design} data-testid="add-sound-design">
          <Sparkles />
          {designed ? 'Update sound design' : 'Add sound design'}
        </Button>
        {designed && (
          <Button variant="outline" size="sm" onClick={() => ed.removeSoundDesign()} data-testid="remove-sound-design">
            <Trash2 />
            Remove
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-3 border-t pt-3">
        {GROUPS.map((g) => (
          <div key={g.group} className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{g.group}</span>
            {g.sounds.map((s) => (
              <div key={s.id} className="flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-accent/40">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`${playing === s.id ? 'Stop' : 'Play'} ${s.label}`}
                  onClick={() => preview(s)}
                >
                  {playing === s.id ? <Pause /> : <Play />}
                </Button>
                <span className="min-w-0 flex-1 truncate text-sm">{s.label}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{(s.durationUs / 1e6).toFixed(1)}s</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Add ${s.label} at the playhead`}
                  onClick={() => ed.addSoundEffect(s.id)}
                  data-testid={`sfx-${s.id}`}
                >
                  <Plus />
                </Button>
              </div>
            ))}
          </div>
        ))}
        <p className="text-[11px] text-muted-foreground">
          Sounds made in code with{' '}
          <a href="https://github.com/Leonxlnx/earshot" target="_blank" rel="noreferrer" className="underline">
            earshot
          </a>
          .
        </p>
      </div>
    </div>
  )
}
