import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { NewProjectDialog } from '@/features/projects/new-project-dialog'
import { ProjectCard } from '@/features/projects/project-card'
import { deleteProject, duplicateProject, listProjects, type ProjectSummary, renameProject } from '@/server/projects'

export const projectsQuery = { queryKey: ['projects'], queryFn: () => listProjects() }

export const Route = createFileRoute('/_app/projects')({
  validateSearch: z.object({ new: z.boolean().optional() }),
  head: () => ({ meta: [{ title: 'Projects · Frameloom' }] }),
  component: Projects,
})

function Projects() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/projects' })
  const qc = useQueryClient()
  const { data, isLoading } = useQuery(projectsQuery)
  const [q, setQ] = useState('')
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null)
  const [deleting, setDeleting] = useState<ProjectSummary | null>(null)
  const [name, setName] = useState('')

  const refresh = () => qc.invalidateQueries({ queryKey: ['projects'] })
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) => renameProject({ data: v }),
    onSuccess: () => {
      toast.success('Project renamed')
      setRenaming(null)
      void refresh()
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteProject({ data: { id } }),
    onSuccess: () => {
      toast.success('Project deleted')
      setDeleting(null)
      void refresh()
    },
  })
  const duplicate = useMutation({
    mutationFn: (id: string) => duplicateProject({ data: { id } }),
    onSuccess: () => {
      toast.success('Project duplicated')
      void refresh()
    },
  })

  const list = (data ?? []).filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()))
  const setNewOpen = (open: boolean) => navigate({ search: open ? { new: true } : {}, replace: true })

  return (
    <Page>
      <PageHeader
        title="Projects"
        description={
          data
            ? `${data.length} project${data.length === 1 ? '' : 's'} in this workspace.`
            : 'All projects in this workspace.'
        }
        actions={
          <Button onClick={() => setNewOpen(true)} data-testid="new-project">
            <Plus />
            New project
          </Button>
        }
      />

      <label className="flex h-9 max-w-sm items-center gap-2 rounded-md border border-input px-3 text-muted-foreground">
        <Search className="size-4" />
        <span className="sr-only">Filter projects</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter projects"
          className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
        />
      </label>

      {isLoading ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-52 rounded-xl" />
          ))}
        </div>
      ) : list.length ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="project-grid">
          {list.map((p) => (
            <ProjectCard
              key={p.id}
              p={p}
              onRename={() => {
                setName(p.name)
                setRenaming(p)
              }}
              onDuplicate={() => duplicate.mutate(p.id)}
              onDelete={() => setDeleting(p)}
            />
          ))}
        </div>
      ) : (
        <div
          className="grid place-items-center gap-3 rounded-xl border border-dashed p-12 text-center"
          data-testid="empty-projects"
        >
          <p className="font-medium">{q ? 'No projects match your filter' : 'No projects yet'}</p>
          {!q && (
            <Button onClick={() => setNewOpen(true)}>
              <Plus />
              New project
            </Button>
          )}
        </div>
      )}

      <NewProjectDialog open={!!search.new} onOpenChange={setNewOpen} />

      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent className="sm:max-w-sm">
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (renaming && name.trim()) rename.mutate({ id: renaming.id, name: name.trim() })
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename project</DialogTitle>
            </DialogHeader>
            <Input aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={rename.isPending}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete “{deleting?.name}”?</DialogTitle>
            <DialogDescription>It moves to the trash. Media stays in your library.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleting && remove.mutate(deleting.id)}
              disabled={remove.isPending}
              data-testid="confirm-delete"
            >
              Delete project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}
