import { env } from 'cloudflare:workers'
import { ASPECTS, emptyProject, type Project, parseProject } from '@frameloom/schema'
import { createServerFn } from '@tanstack/react-start'
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, like, ne } from 'drizzle-orm'
import { z } from 'zod'
import { type ProjectAccess, projectAccess, sharedProjectIds, syncAssetUsage } from './access.server'
import { createDb, schema } from './db'
import { deleteUnusedGenerated, generatedUsedBy } from './generated.server'
import { HttpError, requireActor, requireEditor } from './guard'
import { purgeTrash } from './maintenance.server'
import { deliverWebhooks, notify } from './notify.server'
import { brandFromProject, docKey, folderIn, insertProject } from './projects.server'
import { uid } from './util'

export { TRASH_DAYS } from '@/lib/retention'

export type ProjectSummary = {
  id: string
  name: string
  width: number
  height: number
  durationUs: number
  thumbnail: string | null
  status: string
  folderId: string | null
  updatedAt: number
  deletedAt: number | null
}

const summaryCols = {
  id: schema.project.id,
  name: schema.project.name,
  width: schema.project.width,
  height: schema.project.height,
  durationUs: schema.project.durationUs,
  thumbnail: schema.project.thumbnail,
  status: schema.project.status,
  folderId: schema.project.folderId,
  updatedAt: schema.project.updatedAt,
  deletedAt: schema.project.deletedAt,
}
const toSummary = (r: {
  id: string
  name: string
  width: number
  height: number
  durationUs: number
  thumbnail: string | null
  status: string
  folderId: string | null
  updatedAt: Date
  deletedAt: Date | null
}): ProjectSummary => ({ ...r, updatedAt: r.updatedAt.getTime(), deletedAt: r.deletedAt?.getTime() ?? null })

/** Projects in the active workspace. `folderId`: a folder, 'none' (unfiled) or undefined (all). */
export const listProjects = createServerFn({ method: 'GET' })
  .validator(
    z
      .object({
        folderId: z.string().optional(),
        trash: z.boolean().optional(),
        q: z.string().max(120).optional(),
        sort: z.enum(['updated', 'name', 'created']).optional(),
      })
      .optional(),
  )
  .handler(async ({ data }): Promise<ProjectSummary[]> => {
    const { workspaceId } = await requireActor()
    const db = createDb(env.DB)
    const o = data ?? {}
    if (o.trash) await purgeTrash(workspaceId)
    const where = [
      eq(schema.project.workspaceId, workspaceId),
      o.trash ? isNotNull(schema.project.deletedAt) : isNull(schema.project.deletedAt),
    ]
    if (o.folderId === 'none') where.push(isNull(schema.project.folderId))
    else if (o.folderId) where.push(eq(schema.project.folderId, o.folderId))
    if (o.q?.trim()) where.push(like(schema.project.name, `%${o.q.trim().replace(/[%_]/g, '')}%`))
    const order =
      o.sort === 'name'
        ? asc(schema.project.name)
        : o.sort === 'created'
          ? desc(schema.project.createdAt)
          : o.trash
            ? desc(schema.project.deletedAt)
            : desc(schema.project.updatedAt)
    const rows = await db
      .select(summaryCols)
      .from(schema.project)
      .where(and(...where))
      .orderBy(order)
      .limit(500)
    return rows.map(toSummary)
  })

export const createProject = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      name: z.string().trim().min(1).max(120).default('Untitled video'),
      aspect: z.enum(Object.keys(ASPECTS) as [keyof typeof ASPECTS, ...(keyof typeof ASPECTS)[]]).default('9:16'),
      folderId: z.string().nullable().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { userId, workspaceId } = await requireEditor()
    const id = uid()
    const doc = emptyProject(id, data.name, data.aspect)
    // A video made inside a project starts with the project's brand kit.
    await brandFromProject(doc, workspaceId, data.folderId)
    return insertProject({ id, doc, userId, workspaceId, folderId: data.folderId ?? null })
  })

