import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { eq } from 'drizzle-orm'
import { mockAllowed } from '@/server/ai.server'
import { createDb, schema } from '@/server/db'
import { requireActor, requireRole } from '@/server/guard'
import { handle } from '@/server/http'

/** Test-only: switch the active workspace's plan without Stripe (ALLOW_AI_MOCK=1 servers only). */
export const Route = createFileRoute('/api/dev/plan')({
  server: {
    handlers: {
      POST: ({ request }) =>
        handle(async () => {
          if (!mockAllowed()) return new Response('Not found', { status: 404 })
          const actor = requireRole(await requireActor(request), 'owner')
          const { plan } = (await request.json()) as { plan: string }
          if (!['free', 'pro', 'team'].includes(plan)) return new Response('Bad plan', { status: 400 })
          await createDb(env.DB)
            .update(schema.organization)
            .set({ plan })
            .where(eq(schema.organization.id, actor.workspaceId))
          return Response.json({ plan })
        }),
    },
  },
})
