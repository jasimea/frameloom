import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { eq } from 'drizzle-orm'
import { atLeast } from '@/lib/roles'
import { createDb, schema } from '@/server/db'
import { HttpError, requireActor } from '@/server/guard'
import { handle } from '@/server/http'

/** Download a finished cloud render: the person who started it, or a workspace admin. */
export const Route = createFileRoute('/api/renders/$id/file')({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        handle(async () => {
          const actor = await requireActor(request)
          const r = await createDb(env.DB)
            .select()
            .from(schema.renderJob)
            .where(eq(schema.renderJob.id, params.id))
            .get()
          const allowed =
            r && (r.userId === actor.userId || (r.workspaceId === actor.workspaceId && atLeast(actor.role, 'admin')))
          if (!r || !allowed) throw new HttpError(404, 'Render not found')
          if (r.status !== 'done' || !r.outputKey) throw new HttpError(409, 'This render isn’t ready')
          const obj = await env.MEDIA.get(r.outputKey)
          if (!obj) throw new HttpError(410, 'This file was deleted after 7 days')
          return new Response(obj.body, {
            headers: {
              'content-type': r.mime ?? 'application/octet-stream',
              'content-length': String(obj.size),
              'content-disposition': `attachment; filename="${r.fileName}"`,
              'content-security-policy': "default-src 'none'; sandbox",
              'cache-control': 'private, no-store',
            },
          })
        }),
    },
  },
})
