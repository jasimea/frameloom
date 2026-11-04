import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { and, eq } from 'drizzle-orm'
import { mockAllowed } from '@/server/ai.server'
import { createDb, schema } from '@/server/db'
import { requireActor } from '@/server/guard'
import { handle } from '@/server/http'
import { hashToken, newRenderToken, runnerUrl } from '@/server/renders.server'

/**
 * Test-only (ALLOW_AI_MOCK=1): play the render container. Issues a fresh runner token for one of your
 * queued renders and returns the URL the container would open. Only the hash is stored, so the
 * original token can't be handed out; rotating it is fine because nothing has used it yet.
 */
export const Route = createFileRoute('/api/dev/render-url')({
  server: {
    handlers: {
      POST: ({ request }) =>
        handle(async () => {
          if (!mockAllowed()) return new Response('Not found', { status: 404 })
          const actor = await requireActor(request)
          const { id } = (await request.json()) as { id: string }
          const db = createDb(env.DB)
          const r = await db
            .select()
            .from(schema.renderJob)
            .where(and(eq(schema.renderJob.id, id), eq(schema.renderJob.userId, actor.userId)))
            .get()
          if (r?.status !== 'queued') return new Response('Not found', { status: 404 })
          const token = newRenderToken()
          await db
            .update(schema.renderJob)
            .set({ tokenHash: await hashToken(token) })
            .where(eq(schema.renderJob.id, id))
          // The test browser reaches the dev server at the request's own origin.
          const url = new URL(runnerUrl(id, token))
          const origin = new URL(request.url).origin
          return Response.json({ url: `${origin}${url.pathname}${url.hash}`, token })
        }),
    },
  },
})
