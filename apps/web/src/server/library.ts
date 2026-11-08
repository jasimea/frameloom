import { env } from 'cloudflare:workers'
import type { Asset } from '@frameloom/schema'
import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, inArray, isNull, like, not, or } from 'drizzle-orm'
import { z } from 'zod'
import { createDb, schema } from './db'
import { deleteUnusedGenerated, generatedTag } from './generated.server'
import { HttpError, requireActor, requireEditor } from './guard'

export type LibraryAsset = Asset & {
  thumbnail: string | null
  tags: string[]
  uses: number
  createdAt: number
  /** Videos (not in the trash) using it: the first few, for grouping generated files. */
  usedIn: { id: string; name: string }[]
}

function parseTags(s: string): string[] {
  try {
    const v = JSON.parse(s)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

type AssetRow = typeof schema.asset.$inferSelect

export function toAsset(r: AssetRow): Asset {
  return {
    id: r.id,
    kind: r.kind as Asset['kind'],
    name: r.name,
    mime: r.mime,
    size: r.size,
    duration: r.durationUs,
    width: r.width,
    height: r.height,
    hasAudio: r.hasAudio,
    hasVideo: r.hasVideo,
  }
}

/** Ready media in the active workspace, newest first, with how many projects use each. */
export const listLibrary = createServerFn({ method: 'GET' })
  .validator(
    z
      .object({
        kind: z.enum(['video', 'audio', 'image']).optional(),
        q: z.string().max(120).optional(),
        /** Files the app generated for a video (AI voiceovers): left out unless asked for. */
        generated: z.enum(['exclude', 'only', 'all']).default('exclude'),
      })
      .optional(),
  )
  .handler(async ({ data }): Promise<LibraryAsset[]> => {
    const { workspaceId } = await requireActor()
    const db = createDb(env.DB)
    const where = [eq(schema.asset.workspaceId, workspaceId), eq(schema.asset.status, 'ready')]
    if (data?.kind) where.push(eq(schema.asset.kind, data.kind))
    const gen = data?.generated ?? 'exclude'
    if (gen === 'only') where.push(generatedTag())
    if (gen === 'exclude') where.push(not(generatedTag()))
    const q = data?.q?.trim().toLowerCase().replace(/[%_"]/g, '')
    if (q) where.push(or(like(schema.asset.name, `%${q}%`), like(schema.asset.tags, `%"${q}%`))!)
    const rows = await db
      .select()
      .from(schema.asset)
      .where(and(...where))
      .orderBy(desc(schema.asset.createdAt))
      .limit(500)
    const usedIn = new Map<string, { id: string; name: string }[]>()
    for (let i = 0; i < rows.length; i += 90) {
      const links = await db
        .select({ assetId: schema.assetUsage.assetId, id: schema.project.id, name: schema.project.name })
        .from(schema.assetUsage)
        .innerJoin(schema.project, eq(schema.project.id, schema.assetUsage.projectId))
        .where(
          and(
            inArray(
              schema.assetUsage.assetId,
              rows.slice(i, i + 90).map((r) => r.id),
            ),
            isNull(schema.project.deletedAt),
          ),
        )
      for (const l of links) usedIn.set(l.assetId, [...(usedIn.get(l.assetId) ?? []), { id: l.id, name: l.name }])
    }
    return rows.map((r) => ({
      ...toAsset(r),
      thumbnail: r.thumbnail,
      tags: parseTags(r.tags),
      uses: usedIn.get(r.id)?.length ?? 0,
      usedIn: (usedIn.get(r.id) ?? []).slice(0, 5),
      createdAt: r.createdAt.getTime(),
    }))
  })

async function ownAsset(workspaceId: string, id: string) {
  const a = await createDb(env.DB)
    .select()
    .from(schema.asset)
    .where(and(eq(schema.asset.id, id), eq(schema.asset.workspaceId, workspaceId)))
    .get()
  if (!a) throw new HttpError(404, 'Asset not found')
  return a
}

/** Projects (not in the trash) that use an asset. */
async function usedBy(assetId: string) {
  return createDb(env.DB)
    .select({ id: schema.project.id, name: schema.project.name })
    .from(schema.assetUsage)
    .innerJoin(schema.project, eq(schema.project.id, schema.assetUsage.projectId))
    .where(and(eq(schema.assetUsage.assetId, assetId), isNull(schema.project.deletedAt)))
}

export const getAssetDetail = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireActor()
    const a = await ownAsset(workspaceId, data.id)
    const uploader = await createDb(env.DB)
      .select({ name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, a.uploaderId))
      .get()
    return {
      ...toAsset(a),
      thumbnail: a.thumbnail,
      tags: parseTags(a.tags),
      createdAt: a.createdAt.getTime(),
      uploader: uploader?.name ?? 'Unknown',
      projects: await usedBy(a.id),
    }
  })

const tag = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(32)
  .regex(/^[\p{L}\p{N} _-]+$/u)

export const updateAsset = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: z.string(),
      name: z.string().trim().min(1).max(255).optional(),
      tags: z.array(tag).max(20).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    await ownAsset(workspaceId, data.id)
    await createDb(env.DB)
      .update(schema.asset)
      .set({
        ...(data.name ? { name: data.name } : {}),
        ...(data.tags ? { tags: JSON.stringify([...new Set(data.tags)]) } : {}),
      })
      .where(eq(schema.asset.id, data.id))
  })

/** Delete media from the library. Refused while projects still use it (so nothing breaks). */
export const deleteAsset = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    const a = await ownAsset(workspaceId, data.id)
    const projects = await usedBy(a.id)
    if (projects.length)
      throw new HttpError(
        409,
        `Used in ${projects.length} video${projects.length > 1 ? 's' : ''}: ${projects
          .slice(0, 3)
          .map((p) => p.name)
          .join(', ')}. Remove it from them first.`,
      )
    await env.MEDIA.delete(a.r2Key)
    await createDb(env.DB).delete(schema.asset).where(eq(schema.asset.id, a.id))
  })

/** Asset records for putting library media into a project document. */
export const getLibraryAssets = createServerFn({ method: 'GET' })
  .validator(z.object({ ids: z.array(z.string()).min(1).max(50) }))
  .handler(async ({ data }): Promise<(Asset & { thumbnail: string | null })[]> => {
    const { workspaceId } = await requireActor()
    const rows = await createDb(env.DB)
      .select()
      .from(schema.asset)
      .where(
        and(
          inArray(schema.asset.id, data.ids),
          eq(schema.asset.workspaceId, workspaceId),
          eq(schema.asset.status, 'ready'),
        ),
      )
    return rows.map((r) => ({ ...toAsset(r), thumbnail: r.thumbnail }))
  })

/** How many generated files (AI voiceovers) the workspace has, and how many no video uses. */
export const generatedSummary = createServerFn({ method: 'GET' }).handler(async () => {
  const { workspaceId } = await requireActor()
  const db = createDb(env.DB)
  const rows = await db
    .select({ id: schema.asset.id })
    .from(schema.asset)
    .where(and(eq(schema.asset.workspaceId, workspaceId), eq(schema.asset.status, 'ready'), generatedTag()))
  return { total: rows.length }
})

/** Delete generated files (AI voiceovers) that no video uses, including videos in the trash. */
export const deleteUnusedGeneratedFiles = createServerFn({ method: 'POST' }).handler(async () => {
  const { workspaceId } = await requireEditor()
  // Not the last hour's: a script-to-video run may still be putting them into its new video.
  return { count: await deleteUnusedGenerated({ workspaceId, olderThan: new Date(Date.now() - 3_600_000) }) }
})
