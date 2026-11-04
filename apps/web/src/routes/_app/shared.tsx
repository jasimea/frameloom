import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { Users } from 'lucide-react'
import { Page, PageHeader } from '@/components/app/page'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { ProjectCard } from '@/features/projects/project-card'
import { listSharedWithMe } from '@/server/projects'

export const Route = createFileRoute('/_app/shared')({
  head: () => ({ meta: [{ title: 'Shared with me · Frameloom' }] }),
  component: Shared,
})

function Shared() {
  const { data, isLoading } = useQuery({ queryKey: ['shared'], queryFn: () => listSharedWithMe() })
  return (
    <Page>
      <PageHeader title="Shared with me" description="Projects other people shared with your email." />
      {isLoading ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-52 rounded-xl" />
          ))}
        </div>
      ) : data?.length ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="shared-grid">
          {data.map((p) => (
            <div key={p.id} className="relative">
              <ProjectCard
                p={p}
                extra={
                  <span className="flex items-center gap-1.5">
                    <Badge variant={p.access === 'edit' ? 'ai' : 'secondary'} className="h-5 px-1.5 text-[11px]">
                      {p.access === 'edit' ? 'Can edit' : 'View only'}
                    </Badge>
                    <span className="truncate">
                      {p.ownerName} · {p.workspaceName}
                    </span>
                  </span>
                }
              />
            </div>
          ))}
        </div>
      ) : (
        <div
          className="grid place-items-center gap-3 rounded-xl border border-dashed p-12 text-center"
          data-testid="empty-shared"
        >
          <Users className="size-6 text-muted-foreground" />
          <p className="font-medium">Nothing shared with you yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            When someone shares a project with your email, it shows up here.
          </p>
        </div>
      )}
    </Page>
  )
}
