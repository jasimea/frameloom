import { env } from 'cloudflare:workers'
import { AssetKind } from '@frameloom/schema'
import { createServerFn } from '@tanstack/react-start'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { GB, planOf } from '@/lib/plans'
import { projectAccess } from './access.server'
import { storageUsed } from './account.server'
import { createDb, schema } from './db'
import { HttpError, requireActor, requireRole } from './guard'
import { rateLimit } from './limits.server'

export const PART_SIZE = 10 * 1024 * 1024
const safeName = (n: string) => n.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file'

/** Register an asset and start a multipart upload to R2. */
export const createAssetUpload = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: z.string().min(8).max(64),
      projectId: z.string().nullable(),
      kind: AssetKind,
      name: z.string().min(1).max(255),
      mime: z.string().max(120),
      size: z
        .number()
        .int()
        .positive()
        .max(20 * 1024 ** 3),
      durationUs: z.number().int().nonnegative(),
      width: z.number().int().nonnegative(),
      height: z.number().int().nonnegative(),
      hasAudio: z.boolean(),
      hasVideo: z.boolean(),
      thumbnail: z.string().max(80_000).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireActor()
    await rateLimit('upload', actor.userId)
    // Library uploads need edit rights; uploads into a project are checked by projectAccess below.
    if (!data.projectId) requireRole(actor, 'editor')
    const { userId } = actor
    // Uploading into a project shared with you stores the media in that project's workspace.
    const workspaceId = data.projectId
      ? (await projectAccess(actor, data.projectId, 'edit')).row.workspaceId
      : actor.workspaceId
    const db = createDb(env.DB)
    const existing = await db.select().from(schema.asset).where(eq(schema.asset.id, data.id)).get()
    if (existing) {
      if (existing.workspaceId !== workspaceId || existing.uploaderId !== userId) throw new HttpError(403, 'Forbidden')
      return { uploadId: existing.uploadId, status: existing.status, partSize: PART_SIZE }
    }
    // Storage is limited by the workspace's plan.
    const ws = await db
      .select({ plan: schema.organization.plan })
      .from(schema.organization)
      .where(eq(schema.organization.id, workspaceId))
      .get()
    const plan = planOf(ws?.plan)
    if ((await storageUsed(workspaceId)) + data.size > plan.storageGb * GB)
      throw new HttpError(
        402,
        `Your ${plan.name} plan includes ${plan.storageGb} GB of storage and it's full. Delete unused media in Settings → Storage, or upgrade.`,
      )
    const r2Key = `media/${workspaceId}/${data.id}/${safeName(data.name)}`
    const mpu = await env.MEDIA.createMultipartUpload(r2Key, { httpMetadata: { contentType: data.mime } })
    await db.insert(schema.asset).values({
      id: data.id,
      workspaceId,
      projectId: data.projectId,
      uploaderId: userId,
      kind: data.kind,
      name: data.name,
      mime: data.mime,
      size: data.size,
      durationUs: data.durationUs,
      width: data.width,
      height: data.height,
      hasAudio: data.hasAudio,
      hasVideo: data.hasVideo,
      thumbnail: data.thumbnail,
      r2Key,
      uploadId: mpu.uploadId,
      status: 'uploading',
    })
    return { uploadId: mpu.uploadId, status: 'uploading', partSize: PART_SIZE }
  })
