import { env } from 'cloudflare:workers'
import { and, eq, inArray, like, lt } from 'drizzle-orm'
import { GENERATED_TAG } from '@/lib/media'
import { createDb, schema } from './db'

/** Matches a generated file's tags (stored as a JSON array). */
export const generatedTag = () => like(schema.asset.tags, `%"${GENERATED_TAG}"%`)

const CHUNK = 90

/**
 * Delete generated files (AI voiceovers) that no video uses any more, among `candidates` (or the
 * whole workspace). A video in the trash still counts as using them, so restoring it never loses
 * its voice. `olderThan` limits to files made before then (the daily clean-up's grace period).
 */
export async function deleteUnusedGenerated(o: {
  workspaceId?: string
  candidates?: string[]
  olderThan?: Date
}): Promise<number> {
  const db = createDb(env.DB)
  if (o.candidates && !o.candidates.length) return 0
  const where = [eq(schema.asset.status, 'ready'), generatedTag()]
  if (o.workspaceId) where.push(eq(schema.asset.workspaceId, o.workspaceId))
  if (o.olderThan) where.push(lt(schema.asset.createdAt, o.olderThan))
  let rows: { id: string; r2Key: string }[] = []
  if (o.candidates) {
    for (let i = 0; i < o.candidates.length; i += CHUNK)
      rows.push(
        ...(await db
          .select({ id: schema.asset.id, r2Key: schema.asset.r2Key })
          .from(schema.asset)
          .where(and(...where, inArray(schema.asset.id, o.candidates.slice(i, i + CHUNK))))),
      )
  } else
    rows = await db
      .select({ id: schema.asset.id, r2Key: schema.asset.r2Key })
      .from(schema.asset)
      .where(and(...where))
      .limit(1000)
  if (!rows.length) return 0
  const used = new Set<string>()
  for (let i = 0; i < rows.length; i += CHUNK) {
    const u = await db
      .select({ assetId: schema.assetUsage.assetId })
      .from(schema.assetUsage)
      .where(
        inArray(
          schema.assetUsage.assetId,
          rows.slice(i, i + CHUNK).map((r) => r.id),
        ),
      )
    for (const x of u) used.add(x.assetId)
  }
  const gone = rows.filter((r) => !used.has(r.id))
  if (!gone.length) return 0
  await env.MEDIA.delete(gone.map((r) => r.r2Key))
  for (let i = 0; i < gone.length; i += CHUNK)
    await db.delete(schema.asset).where(
      inArray(
        schema.asset.id,
        gone.slice(i, i + CHUNK).map((r) => r.id),
      ),
    )
  return gone.length
}

/** Generated files used by these videos (look them up before the videos are deleted). */
export async function generatedUsedBy(projectIds: string[]): Promise<string[]> {
  const db = createDb(env.DB)
  const out: string[] = []
  for (let i = 0; i < projectIds.length; i += CHUNK) {
    const rows = await db
      .select({ id: schema.assetUsage.assetId })
      .from(schema.assetUsage)
      .innerJoin(schema.asset, eq(schema.asset.id, schema.assetUsage.assetId))
      .where(and(inArray(schema.assetUsage.projectId, projectIds.slice(i, i + CHUNK)), generatedTag()))
    out.push(...rows.map((r) => r.id))
  }
  return [...new Set(out)]
}
