import { env } from 'cloudflare:workers'
import type { Project } from '@frameloom/schema'
import { and, eq } from 'drizzle-orm'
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
  if (!f) throw new HttpError(404, 'Folder not found')
  return f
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
