import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { and, count, desc, eq, gte, inArray, isNull, notInArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { GB, planOf } from '@/lib/plans'
import { normalizeRole } from '@/lib/roles'
import { storageUsed } from './account.server'
import { monthStart } from './ai.server'
import { createDb, schema } from './db'
import { HttpError, requireActor, requireRole } from './guard'
import { emailConfigured, NOTIFICATION_EVENTS, type NotificationEvent } from './notify.server'
import { purgeWorkspaceFiles, workspaceRow } from './team.server'

// ── Notifications ────────────────────────────────────────────────
export const listNotifications = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = await requireActor()
  const db = createDb(env.DB)
  const items = await db
    .select()
    .from(schema.notification)
    .where(eq(schema.notification.userId, actor.userId))
    .orderBy(desc(schema.notification.createdAt))
    .limit(30)
  const unread = await db
    .select({ n: count() })
    .from(schema.notification)
    .where(and(eq(schema.notification.userId, actor.userId), isNull(schema.notification.readAt)))
    .get()
  return {
    unread: unread?.n ?? 0,
    items: items.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      href: n.href,
      read: !!n.readAt,
      createdAt: n.createdAt.getTime(),
    })),
  }
})

export const markNotificationsRead = createServerFn({ method: 'POST' })
  .validator(z.object({ ids: z.array(z.string()).max(100).optional() }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const where = [eq(schema.notification.userId, actor.userId), isNull(schema.notification.readAt)]
    if (data.ids?.length) where.push(inArray(schema.notification.id, data.ids))
    await createDb(env.DB)
      .update(schema.notification)
      .set({ readAt: new Date() })
      .where(and(...where))
  })

export const getNotificationPrefs = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = await requireActor()
  const rows = await createDb(env.DB)
    .select()
    .from(schema.notificationPref)
    .where(eq(schema.notificationPref.userId, actor.userId))
  const by = new Map(rows.map((r) => [r.event, r]))
  return {
    emailAvailable: emailConfigured(),
    prefs: (Object.keys(NOTIFICATION_EVENTS) as NotificationEvent[]).map((event) => ({
      event,
      label: NOTIFICATION_EVENTS[event],
      inApp: by.get(event)?.inApp ?? true,
      email: by.get(event)?.email ?? true,
    })),
  }
})

export const setNotificationPref = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      event: z.enum(Object.keys(NOTIFICATION_EVENTS) as [NotificationEvent, ...NotificationEvent[]]),
      inApp: z.boolean(),
      email: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireActor()
    await createDb(env.DB)
      .insert(schema.notificationPref)
      .values({ userId: actor.userId, ...data })
      .onConflictDoUpdate({
        target: [schema.notificationPref.userId, schema.notificationPref.event],
        set: { inApp: data.inApp, email: data.email },
      })
  })

// ── Usage & storage ──────────────────────────────────────────────
export const getUsage = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = await requireActor()
  const db = createDb(env.DB)
  const w = await workspaceRow(actor.workspaceId)
  const plan = planOf(w.plan)
  const byFeature = await db
    .select({
      feature: schema.usageEvent.feature,
      requests: count(),
      inputTokens: sql<number>`coalesce(sum(${schema.usageEvent.inputTokens}), 0)`,
      outputTokens: sql<number>`coalesce(sum(${schema.usageEvent.outputTokens}), 0)`,
      costMicros: sql<number>`coalesce(sum(${schema.usageEvent.costMicros}), 0)`,
    })
    .from(schema.usageEvent)
    .where(and(eq(schema.usageEvent.workspaceId, actor.workspaceId), gte(schema.usageEvent.createdAt, monthStart())))
    .groupBy(schema.usageEvent.feature)
  const members = await db
    .select({ n: count() })
    .from(schema.member)
    .where(eq(schema.member.organizationId, actor.workspaceId))
    .get()
  const projects = await db
    .select({ n: count() })
    .from(schema.project)
    .where(and(eq(schema.project.workspaceId, actor.workspaceId), isNull(schema.project.deletedAt)))
    .get()
  const settings = await db
    .select()
    .from(schema.aiSetting)
    .where(eq(schema.aiSetting.workspaceId, actor.workspaceId))
    .get()
  return {
    plan: plan.id,
    since: monthStart().getTime(),
    ai: {
      limitCents: settings?.monthlyLimitCents ?? plan.aiCents,
      features: byFeature.map((f) => ({
        ...f,
        inputTokens: Number(f.inputTokens),
        outputTokens: Number(f.outputTokens),
        costMicros: Number(f.costMicros),
      })),
    },
    seats: { used: members?.n ?? 0, limit: plan.seats },
    storage: { bytes: await storageUsed(actor.workspaceId), limitBytes: plan.storageGb * GB },
    projects: projects?.n ?? 0,
  }
})

