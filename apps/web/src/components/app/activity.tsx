import { Link } from '@tanstack/react-router'
import { Activity, CheckCircle2, CircleSlash, Loader2, X, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { cancelJob, clearFinished, type Job, markSeen, useJobs } from '@/features/jobs/store'
import { cn } from '@/lib/utils'

function JobRow({ j }: { j: Job }) {
  const Icon =
    j.status === 'running' ? Loader2 : j.status === 'done' ? CheckCircle2 : j.status === 'error' ? XCircle : CircleSlash
  return (
    <div className="flex flex-col gap-2 px-3 py-3" data-testid="job-row" data-status={j.status}>
      <div className="flex items-start gap-2.5">
        <Icon
          className={cn(
            'mt-0.5 size-4 shrink-0',
            j.status === 'running' && 'animate-spin text-ai',
            j.status === 'done' && 'text-success',
            j.status === 'error' && 'text-destructive',
            (j.status === 'cancelled' || j.status === 'interrupted') && 'text-muted-foreground',
          )}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-medium">{j.title}</span>
          <span className={cn('text-xs text-muted-foreground', j.status === 'error' && 'text-destructive')}>
            {j.status === 'error' ? j.error : j.stage}
          </span>
        </div>
        {j.status === 'running' && (
          <Button variant="ghost" size="icon-xs" aria-label={`Cancel ${j.title}`} onClick={() => cancelJob(j.id)}>
            <X />
          </Button>
        )}
      </div>
      {j.status === 'running' && <Progress aria-label="Job progress" value={j.progress * 100} className="h-1" />}
      {j.results && j.results.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pl-6">
          {j.results.slice(0, 6).map((r) => (
            <Link
              key={r.href}
              to={r.href}
              className="rounded-md border px-2 py-0.5 text-xs text-primary-text hover:bg-accent"
            >
              {r.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

/** App-level progress for AI jobs (opens a list; shows a spinner while anything runs). */
export function ActivityButton({ className }: { className?: string }) {
  const { jobs, seen } = useJobs()
  const running = jobs.filter((j) => j.status === 'running').length
  const unseen = jobs.filter((j) => j.status !== 'running' && (j.finishedAt ?? 0) > seen).length
  return (
    <DropdownMenu onOpenChange={(o) => o && markSeen()}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={running ? `Activity: ${running} running` : 'Activity'}
          className={cn('relative', className)}
          data-testid="activity-button"
        >
          {running ? <Loader2 className="animate-spin text-ai" /> : <Activity />}
          {(running > 0 || unseen > 0) && (
            <span
              className={cn(
                'absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full px-1 text-[10px] leading-4 font-semibold',
                running ? 'bg-ai text-white' : 'bg-primary text-primary-foreground',
              )}
            >
              {running || unseen}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 p-0" data-testid="activity-panel">
        <div className="flex h-10 items-center justify-between border-b px-3">
          <span className="text-sm font-medium">Activity</span>
          {jobs.some((j) => j.status !== 'running') && (
            <Button variant="ghost" size="xs" onClick={() => clearFinished()}>
              Clear finished
            </Button>
          )}
        </div>
        {jobs.length ? (
          <div className="max-h-96 divide-y overflow-y-auto">
            {jobs.map((j) => (
              <JobRow key={j.id} j={j} />
            ))}
          </div>
        ) : (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            AI jobs show up here: shorts, scripts, translations.
          </p>
        )}
        {running > 0 && (
          <p className="border-t px-3 py-2 text-xs text-muted-foreground">
            These run on this device. Keep this tab open until they finish.
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
