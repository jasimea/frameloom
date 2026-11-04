import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { availableModels, getAiSettings, monthUsage } from './ai.server'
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
    models: availableModels(),
    configured: availableModels().length > 0,
  }
})

export const updateAiSettings = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      assistantModel: z.string().min(1).max(200),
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
    // Switching to a model must be possible on this server; keeping the current one is always fine
    // (so an admin can set a spending limit before any AI provider is configured).
    const current = await getAiSettings(workspaceId)
    if (data.assistantModel !== current.assistantModel && !availableModels().some((m) => m.id === data.assistantModel))
      throw new HttpError(400, 'That model is not available on this server')
    await db
      .insert(schema.aiSetting)
      .values({ workspaceId, ...data, updatedAt: new Date() })
      .onConflictDoUpdate({ target: schema.aiSetting.workspaceId, set: { ...data, updatedAt: new Date() } })
    return { ok: true }
  })

/** Models the assistant can use, and the workspace default. */
export const getAssistantModels = createServerFn({ method: 'GET' }).handler(async () => {
  const { workspaceId } = await requireActor()
  const settings = await getAiSettings(workspaceId)
  return { models: availableModels(), defaultModel: settings.assistantModel }
})
