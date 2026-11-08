import { env } from 'cloudflare:workers'
import { applyBrand } from '@frameloom/engine'
import type { Project } from '@frameloom/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { parseKitData } from '@/features/brand/kit'
import { syncAssetUsage } from './access.server'
import { createDb, schema } from './db'
import { HttpError } from './guard'

/** Server-only project helpers (kept out of the client bundle). */
export const docKey = (id: string) => `projects/${id}/doc.json`

export async function folderIn(workspaceId: string, id: string) {
  const f = await createDb(env.DB)
    .select()
    .from(schema.folder)
    .where(and(eq(schema.folder.id, id), eq(schema.folder.workspaceId, workspaceId)))
    .get()
  if (!f) throw new HttpError(404, 'Project not found')
  return f
}

/**
 * Start a new video with its project's brand kit: colours, fonts, caption style, voice, logo
 * watermark and intro/outro (their media is added to the video). Does nothing without a kit.
 */
export async function brandFromProject(doc: Project, workspaceId: string, folderId: string | null | undefined) {
  if (!folderId) return
  const db = createDb(env.DB)
  const f = await folderIn(workspaceId, folderId)
  if (!f.brandKitId) return
  const row = await db
    .select()
    .from(schema.brandKit)
    .where(and(eq(schema.brandKit.id, f.brandKitId), eq(schema.brandKit.workspaceId, workspaceId)))
    .get()
  if (!row) return
  const k = parseKitData(row.data)
  const ids = [k.logoAssetId, k.introAssetId, k.outroAssetId].filter((x): x is string => !!x)
  if (ids.length) {
    const { toAsset } = await import('./library')
    const rows = await db
      .select()
      .from(schema.asset)
      .where(
        and(inArray(schema.asset.id, ids), eq(schema.asset.workspaceId, workspaceId), eq(schema.asset.status, 'ready')),
      )
    for (const r of rows) doc.assets[r.id] = toAsset(r)
  }
  const has = (id: string | null) => !!id && !!doc.assets[id]
  applyBrand(doc, {
    kitId: row.id,
    name: row.name,
    colors: k.colors,
    headingFont: k.headingFont,
    bodyFont: k.bodyFont,
    voice: k.voice,
    caption: k.caption,
    logo: k.watermark.enabled && has(k.logoAssetId) ? { assetId: k.logoAssetId!, ...k.watermark } : null,
    introAssetId: has(k.introAssetId) ? k.introAssetId : null,
    outroAssetId: has(k.outroAssetId) ? k.outroAssetId : null,
  })
}

/** Store a new project (document in R2, metadata in D1). */
export async function insertProject(o: {
  id: string
  doc: Project
  userId: string
  workspaceId: string
  folderId?: string | null
  durationUs?: number
  thumbnail?: string | null
}) {
  const db = createDb(env.DB)
  if (o.folderId) await folderIn(o.workspaceId, o.folderId)
  await env.MEDIA.put(docKey(o.id), JSON.stringify(o.doc), { httpMetadata: { contentType: 'application/json' } })
  await db.insert(schema.project).values({
    id: o.id,
    workspaceId: o.workspaceId,
    ownerId: o.userId,
    name: o.doc.name,
    width: o.doc.canvas.width,
    height: o.doc.canvas.height,
    fps: o.doc.canvas.fps,
    durationUs: o.durationUs ?? 0,
    thumbnail: o.thumbnail ?? null,
    folderId: o.folderId ?? null,
  })
  await syncAssetUsage(o.id, Object.keys(o.doc.assets))
  return { id: o.id }
}
