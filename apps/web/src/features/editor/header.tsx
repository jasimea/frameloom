import { renameProject } from '@frameloom/engine'
import { Link } from '@tanstack/react-router'
import { AlertTriangle, Check, ChevronLeft, CloudUpload, Download, Loader2, Redo2, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { LogoMark } from '@/components/app/logo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useDoc, useEditor, useUI } from './context'

function SaveBadge() {
  const save = useUI((s) => s.save)
  const uploads = useUI((s) => s.uploads)
  const uploading = Object.values(uploads).filter((u) => u.status === 'uploading' || u.status === 'probing')
  if (uploading.length)
    return (
      <Badge variant="outline" className="gap-1.5" data-testid="save-state">
        <CloudUpload className="size-3" />
        Uploading {uploading.length}
      </Badge>
    )
  const map = {
    saved: { icon: <Check className="size-3 text-success" />, text: 'Saved' },
    saving: { icon: <Loader2 className="size-3 animate-spin" />, text: 'Saving…' },
    unsaved: { icon: <span className="size-1.5 rounded-full bg-primary" />, text: 'Unsaved' },
    error: { icon: <AlertTriangle className="size-3 text-destructive" />, text: 'Save failed' },
    conflict: { icon: <AlertTriangle className="size-3 text-destructive" />, text: 'Changed elsewhere' },
  } as const
  const m = map[save]
  return (
    <Badge variant="outline" className="gap-1.5" data-testid="save-state" data-state={save}>
      {m.icon}
      {m.text}
    </Badge>
  )
}

function ProjectName() {
  const ed = useEditor()
  const { doc } = useDoc()
  const [value, setValue] = useState(doc.name)
  useEffect(() => setValue(doc.name), [doc.name])
  return (
    <input
      aria-label="Project name"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() =>
        value.trim() && value !== doc.name && ed.history.apply('Rename project', (d) => renameProject(d, value))
      }
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className="h-8 w-48 min-w-0 truncate rounded-md border border-transparent bg-transparent px-2 text-sm font-semibold outline-none hover:border-input focus:border-input md:w-64"
    />
  )
}

function ViewTabs() {
  const ed = useEditor()
  const view = useUI((s) => s.view)
  return (
    <div
      role="tablist"
      aria-label="Editing view"
      className="ml-2 hidden h-8 items-center rounded-lg border bg-muted p-[3px] sm:flex"
    >
      {(['timeline', 'transcript'] as const).map((v) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={view === v}
          onClick={() => {
            ed.player?.pause()
            ed.ui.setState({ view: v })
          }}
          className={cn(
            'h-[26px] rounded-md px-3 text-[13px] font-medium capitalize text-muted-foreground',
            view === v && 'bg-background text-foreground shadow-sm',
          )}
        >
          {v}
        </button>
      ))}
    </div>
  )
}

export function EditorHeader({ onExport }: { onExport: () => void }) {
  const ed = useEditor()
  const { canUndo, canRedo, undoLabel, redoLabel } = useDoc()
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-sidebar px-2 md:px-4">
      <Button variant="ghost" size="icon-sm" asChild aria-label="Back to projects">
        <Link to="/projects">
          <ChevronLeft />
        </Link>
      </Button>
      <LogoMark className="hidden size-6 md:block" />
      <nav aria-label="Breadcrumb" className="hidden items-center gap-1 text-sm text-muted-foreground lg:flex">
        <Link to="/projects" className="hover:text-foreground">
          Projects
        </Link>
        <span>/</span>
      </nav>
      <ProjectName />
      <SaveBadge />
      <ViewTabs />
      <div className="ml-1 flex items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!canUndo} onClick={() => ed.undo()}>
              <Undo2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{undoLabel ? `Undo ${undoLabel}` : 'Undo'} · ⌘Z</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!canRedo} onClick={() => ed.redo()}>
              <Redo2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{redoLabel ? `Redo ${redoLabel}` : 'Redo'} · ⇧⌘Z</TooltipContent>
        </Tooltip>
      </div>
      <div className="flex-1" />
      <Button size="sm" onClick={onExport} data-testid="open-export">
        <Download />
        Export
      </Button>
    </header>
  )
}