export const getProject = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(
    async ({
      data,
    }): Promise<{
      doc: Project
      revision: number
      access: ProjectAccess
      shared: boolean
      /** The project (folder) the video is in, for members. */
      folder: { id: string; name: string } | null
    }> => {
      const actor = await requireActor()
      const { row, access, member } = await projectAccess(actor, data.id, 'view')
      const obj = await env.MEDIA.get(docKey(data.id))
      if (!obj) throw new HttpError(404, 'Video file missing')
      const doc = parseProject(await obj.json())
      const folder =
        member && row.folderId
          ? ((await createDb(env.DB)
              .select({ id: schema.folder.id, name: schema.folder.name })
              .from(schema.folder)
              .where(eq(schema.folder.id, row.folderId))
              .get()) ?? null)
          : null
      return { doc, revision: row.revision, access, shared: !member, folder }
    },
  )

export const saveProject = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: z.string().min(1),
      doc: z.unknown(),
      baseRevision: z.number().int().nonnegative(),
      durationUs: z.number().int().nonnegative(),
      thumbnail: z.string().max(80_000).nullable().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireEditor()
    const { row } = await projectAccess(actor, data.id, 'edit')
    if (row.revision !== data.baseRevision) {
      return { ok: false as const, revision: row.revision, reason: 'conflict' as const }
    }
    const doc = parseProject(data.doc)
    if (doc.id !== data.id) throw new HttpError(400, 'Project id mismatch')
    await env.MEDIA.put(docKey(data.id), JSON.stringify(doc), { httpMetadata: { contentType: 'application/json' } })
    const revision = row.revision + 1
    await createDb(env.DB)
      .update(schema.project)
      .set({
        name: doc.name,
        width: doc.canvas.width,
        height: doc.canvas.height,
        fps: doc.canvas.fps,
        durationUs: data.durationUs,
        revision,
        updatedAt: new Date(),
        ...(data.thumbnail !== undefined ? { thumbnail: data.thumbnail } : {}),
      })
      .where(eq(schema.project.id, data.id))
    await syncAssetUsage(data.id, Object.keys(doc.assets))
    return { ok: true as const, revision }
  })

/** Projects of the actor's workspace (for management actions; shares never grant these). */
async function ownProjects(workspaceId: string, ids: string[], opts: { trashed?: boolean } = {}) {
  const rows = await createDb(env.DB)
    .select()
    .from(schema.project)
    .where(
      and(
        inArray(schema.project.id, ids),
        eq(schema.project.workspaceId, workspaceId),
        opts.trashed ? isNotNull(schema.project.deletedAt) : isNull(schema.project.deletedAt),
      ),
    )
  if (rows.length !== ids.length) throw new HttpError(404, 'Project not found')
  return rows
}

export const renameProject = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string(), name: z.string().trim().min(1).max(120) }))
  .handler(async ({ data }) => {
    const actor = await requireEditor()
    await projectAccess(actor, data.id, 'edit')
    const obj = await env.MEDIA.get(docKey(data.id))
    if (obj) {
      const doc = parseProject(await obj.json())
      doc.name = data.name
      await env.MEDIA.put(docKey(data.id), JSON.stringify(doc))
    }
    await createDb(env.DB)
      .update(schema.project)
      .set({ name: data.name, updatedAt: new Date() })
      .where(eq(schema.project.id, data.id))
  })

const ids = z.array(z.string()).min(1).max(100)

/** Move projects to the trash (restorable for TRASH_DAYS). */
export const trashProjects = createServerFn({ method: 'POST' })
  .validator(z.object({ ids }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownProjects(workspaceId, data.ids)
    await createDb(env.DB)
      .update(schema.project)
      .set({ deletedAt: new Date() })
      .where(inArray(schema.project.id, data.ids))
    return { count: data.ids.length }
  })

/** Back-compat single delete (= move to trash). */
export const deleteProject = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownProjects(workspaceId, [data.id])
    await createDb(env.DB).update(schema.project).set({ deletedAt: new Date() }).where(eq(schema.project.id, data.id))
  })

export const restoreProjects = createServerFn({ method: 'POST' })
  .validator(z.object({ ids }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownProjects(workspaceId, data.ids, { trashed: true })
    await createDb(env.DB)
      .update(schema.project)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(inArray(schema.project.id, data.ids))
    return { count: data.ids.length }
  })

/** Delete trashed videos for good (documents included, and generated files only they used). */
export const purgeProjects = createServerFn({ method: 'POST' })
  .validator(z.object({ ids }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownProjects(workspaceId, data.ids, { trashed: true })
    // Their generated files (AI voiceovers) go too, unless another video still uses them.
    const generated = await generatedUsedBy(data.ids)
    await env.MEDIA.delete(data.ids.map(docKey))
    await createDb(env.DB).delete(schema.project).where(inArray(schema.project.id, data.ids))
    await deleteUnusedGenerated({ workspaceId, candidates: generated })
    return { count: data.ids.length }
  })

