import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowRight, Captions, Clock, Languages, Paperclip, Plus, Scissors, Smartphone, Type } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Page } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { ProjectCard } from '@/features/projects/project-card'
import { cn } from '@/lib/utils'
import { listProjects } from '@/server/projects'

export const Route = createFileRoute('/_app/')({
  component: Home,
})

const modes = ['Script to video', 'Long video to shorts', 'Edit my footage'] as const

const tools = [
  { name: 'Auto captions', desc: 'Word-timed captions in 100+ languages', icon: Captions, to: '/ai/transcript' },
  { name: 'Long video to shorts', desc: 'Find the best moments in a long recording', icon: Scissors, to: '/ai/shorts' },
  { name: 'Edit by transcript', desc: 'Delete words and the video follows', icon: Type, to: '/ai/transcript' },
  { name: 'Translate and dub', desc: 'New language versions in the original voice', icon: Languages, to: '/ai/dub' },
] as const

function Home() {
  const { session } = Route.useRouteContext()
  const [mode, setMode] = useState<(typeof modes)[number]>('Script to video')
  const [prompt, setPrompt] = useState('')
  const first = session.user.name.split(' ')[0]

  return (
    <Page>
      <section className="mx-auto flex w-full max-w-3xl flex-col gap-5 pt-4 md:pt-10">
        <div className="flex flex-col items-center gap-2 text-center">
          <p className="text-sm text-muted-foreground">Welcome, {first}</p>
          <h1 className="text-3xl font-semibold tracking-tight text-balance md:text-4xl">What are we making today?</h1>
          <p className="text-muted-foreground">
            Describe a video, drop in footage, or paste a link to a long recording.
          </p>
        </div>
        <Card className="gap-3 p-4">
          <label htmlFor="prompt" className="sr-only">
            Describe your video
          </label>
          <Textarea
            id="prompt"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="A 45 second Reel about our new cold brew. Upbeat, bold captions, end with a visit us card."
            className="resize-none border-0 bg-transparent p-1 text-base shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <div className="flex flex-wrap items-center gap-2">
            {modes.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={cn(
                  'h-8 rounded-full border px-3 text-[13px] font-medium transition-colors',
                  mode === m ? 'border-primary/45 bg-primary/10 text-primary-text' : 'hover:bg-accent',
                )}
              >
                {m}
              </button>
            ))}
            <Button variant="ghost" size="sm">
              <Smartphone />
              9:16
            </Button>
            <Button variant="ghost" size="sm">
              <Clock />
              45s
            </Button>
            <div className="flex-1" />
            <Button variant="outline" size="icon" aria-label="Attach footage">
              <Paperclip />
            </Button>
            <Button onClick={() => toast.info(`${mode} arrives in a later phase. Your prompt is saved.`)}>
              Generate draft
              <ArrowRight />
            </Button>
          </div>
        </Card>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold tracking-tight">Quick tools</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {tools.map((t) => (
            <Link key={t.name} to={t.to}>
              <Card className="h-full gap-3 p-4 transition-colors hover:bg-accent/40">
                <span className="grid size-9 place-items-center rounded-lg bg-ai/10 text-ai">
                  <t.icon className="size-5" />
                </span>
                <span className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{t.name}</span>
                  <span className="text-sm text-muted-foreground">{t.desc}</span>
                </span>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <RecentProjects />
    </Page>
  )
}

function RecentProjects() {
  const { data } = useQuery({ queryKey: ['projects'], queryFn: () => listProjects() })
  const recent = (data ?? []).slice(0, 4)
  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold tracking-tight">Recent projects</h2>
        {recent.length > 0 && (
          <Button variant="ghost" size="sm" asChild>
            <Link to="/projects">View all</Link>
          </Button>
        )}
      </div>
      {recent.length ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {recent.map((p) => (
            <ProjectCard key={p.id} p={p} />
          ))}
        </div>
      ) : (
        <div
          className="grid place-items-center gap-3 rounded-xl border border-dashed p-10 text-center"
          data-testid="empty-projects"
        >
          <p className="font-medium">No projects yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Start from a blank timeline or describe a video above.
          </p>
          <Button asChild>
            <Link to="/projects" search={{ new: true }}>
              <Plus />
              New project
            </Link>
          </Button>
        </div>
      )}
    </section>
  )
}
