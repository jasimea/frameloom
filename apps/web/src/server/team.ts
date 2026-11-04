import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { and, asc, count, eq, gt } from 'drizzle-orm'
import { z } from 'zod'
import { planOf } from '@/lib/plans'
import { atLeast, normalizeRole, ROLE_LABEL, type Role } from '@/lib/roles'
import { emailVerified } from './access.server'
import { createDb, schema } from './db'
import { type Actor, HttpError, requireActor, requireRole } from './guard'
import { deliverWebhooks, emailAddress, notify } from './notify.server'
import { purgeWorkspaceFiles, workspaceRow } from './team.server'
import { slugify, uid } from './util'

const INVITE_DAYS = 7
const roleInput = z.enum(['owner', 'admin', 'editor', 'viewer'])

async function seatsUsed(workspaceId: string) {
  const db = createDb(env.DB)
  const m = await db
    .select({ n: count() })
    .from(schema.member)
    .where(eq(schema.member.organizationId, workspaceId))
    .get()
  const i = await db
    .select({ n: count() })
    .from(schema.invitation)
    .where(
      and(
        eq(schema.invitation.organizationId, workspaceId),
        eq(schema.invitation.status, 'pending'),
        gt(schema.invitation.expiresAt, new Date()),
      ),
    )
    .get()
  return { members: m?.n ?? 0, pending: i?.n ?? 0 }
}

export type TeamMember = {
  id: string
  userId: string
  name: string
  email: string
  role: Role
  joinedAt: number
  you: boolean
}
export type TeamInvite = { id: string; email: string; role: Role; expiresAt: number; link: string }

export const listTeam = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = await requireActor()
  const db = createDb(env.DB)
  const w = await workspaceRow(actor.workspaceId)
  const members = await db
    .select({
      id: schema.member.id,
      userId: schema.user.id,
      name: schema.user.name,
      email: schema.user.email,
      role: schema.member.role,
      joinedAt: schema.member.createdAt,
    })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.user.id, schema.member.userId))
    .where(eq(schema.member.organizationId, actor.workspaceId))
    .orderBy(asc(schema.member.createdAt))
  const invites = atLeast(actor.role, 'admin')
    ? await db
        .select()
        .from(schema.invitation)
        .where(
          and(
            eq(schema.invitation.organizationId, actor.workspaceId),
            eq(schema.invitation.status, 'pending'),
            gt(schema.invitation.expiresAt, new Date()),
          ),
        )
        .orderBy(asc(schema.invitation.createdAt))
    : []
  const plan = planOf(w.plan)
  return {
    workspace: { id: w.id, name: w.name, slug: w.slug, plan: plan.id },
    you: actor.role,
    seats: { used: members.length + invites.length, limit: plan.seats },
    members: members.map(
      (m): TeamMember => ({
        ...m,
        role: normalizeRole(m.role),
        joinedAt: m.joinedAt.getTime(),
        you: m.userId === actor.userId,
      }),
    ),
    invites: invites.map(
      (i): TeamInvite => ({
        id: i.id,
        email: i.email,
        role: normalizeRole(i.role),
        expiresAt: i.expiresAt.getTime(),
        link: `${env.APP_URL}/invite/${i.id}`,
      }),
    ),
  }
})

