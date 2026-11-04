import { env } from 'cloudflare:workers'
import { eq, sql } from 'drizzle-orm'
import { createDb, schema } from './db'

export async function storageUsed(workspaceId: string) {
  const r = await createDb(env.DB)
    .select({ bytes: sql<number>`coalesce(sum(${schema.asset.size}), 0)` })
    .from(schema.asset)
    .where(eq(schema.asset.workspaceId, workspaceId))
    .get()
  return Number(r?.bytes ?? 0)
}
