import {
  Blend,
  Captions,
  Clapperboard,
  Columns2,
  Music,
  PanelRightOpen,
  Smile,
  Sparkles,
  Type,
  Wand2,
} from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useEditor, useUI } from './context'
import type { EditorUI } from './controller'

const items: { key: EditorUI['panel'] | null; label: string; icon: typeof Music; phase?: number }[] = [
  { key: 'media', label: 'Media', icon: Clapperboard },
  { key: 'audio', label: 'Audio', icon: Music },
  { key: 'text', label: 'Text', icon: Type },
  { key: null, label: 'Captions', icon: Captions, phase: 2 },
  { key: null, label: 'Stickers', icon: Smile, phase: 4 },
  { key: null, label: 'Effects', icon: Wand2, phase: 4 },
  { key: null, label: 'Transitions', icon: Columns2, phase: 4 },
  { key: null, label: 'Filters', icon: Blend, phase: 4 },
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

/** The assistant panel arrives in phase 3; this is its collapsed state. */
export function AssistantRail() {
  return (
    <aside
      aria-label="AI assistant, collapsed"
      className="hidden w-14 shrink-0 flex-col items-center gap-3 border-l py-3 lg:flex"
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="grid size-10 place-items-center rounded-lg border border-ai/30 bg-ai/10 text-ai"
            aria-label="Assistant (coming in phase 3)"
          >
            <Sparkles className="size-5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="left">The AI assistant arrives in phase 3</TooltipContent>
      </Tooltip>
      <span className="text-xs font-medium text-ai-text [writing-mode:vertical-rl] rotate-180">Assistant</span>
      <div className="flex-1" />
      <PanelRightOpen className="size-4 text-muted-foreground" />
    </aside>
  )
}
