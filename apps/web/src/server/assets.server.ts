import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { createDb, schema } from './db'
import { HttpError } from './guard'

export async function assetForWorkspace(assetId: string, workspaceId: string) {
  const row = await createDb(env.DB)
    .select()
    .from(schema.asset)
    .where(and(eq(schema.asset.id, assetId), eq(schema.asset.workspaceId, workspaceId)))
    .get()
  if (!row) throw new HttpError(404, 'Asset not found')
  return row
}
