import { Blend, Captions, Clapperboard, Columns2, Music, Shapes, Smile, Type, Wand2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useEditor, useUI } from './context'
import type { EditorUI } from './controller'

const items: { key: EditorUI['panel'] | null; label: string; icon: typeof Music; phase?: number }[] = [
  { key: 'media', label: 'Media', icon: Clapperboard },
  { key: 'audio', label: 'Audio', icon: Music },
  { key: 'text', label: 'Text', icon: Type },
  { key: 'captions', label: 'Captions', icon: Captions },
  { key: 'stickers', label: 'Stickers', icon: Smile },
  { key: 'graphics', label: 'Graphics', icon: Shapes },
  { key: 'effects', label: 'Effects', icon: Wand2 },
  { key: 'transitions', label: 'Transitions', icon: Columns2 },
  { key: 'filters', label: 'Filters', icon: Blend },
]

export function ToolRail() {
  const ed = useEditor()
  const panel = useUI((s) => s.panel)
  return (
    <nav
      aria-label="Tools"
      className="hidden w-16 shrink-0 flex-col items-center gap-1 border-r bg-sidebar py-2 md:flex"
    >
      {items.map((it) => {
        const active = it.key !== null && panel === it.key
        const btn = (
          <button
            key={it.label}
            type="button"
            aria-pressed={active}
            disabled={it.key === null}
            onClick={() => it.key && ed.ui.setState({ panel: it.key })}
            className={cn(
              'flex size-[52px] flex-col items-center justify-center gap-1 rounded-lg text-[10px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent',
              active && 'bg-accent text-foreground',
            )}
          >
            <it.icon className="size-5" strokeWidth={1.75} />
            {it.label}
          </button>
        )
        return it.phase ? (
          <Tooltip key={it.label}>
            <TooltipTrigger asChild>
              <span>{btn}</span>
            </TooltipTrigger>
            <TooltipContent side="right">Coming in phase {it.phase}</TooltipContent>
          </Tooltip>
        ) : (
          btn
        )
      })}
    </nav>
  )
}
