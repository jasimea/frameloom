import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { and, eq } from 'drizzle-orm'
import { getAuth } from './auth'
import { createDb, schema } from './db'

export type AppSession = {
  user: { id: string; name: string; email: string; image: string | null }
  workspace: { id: string; name: string; slug: string; role: string } | null
}

/** Current user + active workspace, or null when signed out. */
export const getAppSession = createServerFn({ method: 'GET' }).handler(async (): Promise<AppSession | null> => {
  const headers = new Headers(getRequestHeaders() as HeadersInit)
  const s = await getAuth().api.getSession({ headers })
  if (!s) return null
  const db = createDb(env.DB)
  let workspace: AppSession['workspace'] = null
  const orgId = (s.session as { activeOrganizationId?: string | null }).activeOrganizationId
  if (orgId) {
    const row = await db
      .select({
        id: schema.organization.id,
        name: schema.organization.name,
        slug: schema.organization.slug,
        role: schema.member.role,
      })
      .from(schema.member)
      .innerJoin(schema.organization, eq(schema.organization.id, schema.member.organizationId))
      .where(and(eq(schema.member.userId, s.user.id), eq(schema.member.organizationId, orgId)))
      .get()
    workspace = row ?? null
  }
  return {
    user: { id: s.user.id, name: s.user.name, email: s.user.email, image: s.user.image ?? null },
    workspace,
  }
})
