import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { createDb, schema } from './db'
import { requireActor } from './guard'

export type Onboarding = {
  project: boolean
  media: boolean
  ai: boolean
  share: boolean
  /** Newest project, for "Show me around the editor". */
  latestProjectId: string | null
}

/** "Get started" progress, from what the workspace has actually done. */
export const getOnboarding = createServerFn({ method: 'GET' }).handler(async (): Promise<Onboarding> => {
  const { workspaceId, userId } = await requireActor()
  const db = createDb(env.DB)
  const one = <T>(q: Promise<T[]>) => q.then((r) => r[0] ?? null)
  const [latest, asset, usage, member, invite, share, review] = await Promise.all([
    one(
      db
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(and(eq(schema.project.workspaceId, workspaceId), isNull(schema.project.deletedAt)))
        .orderBy(desc(schema.project.updatedAt))
        .limit(1),
    ),
    one(
      db.select({ id: schema.asset.id }).from(schema.asset).where(eq(schema.asset.workspaceId, workspaceId)).limit(1),
    ),
    one(
      db
        .select({ id: schema.usageEvent.id })
        .from(schema.usageEvent)
        .where(eq(schema.usageEvent.workspaceId, workspaceId))
        .limit(1),
    ),
    db
      .select({ id: schema.member.id })
      .from(schema.member)
      .where(eq(schema.member.organizationId, workspaceId))
      .limit(2),
    one(
      db
        .select({ id: schema.invitation.id })
        .from(schema.invitation)
        .where(eq(schema.invitation.organizationId, workspaceId))
        .limit(1),
    ),
    one(
      db
        .select({ id: schema.projectShare.projectId })
        .from(schema.projectShare)
        .where(eq(schema.projectShare.invitedBy, userId))
        .limit(1),
    ),
    one(
      db
        .select({ id: schema.reviewLink.id })
        .from(schema.reviewLink)
        .innerJoin(schema.project, eq(schema.project.id, schema.reviewLink.projectId))
        .where(eq(schema.project.workspaceId, workspaceId))
        .limit(1),
    ),
  ])
  return {
    project: !!latest,
    media: !!asset,
    ai: !!usage,
    share: member.length > 1 || !!invite || !!share || !!review,
    latestProjectId: latest?.id ?? null,
  }
})
