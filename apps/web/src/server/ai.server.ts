import { env } from 'cloudflare:workers'
import { and, eq, gte, sql } from 'drizzle-orm'
import { ASSISTANT_MODELS, type ModelOption } from '@/features/assistant/tools'
import { planOf } from '@/lib/plans'
import { createDb, schema } from './db'
import { uid } from './util'

/** Models this server can actually run: the OpenAI-compatible provider first, then OpenRouter. */
export function availableModels(): ModelOption[] {
  const out: ModelOption[] = []
  if (env.AI_BASE_URL && env.AI_MODEL) {
    out.push({ id: `custom:${env.AI_MODEL}`, label: env.AI_MODEL_LABEL || env.AI_MODEL, provider: 'custom' })
  }
  if (env.OPENROUTER_API_KEY) for (const m of ASSISTANT_MODELS) out.push({ ...m, provider: 'openrouter' })
  return out
}

export async function getAiSettings(workspaceId: string) {
  const db = createDb(env.DB)
  const row = await db.select().from(schema.aiSetting).where(eq(schema.aiSetting.workspaceId, workspaceId)).get()
  const models = availableModels()
  const fallback = models[0]?.id ?? 'anthropic/claude-sonnet-5.5'
  const ws = await db
    .select({ plan: schema.organization.plan })
    .from(schema.organization)
    .where(eq(schema.organization.id, workspaceId))
    .get()
  // No admin override: the plan's monthly AI budget.
  const base = row ?? {
    workspaceId,
    assistantModel: fallback,
    monthlyLimitCents: planOf(ws?.plan).aiCents,
    updatedAt: new Date(),
  }
  // A saved model that is no longer configured falls back to the first available one.
  return models.some((m) => m.id === base.assistantModel) ? base : { ...base, assistantModel: fallback }
}

export function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

export async function monthUsage(workspaceId: string) {
  const db = createDb(env.DB)
  const row = await db
    .select({
      cost: sql<number>`coalesce(sum(${schema.usageEvent.costMicros}), 0)`,
      input: sql<number>`coalesce(sum(${schema.usageEvent.inputTokens}), 0)`,
      output: sql<number>`coalesce(sum(${schema.usageEvent.outputTokens}), 0)`,
      requests: sql<number>`count(*)`,
    })
    .from(schema.usageEvent)
    .where(and(eq(schema.usageEvent.workspaceId, workspaceId), gte(schema.usageEvent.createdAt, monthStart())))
    .get()
  return {
    costMicros: Number(row?.cost ?? 0),
    inputTokens: Number(row?.input ?? 0),
    outputTokens: Number(row?.output ?? 0),
    requests: Number(row?.requests ?? 0),
  }
}

export async function recordUsage(e: {
  workspaceId: string
  userId: string
  feature: string
  model: string
  inputTokens: number
  outputTokens: number
  costMicros: number
}) {
  await createDb(env.DB)
    .insert(schema.usageEvent)
    .values({ id: uid(), ...e })
}

export const mockAllowed = () => env.ALLOW_AI_MOCK === '1'
