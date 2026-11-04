import { createFileRoute } from '@tanstack/react-router'
import { mockAllowed } from '@/server/ai.server'

/** Test-only webhook receiver: accepts signed POSTs (ALLOW_AI_MOCK=1 servers only). */
export const Route = createFileRoute('/api/dev/webhook-sink')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!mockAllowed()) return new Response('Not found', { status: 404 })
        const sig = request.headers.get('x-frameloom-signature') ?? ''
        const body = await request.text()
        // Reject unsigned or malformed deliveries so the test proves signing happens.
        if (!/^t=\d+,v1=[0-9a-f]{64}$/.test(sig) || !body.includes('"event"'))
          return new Response('Bad', { status: 400 })
        return new Response(null, { status: 204 })
      },
    },
  },
})
