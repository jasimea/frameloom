import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { ArrowRight, Captions, Clock, Languages, Plus, Scissors, Smartphone, Type } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Page } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { GetStarted } from '@/features/onboarding/get-started'
import { ProjectCard } from '@/features/projects/project-card'
import { cn } from '@/lib/utils'
import { listProjects } from '@/server/projects'

export const Route = createFileRoute('/_app/')({
  component: Home,
})

const modes = ['Script to video', 'Long video to shorts', 'Edit my footage'] as const
type Mode = (typeof modes)[number]
const LENGTHS = ['15', '30', '60', '90'] as const
const SHAPES = ['9:16', '16:9', '1:1'] as const

const placeholders: Record<Mode, string> = {
  'Script to video': 'A 30 second Reel about our new cold brew. Upbeat, bold captions, end with a visit us card.',
  'Long video to shorts':
    'Upload a podcast, webinar or vlog on the next page and get vertical shorts of its best moments.',
  'Edit my footage': 'Start a blank project and add your clips. The assistant can cut, caption and resize for you.',
}

const tools = [
  {
    name: 'Auto captions',
    desc: 'Word-timed captions, transcribed on your device',
    icon: Captions,
    to: '/ai/transcript',
  },
  { name: 'Long video to shorts', desc: 'Find the best moments in a long recording', icon: Scissors, to: '/ai/shorts' },
  { name: 'Edit by transcript', desc: 'Delete words and the video follows', icon: Type, to: '/ai/transcript' },
  {
    name: 'Translate and dub',
    desc: 'Translated captions and an AI voice in another language',
    icon: Languages,
    to: '/ai/dub',
  },
] as const

/** Cycle through a short list (a compact picker for the prompt bar). */
const next = <T,>(list: readonly T[], v: T) => list[(list.indexOf(v) + 1) % list.length]!

function Home() {
  const { session } = Route.useRouteContext()
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>('Script to video')
  const [prompt, setPrompt] = useState('')
  const [seconds, setSeconds] = useState<(typeof LENGTHS)[number]>('30')
  const [aspect, setAspect] = useState<(typeof SHAPES)[number]>('9:16')
  const first = session.user.name.split(' ')[0]
  const script = mode === 'Script to video'

  function go() {
    if (mode === 'Long video to shorts') return navigate({ to: '/ai/shorts' })
    if (mode === 'Edit my footage') return navigate({ to: '/projects', search: { new: true } })
    if (!prompt.trim()) {
      toast.info('Describe the video you want first.')
      document.getElementById('prompt')?.focus()
      return
    }
    return navigate({ to: '/ai/script', search: { prompt: prompt.trim(), seconds, aspect } })
  }

  return (
    <Page>
      <section className="mx-auto flex w-full max-w-3xl flex-col gap-5 pt-4 md:pt-10">
        <div className="flex flex-col items-center gap-2 text-center">
          <p className="text-sm text-muted-foreground">Welcome, {first}</p>
          <h1 className="text-3xl font-semibold tracking-tight text-balance md:text-4xl">What are we making today?</h1>
          <p className="text-muted-foreground">
            Describe a video, turn a long recording into shorts, or edit your own footage.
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
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) go()
            }}
            disabled={!script}
            placeholder={placeholders[mode]}
            className="resize-none border-0 bg-transparent p-1 text-base shadow-none focus-visible:ring-0 disabled:cursor-default disabled:opacity-100 dark:bg-transparent"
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
            {script && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setAspect(next(SHAPES, aspect))}
                  aria-label={`Shape ${aspect}. Change shape`}
                  data-testid="home-aspect"
                >
                  <Smartphone />
                  {aspect}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSeconds(next(LENGTHS, seconds))}
                  aria-label={`Length ${seconds}s. Change length`}
                  data-testid="home-length"
                >
                  <Clock />
                  {seconds}s
                </Button>
              </>
            )}
            <div className="flex-1" />
            <Button onClick={go} data-testid="generate-draft">
              {script ? 'Generate draft' : mode === 'Edit my footage' ? 'New project' : 'Choose a recording'}
              <ArrowRight />
            </Button>
          </div>
        </Card>
      </section>

      <GetStarted />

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
