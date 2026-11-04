import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { RENDER_PART_SIZE, type RenderOptions, toPermille } from '@/lib/render'
import { createDb, schema } from '@/server/db'
import { HttpError } from '@/server/guard'
import { handle } from '@/server/http'
import { notify } from '@/server/notify.server'
import { bearer, failRender, renderDocKey, renderOutputKey, runnerJob } from '@/server/renders.server'
import { matchesKind, SNIFF_BYTES } from '@/server/sniff'

/**
 * The runner's side of a cloud render. Every call carries the job's token as a Bearer header and
 * stops working once the job is finished, failed or cancelled.
 *
 *   GET  → the job: options and the project snapshot (marks it running)
 *   POST { action: 'progress' | 'fail' | 'begin' | 'complete', … }
 *   PUT  ?part=N  → one part of the output file
 */
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('progress'), progress: z.number().min(0).max(1), stage: z.string().max(80) }),
  z.object({ action: z.literal('fail'), error: z.string().max(500) }),
  z.object({ action: z.literal('begin'), mime: z.enum(['video/mp4', 'video/webm']) }),
  z.object({
    action: z.literal('complete'),
    size: z.number().int().positive(),
    parts: z
      .array(z.object({ partNumber: z.number().int().positive(), etag: z.string() }))
      .min(1)
      .max(10_000),
  }),
])

export const Route = createFileRoute('/api/renders/$id')({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        handle(async () => {
          const job = await runnerJob(params.id, bearer(request))
          const obj = await env.MEDIA.get(renderDocKey(job.id))
          if (!obj) throw new HttpError(404, 'Project snapshot missing')
          const now = new Date()
          await createDb(env.DB)
            .update(schema.renderJob)
            .set({ status: 'running', stage: 'Loading media', startedAt: job.startedAt ?? now, heartbeatAt: now })
            .where(eq(schema.renderJob.id, job.id))
          return Response.json({
            id: job.id,
            fileName: job.fileName,
            options: JSON.parse(job.options) as RenderOptions,
            partSize: RENDER_PART_SIZE,
            doc: await obj.json(),
          })
        }),

      PUT: ({ request, params }) =>
        handle(async () => {
          const job = await runnerJob(params.id, bearer(request))
          const part = Number(new URL(request.url).searchParams.get('part'))
          if (!job.outputKey || !job.uploadId || !Number.isInteger(part) || part < 1 || part > 10_000)
            throw new HttpError(400, 'Bad upload request')
          if (!request.body) throw new HttpError(400, 'Empty body')
          const uploaded = await env.MEDIA.resumeMultipartUpload(job.outputKey, job.uploadId).uploadPart(
            part,
            request.body,
          )
          await createDb(env.DB)
            .update(schema.renderJob)
            .set({ heartbeatAt: new Date() })
            .where(eq(schema.renderJob.id, job.id))
          return Response.json({ partNumber: uploaded.partNumber, etag: uploaded.etag })
        }),

      POST: ({ request, params }) =>
        handle(async () => {
          const job = await runnerJob(params.id, bearer(request))
          const body = action.safeParse(await request.json().catch(() => null))
          if (!body.success) throw new HttpError(400, 'Bad request')
          const a = body.data
          const db = createDb(env.DB)
          const set = (v: Partial<typeof schema.renderJob.$inferInsert>) =>
            db.update(schema.renderJob).set(v).where(eq(schema.renderJob.id, job.id))

          if (a.action === 'progress') {
            await set({ progress: toPermille(a.progress), stage: a.stage, heartbeatAt: new Date() })
            return Response.json({ ok: true })
          }
          if (a.action === 'fail') {
            await failRender(job.id, a.error || 'The render failed.')
            return Response.json({ ok: true })
          }
          if (a.action === 'begin') {
            const key = renderOutputKey(job)
            if (job.uploadId)
              await env.MEDIA.resumeMultipartUpload(key, job.uploadId)
                .abort()
                .catch(() => {})
            const mpu = await env.MEDIA.createMultipartUpload(key, {
              httpMetadata: { contentType: a.mime, contentDisposition: `attachment; filename="${job.fileName}"` },
            })
            await set({
              outputKey: key,
              uploadId: mpu.uploadId,
              mime: a.mime,
              stage: 'Uploading',
              heartbeatAt: new Date(),
            })
            return Response.json({ ok: true })
          }

          // complete
          if (!job.outputKey || !job.uploadId) throw new HttpError(400, 'No upload in progress')
          await env.MEDIA.resumeMultipartUpload(job.outputKey, job.uploadId).complete(
            a.parts.sort((x, y) => x.partNumber - y.partNumber),
          )
          // Check what was written, not what the runner said it was.
          const head = await env.MEDIA.get(job.outputKey, { range: { offset: 0, length: SNIFF_BYTES } })
          const bytes = head ? new Uint8Array(await head.arrayBuffer()) : new Uint8Array()
          const stat = await env.MEDIA.head(job.outputKey)
          if (!matchesKind(bytes, 'video') || !stat) {
            await env.MEDIA.delete(job.outputKey)
            await set({ uploadId: null, outputKey: null })
            await failRender(job.id, 'The render produced an unreadable file.')
            return Response.json({ error: 'Unreadable output' }, { status: 422 })
          }
          await set({
            status: 'done',
            progress: 1000,
            stage: 'Done',
            size: stat.size,
            uploadId: null,
            finishedAt: new Date(),
            heartbeatAt: new Date(),
          })
          await env.MEDIA.delete(renderDocKey(job.id)).catch(() => {})
          const project = await db
            .select({ name: schema.project.name })
            .from(schema.project)
            .where(eq(schema.project.id, job.projectId))
            .get()
          notify([job.userId], {
            event: 'render',
            title: `Your cloud render of “${project?.name ?? 'your project'}” is ready`,
            body: `${job.fileName} · ${(stat.size / 1024 / 1024).toFixed(1)} MB. Download it from Activity.`,
            href: `/edit/${job.projectId}`,
          })
          // The runner exits on its own once the page reports done; that stops the container.
          return Response.json({ ok: true })
        }),
    },
  },
})
