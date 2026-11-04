import { env } from 'cloudflare:workers'
import { getContainer } from '@cloudflare/containers'
import { and, eq, inArray } from 'drizzle-orm'
import { isActive, RENDER_KEEP_DAYS, RENDER_STALE_MS } from '@/lib/render'
import { createDb, schema } from './db'
import { reportError } from './errors.server'
import { HttpError } from './guard'
import { hashToken, sameHex } from './render-token'

export { hashToken, newRenderToken } from './render-token'

export type RenderRow = typeof schema.renderJob.$inferSelect

export const renderDocKey = (id: string) => `renders/${id}/doc.json`
export const renderOutputKey = (row: { workspaceId: string; id: string; fileName: string }) =>
  `renders/${row.workspaceId}/${row.id}/${row.fileName}`

export function bearer(request: Request) {
  const h = request.headers.get('authorization') ?? ''
  return h.startsWith('Bearer ') ? h.slice(7).trim() : ''
}

/**
 * The job a runner token belongs to, if the job can still be worked on. Every runner request
 * goes through here, so a token stops working the moment its job finishes, fails or is cancelled.
 */
export async function runnerJob(id: string, token: string, opts: { allowFinished?: boolean } = {}) {
  if (!token) throw new HttpError(401, 'Missing render token')
  const row = await createDb(env.DB).select().from(schema.renderJob).where(eq(schema.renderJob.id, id)).get()
  if (!row || !sameHex(row.tokenHash, await hashToken(token))) throw new HttpError(404, 'Render not found')
  if (!opts.allowFinished && !isActive(row.status)) throw new HttpError(409, `This render is ${row.status}`)
  return row
}

/** URL the runner opens. The token rides in the fragment, so it never reaches server logs. */
export const runnerUrl = (id: string, token: string) =>
  `${env.APP_URL.replace(/\/$/, '')}/render/${id}#token=${encodeURIComponent(token)}`

/**
 * Hand a job to a render machine. In production that's a container (one per job). Dev and test
 * servers run with RENDER_RUNNER=manual: the job waits until something opens the runner URL
 * (tests do, via /api/dev/render-url).
 */
/** Dev and test servers: no containers; something else opens the runner page. */
const manualRunner = () => (env.RENDER_RUNNER as string) === 'manual'

export async function dispatchRender(id: string, token: string) {
  if (manualRunner()) return
  try {
    const res = await getContainer(env.RENDER, id).fetch(
      new Request('http://render/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: runnerUrl(id, token), jobId: id }),
      }),
    )
    if (!res.ok) throw new Error(`Render machine answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  } catch (e) {
    reportError(e, { source: 'server', tags: { job: 'render-dispatch' } })
    await failRender(id, 'Could not start a render machine. Try again in a minute.')
  }
}

export async function failRender(id: string, message: string) {
  const db = createDb(env.DB)
  const row = await db.select().from(schema.renderJob).where(eq(schema.renderJob.id, id)).get()
  if (!row || !isActive(row.status)) return
  if (row.outputKey && row.uploadId)
    await env.MEDIA.resumeMultipartUpload(row.outputKey, row.uploadId)
      .abort()
      .catch(() => {})
  await db
    .update(schema.renderJob)
    .set({ status: 'error', error: message.slice(0, 500), stage: 'Failed', finishedAt: new Date(), uploadId: null })
    .where(eq(schema.renderJob.id, id))
  await env.MEDIA.delete(renderDocKey(id)).catch(() => {})
}

/** Stop the container for a job (best effort; it also stops itself when the page reports back). */
export async function stopRunner(id: string) {
  if (manualRunner()) return
  try {
    await getContainer(env.RENDER, id).destroy()
  } catch {}
}

/** Daily: fail jobs whose runner went quiet, delete files past their keep date. */
export async function sweepRenders(now = Date.now()) {
  const db = createDb(env.DB)
  const active = await db
    .select()
    .from(schema.renderJob)
    .where(inArray(schema.renderJob.status, ['queued', 'running']))
  let stale = 0
  for (const r of active) {
    const last = (r.heartbeatAt ?? r.startedAt ?? r.createdAt).getTime()
    // Queued jobs get longer: a cold container can take a while to pull.
    if (now - last > (r.status === 'queued' ? 3 * RENDER_STALE_MS : RENDER_STALE_MS)) {
      await failRender(r.id, 'The render machine stopped responding.')
      await stopRunner(r.id)
      stale++
    }
  }
  const cutoff = new Date(now - RENDER_KEEP_DAYS * 86_400_000)
  const old = await db
    .select({ id: schema.renderJob.id, outputKey: schema.renderJob.outputKey, finishedAt: schema.renderJob.finishedAt })
    .from(schema.renderJob)
    .where(and(inArray(schema.renderJob.status, ['done', 'error', 'cancelled'])))
  const expired = old.filter((r) => r.finishedAt && r.finishedAt < cutoff)
  for (const r of expired) {
    if (r.outputKey) await env.MEDIA.delete(r.outputKey).catch(() => {})
    await env.MEDIA.delete(renderDocKey(r.id)).catch(() => {})
  }
  if (expired.length)
    await db.delete(schema.renderJob).where(
      inArray(
        schema.renderJob.id,
        expired.map((r) => r.id),
      ),
    )
  return { staleRenders: stale, expiredRenders: expired.length }
}