export const getStorage = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = await requireActor()
  const db = createDb(env.DB)
  const w = await workspaceRow(actor.workspaceId)
  const byKind = await db
    .select({ kind: schema.asset.kind, files: count(), bytes: sql<number>`coalesce(sum(${schema.asset.size}), 0)` })
    .from(schema.asset)
    .where(eq(schema.asset.workspaceId, actor.workspaceId))
    .groupBy(schema.asset.kind)
  const largest = await db
    .select({ id: schema.asset.id, name: schema.asset.name, kind: schema.asset.kind, size: schema.asset.size })
    .from(schema.asset)
    .where(eq(schema.asset.workspaceId, actor.workspaceId))
    .orderBy(desc(schema.asset.size))
    .limit(8)
  const used = db.select({ id: schema.assetUsage.assetId }).from(schema.assetUsage)
  const unused = await db
    .select({ id: schema.asset.id, name: schema.asset.name, kind: schema.asset.kind, size: schema.asset.size })
    .from(schema.asset)
    .where(
      and(
        eq(schema.asset.workspaceId, actor.workspaceId),
        isNull(schema.asset.projectId),
        notInArray(schema.asset.id, used),
      ),
    )
    .orderBy(desc(schema.asset.size))
    .limit(200)
  return {
    bytes: byKind.reduce((n, k) => n + Number(k.bytes), 0),
    limitBytes: planOf(w.plan).storageGb * GB,
    byKind: byKind.map((k) => ({ ...k, bytes: Number(k.bytes) })),
    largest,
    unused,
  }
})

/** Delete media no project uses (editors and up). */
export const deleteUnusedMedia = createServerFn({ method: 'POST' })
  .validator(z.object({ ids: z.array(z.string()).min(1).max(200) }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'editor')
    const db = createDb(env.DB)
    const used = new Set(
      (
        await db
          .select({ id: schema.assetUsage.assetId })
          .from(schema.assetUsage)
          .where(inArray(schema.assetUsage.assetId, data.ids))
      ).map((u) => u.id),
    )
    const rows = (
      await db
        .select()
        .from(schema.asset)
        .where(and(inArray(schema.asset.id, data.ids), eq(schema.asset.workspaceId, actor.workspaceId)))
    ).filter((a) => !a.projectId && !used.has(a.id))
    if (rows.length) {
      await env.MEDIA.delete(rows.map((r) => r.r2Key))
      await db.delete(schema.asset).where(
        inArray(
          schema.asset.id,
          rows.map((r) => r.id),
        ),
      )
    }
    return { deleted: rows.length, freed: rows.reduce((n, r) => n + r.size, 0) }
  })

