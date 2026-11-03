import { cn } from '@/lib/utils'

export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-6 md:px-10 md:py-8', className)}>
      {children}
    </div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: string
  actions?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-balance md:text-3xl">{title}</h1>
        {description && <p className="text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  )
}

export function ComingSoon({ title, description, phase }: { title: string; description: string; phase: number }) {
  return (
    <Page>
      <PageHeader title={title} description={description} />
      <div className="grid min-h-64 place-items-center rounded-xl border border-dashed p-10 text-center">
        <div className="flex max-w-md flex-col gap-2">
          <span className="text-sm font-medium">Coming in phase {phase}</span>
          <span className="text-sm text-muted-foreground">
            This screen is designed and scheduled. It will be built in phase {phase} of the roadmap.
          </span>
        </div>
      </div>
    </Page>
  )
}
