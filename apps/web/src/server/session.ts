import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { eq } from 'drizzle-orm'
import type { Role } from '@/lib/roles'
import { getAuth } from './auth'
import { createDb, schema } from './db'
import { resolveWorkspace } from './guard'

export type AppSession = {
  user: { id: string; name: string; email: string; image: string | null; emailVerified: boolean }
  workspace: { id: string; name: string; slug: string; role: Role; plan: string } | null
}

/** Current user + active workspace, or null when signed out. */
export const getAppSession = createServerFn({ method: 'GET' }).handler(async (): Promise<AppSession | null> => {
  const headers = new Headers(getRequestHeaders() as HeadersInit)
  const s = await getAuth().api.getSession({ headers })
  if (!s) return null
  const db = createDb(env.DB)
  let workspace: AppSession['workspace'] = null
  const orgId = (s.session as { activeOrganizationId?: string | null }).activeOrganizationId
  const ws = await resolveWorkspace(s.user.id, orgId)
  if (ws) {
    const row = await db
      .select({
        id: schema.organization.id,
        name: schema.organization.name,
        slug: schema.organization.slug,
        plan: schema.organization.plan,
      })
      .from(schema.organization)
      .where(eq(schema.organization.id, ws.workspaceId))
      .get()
    workspace = row ? { ...row, role: ws.role } : null
  }
  return {
    user: {
      id: s.user.id,
      name: s.user.name,
      email: s.user.email,
      image: s.user.image ?? null,
      emailVerified: !!s.user.emailVerified,
    },
    workspace,
  }
})
