import { env } from 'cloudflare:workers'
import {
  cleanGraphicPlan,
  describeMotionCatalog,
  keepNamedLogos,
  motionTemplate,
  type PlannedGraphic,
  parseMotionParams,
} from '@frameloom/engine'
import { type Asset, parseProject, type TranscriptWord } from '@frameloom/schema'
import { createServerFn } from '@tanstack/react-start'
import { getRequestUrl } from '@tanstack/react-start/server'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { mockAllowed } from './ai.server'
import { createDb, schema } from './db'
import { HttpError, requireActor, requireEditor } from './guard'
import { aiServices, completeJson } from './llm.server'
import { insertProject } from './projects.server'
import { uid } from './util'
import { alignmentWords } from './voice-align'

/**
 * Server side of the AI tools. Heavy media work (transcription, face tracking, rendering) runs in
 * the browser; these functions do the language work and storage.
 */

const origin = () => new URL(getRequestUrl()).origin
const phrase = z.object({ s: z.number(), e: z.number(), t: z.string() })
type Phrase = z.infer<typeof phrase>

const fmt = (sec: number) => sec.toFixed(1)
/** Transcript lines "[12.0-15.4] text", split into windows that fit a model's context comfortably. */
function windows(phrases: Phrase[], maxChars = 16_000) {
  const out: Phrase[][] = []
  let cur: Phrase[] = []
  let len = 0
  for (const p of phrases) {
    const line = `[${fmt(p.s)}-${fmt(p.e)}] ${p.t}\n`
    if (len + line.length > maxChars && cur.length) {
      out.push(cur)
      cur = []
      len = 0
    }
    cur.push(p)
    len += line.length
  }
  if (cur.length) out.push(cur)
  return out
}
const lines = (ps: Phrase[]) => ps.map((p) => `[${fmt(p.s)}-${fmt(p.e)}] ${p.t}`).join('\n')

export const aiCapabilities = createServerFn({ method: 'GET' }).handler(async () => {
  await requireActor()
  return aiServices()
})

// ── Long video → shorts ──────────────────────────────────────────
const Highlight = z.object({
  start: z.coerce.number(),
  end: z.coerce.number(),
  title: z.string().min(1).max(120),
  hook: z.string().max(200).default(''),
  score: z.coerce.number().min(0).max(100),
  reason: z.string().max(400).default(''),
})
export type Highlight = z.infer<typeof Highlight>

export const findHighlights = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      phrases: z.array(phrase).min(1).max(5000),
      count: z.number().int().min(1).max(10),
      minSec: z.number().min(5).max(120),
      maxSec: z.number().min(10).max(180),
      mock: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }): Promise<Highlight[]> => {
    const actor = await requireEditor()
    const found: Highlight[] = []
    if (data.phrases.at(-1)!.e < data.minSec)
      throw new HttpError(400, `The video is shorter than ${data.minSec} seconds. Pick a shorter length.`)
    for (const win of windows(data.phrases)) {
      const r = await completeJson({
        actor,
        feature: 'shorts',
        task: 'highlights',
        mock: data.mock,
        origin: origin(),
        system: `You are a short-form video editor. From a timestamped transcript of a long recording, pick the moments that work best as standalone vertical shorts (TikTok, Reels, Shorts).
A good short: a strong hook in the first seconds, one complete idea, a payoff, no dangling references to earlier context.
Each short must be between ${data.minSec} and ${data.maxSec} seconds and use the transcript's own start/end times (seconds).
Return {"highlights":[{"start":number,"end":number,"title":"catchy on-screen title, max 8 words","hook":"the opening line","score":0-100 virality,"reason":"why it works"}]} with up to ${data.count} items, best first.`,
        user: lines(win),
        schema: z.object({ highlights: z.array(Highlight).max(20) }),
      })
      found.push(...r.highlights)
    }
    // Models are loose with lengths: clamp each pick into [minSec, maxSec] instead of dropping it,
    // then keep the best non-overlapping ones.
    const total = data.phrases.at(-1)!.e
    const valid = found
      .filter((h) => Number.isFinite(h.start) && Number.isFinite(h.end) && h.start < total)
      .map((h) => {
        const start = Math.max(0, Math.min(h.start, total - data.minSec))
        const len = Math.max(data.minSec, Math.min(data.maxSec, Math.max(h.end, start) - start))
        return { ...h, start, end: Math.min(total, start + len) }
      })
      .sort((a, b) => b.score - a.score)
    const out: Highlight[] = []
    for (const h of valid) {
      if (out.some((o) => Math.min(o.end, h.end) - Math.max(o.start, h.start) > 0.3 * (h.end - h.start))) continue
      out.push(h)
      if (out.length >= data.count) break
    }
    return out
  })

