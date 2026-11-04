import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { reportError } from '@/server/errors.server'
import { allowed, clientIp } from '@/server/limits.server'

const Report = z.object({
  message: z.string().max(2000),
  name: z.string().max(200).optional(),
  stack: z.string().max(8000).optional(),
  url: z.string().max(2000).optional(),
})

/** Browser errors (uncaught exceptions, rejected promises) → Workers Logs and Sentry. */
export const Route = createFileRoute('/api/errors')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!(await allowed('guest', `errors:${clientIp(request)}`))) return new Response(null, { status: 429 })
        const body = Report.safeParse(await request.json().catch(() => null))
        if (!body.success) return new Response(null, { status: 400 })
        const err = Object.assign(new Error(body.data.message), {
          name: body.data.name ?? 'Error',
          stack: body.data.stack,
        })
        reportError(err, { source: 'client', url: body.data.url })
        return new Response(null, { status: 204 })
      },
    },
  },
})
