import { env } from 'cloudflare:workers'
import { type Project, parseProject } from '@frameloom/schema'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { projectAccess } from './access.server'
import { createDb, schema } from './db'
import { HttpError, requireActor } from './guard'
import { rateLimit } from './limits.server'
import { deliverWebhooks, notify } from './notify.server'
import { docKey } from './projects.server'
import { reviewByToken } from './review.server'
import { uid } from './util'

/**
 * Review links (watch + comment without an account) and timestamped comments.
 * The link token is the only credential, so it's long, random and revocable.
 */

function token() {
  const b = new Uint8Array(24)
  crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export type CommentRow = {
  id: string
  author: string
  mine: boolean
  guest: boolean
  timeUs: number
  body: string
  resolved: boolean
  createdAt: number
}

async function commentsFor(projectId: string, viewerId?: string): Promise<CommentRow[]> {
  const rows = await createDb(env.DB)
    .select({ c: schema.comment, name: schema.user.name })
    .from(schema.comment)
    .leftJoin(schema.user, eq(schema.user.id, schema.comment.authorId))
    .where(eq(schema.comment.projectId, projectId))
    .orderBy(asc(schema.comment.timeUs), asc(schema.comment.createdAt))
  return rows.map(({ c, name }) => ({
    id: c.id,
    author: name ?? c.guestName ?? 'Guest',
    mine: !!viewerId && c.authorId === viewerId,
    guest: !c.authorId,
    timeUs: c.timeUs,
    body: c.body,
    resolved: c.resolved,
    createdAt: c.createdAt.getTime(),
  }))
}

/** Who should hear about a new comment: the project owner and earlier signed-in commenters. */
async function commentAudience(projectId: string, ownerId: string, except?: string) {
  const prior = await createDb(env.DB)
    .select({ id: schema.comment.authorId })
    .from(schema.comment)
    .where(eq(schema.comment.projectId, projectId))
  return [ownerId, ...prior.map((p) => p.id).filter((x): x is string => !!x)].filter((x) => x !== except)
}

// ── Review links (team side) ─────────────────────────────────────
export const createReviewLink = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      projectId: z.string(),
      allowComments: z.boolean().default(true),
      expiresInDays: z.number().int().min(1).max(365).nullable().default(30),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireActor()
    await projectAccess(actor, data.projectId, 'edit')
    const t = token()
    await createDb(env.DB)
      .insert(schema.reviewLink)
      .values({
        id: uid(),
        projectId: data.projectId,
        token: t,
        allowComments: data.allowComments,
        expiresAt: data.expiresInDays ? new Date(Date.now() + data.expiresInDays * 86_400_000) : null,
        createdBy: actor.userId,
      })
    void deliverWebhooks(actor.workspaceId, 'review_link.created', { projectId: data.projectId })
    return { url: `${env.APP_URL}/review/${t}`, token: t }
  })

export const listReviewLinks = createServerFn({ method: 'GET' })
  .validator(z.object({ projectId: z.string() }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    await projectAccess(actor, data.projectId, 'view')
    const rows = await createDb(env.DB)
      .select()
      .from(schema.reviewLink)
      .where(and(eq(schema.reviewLink.projectId, data.projectId), isNull(schema.reviewLink.revokedAt)))
      .orderBy(desc(schema.reviewLink.createdAt))
    return rows.map((r) => ({
      id: r.id,
      url: `${env.APP_URL}/review/${r.token}`,
      allowComments: r.allowComments,
      expiresAt: r.expiresAt?.getTime() ?? null,
      createdAt: r.createdAt.getTime(),
    }))
  })

export const revokeReviewLink = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const db = createDb(env.DB)
    const link = await db.select().from(schema.reviewLink).where(eq(schema.reviewLink.id, data.id)).get()
    if (!link) throw new HttpError(404, 'Link not found')
    await projectAccess(actor, link.projectId, 'edit')
    await db.update(schema.reviewLink).set({ revokedAt: new Date() }).where(eq(schema.reviewLink.id, data.id))
  })