export const moveProjects = createServerFn({ method: 'POST' })
  .validator(z.object({ ids, folderId: z.string().nullable() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownProjects(workspaceId, data.ids)
    if (data.folderId) await folderIn(workspaceId, data.folderId)
    await createDb(env.DB)
      .update(schema.project)
      .set({ folderId: data.folderId })
      .where(inArray(schema.project.id, data.ids))
    return { count: data.ids.length }
  })

export const duplicateProject = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { userId, workspaceId } = await requireEditor()
    const [row] = await ownProjects(workspaceId, [data.id])
    const obj = await env.MEDIA.get(docKey(data.id))
    if (!obj) throw new HttpError(404, 'Project file missing')
    const id = uid()
    const doc = parseProject(await obj.json())
    doc.id = id
    doc.name = `${row!.name} (copy)`
    return insertProject({
      id,
      doc,
      userId,
      workspaceId,
      folderId: row!.folderId,
      durationUs: row!.durationUs,
      thumbnail: row!.thumbnail,
    })
  })

// ── Projects (folders of videos, each with its own brand kit) ──────
export type FolderSummary = {
  id: string
  name: string
  color: string
  count: number
  brandKitId: string | null
  brandKitName: string | null
}

export const listFolders = createServerFn({ method: 'GET' }).handler(async (): Promise<FolderSummary[]> => {
  const { workspaceId } = await requireActor()
  const db = createDb(env.DB)
  const folders = await db
    .select()
    .from(schema.folder)
    .where(eq(schema.folder.workspaceId, workspaceId))
    .orderBy(asc(schema.folder.name))
  const counts = await db
    .select({ folderId: schema.project.folderId, n: count() })
    .from(schema.project)
    .where(and(eq(schema.project.workspaceId, workspaceId), isNull(schema.project.deletedAt)))
    .groupBy(schema.project.folderId)
  const by = new Map(counts.map((c) => [c.folderId, c.n]))
  const kits = await db
    .select({ id: schema.brandKit.id, name: schema.brandKit.name })
    .from(schema.brandKit)
    .where(eq(schema.brandKit.workspaceId, workspaceId))
  const kitName = new Map(kits.map((k) => [k.id, k.name]))
  return folders.map((f) => {
    const kit = f.brandKitId && kitName.has(f.brandKitId) ? f.brandKitId : null
    return {
      id: f.id,
      name: f.name,
      color: f.color,
      count: by.get(f.id) ?? 0,
      brandKitId: kit,
      brandKitName: kit ? kitName.get(kit)! : null,
    }
  })
})

const folderBody = z.object({
  name: z.string().trim().min(1).max(60),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default('#f97316'),
  brandKitId: z.string().nullable().optional(),
})

/** A brand kit id must belong to this workspace. */
async function kitIn(workspaceId: string, id: string | null | undefined) {
  if (!id) return
  const k = await createDb(env.DB)
    .select({ id: schema.brandKit.id })
    .from(schema.brandKit)
    .where(and(eq(schema.brandKit.id, id), eq(schema.brandKit.workspaceId, workspaceId)))
    .get()
  if (!k) throw new HttpError(404, 'Brand kit not found')
}

export const createFolder = createServerFn({ method: 'POST' })
  .validator(folderBody)
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await kitIn(workspaceId, data.brandKitId)
    const id = uid()
    await createDb(env.DB)
      .insert(schema.folder)
      .values({ id, workspaceId, name: data.name, color: data.color, brandKitId: data.brandKitId ?? null })
    return { id }
  })

export const updateFolder = createServerFn({ method: 'POST' })
  .validator(folderBody.partial().extend({ id: z.string() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await folderIn(workspaceId, data.id)
    await kitIn(workspaceId, data.brandKitId)
    const { id, ...patch } = data
    await createDb(env.DB).update(schema.folder).set(patch).where(eq(schema.folder.id, id))
  })

/** Delete a project (folder); its videos stay, outside any project. */
export const deleteFolder = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await folderIn(workspaceId, data.id)
    const db = createDb(env.DB)
    await db.update(schema.project).set({ folderId: null }).where(eq(schema.project.folderId, data.id))
    await db.delete(schema.folder).where(eq(schema.folder.id, data.id))
  })

