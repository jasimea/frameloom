import { env } from 'cloudflare:workers'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { and, asc, eq } from 'drizzle-orm'
import { atLeast, normalizeRole, ROLE_LABEL, type Role } from '@/lib/roles'
import { getAuth } from './auth'
import { createDb, schema } from './db'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export interface Actor {
  userId: string
  workspaceId: string
  email: string
  /** Role in the active workspace. */
  role: Role
}

/** Resolve the signed-in user and active workspace from a Request or the current server-fn request. */
export async function requireActor(request?: Request): Promise<Actor> {
  const headers = request ? request.headers : new Headers(getRequestHeaders() as HeadersInit)
  const s = await getAuth().api.getSession({ headers })
  if (!s) throw new HttpError(401, 'Please sign in')
  const preferred = (s.session as { activeOrganizationId?: string | null }).activeOrganizationId
  const ws = await resolveWorkspace(s.user.id, preferred)
  if (!ws) throw new HttpError(403, 'No active workspace')
  return { userId: s.user.id, workspaceId: ws.workspaceId, email: s.user.email.toLowerCase(), role: ws.role }
}

/**
 * The workspace a request acts in: the session's active one if the user still belongs to it,
 * otherwise their oldest membership (e.g. after being removed from a workspace).
 */
export async function resolveWorkspace(userId: string, preferred: string | null | undefined) {
  const db = createDb(env.DB)
  if (preferred) {
    const m = await db
      .select({ role: schema.member.role })
      .from(schema.member)
      .where(and(eq(schema.member.organizationId, preferred), eq(schema.member.userId, userId)))
      .get()
    if (m) return { workspaceId: preferred, role: normalizeRole(m.role) }
  }
  const first = await db
    .select({ organizationId: schema.member.organizationId, role: schema.member.role })
    .from(schema.member)
    .where(eq(schema.member.userId, userId))
    .orderBy(asc(schema.member.createdAt))
    .get()
  return first ? { workspaceId: first.organizationId, role: normalizeRole(first.role) } : null
}

/** Throw unless the actor's workspace role is at least `min`. */
export function requireRole(actor: Actor, min: Role) {
  if (!atLeast(actor.role, min))
    throw new HttpError(403, `This needs the ${ROLE_LABEL[min]} role or higher (you are ${ROLE_LABEL[actor.role]}).`)
  return actor
}

/** Signed-in actor who may change things in the workspace (editor or higher). */
export async function requireEditor(request?: Request) {
  return requireRole(await requireActor(request), 'editor')
}
