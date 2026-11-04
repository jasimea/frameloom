import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { planOf } from '@/lib/plans'
import { priceFor, stripe, stripeConfigured } from './billing.server'
import { createDb, schema } from './db'
import { HttpError, requireActor, requireRole } from './guard'
import { workspaceRow } from './team.server'

/**
 * Billing with Stripe Checkout + Customer Portal over the REST API (no SDK needed on Workers).
 * The webhook (/api/stripe/webhook) is what actually changes a workspace's plan.
 */

export const getBilling = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = await requireActor()
  const w = await workspaceRow(actor.workspaceId)
  return {
    plan: planOf(w.plan).id,
    renewsAt: w.planRenewsAt?.getTime() ?? null,
    hasCustomer: !!w.stripeCustomerId,
    canManage: actor.role === 'owner',
    stripe: stripeConfigured(),
  }
})

/** Start Stripe Checkout for a paid plan (owners only). */
export const startCheckout = createServerFn({ method: 'POST' })
  .validator(z.object({ plan: z.enum(['pro', 'team']) }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'owner')
    if (!stripeConfigured())
      throw new HttpError(
        503,
        'Billing is not set up on this server yet (STRIPE_SECRET_KEY, prices and webhook secret).',
      )
    const db = createDb(env.DB)
    const w = await workspaceRow(actor.workspaceId)
    let customer = w.stripeCustomerId
    if (!customer) {
      const c = await stripe<{ id: string }>('customers', {
        email: actor.email,
        name: w.name,
        'metadata[workspaceId]': w.id,
      })
      customer = c.id
      await db.update(schema.organization).set({ stripeCustomerId: customer }).where(eq(schema.organization.id, w.id))
    }
    const session = await stripe<{ url: string }>('checkout/sessions', {
      mode: 'subscription',
      customer,
      'line_items[0][price]': priceFor(data.plan)!,
      'line_items[0][quantity]': '1',
      client_reference_id: w.id,
      'metadata[workspaceId]': w.id,
      'subscription_data[metadata][workspaceId]': w.id,
      success_url: `${env.APP_URL}/settings/billing?checkout=success`,
      cancel_url: `${env.APP_URL}/settings/billing?checkout=cancel`,
      allow_promotion_codes: 'true',
    })
    return { url: session.url }
  })

/** Stripe Customer Portal: change plan, card, invoices, cancel. */
export const openBillingPortal = createServerFn({ method: 'POST' }).handler(async () => {
  const actor = requireRole(await requireActor(), 'owner')
  if (!stripeConfigured()) throw new HttpError(503, 'Billing is not set up on this server yet.')
  const w = await workspaceRow(actor.workspaceId)
  if (!w.stripeCustomerId) throw new HttpError(400, 'This workspace has no billing account yet. Choose a plan first.')
  const s = await stripe<{ url: string }>('billing_portal/sessions', {
    customer: w.stripeCustomerId,
    return_url: `${env.APP_URL}/settings/billing`,
  })
  return { url: s.url }
})
