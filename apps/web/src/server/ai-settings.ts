import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { ASSISTANT_MODELS } from '@/features/assistant/tools'
import { getAiSettings, monthUsage } from './ai.server'
import { createDb, schema } from './db'
import { HttpError, requireActor } from './guard'

export const getAiOverview = createServerFn({ method: 'GET' }).handler(async () => {
  const { workspaceId, userId } = await requireActor()
  const db = createDb(env.DB)
  const member = await db
    .select({ role: schema.member.role })
    .from(schema.member)
    .where(and(eq(schema.member.organizationId, workspaceId), eq(schema.member.userId, userId)))
    .get()
  const settings = await getAiSettings(workspaceId)
  const usage = await monthUsage(workspaceId)
  return {
    assistantModel: settings.assistantModel,
    monthlyLimitCents: settings.monthlyLimitCents,
    usage,
    canEdit: member?.role === 'owner' || member?.role === 'admin',
    configured: !!env.OPENROUTER_API_KEY,
  }
})

export const updateAiSettings = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      assistantModel: z.enum(ASSISTANT_MODELS.map((m) => m.id) as [string, ...string[]]),
      monthlyLimitCents: z.number().int().min(0).max(1_000_000),
    }),
  )
  .handler(async ({ data }) => {
    const { workspaceId, userId } = await requireActor()
    const db = createDb(env.DB)
    const member = await db
      .select({ role: schema.member.role })
      .from(schema.member)
      .where(and(eq(schema.member.organizationId, workspaceId), eq(schema.member.userId, userId)))
      .get()
    if (member?.role !== 'owner' && member?.role !== 'admin')
      throw new HttpError(403, 'Only workspace admins can change AI settings')
    await db
      .insert(schema.aiSetting)
      .values({ workspaceId, ...data, updatedAt: new Date() })
      .onConflictDoUpdate({ target: schema.aiSetting.workspaceId, set: { ...data, updatedAt: new Date() } })
    return { ok: true }
  })
