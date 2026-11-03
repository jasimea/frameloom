import { toolDefinition } from '@tanstack/ai'
import { z } from 'zod'

/**
 * Editing tools the assistant can call. They run in the browser (client tools) against
 * the open project, and every call becomes an undoable step.
 */
const sec = (d: string) => z.number().min(0).meta({ description: d })
const result = z.object({ ok: z.boolean(), summary: z.string() })

export const getTimelineDef = toolDefinition({
  name: 'get_timeline',
  description:
    'Get the current timeline (tracks, clips with ids and times in seconds, captions state, playhead). Call this after edits if you need fresh ids.',
  inputSchema: z.object({}),
  outputSchema: z.object({ timeline: z.string() }),
})

export const splitAtDef = toolDefinition({
  name: 'split_at',
  description: 'Split every clip under the given time into two clips.',
  inputSchema: z.object({ time_sec: sec('Timeline time in seconds') }),
  outputSchema: result,
})

export const deleteRangeDef = toolDefinition({
  name: 'delete_range',
  description: 'Remove a time range from the whole timeline (all tracks) and close the gap.',
  inputSchema: z.object({ start_sec: sec('Start, seconds'), end_sec: sec('End, seconds') }),
  outputSchema: result,
})

export const trimToDurationDef = toolDefinition({
  name: 'trim_to_duration',
  description:
    'Keep only `seconds` of the timeline starting at `from_sec` and remove everything else. Use for "make it 30 seconds".',
  inputSchema: z.object({ seconds: z.number().positive(), from_sec: sec('Where the kept part starts').default(0) }),
  outputSchema: result,
})

export const removeSilencesDef = toolDefinition({
  name: 'remove_silences',
  description: 'Cut long silences/pauses from the timeline.',
  inputSchema: z.object({}),
  outputSchema: result,
})

export const removeFillersDef = toolDefinition({
  name: 'remove_filler_words',
  description: 'Cut filler words like "um" and "uh" (needs a transcript; transcribes first if missing).',
  inputSchema: z.object({}),
  outputSchema: result,
})

const captionStyle = {
  style: z.enum(['bold-pop', 'karaoke', 'minimal', 'boxed', 'neon', 'typewriter']).optional(),
  highlight_color: z.string().optional().meta({ description: 'Hex color for highlighted words, e.g. #facc15' }),
  position: z.enum(['top', 'middle', 'bottom']).optional(),
  words_per_line: z.number().int().min(1).max(8).optional(),
  uppercase: z.boolean().optional(),
}

export const addCaptionsDef = toolDefinition({
  name: 'add_captions',
  description: 'Transcribe speech on the timeline (on device) and add word-timed captions. Replaces existing captions.',
  inputSchema: z.object({
    ...captionStyle,
    language: z.string().optional().meta({ description: 'ISO code like en, ar; omit to detect' }),
  }),
  outputSchema: result,
})

export const styleCaptionsDef = toolDefinition({
  name: 'style_captions',
  description: 'Change how existing captions look.',
  inputSchema: z.object(captionStyle),
  outputSchema: result,
})

export const addTextDef = toolDefinition({
  name: 'add_text',
  description: 'Add a text overlay (title, hook, call to action).',
  inputSchema: z.object({
    text: z.string().min(1),
    start_sec: sec('When it appears'),
    duration_sec: z.number().positive().default(3),
    kind: z.enum(['title', 'subtitle', 'body']).default('title'),
    position: z.enum(['top', 'middle', 'bottom']).default('top'),
    color: z.string().optional(),
    highlight_box: z.string().optional().meta({ description: 'Background box color, e.g. #facc15' }),
  }),
  outputSchema: result,
})

export const setAspectDef = toolDefinition({
  name: 'set_aspect_ratio',
  description: 'Change the canvas shape.',
  inputSchema: z.object({ ratio: z.enum(['9:16', '16:9', '1:1', '4:5']) }),
  outputSchema: result,
})

export const setSpeedDef = toolDefinition({
  name: 'set_clip_speed',
  description: 'Change playback speed of a media clip (0.25–4).',
  inputSchema: z.object({ clip_id: z.string(), speed: z.number().min(0.25).max(4) }),
  outputSchema: result,
})

export const setVolumeDef = toolDefinition({
  name: 'set_volume',
  description:
    'Set volume (0–2, 1 = original) for one clip, or for every clip on audio tracks ("music") or the main video track ("voice").',
  inputSchema: z.object({
    target: z.string().meta({ description: 'A clip id, or "music" or "voice"' }),
    volume: z.number().min(0).max(2),
  }),
  outputSchema: result,
})

export const adjustColorDef = toolDefinition({
  name: 'adjust_color',
  description:
    'Adjust brightness/contrast/saturation (-100..100) for one clip, or all video clips when clip_id is omitted.',
  inputSchema: z.object({
    clip_id: z.string().optional(),
    brightness: z.number().min(-100).max(100).optional(),
    contrast: z.number().min(-100).max(100).optional(),
    saturation: z.number().min(-100).max(100).optional(),
  }),
  outputSchema: result,
})

export const addFadeDef = toolDefinition({
  name: 'add_fade',
  description: 'Fade a clip in/out. Without clip_id, fades the start and end of the whole video.',
  inputSchema: z.object({
    clip_id: z.string().optional(),
    fade_in_sec: z.number().min(0).max(5).default(0),
    fade_out_sec: z.number().min(0).max(5).default(0),
  }),
  outputSchema: result,
})

export const seekDef = toolDefinition({
  name: 'seek',
  description: 'Move the playhead so the user can see a moment.',
  inputSchema: z.object({ time_sec: sec('Timeline time') }),
  outputSchema: result,
})

export const editorToolDefs = [
  getTimelineDef,
  splitAtDef,
  deleteRangeDef,
  trimToDurationDef,
  removeSilencesDef,
  removeFillersDef,
  addCaptionsDef,
  styleCaptionsDef,
  addTextDef,
  setAspectDef,
  setSpeedDef,
  setVolumeDef,
  adjustColorDef,
  addFadeDef,
  seekDef,
] as const

export const ASSISTANT_MODELS = [
  { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5' },
  { id: 'anthropic/claude-opus-5.5', label: 'Claude Opus 5.5' },
  { id: 'anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5' },
] as const
export type OpenRouterModel = (typeof ASSISTANT_MODELS)[number]['id']
/** Any model id the server offers: an OpenRouter id, or `custom:<name>` for the OpenAI-compatible provider. */
export type AssistantModel = string
export const DEFAULT_ASSISTANT_MODEL: AssistantModel = 'anthropic/claude-sonnet-5.5'
export interface ModelOption {
  id: string
  label: string
  provider: 'custom' | 'openrouter'
}

export const SYSTEM_PROMPT = `You are Frameloom's editing assistant inside a browser video editor.
You edit the user's open project by calling tools. Every tool call is an undoable step, so act directly instead of asking for confirmation, unless the request is ambiguous.
Rules:
- Times are in seconds. Clip ids come from the timeline context or get_timeline.
- Prefer the smallest set of tool calls that does what was asked. Never invent clip ids.
- Captions and filler/silence removal run on the user's device; they may take a moment.
- After editing, reply in 1–3 short sentences saying what you changed and why (for example which part you kept as the hook). Do not list tool names.
- If something can't be done with the tools, say so plainly and suggest the closest alternative.`
