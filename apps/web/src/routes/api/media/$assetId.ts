import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { assetForWorkspace } from '@/server/assets.server'
import { createDb, schema } from '@/server/db'
import { HttpError, requireActor } from '@/server/guard'
import { handle, parseRange } from '@/server/http'

const completeBody = z.object({
  uploadId: z.string(),
  parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string() })).min(1),
})

export const Route = createFileRoute('/api/media/$assetId')({
  server: {
    handlers: {
      /** Stream an asset, honouring Range requests (needed for seeking). */
      GET: ({ request, params }) =>
        handle(async () => {
          const { workspaceId } = await requireActor(request)
          const a = await assetForWorkspace(params.assetId, workspaceId)
          if (a.status !== 'ready') throw new HttpError(409, 'Upload not finished')
          const head = await env.MEDIA.head(a.r2Key)
          if (!head) throw new HttpError(404, 'File missing')
          const range = parseRange(request.headers.get('range'), head.size)
          const obj = await env.MEDIA.get(a.r2Key, range ? { range } : undefined)
          if (!obj) throw new HttpError(404, 'File missing')
          const headers = new Headers({
            'content-type': a.mime,
            'accept-ranges': 'bytes',
            'cache-control': 'private, max-age=31536000, immutable',
            etag: head.httpEtag,
          })
          if (range) {
            headers.set('content-range', `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`)
            headers.set('content-length', String(range.length))
            return new Response(obj.body, { status: 206, headers })
          }
          headers.set('content-length', String(head.size))
          return new Response(obj.body, { status: 200, headers })
        }),

      /** Upload one part: PUT /api/media/:id?uploadId=…&part=N */
      PUT: ({ request, params }) =>
        handle(async () => {
          const { workspaceId } = await requireActor(request)
          const a = await assetForWorkspace(params.assetId, workspaceId)
          const url = new URL(request.url)
          const uploadId = url.searchParams.get('uploadId')
          const part = Number(url.searchParams.get('part'))
          if (!uploadId || uploadId !== a.uploadId || !Number.isInteger(part) || part < 1) {
            throw new HttpError(400, 'Bad upload request')
          }
          if (!request.body) throw new HttpError(400, 'Empty body')
          const mpu = env.MEDIA.resumeMultipartUpload(a.r2Key, uploadId)
          const uploaded = await mpu.uploadPart(part, request.body)
          return Response.json({ partNumber: uploaded.partNumber, etag: uploaded.etag })
        }),

      /** Finish the upload: POST { uploadId, parts } */
      POST: ({ request, params }) =>
        handle(async () => {
          const { workspaceId } = await requireActor(request)
          const a = await assetForWorkspace(params.assetId, workspaceId)
          const body = completeBody.safeParse(await request.json())
          if (!body.success || body.data.uploadId !== a.uploadId) throw new HttpError(400, 'Bad completion request')
          const mpu = env.MEDIA.resumeMultipartUpload(a.r2Key, body.data.uploadId)
          await mpu.complete(body.data.parts.sort((x, y) => x.partNumber - y.partNumber))
          await createDb(env.DB)
            .update(schema.asset)
            .set({ status: 'ready', uploadId: null })
            .where(eq(schema.asset.id, a.id))
          return Response.json({ ok: true })
        }),
    },
  },
})
