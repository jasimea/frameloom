import { env } from 'cloudflare:workers'
import { and, eq, isNull } from 'drizzle-orm'
import { createDb, schema } from './db'
import { HttpError } from './guard'

/** A live link (not revoked, not expired) and its project. */
export async function reviewByToken(t: string) {
  const db = createDb(env.DB)
  const link = await db.select().from(schema.reviewLink).where(eq(schema.reviewLink.token, t)).get()
  if (!link || link.revokedAt || (link.expiresAt && link.expiresAt.getTime() < Date.now()))
    throw new HttpError(404, 'This review link is not valid any more')
  const project = await db
    .select()
    .from(schema.project)
    .where(and(eq(schema.project.id, link.projectId), isNull(schema.project.deletedAt)))
    .get()
  if (!project) throw new HttpError(404, 'This project was deleted')
  return { link, project }
}
