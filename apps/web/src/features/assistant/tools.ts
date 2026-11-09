import { describeMotionCatalog, GRAPHIC_CHOICE_RULES, MOTION_TEMPLATE_IDS, SOUND_EFFECTS } from '@frameloom/engine'
import {
  ANIM_IN,
  ANIM_LOOP,
  ANIM_OUT,
  BLEND_MODES,
  EFFECT_KINDS,
  FILTER_IDS,
  TRANSITION_KINDS,
} from '@frameloom/schema'
import { toolDefinition } from '@tanstack/ai'
import { z } from 'zod'

/**
 * Editing tools the assistant can call. They run in the browser (client tools) against
 * the open project, and every call becomes an undoable step.
 */
const sec = (d: string) => z.number().min(0).meta({ description: d })
const result = z.object({
  ok: z.boolean(),
  summary: z.string(),
  clip_id: z.string().optional().meta({ description: 'Id of a clip the tool created' }),
})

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

const clipIds = z
  .array(z.string())
  .optional()
  .meta({ description: 'Clip ids; omit for every clip on the main video track' })

export const applyFilterDef = toolDefinition({
  name: 'apply_filter',
  description:
    'Apply a colour look (filter) to clips. Looks: vivid, warm, cool, mono (B&W), noir, vintage, matte, cinematic, teal-orange, dreamy, retro, punch. Use "none" to remove.',
  inputSchema: z.object({
    filter: z.enum([...FILTER_IDS, 'none']),
    intensity: z.number().min(0).max(1).default(0.8),
    clip_ids: clipIds,
  }),
  outputSchema: result,
})

export const addEffectDef = toolDefinition({
  name: 'add_effect',
  description:
    'Add a visual effect to clips (blur, vignette, grain, rgb-split glitch, pixelate, shake, zoom-pulse on beats, strobe, scanlines/VHS, mirror, invert, glow, letterbox cinema bars). intensity 0 removes it.',
  inputSchema: z.object({
    effect: z.enum(EFFECT_KINDS),
    intensity: z.number().min(0).max(1).default(0.6),
    clip_ids: clipIds,
  }),
  outputSchema: result,
})

export const addTransitionDef = toolDefinition({
  name: 'add_transition',
  description:
    'Add a transition at cuts between clips that touch on one track: videos/photos, or graphics/titles/stickers (e.g. one graphic handing over to the next). clip_id is the clip AFTER the cut. Without clip_id it applies to every cut of "target": "video" (main track) or "graphics" (graphics and titles); by default video, or graphics when the video has no video cuts. Use "none" to remove.',
  inputSchema: z.object({
    transition: z.enum([...TRANSITION_KINDS, 'none']),
    duration_sec: z.number().min(0.1).max(3).default(0.5),
    clip_id: z.string().optional(),
    target: z.enum(['video', 'graphics']).optional(),
  }),
  outputSchema: result,
})

export const soundDesignDef = toolDefinition({
  name: 'sound_design',
  description:
    'Add sound effects that follow the picture (whooshes on moving transitions, pops as graphics arrive, ticks as list items appear, a confirm when a count or booking lands, a hit on a full-screen end card), placed under the voice. "remove" takes them out. Run it again after changing graphics or transitions.',
  inputSchema: z.object({ action: z.enum(['add', 'remove']).default('add') }),
  outputSchema: result,
})

const SFX_IDS = SOUND_EFFECTS.filter((s) => !s.variantOf).map((s) => s.id) as [string, ...string[]]
export const addSoundEffectDef = toolDefinition({
  name: 'add_sound_effect',
  description: `Add one built-in sound effect at a moment (its hit or peak lands on start_sec). Sounds: ${SOUND_EFFECTS.filter(
    (s) => !s.variantOf,
  )
    .map((s) => `${s.id} (${s.label.toLowerCase()})`)
    .join(', ')}.`,
  inputSchema: z.object({ sound: z.enum(SFX_IDS), start_sec: sec('When it lands') }),
  outputSchema: result,
})

