import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { mockAllowed } from './ai.server'
import { createDb, schema } from './db'
import { HttpError, requireActor, requireRole } from './guard'
import { deliverWebhooks, emailConfigured, WEBHOOK_EVENTS } from './notify.server'
import { uid } from './util'

/** Which third-party connections this server can offer. */
export const getIntegrations = createServerFn({ method: 'GET' }).handler(async () => {
  await requireActor()
  const google = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
  return {
    google,
    email: emailConfigured(),
    voice: !!env.ELEVENLABS_API_KEY,
    stripe: !!env.STRIPE_SECRET_KEY,
  }
})

export const listWebhooks = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = requireRole(await requireActor(), 'admin')
  const rows = await createDb(env.DB)
    .select()
    .from(schema.webhook)
    .where(eq(schema.webhook.workspaceId, actor.workspaceId))
    .orderBy(desc(schema.webhook.createdAt))
  return {
    events: WEBHOOK_EVENTS,
    hooks: rows.map((r) => ({
      id: r.id,
      url: r.url,
      events: JSON.parse(r.events) as string[],
      secret: `${r.secret.slice(0, 10)}…`,
      lastStatus: r.lastStatus,
      lastAt: r.lastAt?.getTime() ?? null,
    })),
  }
})

function assertHookUrl(raw: string) {
  const u = new URL(raw)
  const local = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[)/.test(u.hostname)
  if (u.protocol !== 'https:' && !(mockAllowed() && u.protocol === 'http:'))
    throw new HttpError(400, 'Webhook URLs must use https')
  if (local && !mockAllowed()) throw new HttpError(400, 'Webhook URLs must be public addresses')
}

export const createWebhook = createServerFn({ method: 'POST' })
  .validator(z.object({ url: z.string().trim().url().max(500), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1) }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'admin')
    assertHookUrl(data.url)
    const b = new Uint8Array(24)
    crypto.getRandomValues(b)
    const secret = `whsec_${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`
    const id = uid()
    await createDb(env.DB)
      .insert(schema.webhook)
      .values({ id, workspaceId: actor.workspaceId, url: data.url, secret, events: JSON.stringify(data.events) })
    // The full secret is shown once, now.
    return { id, secret }
  })

export const deleteWebhook = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'admin')
    await createDb(env.DB)
      .delete(schema.webhook)
      .where(and(eq(schema.webhook.id, data.id), eq(schema.webhook.workspaceId, actor.workspaceId)))
  })

/** Send a test event to every webhook subscribed to comment.created (and report the result). */
export const testWebhooks = createServerFn({ method: 'POST' }).handler(async () => {
  const actor = requireRole(await requireActor(), 'admin')
  const n = await deliverWebhooks(
    actor.workspaceId,
    'comment.created',
    { test: true, body: 'Test event from Frameloom' },
    true,
  )
  return { sent: n }
})
