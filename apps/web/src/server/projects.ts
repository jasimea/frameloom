import { env } from 'cloudflare:workers'
import { ASPECTS, emptyProject, type Project, parseProject } from '@frameloom/schema'
import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { createDb, schema } from './db'
import { HttpError, requireActor } from './guard'
import { uid } from './util'

const docKey = (id: string) => `projects/${id}/doc.json`

export type ProjectSummary = {
  id: string
  name: string
  width: number
  height: number
  durationUs: number
  thumbnail: string | null
  status: string
  updatedAt: number
}

async function ownedProject(workspaceId: string, id: string) {
  const db = createDb(env.DB)
  const row = await db
    .select()
    .from(schema.project)
    .where(
      and(eq(schema.project.id, id), eq(schema.project.workspaceId, workspaceId), isNull(schema.project.deletedAt)),
    )
    .get()
  if (!row) throw new HttpError(404, 'Project not found')
  return row
}

export const listProjects = createServerFn({ method: 'GET' }).handler(async (): Promise<ProjectSummary[]> => {
  const { workspaceId } = await requireActor()
  const db = createDb(env.DB)
  const rows = await db
    .select({
      id: schema.project.id,
      name: schema.project.name,
      width: schema.project.width,
      height: schema.project.height,
      durationUs: schema.project.durationUs,
      thumbnail: schema.project.thumbnail,
      status: schema.project.status,
      updatedAt: schema.project.updatedAt,
    })
    .from(schema.project)
    .where(and(eq(schema.project.workspaceId, workspaceId), isNull(schema.project.deletedAt)))
    .orderBy(desc(schema.project.updatedAt))
    .limit(200)
  return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.getTime() }))
})

export const createProject = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      name: z.string().trim().min(1).max(120).default('Untitled project'),
      aspect: z.enum(Object.keys(ASPECTS) as [keyof typeof ASPECTS, ...(keyof typeof ASPECTS)[]]).default('9:16'),
    }),
  )
  .handler(async ({ data }) => {
    const { userId, workspaceId } = await requireActor()
    const id = uid()
    const doc = emptyProject(id, data.name, data.aspect)
    await env.MEDIA.put(docKey(id), JSON.stringify(doc), { httpMetadata: { contentType: 'application/json' } })
    await createDb(env.DB).insert(schema.project).values({
      id,
      workspaceId,
      ownerId: userId,
      name: data.name,
      width: doc.canvas.width,
      height: doc.canvas.height,
      fps: doc.canvas.fps,
    })
    return { id }
  })

export const getProject = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(async ({ data }): Promise<{ doc: Project; revision: number }> => {
    const { workspaceId } = await requireActor()
    const row = await ownedProject(workspaceId, data.id)
    const obj = await env.MEDIA.get(docKey(data.id))
    if (!obj) throw new HttpError(404, 'Project file missing')
    const doc = parseProject(await obj.json())
    return { doc, revision: row.revision }
  })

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
    const { workspaceId } = await requireActor()
    const row = await ownedProject(workspaceId, data.id)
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
    return { ok: true as const, revision }
  })

export const renameProject = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string(), name: z.string().trim().min(1).max(120) }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireActor()
    await ownedProject(workspaceId, data.id)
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

export const deleteProject = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireActor()
    await ownedProject(workspaceId, data.id)
    await createDb(env.DB).update(schema.project).set({ deletedAt: new Date() }).where(eq(schema.project.id, data.id))
  })

export const duplicateProject = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { userId, workspaceId } = await requireActor()
    const row = await ownedProject(workspaceId, data.id)
    const obj = await env.MEDIA.get(docKey(data.id))
    if (!obj) throw new HttpError(404, 'Project file missing')
    const id = uid()
    const doc = parseProject(await obj.json())
    doc.id = id
    doc.name = `${row.name} (copy)`
    await env.MEDIA.put(docKey(id), JSON.stringify(doc))
    await createDb(env.DB)
      .insert(schema.project)
      .values({
        ...row,
        id,
        ownerId: userId,
        name: doc.name,
        revision: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
    return { id }
  })