// ── Review page (public, token only) ─────────────────────────────
export const getReview = createServerFn({ method: 'GET' })
  .validator(z.object({ token: z.string().min(16).max(64) }))
  .handler(
    async ({ data }): Promise<{ name: string; doc: Project; allowComments: boolean; comments: CommentRow[] }> => {
      const { link, project } = await reviewByToken(data.token)
      const obj = await env.MEDIA.get(docKey(project.id))
      if (!obj) throw new HttpError(404, 'Project file missing')
      return {
        name: project.name,
        doc: parseProject(await obj.json()),
        allowComments: link.allowComments,
        comments: await commentsFor(project.id),
      }
    },
  )

export const addReviewComment = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      token: z.string().min(16).max(64),
      name: z.string().trim().min(1).max(60),
      timeUs: z.number().int().nonnegative(),
      body: z.string().trim().min(1).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { link, project } = await reviewByToken(data.token)
    if (!link.allowComments) throw new HttpError(403, 'Comments are turned off for this link')
    await rateLimit('guest', `${getRequestHeader('cf-connecting-ip') ?? 'local'}:${link.id}`)
    const db = createDb(env.DB)
    const recent = await db
      .select({ createdAt: schema.comment.createdAt })
      .from(schema.comment)
      .where(and(eq(schema.comment.projectId, project.id), isNull(schema.comment.authorId)))
      .orderBy(desc(schema.comment.createdAt))
      .limit(30)
      .all()
    // Basic flood guard for anonymous comments.
    if (recent.length >= 30 && Date.now() - recent[29]!.createdAt.getTime() < 60_000)
      throw new HttpError(429, 'Too many comments right now. Try again in a minute.')
    const id = uid()
    await db.insert(schema.comment).values({
      id,
      projectId: project.id,
      guestName: data.name,
      timeUs: data.timeUs,
      body: data.body,
    })
    notify(await commentAudience(project.id, project.ownerId), {
      event: 'comment',
      title: `${data.name} commented on ${project.name}`,
      body: data.body.slice(0, 200),
      href: `/edit/${project.id}?comments=1`,
    })
    void deliverWebhooks(project.workspaceId, 'comment.created', {
      projectId: project.id,
      author: data.name,
      guest: true,
      timeUs: data.timeUs,
      body: data.body,
    })
    return { id }
  })

// ── Comments in the editor ───────────────────────────────────────
export const listComments = createServerFn({ method: 'GET' })
  .validator(z.object({ projectId: z.string() }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    await projectAccess(actor, data.projectId, 'view')
    return commentsFor(data.projectId, actor.userId)
  })

/** Anyone who can view can comment (viewers included). */
export const addComment = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      projectId: z.string(),
      timeUs: z.number().int().nonnegative(),
      body: z.string().trim().min(1).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const { row } = await projectAccess(actor, data.projectId, 'view')
    const id = uid()
    await createDb(env.DB)
      .insert(schema.comment)
      .values({ id, projectId: data.projectId, authorId: actor.userId, timeUs: data.timeUs, body: data.body })
    const me = await createDb(env.DB)
      .select({ name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, actor.userId))
      .get()
    notify(await commentAudience(data.projectId, row.ownerId, actor.userId), {
      event: 'comment',
      title: `${me?.name ?? 'Someone'} commented on ${row.name}`,
      body: data.body.slice(0, 200),
      href: `/edit/${data.projectId}?comments=1`,
    })
    void deliverWebhooks(row.workspaceId, 'comment.created', {
      projectId: data.projectId,
      author: me?.name,
      guest: false,
      timeUs: data.timeUs,
      body: data.body,
    })
    return { id }
  })

export const setCommentResolved = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string(), resolved: z.boolean() }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const db = createDb(env.DB)
    const c = await db.select().from(schema.comment).where(eq(schema.comment.id, data.id)).get()
    if (!c) throw new HttpError(404, 'Comment not found')
    await projectAccess(actor, c.projectId, c.authorId === actor.userId ? 'view' : 'edit')
    await db.update(schema.comment).set({ resolved: data.resolved }).where(eq(schema.comment.id, data.id))
  })

export const deleteComment = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const db = createDb(env.DB)
    const c = await db.select().from(schema.comment).where(eq(schema.comment.id, data.id)).get()
    if (!c) throw new HttpError(404, 'Comment not found')
    await projectAccess(actor, c.projectId, c.authorId === actor.userId ? 'view' : 'edit')
    await db.delete(schema.comment).where(eq(schema.comment.id, data.id))
  })