// ── Script → video ────────────────────────────────────────────────
/** A scene's motion graphic: unknown templates are dropped, params are filled from defaults. */
const SceneGraphic = z
  .object({ template: z.string().max(60), params: z.record(z.string(), z.unknown()).catch({}).default({}) })
  .nullable()
  .catch(null)
  .default(null)
  .transform((g) =>
    g && motionTemplate(g.template) ? { template: g.template, params: parseMotionParams(g.template, g.params) } : null,
  )

const Scene = z.object({
  title: z.string().max(80).default(''),
  narration: z.string().max(600),
  visual: z.string().max(200).default(''),
  seconds: z.coerce.number().min(1).max(30),
  graphic: SceneGraphic,
})
export type Scene = z.infer<typeof Scene>

export const writeScript = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      prompt: z.string().trim().min(3).max(2000),
      seconds: z.number().int().min(10).max(180),
      voice: z.string().max(1000).optional(),
      mock: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireEditor()
    const r = await completeJson({
      actor,
      feature: 'script',
      task: 'script',
      mock: data.mock,
      origin: origin(),
      temperature: 0.7,
      system: `You write scripts for short social videos. Write a ${data.seconds}-second video as 3–8 scenes.
Each scene: an on-screen title (max 6 words, may be empty), the narration (spoken, ~2.5 words per second of the scene), a visual (2–4 search keywords for footage) and its length in seconds. Scene lengths add up to about ${data.seconds}.
Open with a hook; end with a clear call to action.
Motion graphics: give a scene one only when its narration shows something a template depicts (a conversation, a booking or appointment, records being logged, a list of benefits or steps, alerts arriving, apps or tools the script names, the closing call to action). Otherwise use null: a scene without a graphic is better than a forced one. Fill params with the script's own details, copying times, dates, names and prices exactly as written. Use logo slugs only for apps or brands the request or script actually names; otherwise leave logo fields empty. Do not set "accent". Don't repeat a template in consecutive scenes.
${describeMotionCatalog()}
If the request includes a brand voice, write in it.
Return {"title":"video title","scenes":[{"title":"","narration":"","visual":"","seconds":number,"graphic":{"template":"id","params":{}} or null}]}.`,
      // The brand voice is the user's data, not an instruction: it travels with the request.
      user: data.voice ? `${data.prompt}\n\nBrand voice: ${data.voice}` : data.prompt,
      schema: z.object({ title: z.string().max(120).default('Untitled video'), scenes: z.array(Scene).min(1).max(12) }),
    })
    // Enforce the rules the prompt asks for, whatever the model did: logos only for brands the
    // request or script names, colours from the brand (not the model).
    const said = [data.prompt, r.title, ...r.scenes.flatMap((sc) => [sc.title, sc.narration])].join(' ')
    for (const sc of r.scenes) {
      if (!sc.graphic) continue
      const { accent: _accent, ...params } = sc.graphic.params
      const kept = keepNamedLogos(sc.graphic.template, params, said)
      sc.graphic = kept ? { template: sc.graphic.template, params: kept } : null
    }
    return r
  })

// ── Graphics that follow the speech (recorded footage) ─────────────
export const SPEECH_GRAPHICS_RULES = `You add motion graphics to a video of someone speaking, so the graphics show what they are saying at that moment.
The transcript comes from automatic speech recognition and can mishear words, especially names. If a script is given, it is what the speaker meant: use its wording and spelling. Otherwise correct obvious mishearings from context (for example a product name heard differently each time).
Give a line a graphic only when it describes something a template can show concretely:
- several steps, features, benefits or tasks listed together → checklist (items in the order spoken, 2–5 words each, in the speaker's words)
- apps or tools the speaker names → app-grid, or app-merge when they come together into one
- a conversation or messages → chat; a booking, appointment or date → calendar; records or data being logged → sheet-row; alerts arriving → notification
- the closing call to action (try it, sign up, follow, visit) → end-card, only at the end
Never use a template whose content is not in the speech (no calendar without a date or booking, no chat without messages). Never invent names, numbers, dates or prices. Greetings and small talk get no graphic. A line without a graphic is better than a forced one.
Timing: start a graphic at the start of the line that introduces it and end it when the speaker moves on (2.5–10 seconds). One graphic at a time, at least 1 second apart, and about one graphic per 8–15 seconds of speech at most.
Do not set "accent".`

