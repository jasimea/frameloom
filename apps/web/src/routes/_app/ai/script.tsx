import { iconName, MOTION_TEMPLATES, motionDefaults, motionTemplate } from '@frameloom/engine'
import type { AspectKey, Asset } from '@frameloom/schema'
import { ASPECTS } from '@frameloom/schema'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  AudioLines,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Music,
  Plus,
  Shapes,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { Page, PageHeader } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { aiMock } from '@/features/ai-tools/common'
import { buildScriptDoc, matchMedia, type StoryScene, scriptDuration } from '@/features/ai-tools/script'
import { TestVoiceNotice } from '@/features/ai-tools/test-voice-notice'
import { startJob, useJobs } from '@/features/jobs/store'
import { AssetThumb, LibraryPicker } from '@/features/media/library-picker'
import { InProjectBar, useProject, useProjectKit } from '@/features/projects/in-project'
import { aiCapabilities, createProjectFromDoc, synthesizeSpeech, writeScript } from '@/server/ai-tools'
import { listBrandKits } from '@/server/brand'
import { getLibraryAssets, listLibrary } from '@/server/library'

const LENGTHS = ['15', '30', '60', '90'] as const

export const Route = createFileRoute('/_app/ai/script')({
  // Home's "Generate draft" hands over the idea, length and shape.
  validateSearch: z.object({
    prompt: z.string().max(2000).optional(),
    seconds: z.enum(LENGTHS).optional(),
    aspect: z.enum(Object.keys(ASPECTS) as [AspectKey, ...AspectKey[]]).optional(),
    /** The project (folder) to create the video in; its brand kit is preselected. */
    folder: z.string().optional(),
  }),
  head: () => ({ meta: [{ title: 'Script to video · Frameloom' }] }),
  component: ScriptToVideo,
})

type Media = Asset & { thumbnail?: string | null }
const store = createStore<{ title: string; scenes: StoryScene[]; jobId: string | null }>(() => ({
  title: '',
  scenes: [],
  jobId: null,
}))