// ── Sharing ───────────────────────────────────────────────────────
export type ShareRow = { email: string; access: ProjectAccess; name: string | null; createdAt: number }

export const listShares = createServerFn({ method: 'GET' })
  .validator(z.object({ projectId: z.string() }))
  .handler(async ({ data }): Promise<ShareRow[]> => {
    const { workspaceId } = await requireActor()
    await ownProjects(workspaceId, [data.projectId])
    const rows = await createDb(env.DB)
      .select({
        email: schema.projectShare.email,
        access: schema.projectShare.access,
        name: schema.user.name,
        createdAt: schema.projectShare.createdAt,
      })
      .from(schema.projectShare)
      .leftJoin(schema.user, eq(schema.user.email, schema.projectShare.email))
      .where(eq(schema.projectShare.projectId, data.projectId))
      .orderBy(asc(schema.projectShare.createdAt))
    return rows.map((r) => ({ ...r, access: r.access as ProjectAccess, createdAt: r.createdAt.getTime() }))
  })

/** Share with an email (creates or updates the access level). Only workspace members can share. */
export const shareProject = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      projectId: z.string(),
      email: z.string().trim().toLowerCase().email().max(200),
      access: z.enum(['edit', 'view']),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireEditor()
    await ownProjects(actor.workspaceId, [data.projectId])
    if (data.email === actor.email) throw new HttpError(400, 'You already have access to this project')
    const db = createDb(env.DB)
    const user = await db
      .select({ id: schema.user.id, verified: schema.user.emailVerified })
      .from(schema.user)
      .where(eq(schema.user.email, data.email))
      .get()
    // Only bind to an account that has proved it owns the address (see access.server.ts).
    const bindTo = user?.verified ? user.id : null
    await db
      .insert(schema.projectShare)
      .values({
        projectId: data.projectId,
        email: data.email,
        userId: bindTo,
        access: data.access,
        invitedBy: actor.userId,
      })
      .onConflictDoUpdate({
        target: [schema.projectShare.projectId, schema.projectShare.email],
        set: { access: data.access },
      })
    if (bindTo) {
      const [p] = await ownProjects(actor.workspaceId, [data.projectId])
      const me = await db
        .select({ name: schema.user.name })
        .from(schema.user)
        .where(eq(schema.user.id, actor.userId))
        .get()
      notify([bindTo], {
        event: 'share',
        title: `${me?.name ?? 'Someone'} shared “${p!.name}” with you`,
        body: data.access === 'edit' ? 'You can edit it.' : 'You can view it.',
        href: `/edit/${data.projectId}`,
      })
    }
    void deliverWebhooks(actor.workspaceId, 'project.shared', {
      projectId: data.projectId,
      email: data.email,
      access: data.access,
    })
    return { ok: true, existingUser: !!user }
  })

export const unshareProject = createServerFn({ method: 'POST' })
  .validator(z.object({ projectId: z.string(), email: z.string().toLowerCase() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownProjects(workspaceId, [data.projectId])
    await createDb(env.DB)
      .delete(schema.projectShare)
      .where(and(eq(schema.projectShare.projectId, data.projectId), eq(schema.projectShare.email, data.email)))
  })

export type SharedProject = ProjectSummary & { access: ProjectAccess; ownerName: string; workspaceName: string }

export const listSharedWithMe = createServerFn({ method: 'GET' }).handler(async (): Promise<SharedProject[]> => {
  const actor = await requireActor()
  const shares = await sharedProjectIds(actor)
  if (!shares.length) return []
  const rows = await createDb(env.DB)
    .select({ ...summaryCols, ownerName: schema.user.name, workspaceName: schema.organization.name })
    .from(schema.project)
    .innerJoin(schema.user, eq(schema.user.id, schema.project.ownerId))
    .innerJoin(schema.organization, eq(schema.organization.id, schema.project.workspaceId))
    .where(
      and(
        inArray(schema.project.id, shares.map((s) => s.projectId).slice(0, 90)),
        isNull(schema.project.deletedAt),
        ne(schema.project.workspaceId, actor.workspaceId),
      ),
    )
    .orderBy(desc(schema.project.updatedAt))
  const access = new Map(shares.map((s) => [s.projectId, s.access as ProjectAccess]))
  return rows.map((r) => ({
    ...toSummary(r),
    access: access.get(r.id) ?? 'view',
    ownerName: r.ownerName,
    workspaceName: r.workspaceName,
  }))
})
