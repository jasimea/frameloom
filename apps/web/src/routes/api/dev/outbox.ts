import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { mockAllowed } from '@/server/ai.server'

/** Test-only (ALLOW_AI_MOCK=1): the newest email sent to an address, with the first link in it. */
export const Route = createFileRoute('/api/dev/outbox')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!mockAllowed()) return new Response('Not found', { status: 404 })
        const email = new URL(request.url).searchParams.get('email')?.toLowerCase()
        if (!email) return new Response('email required', { status: 400 })
        const list = await env.MEDIA.list({ prefix: `dev-outbox/${email}/` })
        const last = list.objects.sort((a, b) => a.key.localeCompare(b.key)).at(-1)
        if (!last) return Response.json(null)
        const msg = (await (await env.MEDIA.get(last.key))!.json()) as { subject: string; text: string }
        return Response.json({ ...msg, link: /https?:\/\/\S+/.exec(msg.text)?.[0] ?? null, count: list.objects.length })
      },
    },
  },
})
