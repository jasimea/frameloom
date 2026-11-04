import { createChatClientOptions, fetchServerSentEvents, type UIMessage, useChat } from '@tanstack/ai-react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowUp,
  Check,
  CircleSlash,
  Layers,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useDoc, useEditor, useUI } from '@/features/editor/context'
import { cn } from '@/lib/utils'
import { getAssistantModels } from '@/server/ai-settings'
import { createEditorTools, describeProject } from './client-tools'
import { type AssistantModel, DEFAULT_ASSISTANT_MODEL } from './tools'

const SUGGESTIONS = [
  'Cut the silences',
  'Add bold captions',
  'Make a 30 second vertical version',
  'Remove filler words',
  'Add a title "5 things before 8am"',
]

type ToolPart = {
  type: 'tool-call'
  id: string
  name: string
  state: string
  output?: { ok?: boolean; summary?: string }
}

function friendlyError(message: string) {
  const status = Number(/status:?\s*(\d{3})/i.exec(message)?.[1])
  if (status === 503)
    return 'The AI assistant is not configured yet. An admin needs to add an AI provider (AI_BASE_URL or OPENROUTER_API_KEY).'
  if (status === 402)
    return 'Your workspace reached its monthly AI spending limit. An admin can raise it in Settings → AI and models.'
  if (status === 401) return 'Your session expired. Sign in again to use the assistant.'
  if (status === 429) return 'Too many requests right now. Wait a moment and try again.'
  return `Something went wrong talking to the AI model. ${message}`
}

function storageKey(projectId: string) {
  return `frameloom:chat:${projectId}`
}

function loadMessages(projectId: string): UIMessage[] {
  try {
    return JSON.parse(localStorage.getItem(storageKey(projectId)) ?? '[]')
  } catch {
    return []
  }
}

function isMock() {
  try {
    return localStorage.getItem('frameloom:ai') === 'mock'
  } catch {
    return false
  }
}

function ChangesCard({
  parts,
  onUndoAll,
  canUndo,
  active,
}: {
  parts: ToolPart[]
  onUndoAll: () => void
  canUndo: boolean
  /** A response is streaming; unfinished calls are still running (otherwise they were interrupted). */
  active: boolean
}) {
  const done = parts.filter((p) => p.output && p.name !== 'get_timeline' && p.name !== 'seek')
  const pending = parts.filter((p) => !p.output && p.name !== 'get_timeline' && p.name !== 'seek')
  const running = active ? pending : []
  const stopped = active ? [] : pending
  if (!done.length && !pending.length) return null
  return (
    <div className="overflow-hidden rounded-lg border" data-testid="ai-changes">
      <div className="flex h-10 items-center justify-between border-b bg-muted px-3 pr-2">
        <span className="text-sm font-medium">
          {running.length
            ? 'Working on it…'
            : `${done.length} change${done.length === 1 ? '' : 's'} applied${stopped.length ? ` · ${stopped.length} stopped` : ''}`}
        </span>
        {!running.length && done.some((p) => p.output?.ok) && (
          <Button variant="ghost" size="xs" onClick={onUndoAll} disabled={!canUndo} data-testid="ai-undo-all">
            Undo all
          </Button>
        )}
      </div>
      {[...done, ...pending].map((p, i) => (
        <div
          key={p.id}
          className={cn(
            'flex min-h-10 items-center gap-3 px-3 py-2 text-sm',
            i > 0 && 'border-t',
            !p.output && !active && 'text-muted-foreground',
          )}
        >
          {!p.output && !active ? (
            <CircleSlash className="size-4 shrink-0" aria-label="Stopped" />
          ) : !p.output ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-ai" />
          ) : p.output.ok === false ? (
            <X className="size-4 shrink-0 text-destructive" />
          ) : (
            <Check className="size-4 shrink-0 text-success" />
          )}
          <span className="min-w-0 flex-1">
            {p.output?.summary ?? `${p.name.replaceAll('_', ' ')}${active ? '' : ' (stopped before it finished)'}`}
          </span>
        </div>
      ))}
    </div>
  )
}

