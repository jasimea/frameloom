import { env } from 'cloudflare:workers'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { organization, twoFactor } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { eq } from 'drizzle-orm'
import { createDb, schema } from './db'
import { slugify, uid } from './util'

function build() {
  const db = createDb(env.DB)
  const social: Record<string, { clientId: string; clientSecret: string }> = {}
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    social.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
  }

  return betterAuth({
    appName: 'Frameloom',
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 10, autoSignIn: true },
    socialProviders: social,
    session: { cookieCache: { enabled: true, maxAge: 60 * 5 } },
    plugins: [organization({ creatorRole: 'owner' }), twoFactor({ issuer: 'Frameloom' }), tanstackStartCookies()],
    databaseHooks: {
      session: {
        create: {
          // Open every session in a workspace; first sign-in creates the user's personal one.
          before: async (s) => {
            const organizationId = await ensureWorkspace(db, s.userId)
            return { data: { ...s, activeOrganizationId: organizationId } }
          },
        },
      },
    },
  })
}

async function ensureWorkspace(db: ReturnType<typeof createDb>, userId: string) {
  const existing = await db.query.member.findFirst({
    where: eq(schema.member.userId, userId),
    orderBy: (t, { asc }) => asc(t.createdAt),
  })
  if (existing) return existing.organizationId
  const u = await db.query.user.findFirst({ where: eq(schema.user.id, userId) })
  const orgId = uid()
  const display = u?.name?.trim() || u?.email.split('@')[0] || 'My'
  await db.batch([
    db.insert(schema.organization).values({
      id: orgId,
      name: `${display} Studio`,
      slug: `${slugify(display)}-${orgId.slice(0, 6).toLowerCase()}`,
      createdAt: new Date(),
    }),
    db.insert(schema.member).values({ id: uid(), organizationId: orgId, userId, role: 'owner', createdAt: new Date() }),
  ])
  return orgId
}

let instance: ReturnType<typeof build> | undefined
export function getAuth() {
  instance ??= build()
  return instance
}
export type Auth = ReturnType<typeof build>