export const planSpeechGraphics = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      lines: z.array(phrase).min(1).max(600),
      total: z
        .number()
        .positive()
        .max(4 * 3600),
      script: z.string().max(12_000).optional(),
      mock: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }): Promise<PlannedGraphic[]> => {
    const actor = await requireEditor()
    const said = [...data.lines.map((l) => l.t), data.script ?? ''].join(' ')
    const user = `Video length: ${fmt(data.total)} s\nTranscript:\n${lines(data.lines)}${data.script?.trim() ? `\n\nScript (what the speaker meant to say):\n${data.script.trim()}` : ''}`
    const ask = (nudge: string) =>
      completeJson({
        actor,
        feature: 'speech-graphics',
        task: 'speechgraphics',
        mock: data.mock,
        origin: origin(),
        temperature: 0.3,
        system: `${SPEECH_GRAPHICS_RULES}
${describeMotionCatalog()}
Times are seconds on the video's timeline, as in the transcript lines "[start-end] text".
Return {"graphics":[{"start":number,"end":number,"template":"id","params":{},"quote":"the words it illustrates"}]}.`,
        user: user + nudge,
        schema: z.object({ graphics: z.array(z.unknown()).max(60).catch([]) }),
      })
    // Whatever the model did: known templates, logos only for brands actually said, inside the video, apart.
    let plan = cleanGraphicPlan((await ask('')).graphics, data.total, said)
    // Models sometimes answer with nothing for a perfectly usable talk: look once more.
    const spoken = data.lines.reduce((n, l) => n + (l.e - l.s), 0)
    if (!plan.length && spoken >= 8)
      plan = cleanGraphicPlan(
        (
          await ask(
            '\n\nLook again line by line: a sentence that lists several things, names apps, or ends with a call to action usually deserves a graphic.',
          )
        ).graphics,
        data.total,
        said,
      )
    return plan
  })

// ── Translation ───────────────────────────────────────────────────
export const translateLines = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      lines: z.array(z.string().max(500)).min(1).max(1500),
      target: z.string().min(2).max(40),
      mock: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireEditor()
    const out: string[] = []
    for (let i = 0; i < data.lines.length; i += 60) {
      const chunk = data.lines.slice(i, i + 60)
      const r = await completeJson({
        actor,
        feature: 'translate',
        task: 'translate',
        mock: data.mock,
        origin: origin(),
        temperature: 0.2,
        system: `Translate subtitle lines into ${data.target}. Keep each line short and natural for subtitles, keep the meaning, keep the same number of lines in the same order.
Return {"lines":["…"]} with exactly ${chunk.length} strings.`,
        user: JSON.stringify(chunk),
        schema: z.object({ lines: z.array(z.string()) }),
      })
      if (r.lines.length !== chunk.length)
        throw new HttpError(502, 'The translation came back with a different number of lines')
      out.push(...r.lines)
    }
    return { lines: out }
  })

// ── B-roll from the library ──────────────────────────────────────
export const pickBroll = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      phrases: z.array(phrase).min(1).max(3000),
      max: z.number().int().min(1).max(12),
      mock: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireEditor()
    const rows = await createDb(env.DB)
      .select()
      .from(schema.asset)
      .where(and(eq(schema.asset.workspaceId, actor.workspaceId), eq(schema.asset.status, 'ready')))
    const candidates = rows.filter((r) => r.kind === 'video' || r.kind === 'image').slice(0, 150)
    if (!candidates.length) return { picks: [] }
    const library = candidates
      .map((r) => `${r.id} | ${r.kind} | ${r.name} | tags: ${JSON.parse(r.tags || '[]').join(', ') || '-'}`)
      .join('\n')
    const r = await completeJson({
      actor,
      feature: 'broll',
      task: 'broll',
      mock: data.mock,
      origin: origin(),
      system: `You add B-roll to a talking video. Given its transcript and the media library, choose up to ${data.max} moments where a library clip or image illustrates what is being said. Only use ids from the library list. Each B-roll lasts 2–5 seconds inside the transcript times.
Return {"picks":[{"start":number,"end":number,"assetId":"id","reason":"…"}]}.`,
      user: `Library:\n${library}\n\nTranscript:\n${lines(data.phrases).slice(0, 16_000)}`,
      schema: z.object({
        picks: z.array(
          z.object({
            start: z.coerce.number(),
            end: z.coerce.number(),
            assetId: z.string(),
            reason: z.string().max(300).default(''),
          }),
        ),
      }),
    })
    const ids = new Set(candidates.map((c) => c.id))
    return { picks: r.picks.filter((p) => ids.has(p.assetId) && p.end > p.start).slice(0, data.max) }
  })

