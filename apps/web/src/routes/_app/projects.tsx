import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import {
  ArrowLeft,
  ChevronDown,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  Languages,
  LayoutGrid,
  List,
  MoreHorizontal,
  Palette,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { Page, PageHeader } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { foldersQuery } from '@/features/projects/in-project'
import { NewProjectDialog } from '@/features/projects/new-project-dialog'
import { type CardActions, ProjectCard, ProjectRow } from '@/features/projects/project-card'
import { ShareDialog } from '@/features/projects/share-dialog'
import { cn } from '@/lib/utils'
import { listBrandKits } from '@/server/brand'
import {
  createFolder,
  deleteFolder,
  duplicateProject,
  type FolderSummary,
  listProjects,
  moveProjects,
  type ProjectSummary,
  purgeProjects,
  renameProject,
  restoreProjects,
  TRASH_DAYS,
  trashProjects,
  updateFolder,
} from '@/server/projects'
import { saveAsTemplate } from '@/server/templates'

export const projectsQuery = { queryKey: ['projects'], queryFn: () => listProjects() }
export { foldersQuery } from '@/features/projects/in-project'

const FOLDER_COLORS = ['#f97316', '#facc15', '#4ade80', '#2dd4bf', '#60a5fa', '#a78bfa', '#f472b6', '#94a3b8']

export const Route = createFileRoute('/_app/projects')({
  validateSearch: z.object({
    new: z.boolean().optional(),
    folder: z.string().optional(),
    trash: z.boolean().optional(),
  }),
  head: () => ({ meta: [{ title: 'Projects · Frameloom' }] }),
  // `folder` is a project (a group of videos with its own brand kit).
  component: Projects,
})

type Sort = 'updated' | 'name' | 'created'

function useDebounced<T>(v: T, ms = 250) {
  const [d, setD] = useState(v)
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms)
    return () => clearTimeout(t)
  }, [v, ms])
  return d
}

