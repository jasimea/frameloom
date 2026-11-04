import { env } from 'cloudflare:workers'
import {
  type ChatMiddleware,
  chat,
  chatParamsFromRequestBody,
  maxIterations,
  toServerSentEventsResponse,
} from '@tanstack/ai'
import { openaiCompatibleText } from '@tanstack/ai-openai/compatible'
import { createOpenRouterText } from '@tanstack/ai-openrouter'
import { createFileRoute } from '@tanstack/react-router'
import { editorToolDefs, type OpenRouterModel, SYSTEM_PROMPT } from '@/features/assistant/tools'
import { UNTRUSTED_RULE, untrusted } from '@/lib/prompt-safety'
import { availableModels, getAiSettings, mockAllowed, monthUsage, recordUsage } from '@/server/ai.server'
import { HttpError, requireEditor } from '@/server/guard'
import { handle } from '@/server/http'
import { rateLimit } from '@/server/limits.server'

const MAX_CONTEXT = 24_000

export const Route = createFileRoute('/api/ai/chat')({
  server: {
    handlers: {
      POST: ({ request }) =>
        handle(async () => {
          const actor = await requireEditor(request)
          await rateLimit('ai', actor.userId)
          const params = await chatParamsFromRequestBody(await request.json())
          const props = params.forwardedProps as { context?: string; model?: string; mock?: boolean }
          const settings = await getAiSettings(actor.workspaceId)
          const usage = await monthUsage(actor.workspaceId)
          if (usage.costMicros >= settings.monthlyLimitCents * 10_000) {
            throw new HttpError(
              402,
              'Your workspace reached its monthly AI spending limit. An admin can raise it in Settings → AI and models.',
            )
          }

          const models = availableModels()
          const model = props.model && models.some((m) => m.id === props.model) ? props.model : settings.assistantModel
          const useMock = !!props.mock && mockAllowed()
          const custom = model.startsWith('custom:')
          if (!useMock && !models.length) {
            throw new HttpError(
              503,
              'The AI assistant is not configured yet: add an AI provider (AI_BASE_URL or OPENROUTER_API_KEY) to the server.',
            )
          }
          const origin = new URL(request.url).origin
          // Custom = any OpenAI-compatible server (self-hosted LLMs); otherwise OpenRouter.
          const adapter = useMock
            ? createOpenRouterText('anthropic/claude-sonnet-5.5', 'mock-key', { serverURL: `${origin}/api/ai/mock/v1` })
            : custom
              ? openaiCompatibleText(model.slice('custom:'.length), {
                  name: 'custom',
                  baseURL: env.AI_BASE_URL,
                  apiKey: env.AI_API_KEY,
                  api: 'chat-completions',
                })
              : createOpenRouterText(model as OpenRouterModel, env.OPENROUTER_API_KEY, { httpReferer: env.APP_URL })

          const usageMeter: ChatMiddleware = {
            name: 'usage-meter',
            onFinish: async (_ctx, info) => {
              const u = info.usage as
                | {
                    promptTokens?: number
                    completionTokens?: number
                    inputTokens?: number
                    outputTokens?: number
                    cost?: number
                  }
                | undefined
              await recordUsage({
                workspaceId: actor.workspaceId,
                userId: actor.userId,
                feature: 'assistant',
                model: useMock ? 'mock' : model,
                inputTokens: u?.promptTokens ?? u?.inputTokens ?? 0,
                outputTokens: u?.completionTokens ?? u?.outputTokens ?? 0,
                costMicros: Math.round((u?.cost ?? 0) * 1e6),
              }).catch(() => {})
            },
          }

          const abortController = new AbortController()
          request.signal.addEventListener('abort', () => abortController.abort())
          const stream = chat({
            adapter,
            messages: params.messages,
            threadId: params.threadId,
            runId: params.runId,
            ...(params.parentRunId ? { parentRunId: params.parentRunId } : {}),
            ...(params.resume ? { resume: params.resume } : {}),
            systemPrompts: [
              `${SYSTEM_PROMPT}\n\n${UNTRUSTED_RULE}`,
              `Current project:\n${untrusted((props.context ?? '(no context)').slice(0, MAX_CONTEXT), 'project')}`,
            ],
            tools: [...editorToolDefs],
            agentLoopStrategy: maxIterations(8),
            middleware: [usageMeter],
            abortController,
          })
          return toServerSentEventsResponse(stream, { abortController })
        }),
    },
  },
})
