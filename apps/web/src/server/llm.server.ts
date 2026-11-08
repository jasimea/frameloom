import { env } from 'cloudflare:workers'
import type { z } from 'zod'
import { UNTRUSTED_RULE, untrusted } from '@/lib/prompt-safety'
import { availableModels, getAiSettings, mockAllowed, monthUsage, recordUsage } from './ai.server'
import type { Actor } from './guard'
import { HttpError } from './guard'
import { rateLimit } from './limits.server'
import { extractJson } from './util'

/**
 * One-shot structured completions for the AI tools (highlights, scripts, translation, …).
 * Uses the workspace's model on whichever OpenAI-compatible provider is configured, enforces the
 * monthly spend limit, meters usage, and parses JSON leniently (models wrap it in prose/fences).
 */
export interface CompleteOptions<T> {
  actor: Actor
  feature: string
  /** A stable task name; the mock model keys its answers on it. */
  task: string
  system: string
  user: string
  schema: z.ZodType<T>
  /** Use the keyless test model (only honoured when ALLOW_AI_MOCK=1). */
  mock?: boolean
  origin: string
  temperature?: number
  maxTokens?: number
}

function endpoint(model: string, mock: boolean, origin: string) {
  if (mock) return { url: `${origin}/api/ai/mock/v1/chat/completions`, key: 'mock', model: 'mock' }
  if (model.startsWith('custom:')) {
    if (!env.AI_BASE_URL) throw new HttpError(503, 'The AI provider is not configured.')
    return {
      url: `${env.AI_BASE_URL.replace(/\/$/, '')}/chat/completions`,
      key: env.AI_API_KEY ?? '',
      model: model.slice('custom:'.length),
    }
  }
  if (!env.OPENROUTER_API_KEY) throw new HttpError(503, 'The AI provider is not configured.')
  return { url: 'https://openrouter.ai/api/v1/chat/completions', key: env.OPENROUTER_API_KEY, model }
}

export async function completeJson<T>(o: CompleteOptions<T>): Promise<T> {
  const useMock = !!o.mock && mockAllowed()
  const settings = await getAiSettings(o.actor.workspaceId)
  if (!useMock && !availableModels().length)
    throw new HttpError(503, 'The AI tools are not configured yet: add an AI provider in the server settings.')
  const usage = await monthUsage(o.actor.workspaceId)
  if (usage.costMicros >= settings.monthlyLimitCents * 10_000)
    throw new HttpError(402, 'Your workspace reached its monthly AI spending limit.')
  await rateLimit('ai', o.actor.userId)

  const ep = endpoint(settings.assistantModel, useMock, o.origin)
  const messages: { role: string; content: string }[] = [
    { role: 'system', content: `TASK: ${o.task}\n${o.system}\n${UNTRUSTED_RULE}\nReply with JSON only, no prose.` },
    { role: 'user', content: untrusted(o.user, o.task) },
  ]
  let lastError = 'The AI reply was not valid'
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${ep.key}`,
        ...(ep.url.includes('openrouter') ? { 'HTTP-Referer': env.APP_URL ?? '', 'X-Title': 'Frameloom' } : {}),
      },
      body: JSON.stringify({
        model: ep.model,
        messages,
        temperature: o.temperature ?? 0.4,
        max_tokens: o.maxTokens ?? 4000,
        stream: false,
        ...(ep.url.includes('openrouter') ? { usage: { include: true } } : {}),
      }),
      signal: AbortSignal.timeout(120_000),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new HttpError(res.status === 429 ? 429 : 502, `The AI model answered ${res.status}: ${body.slice(0, 200)}`)
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[]
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number }
    }
    await recordUsage({
      workspaceId: o.actor.workspaceId,
      userId: o.actor.userId,
      feature: o.feature,
      model: useMock ? 'mock' : settings.assistantModel,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
      costMicros: Math.round((data.usage?.cost ?? 0) * 1e6),
    }).catch(() => {})
    const content = data.choices?.[0]?.message?.content ?? ''
    try {
      return o.schema.parse(extractJson(content))
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e)
      messages.push({ role: 'assistant', content })
      messages.push({
        role: 'user',
        content: `That was not valid JSON for the requested shape (${lastError.slice(0, 300)}). Reply again with JSON only.`,
      })
    }
  }
  throw new HttpError(502, `The AI reply could not be used: ${lastError.slice(0, 200)}`)
}

/** Which keyed services this server has (for "add a key" states in the UI). */
export function aiServices() {
  return {
    llm: availableModels().length > 0 || mockAllowed(),
    tts: !!env.ELEVENLABS_API_KEY || mockAllowed(),
    ttsProvider: env.ELEVENLABS_API_KEY ? 'elevenlabs' : mockAllowed() ? 'test' : null,
    vision: (!!env.VISION_BASE_URL && !!env.VISION_MODEL) || mockAllowed(),
  }
}
