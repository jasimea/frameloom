import { env, waitUntil } from 'cloudflare:workers'
import { isSfxAsset, motionAssetIds } from '@frameloom/engine'
import { parseProject } from '@frameloom/schema'
import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { planOf } from '@/lib/plans'
import {
  isActive,
  MAX_ACTIVE_RENDERS,
  MAX_RENDER_MINUTES,
  RENDER_STALE_MS,
  RenderOptions,
  type RenderStatus,
  type RenderSummary,
} from '@/lib/render'
import { projectAccess } from './access.server'
import { createDb, schema } from './db'
import { HttpError, requireActor } from './guard'
import { rateLimit } from './limits.server'
import { docKey } from './projects.server'
import {
  dispatchRender,
  failRender,
  hashToken,
  newRenderToken,
  type RenderRow,
  renderDocKey,
  stopRunner,
} from './renders.server'
import { uid } from './util'

const safeFile = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'frameloom-export'

function summary(r: RenderRow, projectName: string): RenderSummary {
  return {
    id: r.id,
    projectId: r.projectId,
    projectName,
    status: r.status as RenderStatus,
    progress: r.progress / 1000,
    stage: r.stage,
    error: r.error,
    fileName: r.fileName,
    size: r.size,
    createdAt: r.createdAt.getTime(),
    finishedAt: r.finishedAt?.getTime() ?? null,
    options: JSON.parse(r.options) as RenderOptions,
  }
}

/** Snapshot the saved project and queue a server-side export of it. */
export const startCloudRender = createServerFn({ method: 'POST' })
  .validator(z.object({ projectId: z.string().min(1), name: z.string().max(120), options: RenderOptions }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    await rateLimit('upload', actor.userId)
    const { row: project } = await projectAccess(actor, data.projectId, 'edit')
    const db = createDb(env.DB)
    const ws = await db
      .select({ plan: schema.organization.plan })
      .from(schema.organization)
      .where(eq(schema.organization.id, project.workspaceId))
      .get()
    const plan = planOf(ws?.plan)
    if (!plan.cloudRender) throw new HttpError(402, 'Cloud render is part of the Pro and Team plans.')
    if (data.options.height > plan.maxExport)
      throw new HttpError(402, `Your ${plan.name} plan exports up to ${plan.maxExport}p.`)

    const obj = await env.MEDIA.get(docKey(data.projectId))
    if (!obj) throw new HttpError(404, 'Project file missing')
    const raw = await obj.text()
    const doc = parseProject(JSON.parse(raw))
    let end = 0
    const used = new Set<string>()
    for (const t of doc.tracks)
      for (const c of t.clips) {
        end = Math.max(end, c.start + c.duration)
        // Built-in sound effects are files of the app, not uploads.
        if (c.type === 'media' && !isSfxAsset(c.assetId)) used.add(c.assetId)
        // Uploaded logos inside motion graphics are drawn too.
        else if (c.type === 'motion') for (const id of motionAssetIds(c)) used.add(id)
      }
    if (end <= 0) throw new HttpError(400, 'Nothing to export: the timeline is empty.')
    if (end > MAX_RENDER_MINUTES * 60e6)
      throw new HttpError(400, `Cloud render takes videos up to ${MAX_RENDER_MINUTES} minutes long.`)

    // The machine can only use media that finished uploading.
    if (used.size) {
      const rows = await db
        .select({ id: schema.asset.id, status: schema.asset.status })
        .from(schema.asset)
        .where(inArray(schema.asset.id, [...used]))
      const ready = new Set(rows.filter((r) => r.status === 'ready').map((r) => r.id))
      const missing = [...used].filter((id) => !ready.has(id)).length
      if (missing)
        throw new HttpError(
          409,
          missing === 1
            ? 'One file is still uploading. Try again when it finishes.'
            : `${missing} files are still uploading. Try again when they finish.`,
        )
    }

    const active = await db
      .select({ id: schema.renderJob.id })
      .from(schema.renderJob)
      .where(
        and(
          eq(schema.renderJob.workspaceId, project.workspaceId),
          inArray(schema.renderJob.status, ['queued', 'running']),
        ),
      )
    if (active.length >= MAX_ACTIVE_RENDERS)
      throw new HttpError(429, `Up to ${MAX_ACTIVE_RENDERS} cloud renders run at once. Wait for one to finish.`)

    const id = uid()
    const token = newRenderToken()
    const fileName = `${safeFile(data.name || doc.name)}.${data.options.format}`
    // Render exactly what was saved now, even if the project keeps changing.
    await env.MEDIA.put(renderDocKey(id), raw, { httpMetadata: { contentType: 'application/json' } })
    const row = {
      id,
      workspaceId: project.workspaceId,
      projectId: project.id,
      userId: actor.userId,
      options: JSON.stringify(data.options),
      fileName,
      tokenHash: await hashToken(token),
      durationUs: end,
    }
    await db.insert(schema.renderJob).values(row)
    const p = dispatchRender(id, token)
    try {
      waitUntil(p)
    } catch {
      await p
    }
    const created = await db.select().from(schema.renderJob).where(eq(schema.renderJob.id, id)).get()
    return summary(created!, project.name)
  })

/** The signed-in user's recent cloud renders in this workspace (optionally for one project). */
export const listRenders = createServerFn({ method: 'GET' })
  .validator(z.object({ projectId: z.string().optional() }).optional())
  .handler(async ({ data }): Promise<RenderSummary[]> => {
    const actor = await requireActor()
    const db = createDb(env.DB)
    const where = [eq(schema.renderJob.userId, actor.userId)]
    if (data?.projectId) where.push(eq(schema.renderJob.projectId, data.projectId))
    const rows = await db
      .select({ r: schema.renderJob, name: schema.project.name })
      .from(schema.renderJob)
      .innerJoin(schema.project, eq(schema.project.id, schema.renderJob.projectId))
      .where(and(...where))
      .orderBy(desc(schema.renderJob.createdAt))
      .limit(20)
    // A runner that went quiet won't come back; say so now rather than at the nightly sweep.
    const now = Date.now()
    for (const { r } of rows) {
      const last = (r.heartbeatAt ?? r.startedAt ?? r.createdAt).getTime()
      if (isActive(r.status) && now - last > (r.status === 'queued' ? 3 : 1) * RENDER_STALE_MS) {
        await failRender(r.id, 'The render machine stopped responding.')
        await stopRunner(r.id)
        r.status = 'error'
        r.stage = 'Failed'
        r.error = 'The render machine stopped responding.'
      }
    }
    return rows.map(({ r, name }) => summary(r, name))
  })

export const cancelRender = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const db = createDb(env.DB)
    const r = await db
      .select()
      .from(schema.renderJob)
      .where(and(eq(schema.renderJob.id, data.id), eq(schema.renderJob.userId, actor.userId)))
      .get()
    if (!r) throw new HttpError(404, 'Render not found')
    if (!isActive(r.status)) return { ok: true }
    if (r.outputKey && r.uploadId)
      await env.MEDIA.resumeMultipartUpload(r.outputKey, r.uploadId)
        .abort()
        .catch(() => {})
    await db
      .update(schema.renderJob)
      .set({ status: 'cancelled', stage: 'Cancelled', finishedAt: new Date(), uploadId: null })
      .where(eq(schema.renderJob.id, r.id))
    await env.MEDIA.delete(renderDocKey(r.id)).catch(() => {})
    await stopRunner(r.id)
    return { ok: true }
  })
