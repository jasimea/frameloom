import { createFileRoute } from '@tanstack/react-router'
import { mockAllowed } from '@/server/ai.server'
import { requireActor } from '@/server/guard'
import { handle } from '@/server/http'
import { purgeTrash, runMaintenance } from '@/server/maintenance.server'

/**
 * Test-only (ALLOW_AI_MOCK=1): run the daily maintenance job now. `days` pretends that many
 * days have passed, but only for the caller's own trash, so parallel tests are unaffected.
 */
export const Route = createFileRoute('/api/dev/maintenance')({
  server: {
    handlers: {
      POST: ({ request }) =>
        handle(async () => {
          if (!mockAllowed()) return new Response('Not found', { status: 404 })
          const actor = await requireActor(request)
          const { days = 0 } = (await request.json().catch(() => ({}))) as { days?: number }
          const trashed = await purgeTrash(actor.workspaceId, Date.now() + days * 86_400_000)
          return Response.json({ ...(await runMaintenance()), trashed })
        }),
    },
  },
})
