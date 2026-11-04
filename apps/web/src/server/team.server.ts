import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { createDb, schema } from './db'
import { HttpError } from './guard'

/** Server-only workspace helpers. */
export async function workspaceRow(id: string) {
  const w = await createDb(env.DB).select().from(schema.organization).where(eq(schema.organization.id, id)).get()
  if (!w) throw new HttpError(404, 'Workspace not found')
  return w
}

/** Remove a workspace's media and project documents from R2 (rows cascade from the workspace). */
export async function purgeWorkspaceFiles(workspaceId: string) {
  const db = createDb(env.DB)
  const projects = await db
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.workspaceId, workspaceId))
  for (let i = 0; i < projects.length; i += 500)
    await env.MEDIA.delete(projects.slice(i, i + 500).map((p) => `projects/${p.id}/doc.json`))
  let cursor: string | undefined
  do {
    const page = await env.MEDIA.list({ prefix: `media/${workspaceId}/`, cursor })
    if (page.objects.length) await env.MEDIA.delete(page.objects.map((o) => o.key))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}
