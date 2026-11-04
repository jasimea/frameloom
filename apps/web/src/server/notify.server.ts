import { env, waitUntil } from 'cloudflare:workers'
import { and, eq, inArray } from 'drizzle-orm'
import { createDb, schema } from './db'
import { signPayload } from './signature'
import { uid } from './util'

/**
 * Notifications (in-app + optional email via Resend) and outgoing webhooks.
 * Delivery never blocks or fails the request that triggered it.
 */

export const NOTIFICATION_EVENTS = {
  comment: 'New comments on your projects',
  share: 'Projects shared with you',
  invite: 'Workspace invitations',
  member: 'People joining your workspace',
  render: 'Cloud renders that finish',
} as const
export type NotificationEvent = keyof typeof NOTIFICATION_EVENTS

export const WEBHOOK_EVENTS = ['comment.created', 'project.shared', 'member.joined', 'review_link.created'] as const
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

export const emailConfigured = () => !!(env.RESEND_API_KEY && env.EMAIL_FROM)

/**
 * Test servers (ALLOW_AI_MOCK=1) keep a copy of every account email in R2 so tests can follow real
 * links (GET /api/dev/outbox?email=). Never used in production.
 */
const outboxKey = (to: string) => `dev-outbox/${to.toLowerCase()}/${Date.now()}.json`

async function sendEmail(to: string, subject: string, text: string) {
  if (env.ALLOW_AI_MOCK === '1')
    await env.MEDIA.put(outboxKey(to), JSON.stringify({ to, subject, text, at: new Date().toISOString() }))
  if (!emailConfigured()) return
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, text }),
  }).catch(() => {})
}

function later(p: Promise<unknown>) {
  try {
    waitUntil(p.catch(() => {}))
  } catch {
    void p.catch(() => {})
  }
}

/** Notify users (respecting their preferences). Emails go out only if Resend is configured. */
export function notify(
  userIds: string[],
  n: { event: NotificationEvent; title: string; body?: string; href?: string },
) {
  const ids = [...new Set(userIds)].filter(Boolean)
  if (!ids.length) return
  later(
    (async () => {
      const db = createDb(env.DB)
      const prefs = await db
        .select()
        .from(schema.notificationPref)
        .where(and(inArray(schema.notificationPref.userId, ids), eq(schema.notificationPref.event, n.event)))
      const pref = new Map(prefs.map((p) => [p.userId, p]))
      const inApp = ids.filter((id) => pref.get(id)?.inApp ?? true)
      if (inApp.length)
        await db.insert(schema.notification).values(
          inApp.map((userId) => ({
            id: uid(),
            userId,
            kind: n.event,
            title: n.title,
            body: n.body ?? '',
            href: n.href ?? null,
          })),
        )
      if (emailConfigured()) {
        const users = await db
          .select({ id: schema.user.id, email: schema.user.email })
          .from(schema.user)
          .where(inArray(schema.user.id, ids))
        for (const u of users)
          if (pref.get(u.id)?.email ?? true)
            await sendEmail(
              u.email,
              n.title,
              `${n.body ?? ''}\n\n${n.href ? `${env.APP_URL}${n.href}` : env.APP_URL}\n\nFrameloom`,
            )
      }
    })(),
  )
}

/**
 * Account emails (verify address, reset password). Sent in the background so response time
 * doesn't reveal whether an account exists.
 */
export function sendAccountEmail(to: string, subject: string, text: string) {
  if (!emailConfigured() && env.ALLOW_AI_MOCK !== '1')
    console.warn(
      JSON.stringify({ level: 'warn', msg: 'Account email not sent: RESEND_API_KEY / EMAIL_FROM missing', subject }),
    )
  later(sendEmail(to, subject, text))
}

/** Email someone who may not have an account yet (invites). Returns whether an email was sent. */
export function emailAddress(to: string, subject: string, text: string) {
  later(sendEmail(to, subject, text)) // also lands in the dev outbox on test servers
  return emailConfigured()
}

/** Signature header value: t=<unix>,v1=<hex HMAC-SHA256 of "t.body"> (Stripe-style, easy to verify). */
export const signWebhook = signPayload

/** POST an event to every webhook in the workspace that subscribed to it. */
export async function deliverWebhooks(workspaceId: string, event: WebhookEvent, data: unknown, now = false) {
  const db = createDb(env.DB)
  const hooks = (await db.select().from(schema.webhook).where(eq(schema.webhook.workspaceId, workspaceId))).filter(
    (h) => {
      try {
        return (JSON.parse(h.events) as string[]).includes(event)
      } catch {
        return false
      }
    },
  )
  const run = async () => {
    for (const h of hooks) {
      const body = JSON.stringify({ id: uid(), event, createdAt: new Date().toISOString(), data })
      let status = 0
      try {
        const res = await fetch(h.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'user-agent': 'Frameloom-Webhooks/1.0',
            'x-frameloom-event': event,
            'x-frameloom-signature': await signWebhook(h.secret, body),
          },
          body,
          signal: AbortSignal.timeout(8000),
        })
        status = res.status
      } catch {
        status = 0
      }
      await db.update(schema.webhook).set({ lastStatus: status, lastAt: new Date() }).where(eq(schema.webhook.id, h.id))
    }
  }
  if (now) await run()
  else later(run())
  return hooks.length
}