export function AssistantPanel() {
  const ed = useEditor()
  useDoc()
  const open = useUI((s) => s.assistantOpen)
  const { data: modelData } = useQuery({
    queryKey: ['assistant-models'],
    queryFn: () => getAssistantModels(),
    staleTime: 60_000,
  })
  const [picked, setModel] = useState<AssistantModel | null>(null)
  const model: AssistantModel = picked ?? modelData?.defaultModel ?? DEFAULT_ASSISTANT_MODEL
  const modelOptions = modelData?.models ?? []
  const [input, setInput] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  /** History length before each assistant run, keyed by the user message that started it. */
  const runStarts = useRef(new Map<string, number>())
  const [, force] = useState(0)

  const loadingRef = useRef(false)
  const tools = useMemo(
    () =>
      createEditorTools(ed, async () => {
        const t0 = Date.now()
        // Let the run's terminal event arrive before reporting the result.
        while (loadingRef.current && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 30))
      }),
    [ed],
  )
  /** Sent with every request, including automatic follow-ups after tool calls. Mutated before each send. */
  const props = useRef<{ model: AssistantModel; mock: boolean; context: string }>({
    model,
    mock: isMock(),
    context: '',
  })
  const options = useMemo(
    () =>
      createChatClientOptions({
        connection: fetchServerSentEvents('/api/ai/chat'),
        threadId: `project-${ed.doc.id}`,
        tools,
        forwardedProps: props.current,
        initialMessages: loadMessages(ed.doc.id),
      }),
    [ed, tools],
  )
  const chatState = useChat(options) as ReturnType<typeof useChat> & { setMessages?: (m: UIMessage[]) => void }
  const { messages, sendMessage, isLoading, stop, error, setMessages } = chatState

  loadingRef.current = isLoading

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(ed.doc.id), JSON.stringify(messages.slice(-40)))
    } catch {}
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [messages, ed.doc.id])

  async function send(text: string) {
    const t = text.trim()
    if (!t || isLoading) return
    setInput('')
    ed.player?.pause()
    const startLen = ed.history.entries().length
    const { time, selection } = ed.ui.getState()
    const before = messages.length
    Object.assign(props.current, { model, mock: isMock(), context: describeProject(ed.doc, { time, selection }) })
    await sendMessage(t, { body: { ...props.current } })
    runStarts.current.set(String(before), startLen)
    force((n) => n + 1)
  }

  /** Undo every edit made since a given history length (only if nothing else happened after). */
  function undoSince(startLen: number) {
    const n = ed.history.entries().length - startLen
    for (let i = 0; i < n; i++) ed.undo()
  }

  if (!open) {
    const pending = messages.filter((m) => m.role === 'assistant').length
    return (
      <aside
        aria-label="AI assistant, collapsed"
        className="hidden w-14 shrink-0 flex-col items-center gap-3 border-l bg-background py-2.5 lg:flex"
      >
        <button
          type="button"
          aria-label="Open assistant"
          onClick={() => ed.ui.setState({ assistantOpen: true })}
          className="relative grid size-10 place-items-center rounded-lg border border-ai/30 bg-ai/10 text-ai"
          data-testid="assistant-open"
        >
          <Sparkles className="size-5" />
          {isLoading && <span className="absolute -top-1 -right-1 size-3 animate-pulse rounded-full bg-primary" />}
        </button>
        <span className="rotate-180 text-xs font-medium text-ai-text [writing-mode:vertical-rl]">Assistant</span>
        <div className="flex-1" />
        {pending > 0 && <span className="font-mono text-[10px] text-muted-foreground">{pending}</span>}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Expand assistant"
          onClick={() => ed.ui.setState({ assistantOpen: true })}
        >
          <PanelRightOpen />
        </Button>
      </aside>
    )
  }

  return (
    <aside
      aria-label="AI assistant"
      className="hidden w-[380px] shrink-0 flex-col border-l bg-background lg:flex"
      data-testid="assistant"
    >
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b pr-2 pl-4">
        <span className="grid size-6 place-items-center rounded-md bg-ai/10 text-ai">
          <Sparkles className="size-4" />
        </span>
        <span className="flex-1 text-base font-semibold">Assistant</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="New chat"
              onClick={() => {
                setMessages?.([])
                localStorage.removeItem(storageKey(ed.doc.id))
              }}
            >
              <Plus />
            </Button>
          </TooltipTrigger>
          <TooltipContent>New chat</TooltipContent>
        </Tooltip>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Collapse assistant"
          onClick={() => ed.ui.setState({ assistantOpen: false })}
        >
          <PanelRightClose />
        </Button>
      </div>

      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4"
        data-testid="assistant-messages"
      >
        <div className="flex items-center gap-2 rounded-lg border bg-muted px-3 py-2 text-xs text-muted-foreground">
          <Layers className="size-4" />
          Sees: timeline, transcript{ed.ui.getState().selection.length ? ', selected clip' : ''}
        </div>
        {messages.length === 0 && (
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            <p className="text-foreground">
              Tell me what to change. I edit the timeline directly, and you can undo everything.
            </p>
          </div>
        )}
        {messages.map((m, i) => {
          if (m.role === 'user') {
            const text = m.parts.map((p) => (p.type === 'text' ? p.content : '')).join('')
            return (
              <div
                key={m.id}
                className="max-w-[85%] self-end rounded-[14px_14px_4px_14px] bg-secondary px-3.5 py-2.5 text-sm leading-relaxed"
                data-testid="user-message"
              >
                {text}
              </div>
            )
          }
          const toolParts = m.parts.filter((p) => p.type === 'tool-call') as unknown as ToolPart[]
          const text = m.parts.map((p) => (p.type === 'text' ? p.content : '')).join('')
          // The run that produced this message started at the closest earlier user message.
          let userIndex = i - 1
          while (userIndex >= 0 && messages[userIndex]!.role !== 'user') userIndex--
          const startLen = runStarts.current.get(String(userIndex)) ?? null
          const latestRun = !messages.slice(i + 1).some((x) => x.role === 'user')
          return (
            <div key={m.id} className="flex flex-col gap-3" data-testid="assistant-message">
              {toolParts.length > 0 && (
                <ChangesCard
                  parts={toolParts}
                  canUndo={startLen !== null && latestRun && ed.history.entries().length > startLen}
                  onUndoAll={() => startLen !== null && undoSince(startLen)}
                  active={isLoading && latestRun}
                />
              )}
              {text && <p className="text-sm leading-relaxed">{text}</p>}
            </div>
          )
        })}
        {isLoading && messages.at(-1)?.role === 'user' && (
          <div className="flex items-center gap-2 text-sm text-ai-text">
            <Loader2 className="size-4 animate-spin" />
            Thinking…
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive"
            data-testid="assistant-error"
          >
            {friendlyError(error.message)}
          </p>
        )}
      </div>

      <div className="flex shrink-0 flex-col gap-3 border-t p-4 pt-3">
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.slice(0, 3).map((s) => (
            <button
              key={s}
              type="button"
              disabled={isLoading}
              onClick={() => void send(s)}
              className="h-7 rounded-full border px-2.5 text-xs hover:bg-accent disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>
        <form
          className="flex flex-col gap-2 rounded-xl border border-input bg-background/40 px-3 pt-2.5 pb-2"
          onSubmit={(e) => {
            e.preventDefault()
            void send(input)
          }}
        >
          <label htmlFor="ai-input" className="sr-only">
            Message the assistant
          </label>
          <textarea
            id="ai-input"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send(input)
              }
            }}
            placeholder="Ask for any edit, e.g. zoom in on every punchline"
            className="resize-none bg-transparent text-sm leading-relaxed outline-none"
          />
          <div className="flex items-center gap-1">
            <Select value={model} onValueChange={(v) => setModel(v as AssistantModel)}>
              <SelectTrigger
                size="sm"
                className="h-7 gap-1 border-0 bg-transparent px-1.5 text-xs text-muted-foreground shadow-none"
                aria-label="Model"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {modelOptions.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex-1" />
            {isLoading ? (
              <Button type="button" size="icon-sm" variant="outline" aria-label="Stop" onClick={stop}>
                <Square className="fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon-sm"
                aria-label="Send"
                disabled={!input.trim()}
                data-testid="assistant-send"
              >
                <ArrowUp />
              </Button>
            )}
          </div>
        </form>
      </div>
    </aside>
  )
}
