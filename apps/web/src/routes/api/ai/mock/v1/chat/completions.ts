import { createFileRoute } from '@tanstack/react-router'
import { unwrapUntrusted } from '@/lib/prompt-safety'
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

export function planCalls(input: string, context = ''): Call[] {
  const s = input.toLowerCase()
  const calls: Call[] = []
  const firstClip = /\[(clp_[^\]]+)\]/.exec(context)?.[1]
  const stickerIds = [...context.matchAll(/\[(stk_[^\]]+)\]/g)].map((m) => m[1]!)
  if (/(delete|remove) (the )?stickers?/.test(s) && stickerIds.length) {
    calls.push({ name: 'delete_clips', args: { clip_ids: stickerIds } })
    return calls
  }
  if (/move (the )?sticker/.test(s) && stickerIds.length)
    calls.push({ name: 'update_clip', args: { clip_id: stickerIds[0], start_sec: 1, position: 'bottom-left' } })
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
  const look = /\b(vintage|noir|mono|warm|cool|cinematic|vivid|dreamy|retro|matte|punch)\b/.exec(s)
  if (look && /look|filter|grade|feel/.test(s))
    calls.push({ name: 'apply_filter', args: { filter: look[1], intensity: 0.8 } })
  const fx = /\b(vhs|glitch|grain|vignette|letterbox|shake)\b/.exec(s)
  if (fx) {
    const map: Record<string, string> = {
      vhs: 'scanlines',
      glitch: 'rgb-split',
      grain: 'grain',
      vignette: 'vignette',
      letterbox: 'letterbox',
      shake: 'shake',
    }
    calls.push({ name: 'add_effect', args: { effect: map[fx[1]!], intensity: 0.6 } })
  }
  if (/transition|dissolve|crossfade/.test(s))
    calls.push({
      name: 'add_transition',
      args: { transition: /wipe/.test(s) ? 'wipe-left' : 'dissolve', duration_sec: 0.5 },
    })
  if (/sticker|emoji/.test(s) && !/move (the )?sticker/.test(s))
    calls.push({ name: 'add_sticker', args: { sticker: '🔥', start_sec: 0, duration_sec: 2, position: 'top-right' } })
  if (/b-?roll/.test(s)) calls.push({ name: 'add_broll', args: { max: 3 } })
  if (/chat animation|motion graphic/.test(s))
    calls.push({
      name: 'add_motion_graphic',
      args: {
        template: 'chat',
        params: {
          app: 'telegram',
          messages: [
            { from: 'them', text: 'Is it ready?' },
            { from: 'me', text: 'Yes!' },
          ],
        },
        start_sec: 0,
        duration_sec: 3,
      },
    })
  const motionId = /\[(mot_[^\]]+)\]/.exec(context)?.[1]
  if (/rename the contact/.test(s) && motionId)
    calls.push({ name: 'edit_motion_graphic', args: { clip_id: motionId, params: { contact: 'Support' } } })
  if (/\bbeat/.test(s)) calls.push({ name: 'sync_to_beat', args: { every_n_beats: 1 } })
  if (/duck|music.*under/.test(s)) calls.push({ name: 'duck_music', args: { level: 0.25 } })
  if (/reframe|follow (the )?(face|person|speaker)/.test(s)) calls.push({ name: 'smart_reframe', args: {} })
  if (/remove (the )?background|cut (me|them|the person) out/.test(s) && firstClip)
    calls.push({ name: 'remove_background', args: { clip_id: firstClip, mode: 'remove' } })
  return calls
}

