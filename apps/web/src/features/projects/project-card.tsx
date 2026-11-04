import { formatTime } from '@frameloom/engine'
import { aspectOf } from '@frameloom/schema'
import { Link } from '@tanstack/react-router'
import {
  Copy,
  Folder,
  FolderInput,
  LayoutTemplate,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Share2,
  Trash2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { FolderSummary, ProjectSummary } from '@/server/projects'

export function timeAgo(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  if (d === 1) return 'yesterday'
  if (d < 30) return `${d} days ago`
  return new Date(ms).toLocaleDateString()
}

export interface CardActions {
  onRename?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
  onShare?: () => void
  onSaveTemplate?: () => void
  onMove?: (folderId: string | null) => void
  onRestore?: () => void
  onPurge?: () => void
}

function Menu({ p, folders, a }: { p: ProjectSummary; folders?: FolderSummary[]; a: CardActions }) {
  if (!a.onRename && !a.onDelete && !a.onRestore) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${p.name}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {a.onRestore ? (
          <>
            <DropdownMenuItem onSelect={a.onRestore}>
              <RotateCcw />
              Restore
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={a.onPurge}>
              <X />
              Delete forever
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem onSelect={a.onRename}>
              <Pencil />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={a.onDuplicate}>
              <Copy />
              Duplicate
            </DropdownMenuItem>
            {a.onShare && (
              <DropdownMenuItem onSelect={a.onShare}>
                <Share2 />
                Share…
              </DropdownMenuItem>
            )}
            {a.onMove && folders && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <FolderInput />
                  Move to
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem disabled={!p.folderId} onSelect={() => a.onMove?.(null)}>
                    No folder
                  </DropdownMenuItem>
                  {folders.map((f) => (
                    <DropdownMenuItem key={f.id} disabled={p.folderId === f.id} onSelect={() => a.onMove?.(f.id)}>
                      <Folder style={{ color: f.color }} />
                      {f.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {a.onSaveTemplate && (
              <DropdownMenuItem onSelect={a.onSaveTemplate}>
                <LayoutTemplate />
                Save as template
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={a.onDelete}>
              <Trash2 />
              Move to trash
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Thumb({ p, className }: { p: ProjectSummary; className?: string }) {
  const ratio = aspectOf(p)
  return (
    <>
      {p.thumbnail ? (
        <img src={p.thumbnail} alt="" className={cn('size-full object-contain', className)} />
      ) : (
        <div className="grid size-full place-items-center text-xs text-muted-foreground">Empty project</div>
      )}
      <span className="absolute top-2 left-2 rounded-md bg-black/65 px-1.5 py-0.5 text-xs font-medium text-white">
        {ratio === 'custom' ? `${p.width}×${p.height}` : ratio}
      </span>
      <span className="absolute right-2 bottom-2 rounded-md bg-black/65 px-1.5 py-0.5 font-mono text-xs text-white">
        {formatTime(p.durationUs)}
      </span>
    </>
  )
}

function subtitle(p: ProjectSummary, folder?: FolderSummary) {
  if (p.deletedAt) return `Deleted ${timeAgo(p.deletedAt)}`
  return `Edited ${timeAgo(p.updatedAt)}${folder ? ` · ${folder.name}` : ''}`
}

export function ProjectCard({
  p,
  folders,
  selected,
  onSelect,
  extra,
  ...a
}: {
  p: ProjectSummary
  folders?: FolderSummary[]
  selected?: boolean
  onSelect?: (on: boolean) => void
  /** Extra line under the name (e.g. "Shared by …"). */
  extra?: React.ReactNode
} & CardActions) {
  const folder = folders?.find((f) => f.id === p.folderId)
  const trashed = !!p.deletedAt
  const thumb = (
    <div
      className={cn(
        'relative block h-40 overflow-hidden rounded-xl border bg-muted',
        selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
        trashed && 'opacity-70 grayscale',
      )}
    >
      <Thumb p={p} />
    </div>
  )
  return (
    <div className="group relative flex flex-col gap-3" data-testid="project-card" data-project-id={p.id}>
      {trashed ? (
        thumb
      ) : (
        <Link to="/edit/$projectId" params={{ projectId: p.id }} aria-label={`Open ${p.name}`}>
          {thumb}
        </Link>
      )}
      {onSelect && (
        <span
          className={cn(
            'absolute top-2 right-2 grid size-7 place-items-center rounded-md bg-black/55 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100',
            selected && 'opacity-100',
          )}
        >
          <Checkbox
            checked={selected}
            onCheckedChange={(v) => onSelect(v === true)}
            aria-label={`Select ${p.name}`}
            className="border-white/80"
          />
        </span>
      )}
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{p.name}</span>
          <span className="truncate text-sm text-muted-foreground">{extra ?? subtitle(p, folder)}</span>
        </div>
        <Menu p={p} folders={folders} a={a} />
      </div>
    </div>
  )
}

/** Compact row for the list view. */
export function ProjectRow({ p, folders, selected, onSelect, extra, ...a }: Parameters<typeof ProjectCard>[0]) {
  const folder = folders?.find((f) => f.id === p.folderId)
  const ratio = aspectOf(p)
  return (
    <div
      className={cn('flex items-center gap-3 border-b px-2 py-2 last:border-b-0', selected && 'bg-primary/5')}
      data-testid="project-card"
      data-project-id={p.id}
    >
      {onSelect && (
        <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={`Select ${p.name}`} />
      )}
      <div className="relative h-10 w-16 shrink-0 overflow-hidden rounded-md border bg-muted">
        {p.thumbnail && <img src={p.thumbnail} alt="" className="size-full object-cover" />}
      </div>
      {p.deletedAt ? (
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
      ) : (
        <Link
          to="/edit/$projectId"
          params={{ projectId: p.id }}
          className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
          aria-label={`Open ${p.name}`}
        >
          {p.name}
        </Link>
      )}
      <span className="hidden w-40 truncate text-sm text-muted-foreground md:block">
        {folder ? folder.name : p.deletedAt ? '' : '—'}
      </span>
      <span className="hidden w-16 text-sm text-muted-foreground sm:block">{ratio === 'custom' ? '' : ratio}</span>
      <span className="hidden w-14 font-mono text-xs text-muted-foreground sm:block">{formatTime(p.durationUs)}</span>
      <span className="w-36 truncate text-sm text-muted-foreground">{extra ?? subtitle(p)}</span>
      <Menu p={p} folders={folders} a={a} />
    </div>
  )
}
