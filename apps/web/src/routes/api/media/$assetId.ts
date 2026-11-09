import { env } from 'cloudflare:workers'
import { sfxOfAsset, sfxUrl } from '@frameloom/engine'
import { createFileRoute } from '@tanstack/react-router'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { assetAccess } from '@/server/access.server'
import { createDb, schema } from '@/server/db'
import { HttpError, requireActor } from '@/server/guard'
import { handle, parseRange } from '@/server/http'
import { bearer, renderDocKey, runnerJob } from '@/server/renders.server'
import { reviewByToken } from '@/server/review.server'
import { matchesKind, SNIFF_BYTES, safeMediaType } from '@/server/sniff'

const completeBody = z.object({
  uploadId: z.string(),
  parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string() })).min(1),
})

async function reviewAsset(token: string, assetId: string) {
  const { project } = await reviewByToken(token)
  const db = createDb(env.DB)
  const used = await db
    .select()
    .from(schema.assetUsage)
    .where(and(eq(schema.assetUsage.assetId, assetId), eq(schema.assetUsage.projectId, project.id)))
    .get()
  if (!used) throw new HttpError(404, 'Asset not found')
  const a = await db.select().from(schema.asset).where(eq(schema.asset.id, assetId)).get()
  if (!a) throw new HttpError(404, 'Asset not found')
  return a
}

async function renderAsset(renderId: string, token: string, assetId: string) {
  const job = await runnerJob(renderId, token)
  const snap = await env.MEDIA.get(renderDocKey(job.id))
  const doc = snap ? ((await snap.json()) as { assets?: Record<string, unknown> }) : null
  if (!doc?.assets || !Object.hasOwn(doc.assets, assetId)) throw new HttpError(404, 'Asset not found')
  const a = await createDb(env.DB).select().from(schema.asset).where(eq(schema.asset.id, assetId)).get()
  if (!a) throw new HttpError(404, 'Asset not found')
  return a
}

export const Route = createFileRoute('/api/media/$assetId')({
  server: {
    handlers: {
      /** Stream an asset, honouring Range requests (needed for seeking). */
      GET: ({ request, params }) =>
        handle(async () => {
          // Built-in sound effects are static files of the app (same for everyone, nothing uploaded).
          const sfx = sfxOfAsset(params.assetId)
          if (sfx) return Response.redirect(new URL(sfxUrl(sfx), request.url).toString(), 302)
          // Review links stream the media their project uses, without an account. So do cloud render
          // machines, for the media in the snapshot they were given.
          const search = new URL(request.url).searchParams
          const reviewToken = search.get('review')
          const render = search.get('render')
          const a = render
            ? await renderAsset(render, bearer(request), params.assetId)
            : reviewToken
              ? await reviewAsset(reviewToken, params.assetId)
              : await assetAccess(await requireActor(request), params.assetId, 'read')
          if (a.status !== 'ready') throw new HttpError(409, 'Upload not finished')
          const head = await env.MEDIA.head(a.r2Key)
          if (!head) throw new HttpError(404, 'File missing')
          const range = parseRange(request.headers.get('range'), head.size)
          const obj = await env.MEDIA.get(a.r2Key, range ? { range } : undefined)
          if (!obj) throw new HttpError(404, 'File missing')
          const headers = new Headers({
            // Never trust the stored type for anything executable; sandbox the response either way.
            'content-type': safeMediaType(a.mime),
            'content-security-policy': "default-src 'none'; sandbox",
            'content-disposition': 'inline',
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
          const a = await assetAccess(await requireActor(request), params.assetId, 'write')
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
          const a = await assetAccess(await requireActor(request), params.assetId, 'write')
          const body = completeBody.safeParse(await request.json())
          if (!body.success || body.data.uploadId !== a.uploadId) throw new HttpError(400, 'Bad completion request')
          const mpu = env.MEDIA.resumeMultipartUpload(a.r2Key, body.data.uploadId)
          await mpu.complete(body.data.parts.sort((x, y) => x.partNumber - y.partNumber))
          const db = createDb(env.DB)
          // Check what was actually uploaded, not what the browser said it was.
          const headObj = await env.MEDIA.get(a.r2Key, { range: { offset: 0, length: SNIFF_BYTES } })
          const bytes = headObj ? new Uint8Array(await headObj.arrayBuffer()) : new Uint8Array()
          const sniffed = matchesKind(bytes, a.kind as 'video' | 'audio' | 'image')
          if (!sniffed) {
            await env.MEDIA.delete(a.r2Key)
            await db.delete(schema.asset).where(eq(schema.asset.id, a.id))
            throw new HttpError(415, `${a.name} isn’t a video, audio or image file we can use.`)
          }
          await db
            .update(schema.asset)
            .set({ status: 'ready', uploadId: null, mime: safeMediaType(a.mime) === a.mime ? a.mime : sniffed.mime })
            .where(eq(schema.asset.id, a.id))
          return Response.json({ ok: true })
        }),
    },
  },
})