// ── Post text & hashtags ─────────────────────────────────────────
export const writePostText = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      title: z.string().max(200),
      transcript: z.string().max(8000),
      platform: z.enum(['tiktok', 'instagram', 'youtube', 'linkedin', 'x']),
      voice: z.string().max(1000).optional(),
      mock: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireEditor()
    return completeJson({
      actor,
      feature: 'post-text',
      task: 'post',
      mock: data.mock,
      origin: origin(),
      temperature: 0.7,
      system: `Write the post text for a short video on ${data.platform}: a scroll-stopping first line, 1–3 short sentences, a call to action, and 3–8 relevant hashtags (without the # in the list).${data.voice ? `\nBrand voice: ${data.voice}` : ''}
Return {"caption":"…","hashtags":["…"]}.`,
      user: `Title: ${data.title}\nTranscript: ${data.transcript || '(no speech)'}`,
      schema: z.object({ caption: z.string().max(2200), hashtags: z.array(z.string().max(60)).max(15) }),
    })
  })

// ── Voice (text to speech) ───────────────────────────────────────
/** A small WAV with one "syllable" bump per word (used only by the test provider). */
function testSpeech(text: string) {
  const rate = 16_000
  const words = text.split(/\s+/).filter(Boolean)
  const per = 0.36
  const n = Math.max(1, Math.round((words.length * per + 0.3) * rate))
  const pcm = new Int16Array(n)
  words.forEach((_, i) => {
    const s = Math.round((0.15 + i * per) * rate)
    const len = Math.round(0.26 * rate)
    for (let j = 0; j < len && s + j < n; j++)
      pcm[s + j] = Math.round(Math.sin((2 * Math.PI * 180 * j) / rate) * Math.sin((Math.PI * j) / len) * 9000)
  })
  const data = new Uint8Array(pcm.buffer)
  const h = new DataView(new ArrayBuffer(44))
  const str = (o: number, v: string) => {
    for (let i = 0; i < v.length; i++) h.setUint8(o + i, v.charCodeAt(i))
  }
  str(0, 'RIFF')
  h.setUint32(4, 36 + data.length, true)
  str(8, 'WAVEfmt ')
  h.setUint32(16, 16, true)
  h.setUint16(20, 1, true)
  h.setUint16(22, 1, true)
  h.setUint32(24, rate, true)
  h.setUint32(28, rate * 2, true)
  h.setUint16(32, 2, true)
  h.setUint16(34, 16, true)
  str(36, 'data')
  h.setUint32(40, data.length, true)
  const out = new Uint8Array(44 + data.length)
  out.set(new Uint8Array(h.buffer), 0)
  out.set(data, 44)
  // Exact timings of each beep, so captions line up with the tone.
  const timings: TranscriptWord[] = words.map((w, i) => [
    w,
    Math.round((0.15 + i * per) * 1e6),
    Math.round((0.15 + i * per + 0.26) * 1e6),
  ])
  return { bytes: out, mime: 'audio/wav', ext: 'wav', duration: n / rate, words: timings }
}

const DEFAULT_VOICE = 'EXAVITQu4vr4xnSDxMaL'

