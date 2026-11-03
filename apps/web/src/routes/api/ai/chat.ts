import { env } from 'cloudflare:workers'
import {
  type ChatMiddleware,
  chat,
  chatParamsFromRequestBody,
  maxIterations,
  toServerSentEventsResponse,
} from '@tanstack/ai'
import { createOpenRouterText } from '@tanstack/ai-openrouter'
import { createFileRoute } from '@tanstack/react-router'
import { ASSISTANT_MODELS, type AssistantModel, editorToolDefs, SYSTEM_PROMPT } from '@/features/assistant/tools'
import { getAiSettings, mockAllowed, monthUsage, recordUsage } from '@/server/ai.server'
import { HttpError, requireActor } from '@/server/guard'
import { handle } from '@/server/http'

const MAX_CONTEXT = 24_000

export const Route = createFileRoute('/api/ai/chat')({
  server: {
    handlers: {
      POST: ({ request }) =>
        handle(async () => {
          const actor = await requireActor(request)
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

          const model = (
            ASSISTANT_MODELS.some((m) => m.id === props.model) ? props.model : settings.assistantModel
          ) as AssistantModel
          const useMock = !!props.mock && mockAllowed()
          if (!useMock && !env.OPENROUTER_API_KEY) {
            throw new HttpError(503, 'The AI assistant is not configured yet: add OPENROUTER_API_KEY to the server.')
          }
          const origin = new URL(request.url).origin
          const adapter = createOpenRouterText(model, useMock ? 'mock-key' : env.OPENROUTER_API_KEY, {
            ...(useMock ? { serverURL: `${origin}/api/ai/mock/v1` } : {}),
            httpReferer: env.APP_URL,
          })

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
              SYSTEM_PROMPT,
              `Current project:\n${(props.context ?? '(no context)').slice(0, MAX_CONTEXT)}`,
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
