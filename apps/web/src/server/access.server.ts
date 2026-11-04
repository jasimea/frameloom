import { env } from 'cloudflare:workers'
import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { createDb, schema } from './db'
import { type Actor, HttpError } from './guard'

/**
 * Who may do what with a project. Workspace members can edit everything in their workspace
 * (roles arrive in phase 7); other people get the access level of a share sent to their email.
 */
export type ProjectAccess = 'edit' | 'view'

/** Read from the database, not the (cookie-cached) session, so it is right straight after verifying. */
export async function emailVerified(userId: string) {
  const u = await createDb(env.DB)
    .select({ v: schema.user.emailVerified })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .get()
  return !!u?.v
}

/**
 * Shares addressed to the actor. Matching by email only counts once they have proved they own
 * that address: otherwise anyone could sign up as client@acme.com and open what was sent there.
 */
async function sharedWith(actor: Actor) {
  return (await emailVerified(actor.userId))
    ? or(eq(schema.projectShare.userId, actor.userId), eq(schema.projectShare.email, actor.email))!
    : eq(schema.projectShare.userId, actor.userId)
}
export const ACCESS_RANK: Record<ProjectAccess, number> = { view: 1, edit: 2 }

export async function projectAccess(actor: Actor, projectId: string, need: ProjectAccess) {
  const db = createDb(env.DB)
  const row = await db
    .select()
    .from(schema.project)
    .where(and(eq(schema.project.id, projectId), isNull(schema.project.deletedAt)))
    .get()
  if (!row) throw new HttpError(404, 'Project not found')
  let access: ProjectAccess | null = null
  let member = false
  if (row.workspaceId === actor.workspaceId) {
    // Viewers can watch and comment; everyone else in the workspace edits.
    access = actor.role === 'viewer' ? 'view' : 'edit'
    member = true
  } else {
    const share = await db
      .select()
      .from(schema.projectShare)
      .where(and(eq(schema.projectShare.projectId, projectId), await sharedWith(actor)))
      .get()
    if (share) {
      access = share.access === 'edit' ? 'edit' : 'view'
      // Remember who claimed an email invite.
      if (!share.userId)
        await db
          .update(schema.projectShare)
          .set({ userId: actor.userId })
          .where(and(eq(schema.projectShare.projectId, projectId), eq(schema.projectShare.email, share.email)))
    }
  }
  // Hide existence from people without access.
  if (!access) throw new HttpError(404, 'Project not found')
  if (ACCESS_RANK[access] < ACCESS_RANK[need]) throw new HttpError(403, 'You can only view this project')
  return { row, access, member }
}

/** Projects shared with the actor (by user id or email), excluding their own workspace. */
export async function sharedProjectIds(actor: Actor) {
  const rows = await createDb(env.DB)
    .select({ projectId: schema.projectShare.projectId, access: schema.projectShare.access })
    .from(schema.projectShare)
    .where(await sharedWith(actor))
  return rows
}

/**
 * Read access to a media asset: it belongs to the actor's workspace, or it's used by a project
 * shared with them. Write access (finishing an upload): the actor uploaded it.
 */
export async function assetAccess(actor: Actor, assetId: string, mode: 'read' | 'write') {
  const db = createDb(env.DB)
  const a = await db.select().from(schema.asset).where(eq(schema.asset.id, assetId)).get()
  if (!a) throw new HttpError(404, 'Asset not found')
  if (a.workspaceId === actor.workspaceId) return a
  if (mode === 'write') {
    if (a.uploaderId === actor.userId) return a
    throw new HttpError(404, 'Asset not found')
  }
  const projects = await db
    .select({ projectId: schema.assetUsage.projectId })
    .from(schema.assetUsage)
    .where(eq(schema.assetUsage.assetId, assetId))
  if (projects.length) {
    const share = await db
      .select({ projectId: schema.projectShare.projectId })
      .from(schema.projectShare)
      .where(
        and(
          inArray(
            schema.projectShare.projectId,
            projects.map((p) => p.projectId),
          ),
          await sharedWith(actor),
        ),
      )
      .get()
    if (share) return a
  }
  if (a.uploaderId === actor.userId) return a
  throw new HttpError(404, 'Asset not found')
}

/** Keep asset_usage in sync with the assets a project document references. */
export async function syncAssetUsage(projectId: string, assetIds: string[]) {
  const db = createDb(env.DB)
  const ids = [...new Set(assetIds)]
  const known: { id: string }[] = []
  // D1 caps bound parameters per query, so look ids up in chunks.
  for (let i = 0; i < ids.length; i += 90)
    known.push(
      ...(await db
        .select({ id: schema.asset.id })
        .from(schema.asset)
        .where(inArray(schema.asset.id, ids.slice(i, i + 90)))),
    )
  await db.batch([
    db.delete(schema.assetUsage).where(eq(schema.assetUsage.projectId, projectId)),
    ...known.map((k) => db.insert(schema.assetUsage).values({ assetId: k.id, projectId }).onConflictDoNothing()),
  ] as unknown as Parameters<typeof db.batch>[0])
}
