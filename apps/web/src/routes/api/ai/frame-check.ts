import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { mockAllowed, recordUsage } from '@/server/ai.server'
import { cleanProblems, FRAME_CHECK_PROMPT } from '@/server/frame-check'
import { HttpError, requireEditor } from '@/server/guard'
import { handle } from '@/server/http'
import { rateLimit } from '@/server/limits.server'
import { extractJson } from '@/server/util'

/** One JPEG frame as a data URL. Frames are sent small (~512px long edge), so this is generous. */
const MAX_IMAGE = 1_500_000

const Body = z.object({
  image: z
    .string()
    .max(MAX_IMAGE)
    .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/),
  /** The words the editor put on screen at this moment, so the model can tell if some are missing. */
  texts: z.array(z.string().max(300)).max(20).default([]),
  mock: z.boolean().optional(),
})

const Reply = z.object({ problems: z.array(z.unknown()).catch([]) })

/**
 * "Check frames": asks a vision model (any OpenAI-compatible endpoint that accepts images, e.g. a
 * local Ollama running qwen2.5vl) whether one rendered frame has layout mistakes. One frame per
 * request because small local models are slow and do better with a single image.
 */
export const Route = createFileRoute('/api/ai/frame-check')({
  server: {
    handlers: {
      POST: ({ request }) =>
        handle(async () => {
          const actor = await requireEditor(request)
          const body = Body.safeParse(await request.json().catch(() => null))
          if (!body.success) throw new HttpError(400, 'Send one frame as a JPEG data URL.')
          const { image, texts, mock } = body.data
          if (mock && mockAllowed()) return Response.json({ problems: [] })
          if (!env.VISION_BASE_URL || !env.VISION_MODEL)
            throw new HttpError(503, 'No vision model is set up: add VISION_BASE_URL and VISION_MODEL to the server.')
          await rateLimit('ai', actor.userId)

          const expected = texts.filter((t) => t.trim())
          const prompt = expected.length
            ? `${FRAME_CHECK_PROMPT}\nThe editor placed this text on screen (check that none of it is cut off): ${JSON.stringify(expected)}`
            : FRAME_CHECK_PROMPT
          const res = await fetch(`${env.VISION_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(env.VISION_API_KEY ? { authorization: `Bearer ${env.VISION_API_KEY}` } : {}),
            },
            body: JSON.stringify({
              model: env.VISION_MODEL,
              temperature: 0,
              max_tokens: 300,
              stream: false,
              response_format: { type: 'json_object' },
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'image_url', image_url: { url: image } },
                    { type: 'text', text: prompt },
                  ],
                },
              ],
            }),
            // Local models on a laptop can take minutes per frame.
            signal: AbortSignal.timeout(600_000),
          }).catch((e) => {
            throw new HttpError(
              502,
              `The vision model did not answer (${e instanceof Error ? e.message : String(e)}). Is it running?`,
            )
          })
          if (!res.ok) {
            const text = await res.text().catch(() => '')
            throw new HttpError(502, `The vision model answered ${res.status}: ${text.slice(0, 200)}`)
          }
          const data = (await res.json()) as {
            choices?: { message?: { content?: string } }[]
            usage?: { prompt_tokens?: number; completion_tokens?: number }
          }
          await recordUsage({
            workspaceId: actor.workspaceId,
            userId: actor.userId,
            feature: 'frame-check',
            model: `vision:${env.VISION_MODEL}`,
            inputTokens: data.usage?.prompt_tokens ?? 0,
            outputTokens: data.usage?.completion_tokens ?? 0,
            costMicros: 0,
          }).catch(() => {})
          let parsed: unknown = null
          try {
            parsed = extractJson(data.choices?.[0]?.message?.content ?? '')
          } catch {
            parsed = null
          }
          return Response.json({ problems: cleanProblems(Reply.parse(parsed ?? {}).problems) })
        }),
    },
  },
})