/** Admins invite; only owners can invite another owner. Seats are limited by the plan. */
export const inviteMember = createServerFn({ method: 'POST' })
  .validator(z.object({ email: z.string().trim().toLowerCase().email().max(200), role: roleInput }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'admin')
    if (data.role === 'owner') requireRole(actor, 'owner')
    const db = createDb(env.DB)
    const w = await workspaceRow(actor.workspaceId)
    const existingUser = await db.select().from(schema.user).where(eq(schema.user.email, data.email)).get()
    if (existingUser) {
      const already = await db
        .select()
        .from(schema.member)
        .where(and(eq(schema.member.organizationId, actor.workspaceId), eq(schema.member.userId, existingUser.id)))
        .get()
      if (already) throw new HttpError(409, `${data.email} is already in this workspace`)
    }
    const used = await seatsUsed(actor.workspaceId)
    const plan = planOf(w.plan)
    const pendingSame = await db
      .select()
      .from(schema.invitation)
      .where(
        and(
          eq(schema.invitation.organizationId, actor.workspaceId),
          eq(schema.invitation.email, data.email),
          eq(schema.invitation.status, 'pending'),
        ),
      )
      .get()
    if (!pendingSame && used.members + used.pending >= plan.seats)
      throw new HttpError(
        402,
        `Your ${plan.name} plan has ${plan.seats} seats and they are all taken. Upgrade to add more people.`,
      )
    const id = pendingSame?.id ?? uid()
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000)
    if (pendingSame)
      await db
        .update(schema.invitation)
        .set({ role: data.role, expiresAt, inviterId: actor.userId })
        .where(eq(schema.invitation.id, id))
    else
      await db.insert(schema.invitation).values({
        id,
        organizationId: actor.workspaceId,
        email: data.email,
        role: data.role,
        status: 'pending',
        expiresAt,
        inviterId: actor.userId,
      })
    const link = `${env.APP_URL}/invite/${id}`
    const inviter = await db
      .select({ name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, actor.userId))
      .get()
    const title = `${inviter?.name ?? 'Someone'} invited you to ${w.name} on Frameloom`
    if (existingUser)
      notify([existingUser.id], {
        event: 'invite',
        title,
        body: `Join as ${ROLE_LABEL[data.role]}.`,
        href: `/invite/${id}`,
      })
    const emailed = emailAddress(
      data.email,
      title,
      `Join ${w.name} as ${ROLE_LABEL[data.role]}:\n${link}\n\nThis link expires in ${INVITE_DAYS} days.`,
    )
    return { id, link, emailed }
  })

export const revokeInvite = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'admin')
    await createDb(env.DB)
      .update(schema.invitation)
      .set({ status: 'canceled' })
      .where(and(eq(schema.invitation.id, data.id), eq(schema.invitation.organizationId, actor.workspaceId)))
  })

async function memberIn(workspaceId: string, memberId: string) {
  const m = await createDb(env.DB)
    .select()
    .from(schema.member)
    .where(and(eq(schema.member.id, memberId), eq(schema.member.organizationId, workspaceId)))
    .get()
  if (!m) throw new HttpError(404, 'Member not found')
  return m
}

async function ownerCount(workspaceId: string) {
  const r = await createDb(env.DB)
    .select({ n: count() })
    .from(schema.member)
    .where(and(eq(schema.member.organizationId, workspaceId), eq(schema.member.role, 'owner')))
    .get()
  return r?.n ?? 0
}

/** Change someone's role. Owners are managed only by owners, and a workspace always keeps one. */
export const updateMemberRole = createServerFn({ method: 'POST' })
  .validator(z.object({ memberId: z.string(), role: roleInput }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'admin')
    const m = await memberIn(actor.workspaceId, data.memberId)
    if (normalizeRole(m.role) === 'owner' || data.role === 'owner') requireRole(actor, 'owner')
    if (normalizeRole(m.role) === 'owner' && data.role !== 'owner' && (await ownerCount(actor.workspaceId)) <= 1)
      throw new HttpError(400, 'A workspace needs at least one owner. Make someone else an owner first.')
    await createDb(env.DB).update(schema.member).set({ role: data.role }).where(eq(schema.member.id, m.id))
  })

async function removeMembership(actor: Actor, m: typeof schema.member.$inferSelect) {
  if (normalizeRole(m.role) === 'owner' && (await ownerCount(actor.workspaceId)) <= 1)
    throw new HttpError(400, 'The last owner can’t leave. Make someone else an owner first, or delete the workspace.')
  const db = createDb(env.DB)
  await db.delete(schema.member).where(eq(schema.member.id, m.id))
  // Sessions pointing at this workspace move to another one on next sign-in.
  await db
    .update(schema.session)
    .set({ activeOrganizationId: null })
    .where(and(eq(schema.session.userId, m.userId), eq(schema.session.activeOrganizationId, actor.workspaceId)))
}

export const removeMember = createServerFn({ method: 'POST' })
  .validator(z.object({ memberId: z.string() }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const m = await memberIn(actor.workspaceId, data.memberId)
    if (m.userId !== actor.userId) {
      requireRole(actor, 'admin')
      if (normalizeRole(m.role) === 'owner') requireRole(actor, 'owner')
    }
    await removeMembership(actor, m)
    return { left: m.userId === actor.userId }
  })

