import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, Folder, Palette } from 'lucide-react'
import { useEffect } from 'react'
import { type FolderSummary, listFolders } from '@/server/projects'

export const foldersQuery = { queryKey: ['folders'], queryFn: () => listFolders() }

/** The project (a folder of videos with its brand kit) a page was opened from, if any. */
export function useProject(folderId: string | undefined): FolderSummary | undefined {
  const { data } = useQuery({ ...foldersQuery, enabled: !!folderId })
  return folderId ? data?.find((f) => f.id === folderId) : undefined
}

/** Start an AI tool with the project's brand kit selected (the user can still change it). */
export function useProjectKit(project: FolderSummary | undefined, kitId: string, setKitId: (id: string) => void) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the project's kit becomes known
  useEffect(() => {
    if (project?.brandKitId && kitId === 'none') setKitId(project.brandKitId)
  }, [project?.brandKitId])
}

/** "Creating in HR Organization · Brand: HR" with a way back to the project. */
export function InProjectBar({ project }: { project: FolderSummary | undefined }) {
  if (!project) return null
  return (
    <div
      className="-mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-2 text-sm"
      data-testid="in-project"
    >
      <Link
        to="/projects"
        search={{ folder: project.id }}
        className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" />
        Back
      </Link>
      <span className="flex items-center gap-1.5">
        <Folder className="size-4" style={{ color: project.color }} />
        New video in <span className="font-medium">{project.name}</span>
      </span>
      {project.brandKitName && (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Palette className="size-3.5" />
          Brand kit: {project.brandKitName}
        </span>
      )}
    </div>
  )
}