function Projects() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/projects' })
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const [sort, setSort] = useState<Sort>('updated')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  // Read the saved view after hydration (the server can't see localStorage).
  useEffect(() => {
    if (localStorage.getItem('frameloom:projects-view') === 'list') setView('list')
  }, [])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null)
  const [sharing, setSharing] = useState<ProjectSummary | null>(null)
  const [templating, setTemplating] = useState<ProjectSummary | null>(null)
  const [purging, setPurging] = useState<string[] | null>(null)
  const [folderDialog, setFolderDialog] = useState<null | { mode: 'new' } | { mode: 'edit'; folder: FolderSummary }>(
    null,
  )

  const trash = !!search.trash
  const filters = { folderId: search.folder, trash, q: dq || undefined, sort }
  const { data, isLoading } = useQuery({
    queryKey: ['projects', filters],
    queryFn: () => listProjects({ data: filters }),
    // Videos are made elsewhere (editor, AI tools): always show the latest when this page opens.
    staleTime: 0,
  })
  const { data: folders } = useQuery({ ...foldersQuery, staleTime: 0 })
  const activeFolder = folders?.find((f) => f.id === search.folder)

  // Selection resets when the list changes context.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on view change only
  useEffect(() => setSelected(new Set()), [search.folder, trash])

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['projects'] })
    void qc.invalidateQueries({ queryKey: ['folders'] })
  }
  const run = <T,>(fn: () => Promise<T>, ok: (r: T) => string) =>
    fn()
      .then((r) => {
        toast.success(ok(r))
        setSelected(new Set())
        refresh()
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Something went wrong'))

  const toTrash = (ids: string[]) =>
    run(
      () => trashProjects({ data: { ids } }),
      (r) => `Moved ${r.count} video${r.count > 1 ? 's' : ''} to the trash`,
    )
  const restore = (ids: string[]) =>
    run(
      () => restoreProjects({ data: { ids } }),
      (r) => `Restored ${r.count} video${r.count > 1 ? 's' : ''}`,
    )
  const move = (ids: string[], folderId: string | null) =>
    run(
      () => moveProjects({ data: { ids, folderId } }),
      () => (folderId ? `Moved to ${folders?.find((f) => f.id === folderId)?.name}` : 'Removed from the project'),
    )
  const duplicate = (id: string) =>
    run(
      () => duplicateProject({ data: { id } }),
      () => 'Video duplicated',
    )

  const list = data ?? []
  const setNewOpen = (open: boolean) =>
    navigate({ search: (s) => ({ ...s, new: open ? true : undefined }), replace: true })
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s)
      if (on) n.add(id)
      else n.delete(id)
      return n
    })
  const actions = (p: ProjectSummary): CardActions =>
    trash
      ? { onRestore: () => restore([p.id]), onPurge: () => setPurging([p.id]) }
      : {
          onRename: () => setRenaming(p),
          onDuplicate: () => duplicate(p.id),
          onDelete: () => toTrash([p.id]),
          onShare: () => setSharing(p),
          onSaveTemplate: () => setTemplating(p),
          onMove: (f) => move([p.id], f),
        }
  const sel = [...selected]
  const title = trash ? 'Trash' : (activeFolder?.name ?? 'Projects')
  const videos = (n: number) => `${n} video${n === 1 ? '' : 's'}`

  return (
    <Page>
      {(activeFolder || trash) && (
        <Link
          to="/projects"
          search={{}}
          className="-mb-4 flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          All projects
        </Link>
      )}
      <PageHeader
        title={title}
        description={
          trash
            ? `Deleted videos stay here for ${TRASH_DAYS} days, then they’re removed for good.`
            : activeFolder
              ? `${data ? videos(list.length) : 'Videos'} · ${
                  activeFolder.brandKitName ? `Brand kit: ${activeFolder.brandKitName}` : 'No brand kit'
                }`
              : 'Group videos by client, team or topic. New videos in a project start with its brand kit.'
        }
        actions={
          <div className="flex items-center gap-2">
            {activeFolder && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="Project actions">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setFolderDialog({ mode: 'edit', folder: activeFolder })}>
                    Edit project
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() =>
                      run(
                        () => deleteFolder({ data: { id: activeFolder.id } }),
                        () => `Deleted the project “${activeFolder.name}”. Its videos are kept in All videos.`,
                      ).then(() => navigate({ search: {} }))
                    }
                  >
                    Delete project
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {!activeFolder && !trash && (
              <>
                <Button variant="ghost" asChild>
                  <Link to="/projects" search={{ trash: true }}>
                    <Trash2 />
                    Trash
                  </Link>
                </Button>
                <Button variant="outline" onClick={() => setFolderDialog({ mode: 'new' })} data-testid="new-folder">
                  <FolderPlus />
                  New project
                </Button>
              </>
            )}
            {!trash && <NewVideoMenu folderId={activeFolder?.id} onBlank={() => setNewOpen(true)} />}
          </div>
        }
      />

      {!activeFolder && !trash && (
        <section className="flex flex-col gap-3" aria-label="Projects">
          <div
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
            data-testid="project-tiles"
          >
            {folders?.map((f) => (
              <Link
                key={f.id}
                to="/projects"
                search={{ folder: f.id }}
                className="flex items-start gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-accent"
                data-testid="project-tile"
              >
                <span
                  className="grid size-10 shrink-0 place-items-center rounded-lg"
                  style={{ background: `${f.color}26` }}
                >
                  <Folder className="size-5" style={{ color: f.color }} />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-medium">{f.name}</span>
                  <span className="text-xs text-muted-foreground">{videos(f.count)}</span>
                  <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                    <Palette className="size-3" />
                    {f.brandKitName ?? 'No brand kit'}
                  </span>
                </span>
              </Link>
            ))}
            <button
              type="button"
              onClick={() => setFolderDialog({ mode: 'new' })}
              className="flex items-center gap-3 rounded-xl border border-dashed p-4 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <span className="grid size-10 place-items-center rounded-lg border border-dashed">
                <Plus className="size-5" />
              </span>
              {folders?.length ? 'New project' : 'Create your first project (e.g. a client or team)'}
            </button>
          </div>
          <h2 className="mt-3 text-sm font-medium text-muted-foreground">All videos</h2>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-9 w-full max-w-sm items-center gap-2 rounded-md border border-input px-3 text-muted-foreground">
          <Search className="size-4" />
          <span className="sr-only">Search videos</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search videos"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
          />
        </label>
        <div className="flex-1" />
        <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
          <SelectTrigger className="w-[150px]" aria-label="Sort videos">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="updated">{trash ? 'Recently deleted' : 'Last edited'}</SelectItem>
            <SelectItem value="created">Newest</SelectItem>
            <SelectItem value="name">Name</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex rounded-md border p-0.5" role="radiogroup" aria-label="View">
          {(['grid', 'list'] as const).map((v) => (
            <Button
              key={v}
              variant="ghost"
              size="icon-sm"
              role="radio"
              aria-checked={view === v}
              aria-label={v === 'grid' ? 'Grid view' : 'List view'}
              className={cn(view === v && 'bg-accent')}
              onClick={() => {
                setView(v)
                localStorage.setItem('frameloom:projects-view', v)
              }}
            >
              {v === 'grid' ? <LayoutGrid /> : <List />}
            </Button>
          ))}
        </div>
      </div>

      {sel.length > 0 && (
        <div
          className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 shadow-lg"
          data-testid="bulk-bar"
        >
          <span className="text-sm font-medium">{sel.length} selected</span>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set(list.map((p) => p.id)))}>
            Select all
          </Button>
          <div className="flex-1" />
          {trash ? (
            <>
              <Button variant="outline" size="sm" onClick={() => restore(sel)}>
                <RotateCcw />
                Restore
              </Button>
              <Button variant="destructive" size="sm" onClick={() => setPurging(sel)}>
                Delete forever
              </Button>
            </>
          ) : (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" data-testid="bulk-move">
                    <FolderInput />
                    Move to
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onSelect={() => move(sel, null)}>No project</DropdownMenuItem>
                  {folders?.map((f) => (
                    <DropdownMenuItem key={f.id} onSelect={() => move(sel, f.id)}>
                      <Folder style={{ color: f.color }} />
                      {f.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="outline" size="sm" onClick={() => toTrash(sel)} data-testid="bulk-trash">
                <Trash2 />
                Move to trash
              </Button>
            </>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={() => setSelected(new Set())}>
            <X />
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-52 rounded-xl" />
          ))}
        </div>
      ) : list.length ? (
        view === 'grid' ? (
          <div
            className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
            data-testid="project-grid"
          >
            {list.map((p) => (
              <ProjectCard
                key={p.id}
                p={p}
                folders={folders}
                selected={selected.has(p.id)}
                onSelect={(on) => toggle(p.id, on)}
                {...actions(p)}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-xl border" data-testid="project-grid">
            {list.map((p) => (
              <ProjectRow
                key={p.id}
                p={p}
                folders={folders}
                selected={selected.has(p.id)}
                onSelect={(on) => toggle(p.id, on)}
                {...actions(p)}
              />
            ))}
          </div>
        )
      ) : (
        <div
          className="grid place-items-center gap-3 rounded-xl border border-dashed p-12 text-center"
          data-testid="empty-projects"
        >
          <p className="font-medium">
            {trash
              ? 'Trash is empty'
              : q
                ? 'No videos match your search'
                : activeFolder
                  ? 'No videos in this project yet'
                  : 'No videos yet'}
          </p>
          {!q && !trash && (
            <p className="max-w-sm text-sm text-muted-foreground">
              {activeFolder
                ? 'Use “New video” to make one with this project’s brand kit, or “Move to” on any video.'
                : 'Start from scratch or from a template.'}
            </p>
          )}
          {!q && !trash && !activeFolder && (
            <div className="flex gap-2">
              <Button onClick={() => setNewOpen(true)}>
                <Plus />
                New video
              </Button>
              <Button variant="outline" asChild>
                <Link to="/templates">Browse templates</Link>
              </Button>
            </div>
          )}
        </div>
      )}

      <NewProjectDialog open={!!search.new} onOpenChange={setNewOpen} folderId={search.folder} />
      <ShareDialog project={sharing} onOpenChange={(o) => !o && setSharing(null)} />
      <RenameDialog
        project={renaming}
        onClose={() => setRenaming(null)}
        onSave={(name) =>
          renaming &&
          run(
            () => renameProject({ data: { id: renaming.id, name } }),
            () => 'Video renamed',
          ).then(() => setRenaming(null))
        }
      />
      <TemplateDialog project={templating} onClose={() => setTemplating(null)} />
      <FolderDialog state={folderDialog} onClose={() => setFolderDialog(null)} onDone={refresh} />
      <Dialog open={!!purging} onOpenChange={(o) => !o && setPurging(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              Delete {purging?.length === 1 ? 'this video' : `${purging?.length} videos`} forever?
            </DialogTitle>
            <DialogDescription>This can’t be undone. Media stays in your library.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPurging(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              data-testid="confirm-purge"
              onClick={() =>
                purging &&
                run(
                  () => purgeProjects({ data: { ids: purging } }),
                  (r) => `Deleted ${r.count} video${r.count > 1 ? 's' : ''} forever`,
                ).then(() => setPurging(null))
              }
            >
              Delete forever
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}

/** "New video" inside a project (or anywhere): blank, or one of the AI tools, saved into the project. */
function NewVideoMenu({ folderId, onBlank }: { folderId?: string; onBlank: () => void }) {
  const search = folderId ? { folder: folderId } : {}
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button data-testid="new-project">
          <Plus />
          New video
          <ChevronDown className="opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={onBlank} data-testid="new-blank-video">
          <Film />
          Blank video
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/ai/script" search={search} data-testid="new-script-video">
            <FileText />
            Script to video
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/ai/shorts" search={search}>
            <Scissors />
            Long video to shorts
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/ai/dub" search={search}>
            <Languages />
            Translate and dub
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function RenameDialog({
  project,
  onClose,
  onSave,
}: {
  project: ProjectSummary | null
  onClose: () => void
  onSave: (name: string) => void
}) {
  const [name, setName] = useState('')
  useEffect(() => setName(project?.name ?? ''), [project])
  return (
    <Dialog open={!!project} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) onSave(name.trim())
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename video</DialogTitle>
          </DialogHeader>
          <Input aria-label="Video name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function TemplateDialog({
  project,
  onClose,
}: {
  project: { id: string; name: string } | null
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [category, setCategory] = useState('Team')
  useEffect(() => setName(project?.name ?? ''), [project])
  const save = useMutation({
    mutationFn: () => saveAsTemplate({ data: { projectId: project!.id, name: name.trim(), category } }),
    onSuccess: () => {
      toast.success('Saved as a team template', {
        action: { label: 'View', onClick: () => location.assign('/templates') },
      })
      void qc.invalidateQueries({ queryKey: ['templates'] })
      onClose()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save the template'),
  })
  return (
    <Dialog open={!!project} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Save as template</DialogTitle>
            <DialogDescription>
              Your team can start new videos from it. Media stays linked from the library.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="tpl-name">Template name</Label>
            <Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label>Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="w-full" aria-label="Template category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['Team', 'Social', 'Marketing', 'YouTube', 'Podcast'].map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending} data-testid="save-template">
              Save template
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function FolderDialog({
  state,
  onClose,
  onDone,
}: {
  state: null | { mode: 'new' } | { mode: 'edit'; folder: FolderSummary }
  onClose: () => void
  onDone: () => void
}) {
  const navigate = useNavigate({ from: '/projects' })
  const [name, setName] = useState('')
  const [color, setColor] = useState(FOLDER_COLORS[0]!)
  const [kitId, setKitId] = useState('none')
  const { data: kits } = useQuery({ queryKey: ['brand-kits'], queryFn: () => listBrandKits(), enabled: !!state })
  useEffect(() => {
    if (state?.mode === 'edit') {
      setName(state.folder.name)
      setColor(state.folder.color)
      setKitId(state.folder.brandKitId ?? 'none')
    } else {
      setName('')
      setColor(FOLDER_COLORS[Math.floor(Math.random() * FOLDER_COLORS.length)]!)
      setKitId('none')
    }
  }, [state])
  const submit = async () => {
    const brandKitId = kitId === 'none' ? null : kitId
    try {
      if (state?.mode === 'edit')
        await updateFolder({ data: { id: state.folder.id, name: name.trim(), color, brandKitId } })
      else {
        const { id } = await createFolder({ data: { name: name.trim(), color, brandKitId } })
        void navigate({ search: { folder: id } })
      }
      onDone()
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the project')
    }
  }
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>{state?.mode === 'edit' ? 'Edit project' : 'New project'}</DialogTitle>
            <DialogDescription>A group of videos, e.g. a client or a team, with its own brand kit.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="project-folder-name">Name</Label>
            <Input
              id="project-folder-name"
              aria-label="Project name"
              placeholder="e.g. HR Organization"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>
          <div className="grid gap-2">
            <Label>Brand kit</Label>
            <Select value={kitId} onValueChange={setKitId}>
              <SelectTrigger className="w-full" aria-label="Brand kit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No brand kit</SelectItem>
                {kits?.map((k) => (
                  <SelectItem key={k.id} value={k.id}>
                    {k.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">
              New videos in this project start with it: logo, colours, fonts, caption style and voice.{' '}
              <Link to="/brand" className="underline underline-offset-2">
                Make a brand kit
              </Link>
            </span>
          </div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Project colour">
            {FOLDER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={`Colour ${c}`}
                onClick={() => setColor(c)}
                className={cn(
                  'size-7 rounded-full',
                  color === c && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
                )}
                style={{ background: c }}
              />
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" data-testid="save-folder">
              {state?.mode === 'edit' ? 'Save' : 'Create project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
