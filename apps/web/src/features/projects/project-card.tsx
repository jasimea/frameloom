import { formatTime } from '@frameloom/engine'
import { aspectOf } from '@frameloom/schema'
import { Link } from '@tanstack/react-router'
import { Copy, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { ProjectSummary } from '@/server/projects'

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

export function ProjectCard({
  p,
  onRename,
  onDuplicate,
  onDelete,
}: {
  p: ProjectSummary
  onRename?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
}) {
  const ratio = aspectOf(p)
  return (
    <div className="group flex flex-col gap-3" data-testid="project-card">
      <Link
        to="/edit/$projectId"
        params={{ projectId: p.id }}
        className="relative block h-40 overflow-hidden rounded-xl border bg-muted"
        aria-label={`Open ${p.name}`}
      >
        {p.thumbnail ? (
          <img src={p.thumbnail} alt="" className="size-full object-contain" />
        ) : (
          <div className="grid size-full place-items-center text-xs text-muted-foreground">Empty project</div>
        )}
        <span className="absolute top-2 left-2 rounded-md bg-black/65 px-1.5 py-0.5 text-xs font-medium text-white">
          {ratio === 'custom' ? `${p.width}×${p.height}` : ratio}
        </span>
        <span className="absolute right-2 bottom-2 rounded-md bg-black/65 px-1.5 py-0.5 font-mono text-xs text-white">
          {formatTime(p.durationUs)}
        </span>
      </Link>
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{p.name}</span>
          <span className="text-sm text-muted-foreground">Edited {timeAgo(p.updatedAt)}</span>
        </div>
        {(onRename || onDelete) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${p.name}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onRename}>
                <Pencil />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onDuplicate}>
                <Copy />
                Duplicate
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}
