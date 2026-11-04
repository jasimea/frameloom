import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from './auth'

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
}

/** Resolve the signed-in user and active workspace from a Request or the current server-fn request. */
export async function requireActor(request?: Request): Promise<Actor> {
  const headers = request ? request.headers : new Headers(getRequestHeaders() as HeadersInit)
  const s = await getAuth().api.getSession({ headers })
  if (!s) throw new HttpError(401, 'Please sign in')
  const workspaceId = (s.session as { activeOrganizationId?: string | null }).activeOrganizationId
  if (!workspaceId) throw new HttpError(403, 'No active workspace')
  return { userId: s.user.id, workspaceId, email: s.user.email.toLowerCase() }
}