// ── Privacy ──────────────────────────────────────────────────────
/** Everything we store about you, as JSON (project documents of workspaces you own included). */
export const exportMyData = createServerFn({ method: 'POST' }).handler(async () => {
  const actor = await requireActor()
  const db = createDb(env.DB)
  const user = await db.select().from(schema.user).where(eq(schema.user.id, actor.userId)).get()
  const memberships = await db
    .select({ workspaceId: schema.member.organizationId, role: schema.member.role, name: schema.organization.name })
    .from(schema.member)
    .innerJoin(schema.organization, eq(schema.organization.id, schema.member.organizationId))
    .where(eq(schema.member.userId, actor.userId))
  const owned = memberships.filter((m) => normalizeRole(m.role) === 'owner').map((m) => m.workspaceId)
  const projects = owned.length
    ? await db.select().from(schema.project).where(inArray(schema.project.workspaceId, owned))
    : []
  const docs: Record<string, unknown> = {}
  for (const p of projects.slice(0, 200)) {
    const obj = await env.MEDIA.get(`projects/${p.id}/doc.json`)
    if (obj) docs[p.id] = await obj.json()
  }
  const comments = await db.select().from(schema.comment).where(eq(schema.comment.authorId, actor.userId))
  return {
    exportedAt: new Date().toISOString(),
    user: user && { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt },
    workspaces: memberships,
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      workspaceId: p.workspaceId,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      document: docs[p.id] ?? null,
    })),
    comments,
    note: 'Media files are not included; download them from the Library.',
  }
})

/**
 * Delete your account. Workspaces where you're the only member are deleted with all their files;
 * you can't delete while you're the sole owner of a workspace that has other members.
 */
export const deleteMyAccount = createServerFn({ method: 'POST' })
  .validator(z.object({ confirm: z.string() }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    if (data.confirm.trim().toLowerCase() !== actor.email)
      throw new HttpError(400, 'Type your email exactly to confirm')
    const db = createDb(env.DB)
    const mine = await db.select().from(schema.member).where(eq(schema.member.userId, actor.userId))
    for (const m of mine) {
      if (normalizeRole(m.role) !== 'owner') continue
      const members = await db.select().from(schema.member).where(eq(schema.member.organizationId, m.organizationId))
      const otherOwners = members.filter((x) => x.userId !== actor.userId && normalizeRole(x.role) === 'owner')
      if (members.length > 1 && !otherOwners.length) {
        const w = await workspaceRow(m.organizationId)
        throw new HttpError(
          400,
          `You're the only owner of “${w.name}”, which has other members. Make someone else an owner first.`,
        )
      }
    }
    for (const m of mine) {
      const members = await db.select().from(schema.member).where(eq(schema.member.organizationId, m.organizationId))
      const others = members.filter((x) => x.userId !== actor.userId)
      if (!others.length) {
        await purgeWorkspaceFiles(m.organizationId)
        await db.delete(schema.organization).where(eq(schema.organization.id, m.organizationId))
        continue
      }
      // Team workspaces keep your work: hand it to an owner (or admin, or anyone) before the account goes.
      const rank = (r: string) => ({ owner: 0, admin: 1, editor: 2, viewer: 3 })[normalizeRole(r)]
      const heir = [...others].sort((x, y) => rank(x.role) - rank(y.role))[0]!.userId
      const ws = m.organizationId
      const projectIds = (
        await db.select({ id: schema.project.id }).from(schema.project).where(eq(schema.project.workspaceId, ws))
      ).map((p) => p.id)
      await db
        .update(schema.project)
        .set({ ownerId: heir })
        .where(and(eq(schema.project.workspaceId, ws), eq(schema.project.ownerId, actor.userId)))
      await db
        .update(schema.asset)
        .set({ uploaderId: heir })
        .where(and(eq(schema.asset.workspaceId, ws), eq(schema.asset.uploaderId, actor.userId)))
      await db
        .update(schema.template)
        .set({ createdBy: heir })
        .where(and(eq(schema.template.workspaceId, ws), eq(schema.template.createdBy, actor.userId)))
      for (let i = 0; i < projectIds.length; i += 90) {
        const chunk = projectIds.slice(i, i + 90)
        await db
          .update(schema.reviewLink)
          .set({ createdBy: heir })
          .where(and(inArray(schema.reviewLink.projectId, chunk), eq(schema.reviewLink.createdBy, actor.userId)))
        await db
          .update(schema.projectShare)
          .set({ invitedBy: heir })
          .where(and(inArray(schema.projectShare.projectId, chunk), eq(schema.projectShare.invitedBy, actor.userId)))
      }
    }
    await db.delete(schema.user).where(eq(schema.user.id, actor.userId))
    return { ok: true }
  })