export const addStickerDef = toolDefinition({
  name: 'add_sticker',
  description:
    'Add a sticker: an emoji (e.g. "🔥") or a shape/label: arrow, circle, star, heart, burst, bubble, check, cross, underline, subscribe, new, sale, follow, wow, live.',
  inputSchema: z.object({
    sticker: z.string().min(1),
    start_sec: sec('When it appears'),
    duration_sec: z.number().positive().default(2.5),
    position: z
      .enum(['top', 'middle', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right'])
      .default('top-right'),
    color: z.string().optional().meta({ description: 'Hex colour for shapes/labels' }),
  }),
  outputSchema: result,
})

export const addMotionGraphicDef = toolDefinition({
  name: 'add_motion_graphic',
  description: `Add an animated motion graphic for any topic: a big number, steps, a comparison, an icon list, a quote, a bar chart, a question or poll, progress, a custom card, or app logos, chat, calendar, sheet, notifications and an end card. Fill params with the video's real details. It is placed inside the frame and clear of captions.
${GRAPHIC_CHOICE_RULES}
${describeMotionCatalog()}`,
  inputSchema: z.object({
    template: z.enum(MOTION_TEMPLATE_IDS as [string, ...string[]]),
    params: z.record(z.string(), z.unknown()).default({}).meta({ description: 'Shaped like the template example' }),
    start_sec: sec('When it appears'),
    duration_sec: z.number().positive().max(30).optional().meta({ description: 'Defaults to the template length' }),
    position: z.enum(['center', 'top', 'bottom']).default('center'),
  }),
  outputSchema: result,
})

export const editMotionGraphicDef = toolDefinition({
  name: 'edit_motion_graphic',
  description:
    'Change the content of an existing motion graphic (text, messages, logos, items, colour). Only the given params change. Use update_clip for timing or position.',
  inputSchema: z.object({
    clip_id: z.string(),
    params: z.record(z.string(), z.unknown()),
  }),
  outputSchema: result,
})

export const animateClipDef = toolDefinition({
  name: 'animate_clip',
  description:
    'Set entrance/exit/loop animations on a text, sticker or video clip. Entrances: fade, pop, slide-up, slide-down, slide-left, slide-right, zoom, spin, typewriter (text), blur. Loops: pulse, wiggle, float, spin, blink.',
  inputSchema: z.object({
    clip_id: z.string(),
    in: z.enum([...ANIM_IN, 'none']).optional(),
    out: z.enum([...ANIM_OUT, 'none']).optional(),
    loop: z.enum([...ANIM_LOOP, 'none']).optional(),
    duration_sec: z.number().min(0.1).max(3).default(0.5),
  }),
  outputSchema: result,
})

export const keyframeDef = toolDefinition({
  name: 'animate_property',
  description:
    'Keyframe a clip property over time, e.g. a slow zoom (scale 1 → 1.2) or a pan. Times are timeline seconds inside the clip. Properties: x, y (pixels from centre), scale (1 = 100%), rotation (degrees), opacity (0–1).',
  inputSchema: z.object({
    clip_id: z.string(),
    property: z.enum(['x', 'y', 'scale', 'rotation', 'opacity']),
    keys: z
      .array(z.object({ time_sec: z.number().min(0), value: z.number() }))
      .min(1)
      .max(20),
  }),
  outputSchema: result,
})

export const beatSyncDef = toolDefinition({
  name: 'sync_to_beat',
  description: 'Detect the beat of the music track and trim main-track clips so every cut lands on a beat.',
  inputSchema: z.object({ every_n_beats: z.number().int().min(1).max(8).default(1) }),
  outputSchema: result,
})

export const duckMusicDef = toolDefinition({
  name: 'duck_music',
  description: 'Lower the music automatically while someone is speaking (audio ducking).',
  inputSchema: z.object({
    level: z.number().min(0).max(1).default(0.25).meta({ description: 'Music volume under speech' }),
  }),
  outputSchema: result,
})

export const smartReframeDef = toolDefinition({
  name: 'smart_reframe',
  description:
    'Crop a clip to fill the frame and pan to follow the person/face (use after changing aspect ratio, e.g. 16:9 footage in a 9:16 video). Without clip_id it reframes every main-track video clip.',
  inputSchema: z.object({ clip_id: z.string().optional() }),
  outputSchema: result,
})

export const removeBackgroundDef = toolDefinition({
  name: 'remove_background',
  description:
    'Cut the person out of a clip (on-device AI segmentation) or key out a green/blue screen. mode "none" restores the background.',
  inputSchema: z.object({
    clip_id: z.string(),
    mode: z.enum(['remove', 'green-screen', 'blue-screen', 'none']).default('remove'),
  }),
  outputSchema: result,
})

export const setBlendDef = toolDefinition({
  name: 'set_blend',
  description: 'Set how a clip blends with what is below it (for overlays): normal, multiply, screen, overlay, etc.',
  inputSchema: z.object({ clip_id: z.string(), blend: z.enum(BLEND_MODES) }),
  outputSchema: result,
})

export const updateClipDef = toolDefinition({
  name: 'update_clip',
  description:
    'Change an existing clip (text, sticker, video): move it in time, change its length, or place/size it on screen. Use this to fix something you added instead of adding another copy.',
  inputSchema: z.object({
    clip_id: z.string(),
    start_sec: sec('New start on the timeline').optional(),
    duration_sec: z.number().positive().optional(),
    position: z.enum(['top', 'middle', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right']).optional(),
    scale: z.number().min(0.1).max(4).optional().meta({ description: '1 = original size' }),
    text: z.string().optional().meta({ description: 'New text (text clips only)' }),
  }),
  outputSchema: result,
})

export const deleteClipsDef = toolDefinition({
  name: 'delete_clips',
  description:
    'Delete clips by id (e.g. a duplicate sticker or a wrong title). Video clips on the main track close the gap.',
  inputSchema: z.object({ clip_ids: z.array(z.string()).min(1) }),
  outputSchema: result,
})

export const addBrollDef = toolDefinition({
  name: 'add_broll',
  description:
    'Lay B-roll from the workspace library over the video at moments where a library clip illustrates what is being said (needs a transcript/captions).',
  inputSchema: z.object({ max: z.number().int().min(1).max(10).default(4) }),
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
  applyFilterDef,
  addEffectDef,
  addTransitionDef,
  addStickerDef,
  soundDesignDef,
  addSoundEffectDef,
  addMotionGraphicDef,
  editMotionGraphicDef,
  animateClipDef,
  keyframeDef,
  beatSyncDef,
  duckMusicDef,
  smartReframeDef,
  removeBackgroundDef,
  setBlendDef,
  updateClipDef,
  deleteClipsDef,
  addBrollDef,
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
- Looks: filters set the colour grade, effects add texture/motion, transitions go at cuts, stickers and text animations add energy. Keep it tasteful unless asked otherwise.
- For vertical versions of landscape footage: set_aspect_ratio then smart_reframe.
- Sound: sound_design adds effects that follow the picture (run it again after changing graphics or transitions); add_sound_effect places one sound at a moment.
- Motion graphics (add_motion_graphic) explain visually, for any topic: pick by the shape of the idea (a figure → stat, a process → steps, a comparison → compare, several points → icon-list, a key line → quote, numbers → chart, a question → question, a goal → progress, otherwise a composed card). Fill them with the script's own details. Use brand logos only for apps the user or the video names; never set colours unless asked.
- To fix something you already added (wrong time, place or text), use update_clip or delete_clips on its id. Never add a second copy to correct the first.
- If something can't be done with the tools, say so plainly and suggest the closest alternative.`
