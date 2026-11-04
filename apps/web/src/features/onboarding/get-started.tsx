import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, Compass, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'
import { getOnboarding, type Onboarding } from '@/server/onboarding'

const HIDDEN = 'frameloom:get-started-hidden'

type Step = { key: keyof Omit<Onboarding, 'latestProjectId'>; title: string; hint: string; to: string; search?: object }
const STEPS: Step[] = [
  {
    key: 'project',
    title: 'Create a project',
    hint: 'Pick a shape for where it will be posted.',
    to: '/projects',
    search: { new: true },
  },
  {
    key: 'media',
    title: 'Add your footage',
    hint: 'Videos, photos and music, from your computer or phone.',
    to: '/library',
  },
  { key: 'ai', title: 'Ask the assistant for an edit', hint: '“Add captions and make it 9:16”.', to: '/projects' },
  {
    key: 'share',
    title: 'Share or get feedback',
    hint: 'Invite your team, or send a review link.',
    to: '/settings/members',
  },
]

/** First-run checklist on Home. Progress comes from the server; it disappears when done or dismissed. */
export function GetStarted() {
  const [hidden, setHidden] = useState(true)
  useEffect(() => setHidden(localStorage.getItem(HIDDEN) === '1'), [])
  const { data } = useQuery({ queryKey: ['onboarding'], queryFn: () => getOnboarding(), enabled: !hidden })
  if (hidden || !data) return null
  const done = STEPS.filter((s) => data[s.key]).length
  if (done === STEPS.length) return null

  return (
    <Card className="gap-4 p-5" data-testid="get-started" aria-labelledby="get-started-title">
      <div className="flex items-start gap-3">
        <div className="flex flex-1 flex-col gap-1">
          <h2 id="get-started-title" className="font-semibold">
            Get started
          </h2>
          <p className="text-sm text-muted-foreground">
            {done} of {STEPS.length} done
          </p>
        </div>
        {data.latestProjectId && (
          <Button variant="outline" size="sm" asChild>
            <Link to="/edit/$projectId" params={{ projectId: data.latestProjectId }} search={{ tour: true }}>
              <Compass />
              Show me around the editor
            </Link>
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Hide Get started"
          onClick={() => {
            localStorage.setItem(HIDDEN, '1')
            setHidden(true)
          }}
        >
          <X />
        </Button>
      </div>
      <Progress
        value={(done / STEPS.length) * 100}
        aria-label={`Get started: ${done} of ${STEPS.length} done`}
        className="h-1"
      />
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s) => {
          const ok = data[s.key]
          return (
            <li key={s.key}>
              <Link
                to={s.to}
                search={s.search as never}
                className={cn(
                  'flex h-full gap-3 rounded-lg border p-3 transition-colors hover:bg-accent/50',
                  ok && 'opacity-70',
                )}
                data-testid={`get-started-${s.key}`}
                data-done={ok}
              >
                <span
                  className={cn(
                    'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border',
                    ok && 'border-success bg-success text-background',
                  )}
                >
                  {ok && <Check className="size-3" />}
                  <span className="sr-only">{ok ? 'Done:' : 'To do:'}</span>
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className={cn('text-sm font-medium', ok && 'line-through')}>{s.title}</span>
                  <span className="text-xs text-muted-foreground">{s.hint}</span>
                </span>
              </Link>
            </li>
          )
        })}
      </ol>
    </Card>
  )
}
