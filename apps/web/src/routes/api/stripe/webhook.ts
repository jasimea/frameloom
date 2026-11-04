import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { applySubscription, verifyStripeSignature } from '@/server/billing.server'

/** Stripe → plan changes. Only signed events are accepted. */
export const Route = createFileRoute('/api/stripe/webhook')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!env.STRIPE_WEBHOOK_SECRET) return new Response('Billing not configured', { status: 503 })
        const body = await request.text()
        if (!(await verifyStripeSignature(body, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET)))
          return new Response('Bad signature', { status: 400 })
        const event = JSON.parse(body) as { type: string; data: { object: Record<string, unknown> } }
        const o = event.data.object as Parameters<typeof applySubscription>[0]
        if (event.type.startsWith('customer.subscription.')) await applySubscription(o)
        return Response.json({ received: true })
      },
    },
  },
})