function ScriptToVideo() {
  const s = useStore(store)
  const navigate = useNavigate()
  const { jobs } = useJobs()
  const job = jobs.find((j) => j.id === s.jobId)
  const running = job?.status === 'running'
  const search = Route.useSearch()
  const [prompt, setPrompt] = useState(search.prompt ?? '')
  const [seconds, setSeconds] = useState<string>(search.seconds ?? '30')
  const [aspect, setAspect] = useState<AspectKey>(search.aspect ?? '9:16')
  const [kitId, setKitId] = useState('none')
  const [voice, setVoice] = useState(true)
  const [sfx, setSfx] = useState(true)
  const [music, setMusic] = useState<Media | null>(null)
  const [picking, setPicking] = useState<null | { scene: number } | 'music'>(null)
  const [writing, setWriting] = useState(false)
  const { data: kits } = useQuery({ queryKey: ['brand-kits'], queryFn: () => listBrandKits() })
  const { data: caps } = useQuery({ queryKey: ['ai-caps'], queryFn: () => aiCapabilities() })
  const project = useProject(search.folder)
  useProjectKit(project, kitId, setKitId)
  const kit = kits?.find((k) => k.id === kitId)
  const canVoice = !!caps?.tts
  const total = s.scenes.reduce((n, x) => n + x.seconds, 0)

  async function write() {
    setWriting(true)
    try {
      const r = await writeScript({
        data: { prompt, seconds: Number(seconds), voice: kit?.data.voice || undefined, mock: aiMock() },
      })
      const library = await listLibrary({ data: {} })
      const matches = matchMedia(r.scenes, library)
      store.setState({ title: r.title, scenes: r.scenes.map((sc, i) => ({ ...sc, media: matches[i] ?? null })) })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not write the script')
    } finally {
      setWriting(false)
    }
  }

  const update = (i: number, patch: Partial<StoryScene>) =>
    store.setState((st) => ({ scenes: st.scenes.map((x, j) => (j === i ? { ...x, ...patch } : x)) }))

  function build() {
    const scenes = s.scenes
    const useVoice = voice && canVoice
    const { id, done } = startJob('script', `Building “${s.title || 'script draft'}”`, async (ctl) => {
      const withVoice: StoryScene[] = []
      for (const [i, sc] of scenes.entries()) {
        if (useVoice && sc.narration.trim()) {
          ctl.progress((i / scenes.length) * 0.7, `Recording voiceover ${i + 1} of ${scenes.length}…`)
          const v = await synthesizeSpeech({
            data: { text: sc.narration, name: `${s.title || 'Script'} – scene ${i + 1}`, mock: aiMock() },
          })
          withVoice.push({ ...sc, voice: v })
        } else withVoice.push({ ...sc, voice: null })
      }
      ctl.progress(0.8, 'Assembling the timeline…')
      const brandIds = kit ? [kit.data.logoAssetId].filter((x): x is string => !!x) : []
      const brandAssets = brandIds.length ? await getLibraryAssets({ data: { ids: brandIds } }) : []
      const logo = kit?.data.watermark.enabled && brandAssets[0] ? brandAssets[0] : null
      const doc = buildScriptDoc(s.title, withVoice, {
        aspect,
        music: music ? (({ thumbnail: _t, ...a }) => a)(music) : null,
        brandAssets: brandAssets.map(({ thumbnail: _t, ...a }) => a),
        soundDesign: sfx,
        brand: kit
          ? {
              kitId: kit.id,
              name: kit.name,
              colors: kit.data.colors,
              headingFont: kit.data.headingFont,
              bodyFont: kit.data.bodyFont,
              voice: kit.data.voice,
              caption: kit.data.caption,
              logo: logo ? { assetId: logo.id, ...kit.data.watermark } : null,
            }
          : null,
      })
      ctl.progress(0.92, 'Saving…')
      const { id: pid } = await createProjectFromDoc({
        data: { doc, durationUs: scriptDuration(doc), folderId: project?.id ?? null },
      })
      return [{ label: 'Open draft', href: `/edit/${pid}` }]
    })
    store.setState({ jobId: id })
    done.then((r) => navigate({ to: r[0]!.href })).catch(() => {})
  }

  return (
    <Page>
      <PageHeader
        title="Script to video"
        description="Describe the video. The AI writes the script, you edit the storyboard, and we build a first draft."
      />
      <InProjectBar project={project} />

      <section className="grid gap-4 rounded-xl border bg-card p-5">
        <Label htmlFor="script-prompt">What is the video about?</Label>
        <Textarea
          id="script-prompt"
          rows={3}
          placeholder="e.g. 3 reasons our cold brew tastes better, for busy commuters. End with 'visit us on Main St'."
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <div className="flex flex-wrap items-end gap-4">
          <div className="grid gap-1.5">
            <Label>Length</Label>
            <Select value={seconds} onValueChange={setSeconds}>
              <SelectTrigger className="w-32" aria-label="Video length">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LENGTHS.map((n) => (
                  <SelectItem key={n} value={n}>
                    {n} seconds
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>Shape</Label>
            <Select value={aspect} onValueChange={(v) => setAspect(v as AspectKey)}>
              <SelectTrigger className="w-36" aria-label="Aspect ratio">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(ASPECTS) as AspectKey[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {ASPECTS[k].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>Brand kit</Label>
            <Select value={kitId} onValueChange={setKitId}>
              <SelectTrigger className="w-40" aria-label="Brand kit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                {kits?.map((k) => (
                  <SelectItem key={k.id} value={k.id}>
                    {k.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex-1" />
          <Button
            variant="ai-solid"
            onClick={write}
            disabled={prompt.trim().length < 3 || writing}
            data-testid="write-script"
          >
            {writing ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {s.scenes.length ? 'Write again' : 'Write the script'}
          </Button>
        </div>
      </section>

      {s.scenes.length > 0 && (
        <section className="flex flex-col gap-4" aria-label="Storyboard">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              value={s.title}
              onChange={(e) => store.setState({ title: e.target.value })}
              aria-label="Video title"
              className="max-w-md text-lg font-semibold"
            />
            <span className="text-sm text-muted-foreground">
              {s.scenes.length} scenes · about {Math.round(total)} s
            </span>
          </div>
          <ol className="grid gap-3" data-testid="storyboard">
            {s.scenes.map((sc, i) => (
              <li
                key={i}
                className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[140px_1fr_auto]"
                data-testid="scene"
              >
                <button
                  type="button"
                  onClick={() => setPicking({ scene: i })}
                  className="relative grid h-24 place-items-center overflow-hidden rounded-lg border bg-muted text-xs text-muted-foreground hover:border-primary/50"
                  aria-label={`Choose media for scene ${i + 1}`}
                >
                  {sc.media ? (
                    <AssetThumb a={{ kind: sc.media.kind, thumbnail: sc.media.thumbnail ?? null }} />
                  ) : (
                    <span className="flex flex-col items-center gap-1">
                      <ImagePlus className="size-4" />
                      No footage
                    </span>
                  )}
                  <span className="absolute top-1 left-1 rounded bg-black/65 px-1 text-[10px] text-white">{i + 1}</span>
                </button>
                <div className="grid gap-2">
                  <Input
                    value={sc.title}
                    onChange={(e) => update(i, { title: e.target.value })}
                    placeholder="On-screen title (optional)"
                    aria-label={`Scene ${i + 1} title`}
                    className="font-medium"
                  />
                  <Textarea
                    rows={2}
                    value={sc.narration}
                    onChange={(e) => update(i, { narration: e.target.value })}
                    aria-label={`Scene ${i + 1} narration`}
                  />
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Select
                      value={sc.graphic?.template ?? 'none'}
                      onValueChange={(v) =>
                        update(i, { graphic: v === 'none' ? null : { template: v, params: motionDefaults(v) } })
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        className="h-7 w-auto gap-1.5 text-xs"
                        aria-label={`Scene ${i + 1} graphic`}
                      >
                        <Shapes className="size-3.5" />
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No graphic</SelectItem>
                        {MOTION_TEMPLATES.map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {sc.graphic && (
                      <span className="max-w-[28ch] truncate" data-testid="scene-graphic-summary">
                        {graphicSummary(sc.graphic.template, sc.graphic.params)}
                      </span>
                    )}
                    <span>Footage idea: {sc.visual || '—'}</span>
                    {sc.media && (
                      <button type="button" className="underline" onClick={() => update(i, { media: null })}>
                        remove footage
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-start gap-2 md:flex-col md:items-end">
                  <div className="flex items-center gap-1.5 text-sm">
                    <Input
                      type="number"
                      min={1}
                      max={30}
                      value={sc.seconds}
                      onChange={(e) => update(i, { seconds: Math.max(1, Math.min(30, Number(e.target.value) || 1)) })}
                      className="h-8 w-16"
                      aria-label={`Scene ${i + 1} seconds`}
                    />
                    s
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove scene ${i + 1}`}
                    disabled={s.scenes.length <= 1}
                    onClick={() => store.setState((st) => ({ scenes: st.scenes.filter((_, j) => j !== i) }))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
          <Button
            variant="outline"
            className="self-start"
            onClick={() =>
              store.setState((st) => ({
                scenes: [
                  ...st.scenes,
                  { title: '', narration: '', visual: '', seconds: 4, media: null, graphic: null },
                ],
              }))
            }
          >
            <Plus />
            Add scene
          </Button>

          {caps?.ttsProvider === 'test' && voice && <TestVoiceNotice />}
          <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4">
            <div className="flex items-center gap-2 text-sm">
              <Switch id="voice" checked={voice && canVoice} onCheckedChange={setVoice} disabled={!canVoice} />
              <Label htmlFor="voice" className="font-normal">
                {canVoice ? <Mic className="size-4" /> : <MicOff className="size-4" />}
                AI voiceover
              </Label>
              {!canVoice && (
                <span className="text-xs text-muted-foreground">
                  Needs a voice provider (ELEVENLABS_API_KEY on the server).
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Switch id="sfx" checked={sfx} onCheckedChange={setSfx} />
              <Label htmlFor="sfx" className="font-normal">
                <AudioLines className="size-4" />
                Sound effects
              </Label>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Music className="size-4 text-muted-foreground" />
              {music ? (
                <>
                  <span className="max-w-48 truncate">{music.name}</span>
                  <Button variant="ghost" size="icon-xs" aria-label="Remove music" onClick={() => setMusic(null)}>
                    <X />
                  </Button>
                </>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => setPicking('music')}>
                  Add music from library
                </Button>
              )}
            </div>
            <div className="flex-1" />
            <Button onClick={build} disabled={running} data-testid="build-video">
              {running ? <Loader2 className="animate-spin" /> : <Wand2 />}
              Build the video
            </Button>
          </div>
          {job && (job.status === 'running' || job.status === 'error') && (
            <div className="flex flex-col gap-2 rounded-xl border p-4">
              <span className={job.status === 'error' ? 'text-sm text-destructive' : 'text-sm'}>
                {job.status === 'error' ? job.error : job.stage}
              </span>
              {job.status === 'running' && (
                <Progress aria-label="Video progress" value={job.progress * 100} className="h-1.5" />
              )}
            </div>
          )}
        </section>
      )}

      <LibraryPicker
        open={picking !== null}
        onOpenChange={(o) => !o && setPicking(null)}
        kind={picking === 'music' ? 'audio' : undefined}
        kinds={picking === 'music' ? ['audio'] : ['video', 'image']}
        title={picking === 'music' ? 'Choose music' : 'Choose footage for this scene'}
        onPick={(a) => {
          if (picking === 'music') setMusic(a)
          else if (picking) update(picking.scene, { media: a })
        }}
      />
    </Page>
  )
}

/** One line about what a scene's graphic shows (first text, logos or items). */
function graphicSummary(template: string, params: Record<string, unknown>) {
  const t = motionTemplate(template)
  if (!t) return ''
  for (const f of t.fields) {
    const v = params[f.key]
    if (f.kind === 'icons' && Array.isArray(v)) return v.map((x) => iconName(String(x)) || 'Logo').join(', ')
    if ((f.kind === 'list' || f.kind === 'records') && Array.isArray(v) && v.length) {
      const first = v[0]
      const text =
        typeof first === 'string'
          ? first
          : Object.values(first as object).find((x) => typeof x === 'string' && x.length > 3)
      return `${text ?? ''}${v.length > 1 ? ` +${v.length - 1}` : ''}`
    }
    if (f.kind === 'text' && typeof v === 'string' && v) return v
  }
  return ''
}