/** Deterministic JSON answers for the one-shot AI tools (keyed on "TASK: <name>" in the system prompt). */
export function mockTask(system: string, user: string): unknown {
  const task = /TASK: (\w+)/.exec(system)?.[1]
  const parseLines = (txt: string) =>
    [...txt.matchAll(/^\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\] (.*)$/gm)].map((m) => ({
      s: Number(m[1]),
      e: Number(m[2]),
      t: m[3]!,
    }))
  if (task === 'highlights') {
    const min = Number(/between (\d+(?:\.\d+)?) and/.exec(system)?.[1] ?? 10)
    const count = Number(/up to (\d+) items/.exec(system)?.[1] ?? 3)
    const ps = parseLines(user)
    const out: unknown[] = []
    let i = 0
    while (i < ps.length && out.length < count) {
      const start = ps[i]!.s
      let j = i
      while (j < ps.length - 1 && ps[j]!.e - start < min) j++
      if (ps[j]!.e - start >= min * 0.6)
        out.push({
          start,
          end: ps[j]!.e,
          title: `Moment ${out.length + 1}: ${ps[i]!.t.split(' ').slice(0, 4).join(' ')}`,
          hook: ps[i]!.t,
          score: 92 - out.length * 9,
          reason: 'Clear hook and a complete thought.',
        })
      i = j + 1
    }
    return { highlights: out }
  }
  if (task === 'script') {
    const secs = Number(/Write a (\d+)-second/.exec(system)?.[1] ?? 30)
    const topic = user.split(/\s+/).slice(0, 6).join(' ')
    const each = Math.round(secs / 3)
    return {
      title: `All about ${topic}`,
      scenes: [
        {
          title: 'Wait for it',
          narration: `Here is the one thing nobody tells you about ${topic}, and you won't find it in Notion or Gmail.`,
          visual: 'clip',
          seconds: each,
          // Logos for brands the script names are kept; the others (TikTok) must be removed.
          graphic: { template: 'app-grid', params: { apps: ['notion', 'gmail', 'tiktok'] } },
        },
        {
          title: 'The secret',
          narration: 'Start small, stay consistent, and measure what matters every week.',
          visual: 'clip b',
          seconds: each,
          // The model's own colour must be dropped (the brand decides).
          graphic: {
            template: 'checklist',
            params: { items: ['Start small', 'Stay consistent', 'Measure weekly'], accent: '#ff0000' },
          },
        },
        {
          title: 'Try it today',
          narration: 'Follow for more tips like this and share it with a friend.',
          visual: 'still',
          seconds: secs - 2 * each,
          // An unknown template: the server must drop it rather than fail.
          graphic: { template: 'not-a-template', params: {} },
        },
      ],
    }
  }
  if (task === 'speechgraphics') {
    // A checklist over the second line (in its own words), plus things the server must drop:
    // an unknown template, a logo nobody said, and a second graphic overlapping the first.
    const ps = parseLines(user)
    const line = ps[1] ?? ps[0]
    if (!line) return { graphics: [] }
    const items = line.t
      .split(/,| and /)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 4)
    return {
      graphics: [
        { start: line.s, end: line.e + 2, template: 'checklist', params: { items, accent: '#ff0000' }, quote: line.t },
        { start: line.s + 1, end: line.e, template: 'calendar', params: {} },
        { start: line.e + 3, end: line.e + 6, template: 'app-grid', params: { apps: ['tiktok'] } },
        { start: 0, end: 2, template: 'not-a-template', params: {} },
      ],
    }
  }
  if (task === 'translate') {
    const target = /into ([^.\n]+)\./.exec(system)?.[1]?.trim() ?? 'xx'
    const tag = target.slice(0, 2).toLowerCase()
    return { lines: (JSON.parse(user) as string[]).map((l) => `[${tag}] ${l}`) }
  }
  if (task === 'broll') {
    const ids = [...user.matchAll(/^(ast_[^ |]+) \|/gm)].map((m) => m[1]!)
    const ps = parseLines(user)
    return {
      picks:
        ids.length && ps.length
          ? [{ start: ps[0]!.s + 0.5, end: ps[0]!.s + 2.5, assetId: ids[0], reason: 'Illustrates the opening.' }]
          : [],
    }
  }
  if (task === 'post') {
    const title = /Title: (.*)/.exec(user)?.[1] ?? 'this video'
    return { caption: `You need to see this: ${title}. Save it for later!`, hashtags: ['frameloom', 'tips', 'video'] }
  }
  return {}
}

export const Route = createFileRoute('/api/ai/mock/v1/chat/completions')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!mockAllowed()) return new Response('Not found', { status: 404 })
        const body = (await request.json()) as { model: string; messages: Msg[]; stream?: boolean }
        const msgs = body.messages
        if (body.stream === false) {
          const system = msgs
            .filter((m) => m.role === 'system')
            .map(text)
            .join('\n')
          const user = unwrapUntrusted(text(msgs.filter((m) => m.role === 'user').at(-1) ?? { role: 'user' }))
          return Response.json({
            id: `gen-mock-${Date.now()}`,
            object: 'chat.completion',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: JSON.stringify(mockTask(system, user)) },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 200, completion_tokens: 80, cost: 0.0005 },
          })
        }
        const lastUser = msgs.map((m) => m.role).lastIndexOf('user')
        const after = msgs.slice(lastUser + 1)
        const toolResults = after.filter((m) => m.role === 'tool')
        const context = msgs
          .filter((m) => m.role === 'system')
          .map(text)
          .join('\n')
        const calls = toolResults.length ? [] : planCalls(text(msgs[lastUser] ?? { role: 'user' }), context)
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
