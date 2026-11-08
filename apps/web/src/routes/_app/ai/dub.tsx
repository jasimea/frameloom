import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Captions, Check, Languages, Loader2, Mic, MicOff } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { Page, PageHeader } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { aiMock } from '@/features/ai-tools/common'
import { TestVoiceNotice } from '@/features/ai-tools/test-voice-notice'
import { buildTranslatedDoc, captionClips, captionText, TARGET_LANGUAGES } from '@/features/ai-tools/translate'
import { type JobResult, startJob, useJobs } from '@/features/jobs/store'
import { InProjectBar, useProject } from '@/features/projects/in-project'
import { cn } from '@/lib/utils'
import { aiCapabilities, createProjectFromDoc, synthesizeSpeech, translateLines } from '@/server/ai-tools'
import { getProject, listProjects } from '@/server/projects'

export const Route = createFileRoute('/_app/ai/dub')({
  /** `folder`: the project to save the dubbed videos in (default: the source video's project). */
  validateSearch: z.object({ folder: z.string().optional() }),
  head: () => ({ meta: [{ title: 'Translate and dub · Frameloom' }] }),
  component: Dub,
})

const store = createStore<{ jobId: string | null; created: JobResult[] }>(() => ({ jobId: null, created: [] }))

function Dub() {
  const st = useStore(store)
  const { jobs } = useJobs()
  const job = jobs.find((j) => j.id === st.jobId)
  const running = job?.status === 'running'
  const { data: projects } = useQuery({ queryKey: ['projects', {}], queryFn: () => listProjects({ data: {} }) })
  const { data: caps } = useQuery({ queryKey: ['ai-caps'], queryFn: () => aiCapabilities() })
  const project = useProject(Route.useSearch().folder)
  const [projectId, setProjectId] = useState<string>('')
  const [langs, setLangs] = useState<string[]>(['es'])
  const [mode, setMode] = useState<'captions' | 'dub'>('captions')
  const { data: source } = useQuery({
    queryKey: ['project-doc', projectId],
    queryFn: () => getProject({ data: { id: projectId } }),
    enabled: !!projectId,
  })
  const lines = source ? captionClips(source.doc).map(captionText) : []
  const canDub = !!caps?.tts

  function run() {
    if (!source) return
    const doc = source.doc
    const targets = TARGET_LANGUAGES.filter((l) => langs.includes(l.code))
    const dub = mode === 'dub' && canDub
    const { id, done } = startJob(
      dub ? 'dub' : 'translate',
      `${dub ? 'Dubbing' : 'Translating'} “${doc.name}”`,
      async (ctl) => {
        const results: JobResult[] = []
        for (const [li, lang] of targets.entries()) {
          const base = li / targets.length
          const span = 1 / targets.length
          ctl.progress(base, `Translating into ${lang.name}…`)
          const { lines: out } = await translateLines({ data: { lines, target: lang.name, mock: aiMock() } })
          const voices = []
          if (dub) {
            for (const [i, line] of out.entries()) {
              ctl.progress(
                base + span * (0.3 + (0.6 * i) / out.length),
                `Voicing ${lang.name} line ${i + 1} of ${out.length}…`,
              )
              voices.push(
                line.trim()
                  ? await synthesizeSpeech({
                      data: {
                        text: line,
                        name: `${doc.name} ${lang.code} ${i + 1}`,
                        language: lang.code,
                        mock: aiMock(),
                      },
                    })
                  : null,
              )
            }
          }
          const translated = buildTranslatedDoc(doc, out, lang, dub ? { voices } : undefined)
          const duration = Math.max(0, ...translated.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)))
          const folderId = project?.id ?? projects?.find((p) => p.id === projectId)?.folderId ?? null
          const { id: pid } = await createProjectFromDoc({ data: { doc: translated, durationUs: duration, folderId } })
          results.push({ label: lang.name, href: `/edit/${pid}` })
          ctl.progress(base + span, `${lang.name} ready`)
        }
        return results
      },
    )
    store.setState({ jobId: id, created: [] })
    done.then((created) => store.setState({ created })).catch(() => {})
  }

  return (
    <Page>
      <PageHeader
        title="Translate and dub"
        description="Make language versions of a video: translated captions, and optionally an AI voice in that language."
      />
      <InProjectBar project={project} />
      <section className="grid gap-5 rounded-xl border bg-card p-5">
        <div className="grid max-w-md gap-1.5">
          <Label>Video</Label>
          <Select value={projectId} onValueChange={(v) => setProjectId(v)}>
            <SelectTrigger className="w-full" aria-label="Video to translate">
              <SelectValue placeholder="Choose a video with captions" />
            </SelectTrigger>
            <SelectContent>
              {projects?.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {source && (
            <span
              className={cn('text-sm', lines.length ? 'text-muted-foreground' : 'text-destructive')}
              data-testid="dub-lines"
            >
              {lines.length
                ? `${lines.length} caption lines to translate`
                : 'This video has no captions yet. Add captions in the editor first.'}
            </span>
          )}
        </div>

        <div className="grid gap-2">
          <Label>Languages</Label>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Target languages">
            {TARGET_LANGUAGES.map((l) => {
              const on = langs.includes(l.code)
              return (
                <button
                  key={l.code}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setLangs((x) => (on ? x.filter((c) => c !== l.code) : [...x, l.code]))}
                  className={cn(
                    'flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors hover:bg-accent',
                    on ? 'border-primary/50 bg-primary/10 text-primary-text' : 'text-muted-foreground',
                  )}
                >
                  {on && <Check className="size-3.5" />}
                  {l.name}
                </button>
              )
            })}
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="What to make">
          {(
            [
              {
                id: 'captions',
                icon: Captions,
                title: 'Translated captions',
                text: 'Same video and voice, captions in the new language.',
              },
              {
                id: 'dub',
                icon: canDub ? Mic : MicOff,
                title: 'Captions + AI dub',
                text: canDub
                  ? `A new voice track in each language (${caps?.ttsProvider === 'test' ? 'test tone, see the note below' : 'ElevenLabs'}); the original voice is turned down.`
                  : 'Needs a voice provider: add ELEVENLABS_API_KEY to the server.',
              },
            ] as const
          ).map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={mode === o.id}
              disabled={o.id === 'dub' && !canDub}
              onClick={() => setMode(o.id)}
              className={cn(
                'flex items-start gap-3 rounded-lg border p-4 text-left transition-colors hover:bg-accent/50 disabled:opacity-50',
                mode === o.id && 'border-primary/50 bg-primary/5',
              )}
            >
              <o.icon className="mt-0.5 size-5 text-ai" />
              <span className="flex flex-col gap-1">
                <span className="font-medium">{o.title}</span>
                <span className="text-sm text-muted-foreground">{o.text}</span>
              </span>
            </button>
          ))}
        </div>
        {mode === 'dub' && caps?.ttsProvider === 'test' && <TestVoiceNotice />}

        <div className="flex items-center gap-3">
          <Button
            variant="ai-solid"
            onClick={run}
            disabled={!lines.length || !langs.length || running}
            data-testid="run-translate"
          >
            {running ? <Loader2 className="animate-spin" /> : <Languages />}
            Make {langs.length} version{langs.length === 1 ? '' : 's'}
          </Button>
          <span className="text-xs text-muted-foreground">
            Each language becomes a new project next to the original.
          </span>
        </div>
      </section>

      {job && (job.status === 'running' || job.status === 'error') && (
        <div className="flex flex-col gap-2 rounded-xl border p-4">
          <span className={job.status === 'error' ? 'text-sm text-destructive' : 'text-sm'}>
            {job.status === 'error' ? job.error : job.stage}
          </span>
          {job.status === 'running' && (
            <Progress aria-label="Dubbing progress" value={job.progress * 100} className="h-1.5" />
          )}
        </div>
      )}
      {st.created.length > 0 && (
        <section
          className="flex flex-col gap-3 rounded-xl border border-success/40 bg-success/5 p-5"
          data-testid="dub-created"
        >
          <span className="flex items-center gap-2 font-medium">
            <Check className="size-4 text-success" />
            {st.created.length} version{st.created.length === 1 ? '' : 's'} ready
          </span>
          <div className="flex flex-wrap gap-2">
            {st.created.map((r) => (
              <Button key={r.href} variant="outline" size="sm" asChild>
                <Link to={r.href}>{r.label}</Link>
              </Button>
            ))}
          </div>
        </section>
      )}
    </Page>
  )
}