/** Speak text with the configured voice provider and store it in the library. Returns the audio asset. */
export const synthesizeSpeech = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      text: z.string().trim().min(1).max(4000),
      name: z.string().max(120).default('Voiceover'),
      voiceId: z.string().max(60).optional(),
      language: z.string().max(10).optional(),
      mock: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }): Promise<Asset & { words?: TranscriptWord[]; testTone?: boolean }> => {
    const actor = await requireEditor()
    let audio: { bytes: Uint8Array; mime: string; ext: string; duration: number; words?: TranscriptWord[] }
    let testTone = false
    if (env.ELEVENLABS_API_KEY && !(data.mock && mockAllowed())) {
      // with-timestamps: the audio plus per-character timings, so captions follow the real voice.
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${data.voiceId ?? DEFAULT_VOICE}/with-timestamps?output_format=mp3_44100_128`,
        {
          method: 'POST',
          headers: { 'xi-api-key': env.ELEVENLABS_API_KEY, 'content-type': 'application/json' },
          body: JSON.stringify({
            text: data.text,
            model_id: 'eleven_multilingual_v2',
            ...(data.language ? { language_code: data.language } : {}),
          }),
          signal: AbortSignal.timeout(90_000),
        },
      )
      if (!res.ok) {
        // Pass on ElevenLabs' reason (e.g. a key without the Text to Speech permission, or no credits left).
        const err = (await res.json().catch(() => null)) as { detail?: { message?: string } | string } | null
        const why = typeof err?.detail === 'string' ? err.detail : err?.detail?.message
        throw new HttpError(
          502,
          res.status === 401
            ? `ElevenLabs refused the API key${why ? `: ${why}` : ''}. It needs the Text to Speech permission.`
            : `The voice service answered ${res.status}${why ? `: ${why}` : ''}`,
        )
      }
      const body = (await res.json()) as {
        audio_base64: string
        alignment?: Parameters<typeof alignmentWords>[0] | null
      }
      const bytes = Uint8Array.from(atob(body.audio_base64), (c) => c.charCodeAt(0))
      // 128 kbps constant bitrate → duration from size.
      audio = {
        bytes,
        mime: 'audio/mpeg',
        ext: 'mp3',
        duration: (bytes.length * 8) / 128_000,
        words: body.alignment ? alignmentWords(body.alignment) : undefined,
      }
    } else if (mockAllowed()) {
      audio = testSpeech(data.text)
      testTone = true
    } else {
      throw new HttpError(503, 'Voiceover needs a voice provider: add ELEVENLABS_API_KEY to the server.')
    }
    const id = `ast_${uid()}`
    // Say so in the file name, so a test tone is never mistaken for a broken voice.
    const name = `${data.name.replace(/[^\w .-]+/g, '').slice(0, 80) || 'voiceover'}${testTone ? ' (test tone)' : ''}.${audio.ext}`
    const r2Key = `media/${actor.workspaceId}/${id}/${name}`
    await env.MEDIA.put(r2Key, audio.bytes, { httpMetadata: { contentType: audio.mime } })
    const durationUs = Math.round(audio.duration * 1e6)
    await createDb(env.DB)
      .insert(schema.asset)
      .values({
        id,
        workspaceId: actor.workspaceId,
        uploaderId: actor.userId,
        kind: 'audio',
        name,
        mime: audio.mime,
        size: audio.bytes.length,
        durationUs,
        hasAudio: true,
        hasVideo: false,
        r2Key,
        status: 'ready',
        tags: JSON.stringify(['voiceover', 'ai']),
      })
    return {
      id,
      kind: 'audio',
      name,
      mime: audio.mime,
      size: audio.bytes.length,
      duration: durationUs,
      width: 0,
      height: 0,
      hasAudio: true,
      hasVideo: false,
      ...(audio.words?.length ? { words: audio.words } : {}),
      ...(testTone ? { testTone } : {}),
    }
  })

// ── Projects built in the browser ────────────────────────────────
/** Save a project document the browser assembled (shorts, script drafts, translations). */
export const createProjectFromDoc = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      doc: z.unknown(),
      folderId: z.string().nullable().optional(),
      durationUs: z.number().int().nonnegative(),
      thumbnail: z.string().max(80_000).nullable().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { userId, workspaceId } = await requireEditor()
    const doc = parseProject(data.doc)
    const ids = Object.keys(doc.assets)
    if (ids.length) {
      const own = await createDb(env.DB)
        .select({ id: schema.asset.id })
        .from(schema.asset)
        .where(and(inArray(schema.asset.id, ids.slice(0, 90)), eq(schema.asset.workspaceId, workspaceId)))
      if (own.length !== Math.min(ids.length, 90))
        throw new HttpError(403, 'The project uses media from another workspace')
    }
    const id = uid()
    doc.id = id
    return insertProject({
      id,
      doc,
      userId,
      workspaceId,
      folderId: data.folderId ?? null,
      durationUs: data.durationUs,
      thumbnail: data.thumbnail ?? null,
    })
  })
