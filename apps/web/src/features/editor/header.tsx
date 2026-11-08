import { renameProject } from '@frameloom/engine'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  CloudUpload,
  Download,
  Eye,
  Link2,
  Loader2,
  Palette,
  Redo2,
  Share2,
  Undo2,
  Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ActivityButton } from '@/components/app/activity'
import { LogoMark } from '@/components/app/logo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ShareDialog } from '@/features/projects/share-dialog'
import { cn } from '@/lib/utils'
import { listBrandKits } from '@/server/brand'
import { CommentsButton, CommentsSheet, ReviewLinks } from './comments'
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
    view: { icon: <Eye className="size-3" />, text: 'View only' },
  } as const
  const m = map[save]
  return (
    <Badge
      variant="outline"
      className="gap-1.5"
      data-testid="save-state"
      data-state={save}
      title={save === 'view' ? 'You can look around and export, but changes are not saved.' : undefined}
    >
      {m.icon}
      {m.text}
    </Badge>
  )
}

/** Apply one of the workspace's brand kits to this project. */
function BrandMenu() {
  const ed = useEditor()
  const { doc } = useDoc()
  const { data: kits } = useQuery({ queryKey: ['brand-kits'], queryFn: () => listBrandKits(), enabled: !ed.shared })
  if (ed.shared || ed.access === 'view') return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" data-testid="brand-menu">
          <Palette />
          <span className="hidden lg:inline">{doc.brand ? doc.brand.name : 'Brand'}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Apply a brand kit</DropdownMenuLabel>
        {kits?.length ? (
          kits.map((k) => (
            <DropdownMenuItem
              key={k.id}
              onSelect={async () => {
                try {
                  const changes = await ed.applyBrandKit(k)
                  toast.success(`Applied ${k.name}${changes.length ? `: ${changes.join(', ')}` : ''}`, {
                    action: { label: 'Undo', onClick: () => ed.undo() },
                  })
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : 'Could not apply the brand kit')
                }
              }}
            >
              <span className="flex gap-0.5">
                {k.data.colors.slice(0, 4).map((c) => (
                  <span key={c} className="size-3 rounded-sm" style={{ background: c }} />
                ))}
              </span>
              {k.name}
              {doc.brand?.kitId === k.id && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))
        ) : (
          <DropdownMenuItem disabled>No brand kits yet</DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/brand">Manage brand kits</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ProjectName() {
  const ed = useEditor()
  const { doc } = useDoc()
  const [value, setValue] = useState(doc.name)
  useEffect(() => setValue(doc.name), [doc.name])
  return (
    <input
      aria-label="Video name"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() =>
        value.trim() && value !== doc.name && ed.history.apply('Rename video', (d) => renameProject(d, value))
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

function ShareMenu() {
  const ed = useEditor()
  const { doc } = useDoc()
  const [people, setPeople] = useState(false)
  const [review, setReview] = useState(false)
  if (ed.access === 'view') return null
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" data-testid="share-menu">
            <Share2 />
            <span className="hidden lg:inline">Share</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {!ed.shared && (
            <DropdownMenuItem onSelect={() => setPeople(true)}>
              <Users />
              Share with people…
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setReview(true)} data-testid="open-review-links">
            <Link2 />
            Review link…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ShareDialog
        project={people ? { id: doc.id, name: doc.name } : null}
        onOpenChange={(o) => !o && setPeople(false)}
      />
      <Dialog open={review} onOpenChange={setReview}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Review link</DialogTitle>
            <DialogDescription>
              Anyone with the link can watch and leave timestamped comments. No account needed.
            </DialogDescription>
          </DialogHeader>
          <ReviewLinks />
        </DialogContent>
      </Dialog>
    </>
  )
}

export function EditorHeader({ onExport }: { onExport: () => void }) {
  const ed = useEditor()
  const [commentsOpen, setCommentsOpen] = useState(
    () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('comments'),
  )
  const { canUndo, canRedo, undoLabel, redoLabel } = useDoc()
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-sidebar px-2 md:px-4">
      <Button
        variant="ghost"
        size="icon-sm"
        asChild
        aria-label={ed.shared ? 'Back to shared with me' : 'Back to projects'}
      >
        <Link to={ed.shared ? '/shared' : '/projects'} search={ed.folder ? { folder: ed.folder.id } : {}}>
          <ChevronLeft />
        </Link>
      </Button>
      <LogoMark className="hidden size-6 md:block" />
      <nav aria-label="Breadcrumb" className="hidden items-center gap-1 text-sm text-muted-foreground lg:flex">
        <Link to="/projects" className="hover:text-foreground">
          Projects
        </Link>
        <span>/</span>
        {ed.folder && (
          <>
            <Link
              to="/projects"
              search={{ folder: ed.folder.id }}
              className="max-w-40 truncate hover:text-foreground"
              data-testid="breadcrumb-project"
            >
              {ed.folder.name}
            </Link>
            <span>/</span>
          </>
        )}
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
      <ActivityButton />
      <CommentsButton onClick={() => setCommentsOpen(true)} />
      <ShareMenu />
      <BrandMenu />
      <Button size="sm" onClick={onExport} data-testid="open-export">
        <Download />
        Export
      </Button>
      <CommentsSheet open={commentsOpen} onOpenChange={setCommentsOpen} />
    </header>
  )
}
