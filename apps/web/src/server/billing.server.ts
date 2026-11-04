import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import type { PlanId } from '@/lib/plans'
import { createDb, schema } from './db'
import { HttpError } from './guard'
import { verifySignature } from './signature'

/** Server-only Stripe helpers (kept out of the client bundle). */
export const stripeConfigured = () =>
  !!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_PRO && env.STRIPE_PRICE_TEAM && env.STRIPE_WEBHOOK_SECRET)

function form(params: Record<string, string>) {
  return new URLSearchParams(params).toString()
}

export async function stripe<T>(path: string, params: Record<string, string>, method = 'POST'): Promise<T> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : form(params),
  })
  const data = (await res.json()) as T & { error?: { message?: string } }
  if (!res.ok) throw new HttpError(502, `Stripe: ${data.error?.message ?? res.status}`)
  return data
}

export const priceFor = (plan: PlanId) =>
  plan === 'pro' ? env.STRIPE_PRICE_PRO : plan === 'team' ? env.STRIPE_PRICE_TEAM : ''
export function planForPrice(price: string | undefined): PlanId {
  if (price && price === env.STRIPE_PRICE_TEAM) return 'team'
  if (price && price === env.STRIPE_PRICE_PRO) return 'pro'
  return 'free'
}

/** Verify a Stripe-Signature header (t=…,v1=…) against the raw body; 5-minute tolerance. */
export const verifyStripeSignature = verifySignature

/** Apply a subscription state to its workspace. */
export async function applySubscription(sub: {
  id: string
  status: string
  customer: string
  current_period_end?: number
  metadata?: { workspaceId?: string }
  items?: { data?: { price?: { id?: string } }[] }
}) {
  const db = createDb(env.DB)
  const active = ['active', 'trialing', 'past_due'].includes(sub.status)
  const plan = active ? planForPrice(sub.items?.data?.[0]?.price?.id) : 'free'
  const where = sub.metadata?.workspaceId
    ? eq(schema.organization.id, sub.metadata.workspaceId)
    : eq(schema.organization.stripeCustomerId, sub.customer)
  await db
    .update(schema.organization)
    .set({
      plan,
      stripeCustomerId: sub.customer,
      stripeSubscriptionId: active ? sub.id : null,
      planRenewsAt: active && sub.current_period_end ? new Date(sub.current_period_end * 1000) : null,
    })
    .where(where)
  return plan
}
