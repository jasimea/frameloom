import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { getAiSettings, monthUsage, recordUsage } from '@/server/ai.server'
import { HttpError, requireEditor } from '@/server/guard'
import { handle } from '@/server/http'
import { rateLimit } from '@/server/limits.server'

/** 16 kHz mono 16-bit WAV: ~1.9 MB a minute, so this is about half an hour of speech. */
const MAX_BYTES = 60 * 1024 * 1024

/**
 * Cloud transcription (ElevenLabs Speech to Text). The browser sends 16 kHz mono WAV; we return word
 * timings. Much more accurate than the on-device model, especially with names. When no key is set
 * (or the key lacks the Speech to Text permission) this answers 503/401 and the app falls back to
 * transcribing on the device.
 */
export const Route = createFileRoute('/api/ai/transcribe')({
  server: {
    handlers: {
      POST: ({ request }) =>
        handle(async () => {
          const actor = await requireEditor(request)
          if (!env.ELEVENLABS_API_KEY) throw new HttpError(503, 'Cloud transcription is not set up on this server.')
          await rateLimit('ai', actor.userId)
          const settings = await getAiSettings(actor.workspaceId)
          if ((await monthUsage(actor.workspaceId)).costMicros >= settings.monthlyLimitCents * 10_000)
            throw new HttpError(402, 'Your workspace reached its monthly AI spending limit.')
          const size = Number(request.headers.get('content-length') ?? 0)
          if (size > MAX_BYTES) throw new HttpError(413, 'That recording is too long to transcribe in the cloud.')
          const audio = await request.arrayBuffer()
          if (!audio.byteLength || audio.byteLength > MAX_BYTES) throw new HttpError(400, 'No audio')
          const language = new URL(request.url).searchParams.get('language')

          const form = new FormData()
          form.append('file', new Blob([audio], { type: 'audio/wav' }), 'audio.wav')
          form.append('model_id', 'scribe_v1')
          form.append('timestamps_granularity', 'word')
          form.append('tag_audio_events', 'false')
          if (language && /^[a-z]{2,3}$/.test(language)) form.append('language_code', language)
          const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
            method: 'POST',
            headers: { 'xi-api-key': env.ELEVENLABS_API_KEY },
            body: form,
            signal: AbortSignal.timeout(180_000),
          })
          if (!res.ok) {
            const err = (await res.json().catch(() => null)) as { detail?: { message?: string } | string } | null
            const why = typeof err?.detail === 'string' ? err.detail : err?.detail?.message
            // 401: the key exists but can't use Speech to Text. The app then transcribes on the device.
            throw new HttpError(res.status === 401 ? 401 : 502, `ElevenLabs Speech to Text: ${why ?? res.status}`)
          }
          const body = (await res.json()) as {
            language_code?: string
            words?: { text: string; start: number; end: number; type?: string }[]
          }
          const words = (body.words ?? [])
            .filter((w) => (w.type ?? 'word') === 'word' && w.text.trim())
            .map((w) => [w.text.trim(), Math.round(w.start * 1e6), Math.round(Math.max(w.end, w.start + 0.05) * 1e6)])

          // Meter it like the other AI features. The per-hour price is configurable because it depends
          // on the ElevenLabs plan (unset = recorded at no cost, but still counted).
          const seconds = audio.byteLength / 32_000
          const perHour =
            Number((env as unknown as Record<string, string | undefined>).ELEVENLABS_STT_USD_PER_HOUR ?? 0) || 0
          await recordUsage({
            workspaceId: actor.workspaceId,
            userId: actor.userId,
            feature: 'transcribe',
            model: 'elevenlabs:scribe_v1',
            inputTokens: Math.round(seconds),
            outputTokens: words.length,
            costMicros: Math.round((seconds / 3600) * perHour * 1e6),
          }).catch(() => {})
          return Response.json({ language: body.language_code ?? language ?? 'auto', words })
        }),
    },
  },
})
