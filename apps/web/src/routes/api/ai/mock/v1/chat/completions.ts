import { createFileRoute } from '@tanstack/react-router'
import { mockAllowed } from '@/server/ai.server'

/**
 * Test double for OpenRouter's /chat/completions (OpenAI-compatible SSE).
 * Only active when ALLOW_AI_MOCK=1 (local dev and CI). Maps keywords to tool calls so the
 * full assistant pipeline — adapter, agent loop, client tools — runs without a real model.
 */
type Msg = { role: string; content?: unknown; tool_calls?: unknown[] }
type Call = { name: string; args: Record<string, unknown> }

function text(m: Msg) {
  if (typeof m.content === 'string') return m.content
  if (Array.isArray(m.content))
    return m.content
      .map((p) => (typeof p === 'object' && p && 'text' in p ? String((p as { text: unknown }).text) : ''))
      .join(' ')
  return ''
}

export function planCalls(input: string): Call[] {
  const s = input.toLowerCase()
  const calls: Call[] = []
  if (/silence|pause|dead air/.test(s)) calls.push({ name: 'remove_silences', args: {} })
  if (/filler|\bum+\b|\buh+\b/.test(s)) calls.push({ name: 'remove_filler_words', args: {} })
  const dur = /(\d+)\s*(?:s\b|sec|second)/.exec(s)
  if (dur && /make|cut|trim|keep|short|version/.test(s))
    calls.push({ name: 'trim_to_duration', args: { seconds: Number(dur[1]), from_sec: 0 } })
  if (/9:16|vertical|reel|tiktok|shorts\b/.test(s)) calls.push({ name: 'set_aspect_ratio', args: { ratio: '9:16' } })
  else if (/16:9|landscape|youtube/.test(s)) calls.push({ name: 'set_aspect_ratio', args: { ratio: '16:9' } })
  else if (/square|1:1/.test(s)) calls.push({ name: 'set_aspect_ratio', args: { ratio: '1:1' } })
  if (/caption|subtitle/.test(s)) {
    const style = /karaoke/.test(s)
      ? 'karaoke'
      : /minimal/.test(s)
        ? 'minimal'
        : /neon/.test(s)
          ? 'neon'
          : /boxed/.test(s)
            ? 'boxed'
            : 'bold-pop'
    calls.push({
      name: /restyle|change.*caption|caption.*(style|look)/.test(s) ? 'style_captions' : 'add_captions',
      args: { style },
    })
  }
  const title = /(?:title|hook|text)\s*["“']([^"”']+)["”']/.exec(input)
  if (title)
    calls.push({
      name: 'add_text',
      args: { text: title[1], start_sec: 0, duration_sec: 3, kind: 'title', position: 'top' },
    })
  const split = /split at (\d+(?:\.\d+)?)/.exec(s)
  if (split) calls.push({ name: 'split_at', args: { time_sec: Number(split[1]) } })
  if (/brighter|brighten/.test(s)) calls.push({ name: 'adjust_color', args: { brightness: 20 } })
  if (/fade/.test(s)) calls.push({ name: 'add_fade', args: { fade_in_sec: 0.5, fade_out_sec: 0.5 } })
  if (/music.*(quiet|lower|down)/.test(s)) calls.push({ name: 'set_volume', args: { target: 'music', volume: 0.3 } })
  if (/what.*(timeline|clips)|how long/.test(s)) calls.push({ name: 'get_timeline', args: {} })
  return calls
}

export const Route = createFileRoute('/api/ai/mock/v1/chat/completions')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!mockAllowed()) return new Response('Not found', { status: 404 })
        const body = (await request.json()) as { model: string; messages: Msg[] }
        const msgs = body.messages
        const lastUser = msgs.map((m) => m.role).lastIndexOf('user')
        const after = msgs.slice(lastUser + 1)
        const toolResults = after.filter((m) => m.role === 'tool')
        const calls = toolResults.length ? [] : planCalls(text(msgs[lastUser] ?? { role: 'user' }))
        const id = `gen-mock-${Date.now()}`
        const created = Math.floor(Date.now() / 1000)
        const chunk = (delta: object, finish: string | null = null, extra: object = {}) =>
          `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`

        let out = ''
        if (calls.length) {
          out += chunk({ role: 'assistant', content: '' })
          calls.forEach((c, i) => {
            out += chunk({
              tool_calls: [
                {
                  index: i,
                  id: `call_${i}_${created}`,
                  type: 'function',
                  function: { name: c.name, arguments: JSON.stringify(c.args) },
                },
              ],
            })
          })
          out += chunk({}, 'tool_calls', {
            usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, cost: 0.0004 },
          })
        } else {
          const reply = toolResults.length
            ? `Done. I made ${toolResults.length} change${toolResults.length > 1 ? 's' : ''} to your video.`
            : 'I can cut silences and filler words, add captions, trim to a length, change the shape, add titles, fades and color tweaks. What should I do?'
          out += chunk({ role: 'assistant', content: '' })
          for (const part of reply.match(/.{1,24}/g) ?? []) out += chunk({ content: part })
          out += chunk({}, 'stop', {
            usage: { prompt_tokens: 140, completion_tokens: 20, total_tokens: 160, cost: 0.0003 },
          })
        }
        out += 'data: [DONE]\n\n'
        return new Response(out, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } })
      },
    },
  },
})