// ── Accepting invites ────────────────────────────────────────────
/** Public: enough to show "X invited you to Y" before signing in. The id is the secret. */
export const getInvite = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string().min(8).max(64) }))
  .handler(async ({ data }) => {
    const db = createDb(env.DB)
    const i = await db
      .select({
        email: schema.invitation.email,
        role: schema.invitation.role,
        status: schema.invitation.status,
        expiresAt: schema.invitation.expiresAt,
        workspace: schema.organization.name,
        inviter: schema.user.name,
      })
      .from(schema.invitation)
      .innerJoin(schema.organization, eq(schema.organization.id, schema.invitation.organizationId))
      .innerJoin(schema.user, eq(schema.user.id, schema.invitation.inviterId))
      .where(eq(schema.invitation.id, data.id))
      .get()
    if (!i) throw new HttpError(404, 'This invite link is not valid')
    const expired = i.expiresAt.getTime() < Date.now()
    return {
      email: i.email,
      role: normalizeRole(i.role),
      workspace: i.workspace,
      inviter: i.inviter,
      state: i.status !== 'pending' ? ('used' as const) : expired ? ('expired' as const) : ('open' as const),
    }
  })

export const acceptInvite = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(8).max(64) }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const db = createDb(env.DB)
    const i = await db.select().from(schema.invitation).where(eq(schema.invitation.id, data.id)).get()
    if (i?.status !== 'pending') throw new HttpError(404, 'This invite was already used or canceled')
    if (i.expiresAt.getTime() < Date.now()) throw new HttpError(410, 'This invite has expired. Ask for a new one.')
    if (i.email.toLowerCase() !== actor.email)
      throw new HttpError(403, `This invite is for ${i.email}. Sign in with that email to accept it.`)
    if (!(await emailVerified(actor.userId)))
      throw new HttpError(403, `Verify ${actor.email} first: open the link we emailed you, then accept the invite.`)
    const exists = await db
      .select()
      .from(schema.member)
      .where(and(eq(schema.member.organizationId, i.organizationId), eq(schema.member.userId, actor.userId)))
      .get()
    if (!exists)
      await db
        .insert(schema.member)
        .values({ id: uid(), organizationId: i.organizationId, userId: actor.userId, role: normalizeRole(i.role) })
    await db.update(schema.invitation).set({ status: 'accepted' }).where(eq(schema.invitation.id, i.id))
    const w = await workspaceRow(i.organizationId)
    const me = await db
      .select({ name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, actor.userId))
      .get()
    notify([i.inviterId], {
      event: 'member',
      title: `${me?.name ?? actor.email} joined ${w.name}`,
      href: '/settings/members',
    })
    void deliverWebhooks(i.organizationId, 'member.joined', { email: actor.email, role: normalizeRole(i.role) })
    return { workspaceId: i.organizationId, workspace: w.name }
  })

// ── Workspace ────────────────────────────────────────────────────
export const updateWorkspace = createServerFn({ method: 'POST' })
  .validator(z.object({ name: z.string().trim().min(1).max(60) }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'admin')
    await createDb(env.DB)
      .update(schema.organization)
      .set({ name: data.name })
      .where(eq(schema.organization.id, actor.workspaceId))
  })

/** Delete the active workspace and everything in it (owners only; you must have another workspace). */
export const deleteWorkspace = createServerFn({ method: 'POST' })
  .validator(z.object({ confirm: z.string() }))
  .handler(async ({ data }) => {
    const actor = requireRole(await requireActor(), 'owner')
    const db = createDb(env.DB)
    const w = await workspaceRow(actor.workspaceId)
    if (data.confirm.trim() !== w.name) throw new HttpError(400, 'Type the workspace name exactly to confirm')
    const others = await db
      .select({ n: count() })
      .from(schema.member)
      .where(eq(schema.member.userId, actor.userId))
      .get()
    if ((others?.n ?? 0) <= 1) throw new HttpError(400, 'This is your only workspace. Create another one first.')
    await purgeWorkspaceFiles(w.id)
    await db.delete(schema.organization).where(eq(schema.organization.id, w.id))
    await db
      .update(schema.session)
      .set({ activeOrganizationId: null })
      .where(eq(schema.session.activeOrganizationId, w.id))
  })

/** Create another workspace (you become its owner) — e.g. one per client. */
export const createWorkspace = createServerFn({ method: 'POST' })
  .validator(z.object({ name: z.string().trim().min(1).max(60) }))
  .handler(async ({ data }) => {
    const actor = await requireActor()
    const id = uid()
    const db = createDb(env.DB)
    await db.batch([
      db
        .insert(schema.organization)
        .values({ id, name: data.name, slug: `${slugify(data.name)}-${id.slice(0, 6).toLowerCase()}` }),
      db.insert(schema.member).values({ id: uid(), organizationId: id, userId: actor.userId, role: 'owner' }),
    ])
    return { id }
  })
