import { env } from 'cloudflare:workers'
import { and, eq, inArray, isNotNull, lt, type SQL } from 'drizzle-orm'
import { READ_NOTIFICATION_DAYS, TRASH_DAYS } from '@/lib/retention'
import { createDb, schema } from './db'
import { deleteUnusedGenerated, generatedUsedBy } from './generated.server'
import { sweepRenders } from './renders.server'

const DAY = 86_400_000
const CHUNK = 90

/** Delete every R2 object under a prefix (project docs, thumbnails, renders). */
async function deletePrefix(prefix: string) {
  let cursor: string | undefined
  do {
    const page = await env.MEDIA.list({ prefix, cursor, limit: 1000 })
    if (page.objects.length) await env.MEDIA.delete(page.objects.map((o) => o.key))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}

/** Permanently remove projects that sat in the trash longer than TRASH_DAYS (one workspace, or all). */
export async function purgeTrash(workspaceId?: string, now = Date.now()) {
  const db = createDb(env.DB)
  const cutoff = new Date(now - TRASH_DAYS * DAY)
  const where: SQL[] = [isNotNull(schema.project.deletedAt), lt(schema.project.deletedAt, cutoff)]
  if (workspaceId) where.push(eq(schema.project.workspaceId, workspaceId))
  const old = await db
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(and(...where))
    .limit(500)
  const generated = await generatedUsedBy(old.map((p) => p.id))
  for (const p of old) await deletePrefix(`projects/${p.id}/`)
  for (let i = 0; i < old.length; i += CHUNK) {
    const ids = old.slice(i, i + CHUNK).map((p) => p.id)
    await db.delete(schema.project).where(inArray(schema.project.id, ids))
  }
  // Generated files (AI voiceovers) that only these videos used.
  await deleteUnusedGenerated({ workspaceId, candidates: generated })
  return old.length
}

/**
 * Daily housekeeping (Cron Trigger): empty old trash, drop expired sessions, sign-in
 * tokens, invites and review links, and prune read notifications. Safe to run any time.
 */
export async function runMaintenance(now = Date.now()) {
  const db = createDb(env.DB)
  const at = new Date(now)
  const projects = await purgeTrash(undefined, now)
  // Generated files no video has used for TRASH_DAYS (e.g. a script-to-video run that was cancelled).
  const generated = await deleteUnusedGenerated({ olderThan: new Date(now - TRASH_DAYS * DAY) })
  const sessions = await db
    .delete(schema.session)
    .where(lt(schema.session.expiresAt, at))
    .returning({ id: schema.session.id })
  const verifications = await db
    .delete(schema.verification)
    .where(lt(schema.verification.expiresAt, at))
    .returning({ id: schema.verification.id })
  const invites = await db
    .delete(schema.invitation)
    .where(and(eq(schema.invitation.status, 'pending'), lt(schema.invitation.expiresAt, at)))
    .returning({ id: schema.invitation.id })
  const reviewLinks = await db
    .delete(schema.reviewLink)
    .where(lt(schema.reviewLink.expiresAt, new Date(now - TRASH_DAYS * DAY)))
    .returning({ id: schema.reviewLink.id })
  const notifications = await db
    .delete(schema.notification)
    .where(
      and(
        isNotNull(schema.notification.readAt),
        lt(schema.notification.createdAt, new Date(now - READ_NOTIFICATION_DAYS * DAY)),
      ),
    )
    .returning({ id: schema.notification.id })
  const renders = await sweepRenders(now)
  return {
    ...renders,
    projects,
    generated,
    sessions: sessions.length,
    verifications: verifications.length,
    invites: invites.length,
    reviewLinks: reviewLinks.length,
    notifications: notifications.length,
  }
}
