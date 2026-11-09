import {
  addEffect,
  addMotion,
  addSoundDesign,
  addSticker,
  addText,
  clipEnd,
  cutsIn,
  DEFAULT_TRANSITION_US,
  deleteClips,
  EMOJI_STICKERS,
  findClip,
  fitOverlay,
  MOTION_TEMPLATE_IDS,
  motionTemplate,
  moveClip,
  overlayCuts,
  parseMotionParams,
  placeSound,
  projectDuration,
  pruneTracks,
  removeEffect,
  removeSoundDesign,
  SHAPE_STICKERS,
  setAnimation,
  setAspect,
  setBlend,
  setFilter,
  setKeyframe,
  setOverlayTransitionAll,
  setSpeed,
  setTransition,
  setTransitionAll,
  soundEffect,
  splitAt,
  timelineWords,
  trimEnd,
  updateClip,
} from '@frameloom/engine'
import type { CaptionStyle, Project } from '@frameloom/schema'
import { aspectOf } from '@frameloom/schema'
import { clientTools } from '@tanstack/ai-client'
import type { Draft } from 'immer'
import type { EditorController } from '@/features/editor/controller'
import {
  addBrollDef,
  addCaptionsDef,
  addEffectDef,
  addFadeDef,
  addMotionGraphicDef,
  addSoundEffectDef,
  addStickerDef,
  addTextDef,
  addTransitionDef,
  adjustColorDef,
  animateClipDef,
  applyFilterDef,
  beatSyncDef,
  deleteClipsDef,
  deleteRangeDef,
  duckMusicDef,
  editMotionGraphicDef,
  getTimelineDef,
  keyframeDef,
  removeBackgroundDef,
  removeFillersDef,
  removeSilencesDef,
  seekDef,
  setAspectDef,
  setBlendDef,
  setSpeedDef,
  setVolumeDef,
  smartReframeDef,
  soundDesignDef,
  splitAtDef,
  styleCaptionsDef,
  trimToDurationDef,
  updateClipDef,
} from './tools'

const s = (us: number) => (us / 1e6).toFixed(2).replace(/\.?0+$/, '')
const US = (sec: number) => Math.round(sec * 1e6)

/** Compact, model-friendly description of the open project. */
export function describeProject(doc: Project, opts: { time: number; selection: string[] }) {
  const lines: string[] = []
  const dur = projectDuration(doc)
  lines.push(
    `Canvas ${doc.canvas.width}x${doc.canvas.height} (${aspectOf(doc.canvas)}), ${doc.canvas.fps} fps. Length ${s(dur)}s. Playhead ${s(opts.time)}s.` +
      (opts.selection.length ? ` Selected clips: ${opts.selection.join(', ')}.` : ''),
  )
  if (doc.brand)
    lines.push(
      `Brand kit "${doc.brand.name}": colours ${doc.brand.colors.join(', ') || 'none'}; fonts ${doc.brand.headingFont} / ${doc.brand.bodyFont}.` +
        (doc.brand.voice ? ` Brand voice (match it in any text you write): ${doc.brand.voice.slice(0, 400)}` : ''),
    )
  lines.push('Tracks (bottom to top):')
  for (const t of doc.tracks) {
    if (t.kind === 'caption') {
      lines.push(
        `- Captions: ${t.clips.length} captions, style ${doc.captionStyle.preset}, ${doc.captionStyle.position}`,
      )
      continue
    }
    const clips = t.clips.map((c) => {
      const span = `${s(c.start)}–${s(clipEnd(c))}s`
      if (c.type === 'media') {
        const a = doc.assets[c.assetId]
        const extra = [
          c.speed !== 1 ? `speed ${c.speed}` : '',
          c.volume !== 1 ? `volume ${c.volume}` : '',
          a?.hasAudio ? '' : 'no audio',
          c.filter ? `filter ${c.filter.id}` : '',
          c.effects.length ? `effects ${c.effects.map((e) => e.kind).join('+')}` : '',
          c.transition ? `transition-in ${c.transition.kind}` : '',
          c.fill ? 'reframed' : '',
          c.background ? `background ${c.background.mode}` : '',
          c.volumeEnvelope.length ? 'ducked' : '',
        ]
          .filter(Boolean)
          .join(', ')
        return `[${c.id}] ${a?.kind ?? 'media'} "${a?.name ?? '?'}" ${span}${extra ? ` (${extra})` : ''}`
      }
      if (c.type === 'text') return `[${c.id}] text "${c.text.slice(0, 60)}" ${span}`
      if (c.type === 'sticker') return `[${c.id}] sticker ${c.sticker} ${span}`
      if (c.type === 'motion') {
        const pr = JSON.stringify(c.params)
        return `[${c.id}] motion graphic ${c.template} ${span} params ${pr.length > 300 ? `${pr.slice(0, 300)}…` : pr}`
      }
      return `[${c.id}] ${span}`
    })
    lines.push(`- ${t.name} (${t.kind}${t.muted ? ', muted' : ''}): ${clips.length ? clips.join('; ') : 'empty'}`)
  }
  const words = timelineWords(doc)
  if (words.length) {
    lines.push('Transcript (timeline seconds):')
    let line = ''
    let lineStart = words[0]!.start
    const out: string[] = []
    for (const w of words) {
      if (!line) lineStart = w.start
      line += `${w.text} `
      if (/[.!?]$/.test(w.text) || line.length > 160) {
        out.push(`[${s(lineStart)}] ${line.trim()}`)
        line = ''
      }
    }
    if (line) out.push(`[${s(lineStart)}] ${line.trim()}`)
    lines.push(out.join('\n').slice(0, 14_000))
  } else {
    const untranscribed = doc.tracks.some((t) =>
      t.clips.some((c) => c.type === 'media' && doc.assets[c.assetId]?.hasAudio),
    )
    lines.push(
      untranscribed
        ? 'No transcript yet (add_captions or remove_filler_words will transcribe).'
        : 'No speech on the timeline.',
    )
  }
  return lines.join('\n')
}

const ok = (summary: string, clip_id?: string) => ({ ok: true, summary, ...(clip_id ? { clip_id } : {}) })
const fail = (summary: string) => ({ ok: false, summary })

/** Screen offsets for named positions (project pixels from centre). */
function placeAt(position: string, W: number, H: number) {
  return {
    x: Math.round(position.includes('left') ? -W * 0.28 : position.includes('right') ? W * 0.28 : 0),
    y: Math.round(position.startsWith('top') ? -H * 0.3 : position.startsWith('bottom') ? H * 0.22 : 0),
  }
}
const label = (t: string) => `AI: ${t}`

function captionPatch(i: {
  style?: string
  highlight_color?: string
  position?: string
  words_per_line?: number
  uppercase?: boolean
}) {
  const p: Partial<CaptionStyle> = {}
  if (i.style) p.preset = i.style as CaptionStyle['preset']
  if (i.highlight_color && /^#[0-9a-f]{3,8}$/i.test(i.highlight_color)) p.highlight = i.highlight_color
  if (i.position) p.position = i.position as CaptionStyle['position']
  if (i.words_per_line) p.wordsPerLine = i.words_per_line
  if (i.uppercase !== undefined) p.uppercase = i.uppercase
  return p
}

/**
 * Browser implementations of every editing tool, bound to one editor.
 * `settle` waits for the current stream to finish before a result is reported: TanStack AI 1.0.1
 * only resumes a run if the client-tool result arrives after the run's interrupt was received.
 */
export function createEditorTools(ed: EditorController, settle: () => Promise<void> = async () => {}) {
  const after =
    <I, O>(fn: (input: I) => O | Promise<O>) =>
    async (input: I): Promise<O> => {
      const out = await fn(input)
      await settle()
      return out
    }
  const apply = <T>(l: string, fn: (d: Draft<Project>) => T) => {
    const r = ed.history.apply(label(l), fn, 'ai')
    void ed.player?.renderExact()
    return r
  }
  /** Run controller methods with their edits labelled as AI changes. */
  const asAi = async <T>(fn: () => Promise<T>) => {
    ed.aiActive = true
    try {
      return await fn()
    } finally {
      ed.aiActive = false
    }
  }
  const mainClips = () =>
    (ed.doc.tracks.find((t) => t.kind === 'video')?.clips ?? []).filter(
      (c) => c.type === 'media' && ed.doc.assets[c.assetId]?.kind !== 'audio',
    )
  const targets = (ids?: string[]) => (ids?.length ? ids : mainClips().map((c) => c.id))
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

  return clientTools(
    getTimelineDef.client(
      after(() => {
        const { time, selection } = ed.ui.getState()
        return { timeline: describeProject(ed.doc, { time, selection }) }
      }),
    ),
    splitAtDef.client(
      after(({ time_sec }) => {
        const n = apply('Split', (d) => splitAt(d, US(time_sec))).length
        return n ? ok(`Split ${n} clip${n > 1 ? 's' : ''} at ${time_sec}s`) : fail(`Nothing to split at ${time_sec}s`)
      }),
    ),
    deleteRangeDef.client(
      after(({ start_sec, end_sec }) => {
        if (end_sec <= start_sec) return fail('End must be after start')
        const removed = ed.removeRanges(
          [{ start: US(start_sec), end: US(end_sec) }],
          label(`Cut ${start_sec}–${end_sec}s`),
        )
        return ok(`Cut ${s(removed)}s (${start_sec}–${end_sec}s)`)
      }),
    ),
    trimToDurationDef.client(
      after(({ seconds, from_sec }) => {
        const dur = projectDuration(ed.doc)
        const from = US(from_sec ?? 0)
        const to = from + US(seconds)
        const ranges = [...(from > 0 ? [{ start: 0, end: from }] : []), ...(to < dur ? [{ start: to, end: dur }] : [])]
        if (!ranges.length) return ok(`Already ${s(dur)}s or shorter`)
        ed.removeRanges(ranges, label(`Trim to ${seconds}s`))
        return ok(`Trimmed to ${s(projectDuration(ed.doc))}s, keeping ${from_sec ?? 0}–${(from_sec ?? 0) + seconds}s`)
      }),
    ),
    removeSilencesDef.client(
      after(async () => {
        const ranges = await ed.findSilences()
        if (!ranges.length) return ok('No long silences found')
        const removed = ed.removeRanges(ranges, label(`Remove ${ranges.length} silences`))
        return ok(`Removed ${ranges.length} silences (−${s(removed)}s)`)
      }),
    ),
    removeFillersDef.client(
      after(async () => {
        if (ed.untranscribed().length) await ed.generateCaptions({ language: null, model: 'base', captions: false })
        const r = ed.removeFillers()
        return r.count
          ? ok(`Removed ${r.count} filler word${r.count === 1 ? '' : 's'} (−${s(r.removed)}s)`)
          : ok('No filler words found')
      }),
    ),
    addCaptionsDef.client(
      after(async (i) => {
        const n = await ed.generateCaptions({ language: i.language ?? null, model: 'base' })
        if (!n) return fail(ed.ui.getState().captionJob.message ?? 'No speech found to caption')
        const patch = captionPatch(i)
        if (Object.keys(patch).length)
          ed.history.apply(label('Caption style'), (d) => void Object.assign(d.captionStyle, patch), 'ai')
        return ok(`Added ${n} captions${i.style ? ` in ${i.style}` : ''}`)
      }),
    ),
    styleCaptionsDef.client(
      after((i) => {
        if (!ed.doc.tracks.some((t) => t.kind === 'caption')) return fail('There are no captions yet; use add_captions')
        ed.history.apply(label('Caption style'), (d) => void Object.assign(d.captionStyle, captionPatch(i)), 'ai')
        return ok('Updated caption style')
      }),
    ),
    addTextDef.client(
      after((i) => {
        const W = ed.doc.canvas.width
        const H = ed.doc.canvas.height
        const fontSize = Math.round(
          Math.min(W, H) * (i.kind === 'title' ? 0.085 : i.kind === 'subtitle' ? 0.055 : 0.04),
        )
        const y = i.position === 'top' ? -H * 0.32 : i.position === 'middle' ? 0 : H * 0.22
        const textId = apply(`Add text "${i.text.slice(0, 24)}"`, (d) => {
          const tid = addText(d, {
            text: i.text,
            at: US(i.start_sec),
            duration: US(i.duration_sec ?? 3),
            y: Math.round(y),
            style: {
              fontSize,
              fontWeight: i.kind === 'body' ? 500 : 800,
              ...(i.color ? { color: i.color } : {}),
              ...(i.highlight_box ? { background: i.highlight_box, color: i.color ?? '#0a0a0a' } : {}),
            },
          })
          fitOverlay(d, findClip(d, tid)!.clip)
          return tid
        })
        return ok(`Added "${i.text}" at ${i.start_sec}s`, textId)
      }),
    ),
    setAspectDef.client(
      after(({ ratio }) => {
        apply(`Aspect ${ratio}`, (d) => setAspect(d, ratio))
        return ok(`Changed the canvas to ${ratio}`)
      }),
    ),
    setSpeedDef.client(
      after(({ clip_id, speed }) => {
        if (!ed.doc.tracks.some((t) => t.clips.some((c) => c.id === clip_id && c.type === 'media')))
          return fail(`No media clip ${clip_id}`)
        apply(`Speed ${speed}×`, (d) => setSpeed(d, clip_id, speed))
        return ok(`Set ${clip_id} to ${speed}×`)
      }),
    ),
    setVolumeDef.client(
      after(({ target, volume }) => {
        const ids = ed.doc.tracks.flatMap((t) =>
          t.clips
            .filter((c) =>
              target === 'music'
                ? t.kind === 'audio' && c.type === 'media'
                : target === 'voice'
                  ? t.kind === 'video' && c.type === 'media'
                  : c.id === target,
            )
            .map((c) => c.id),
        )
        if (!ids.length) return fail(`Nothing matches "${target}"`)
        apply(`Volume ${Math.round(volume * 100)}%`, (d) => {
          for (const id of ids) updateClip(d, id, { volume })
        })
        return ok(`Set volume to ${Math.round(volume * 100)}% on ${ids.length} clip${ids.length > 1 ? 's' : ''}`)
      }),
    ),
    adjustColorDef.client(
      after(({ clip_id, ...adj }) => {
        const ids = clip_id
          ? [clip_id]
          : ed.doc.tracks.flatMap((t) =>
              t.clips.filter((c) => c.type === 'media' && ed.doc.assets[c.assetId]?.kind !== 'audio').map((c) => c.id),
            )
        if (!ids.length) return fail('No video clips to adjust')
        const adjust = Object.fromEntries(Object.entries(adj).filter(([, v]) => v !== undefined))
        apply('Adjust color', (d) => {
          for (const id of ids) updateClip(d, id, { adjust })
        })
        return ok(`Adjusted color on ${ids.length} clip${ids.length > 1 ? 's' : ''}`)
      }),
    ),
    addFadeDef.client(
      after(({ clip_id, fade_in_sec, fade_out_sec }) => {
        const main = ed.doc.tracks.find((t) => t.kind === 'video')?.clips ?? []
        const targets = clip_id ? [{ id: clip_id, fadeIn: fade_in_sec, fadeOut: fade_out_sec }] : []
        if (!clip_id && main.length) {
          targets.push({ id: main[0]!.id, fadeIn: fade_in_sec, fadeOut: main.length === 1 ? fade_out_sec : 0 })
          if (main.length > 1) targets.push({ id: main.at(-1)!.id, fadeIn: 0, fadeOut: fade_out_sec })
        }
        if (!targets.length) return fail('No clip to fade')
        apply('Fade', (d) => {
          for (const t of targets)
            updateClip(d, t.id, {
              ...(t.fadeIn ? { fadeIn: US(t.fadeIn) } : {}),
              ...(t.fadeOut ? { fadeOut: US(t.fadeOut) } : {}),
            })
        })
        return ok(`Added fades${clip_id ? ` to ${clip_id}` : ' at the start and end'}`)
      }),
    ),
    seekDef.client(
      after(({ time_sec }) => {
        ed.seek(US(time_sec))
        return ok(`Moved the playhead to ${time_sec}s`)
      }),
    ),
    applyFilterDef.client(
      after(({ filter, intensity = 0.8, clip_ids }) => {
        const ids = targets(clip_ids)
        if (!ids.length) return fail('No video clips to filter')
        const n = apply(filter === 'none' ? 'Remove filter' : `Filter ${filter}`, (d) =>
          setFilter(d, ids, filter === 'none' ? null : { id: filter, intensity }),
        )
        return n
          ? ok(
              filter === 'none'
                ? `Removed filters from ${plural(n, 'clip')}`
                : `Applied ${filter} to ${plural(n, 'clip')}`,
            )
          : fail('Those clips are not video or images')
      }),
    ),
    addEffectDef.client(
      after(({ effect, intensity = 0.6, clip_ids }) => {
        const ids = targets(clip_ids)
        if (!ids.length) return fail('No video clips for effects')
        apply(intensity > 0 ? `Effect ${effect}` : `Remove ${effect}`, (d) => {
          for (const id of ids) {
            if (intensity > 0) addEffect(d, id, effect, intensity)
            else {
              const c = findClip(d, id)?.clip
              const fx = c?.type === 'media' ? c.effects.find((e) => e.kind === effect) : undefined
              if (fx) removeEffect(d, id, fx.id)
            }
          }
        })
        return ok(intensity > 0 ? `Added ${effect} to ${plural(ids.length, 'clip')}` : `Removed ${effect}`)
      }),
    ),
    addTransitionDef.client(
      after(({ transition, duration_sec = 0.5, clip_id, target }) => {
        const kind = transition === 'none' ? null : transition
        const dur = US(duration_sec) || DEFAULT_TRANSITION_US
        if (clip_id) {
          const done = apply(kind ? `Transition ${kind}` : 'Remove transition', (d) =>
            setTransition(d, clip_id, kind ? { kind, duration: dur } : null),
          )
          return done
            ? ok(kind ? `Added a ${kind} transition` : 'Removed the transition')
            : fail(`${clip_id} does not start at a cut`)
        }
        const videoCuts = cutsIn(ed.doc).length
        const graphicCuts = overlayCuts(ed.doc).length
        const on = target ?? (videoCuts ? 'video' : 'graphics')
        if (on === 'video' && !videoCuts) return fail('There are no cuts between touching clips on the main track')
        if (on === 'graphics' && !graphicCuts)
          return fail('No graphics or titles touch one another (each needs to start where the one before ends)')
        const n = apply(kind ? `Transitions ${kind}` : 'Remove transitions', (d) =>
          on === 'graphics' ? setOverlayTransitionAll(d, kind, dur) : setTransitionAll(d, kind, dur),
        )
        const what = on === 'graphics' ? 'graphic cut' : 'cut'
        return ok(kind ? `Added ${kind} at ${plural(n, what)}` : `Removed transitions from ${plural(n, what)}`)
      }),
    ),
    soundDesignDef.client(
      after(({ action = 'add' }) => {
        if (action === 'remove') {
          apply('Remove sound design', (d) => removeSoundDesign(d as Project))
          return ok('Removed the sound design')
        }
        const n = apply('Add sound design', (d) => addSoundDesign(d as Project))
        return n
          ? ok(`Added ${plural(n, 'sound')} that follow the picture`)
          : fail('Nothing to put a sound on: add graphics, or transitions between clips, first')
      }),
    ),
    addSoundEffectDef.client(
      after(({ sound, start_sec }) => {
        const fx = soundEffect(sound)
        if (!fx) return fail(`Unknown sound ${sound}`)
        const id = apply(`Add ${fx.label.toLowerCase()}`, (d) =>
          placeSound(d as Project, fx, US(start_sec), 10 ** ((fx.levelDb ?? 0) / 20 - 0.3), 'Sound effects'),
        )
        return ok(`Added a ${fx.label.toLowerCase()} at ${start_sec}s`, id)
      }),
    ),
    addStickerDef.client(
      after(({ sticker, start_sec, duration_sec = 2.5, position = 'top-right', color }) => {
        const raw = sticker.trim()
        const shape = SHAPE_STICKERS.find(
          (x) => x.id === raw.toLowerCase() || x.label.toLowerCase() === raw.toLowerCase(),
        )
        const id = shape
          ? `shape:${shape.id}`
          : EMOJI_STICKERS.includes(raw) || /\p{Extended_Pictographic}/u.test(raw)
            ? `emoji:${raw}`
            : null
        if (!id)
          return fail(
            `Unknown sticker "${sticker}". Use an emoji or one of: ${SHAPE_STICKERS.map((x) => x.id).join(', ')}`,
          )
        const { x: px, y: py } = placeAt(position, ed.doc.canvas.width, ed.doc.canvas.height)
        const stickerId = apply('Add sticker', (d) => {
          const sid = addSticker(d, id, US(start_sec), {
            duration: US(duration_sec),
            x: px,
            y: py,
            color: color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : undefined,
          })
          // Fully on screen and off the captions.
          fitOverlay(d, findClip(d, sid)!.clip)
          return sid
        })
        return ok(`Added a ${shape?.label ?? raw} sticker at ${start_sec}s`, stickerId)
      }),
    ),
    addMotionGraphicDef.client(
      after(({ template, params, start_sec, duration_sec, position }) => {
        const t = motionTemplate(template)
        if (!t) return fail(`Unknown graphic "${template}". Use one of: ${MOTION_TEMPLATE_IDS.join(', ')}`)
        const H = ed.doc.canvas.height
        const id = apply(`Add ${t.label}`, (d) =>
          addMotion(d, template, US(start_sec), {
            duration: duration_sec ? US(duration_sec) : undefined,
            params,
            y: position === 'top' ? -Math.round(H * 0.25) : position === 'bottom' ? Math.round(H * 0.2) : 0,
          }),
        )
        return id ? ok(`Added a ${t.label.toLowerCase()} graphic at ${start_sec}s`, id) : fail('Could not add it')
      }),
    ),
    editMotionGraphicDef.client(
      after(({ clip_id, params }) => {
        const c = findClip(ed.doc, clip_id)?.clip
        if (c?.type !== 'motion') return fail(`No motion graphic ${clip_id}`)
        const label = motionTemplate(c.template)?.label ?? 'graphic'
        // Validate through the template so the AI can't store junk.
        const merged = parseMotionParams(c.template, { ...c.params, ...params })
        apply(`Edit ${label}`, (d) => {
          updateClip(d, clip_id, { params: merged })
          const now = findClip(d, clip_id)!.clip
          if (!now.keyframes.x?.length && !now.keyframes.y?.length) fitOverlay(d, now)
        })
        return ok(`Updated the ${label.toLowerCase()}`, clip_id)
      }),
    ),
    animateClipDef.client(
      after(({ clip_id, in: inKind, out, loop, duration_sec = 0.5 }) => {
        const c = findClip(ed.doc, clip_id)?.clip
        if (!c || c.type === 'caption') return fail(`No text, sticker or video clip ${clip_id}`)
        if (inKind === 'typewriter' && c.type !== 'text') return fail('Typewriter only works on text')
        const dur = US(duration_sec)
        apply('Animate', (d) =>
          setAnimation(d, clip_id, {
            ...(inKind ? { in: inKind === 'none' ? null : { kind: inKind, duration: dur } } : {}),
            ...(out ? { out: out === 'none' ? null : { kind: out, duration: dur } } : {}),
            ...(loop ? { loop: loop === 'none' ? null : { kind: loop, speed: 1 } } : {}),
          }),
        )
        return ok(`Animated ${clip_id}`)
      }),
    ),
    keyframeDef.client(
      after(({ clip_id, property, keys }) => {
        const c = findClip(ed.doc, clip_id)?.clip
        if (!c || c.type === 'caption') return fail(`No clip ${clip_id}`)
        apply(`Animate ${property}`, (d) => {
          for (const k of keys) setKeyframe(d, clip_id, property, US(k.time_sec) - c.start, k.value)
        })
        return ok(`Added ${plural(keys.length, 'keyframe')} for ${property}`)
      }),
    ),
    beatSyncDef.client(
      after(async ({ every_n_beats = 1 }) => {
        const r = await asAi(() => ed.beatSync(every_n_beats))
        if (r.error) return fail(r.error)
        return ok(r.changed ? `Synced ${plural(r.changed, 'cut')} to the beat` : 'Cuts were already on the beat')
      }),
    ),
    duckMusicDef.client(
      after(async ({ level = 0.25 }) => {
        const r = await asAi(() => ed.duckMusic(level))
        if (r.error) return fail(r.error)
        return ok(`Music now dips to ${Math.round(level * 100)}% under ${plural(r.ranges, 'stretch')} of speech`)
      }),
    ),
    smartReframeDef.client(
      after(async ({ clip_id }) => {
        const ids = clip_id ? [clip_id] : mainClips().map((c) => c.id)
        if (!ids.length) return fail('No video clips to reframe')
        let faces = 0
        for (const id of ids) {
          const r = await asAi(() => ed.smartReframe(id))
          if (r.error) return fail(r.error)
          faces += r.faces
        }
        return ok(
          faces
            ? `Reframed ${plural(ids.length, 'clip')} to follow the subject`
            : `Cropped ${plural(ids.length, 'clip')} to fill (no faces found, kept centred)`,
        )
      }),
    ),
    removeBackgroundDef.client(
      after(async ({ clip_id, mode = 'remove' }) => {
        const c = findClip(ed.doc, clip_id)?.clip
        if (c?.type !== 'media') return fail(`No video clip ${clip_id}`)
        await asAi(() =>
          ed.setBackground(
            clip_id,
            mode === 'none'
              ? null
              : mode === 'remove'
                ? { mode: 'remove', color: '#00ff00', similarity: 0.35 }
                : { mode: 'chroma', color: mode === 'blue-screen' ? '#0047bb' : '#00ff00', similarity: 0.35 },
          ),
        )
        return ok(
          mode === 'none'
            ? 'Restored the background'
            : mode === 'remove'
              ? 'Removed the background'
              : `Keyed out the ${mode}`,
        )
      }),
    ),
    setBlendDef.client(
      after(({ clip_id, blend }) => {
        if (!findClip(ed.doc, clip_id)) return fail(`No clip ${clip_id}`)
        apply(`Blend ${blend}`, (d) => setBlend(d, clip_id, blend))
        return ok(`Set ${clip_id} to ${blend}`)
      }),
    ),
    updateClipDef.client(
      after(({ clip_id, start_sec, duration_sec, position, scale, text }) => {
        const f = findClip(ed.doc, clip_id)
        if (!f) return fail(`No clip ${clip_id}`)
        if (text !== undefined && f.clip.type !== 'text') return fail('Only text clips have text')
        const changes: string[] = []
        let blocked = false
        apply('Update clip', (d) => {
          if (start_sec !== undefined) {
            if (moveClip(d, clip_id, US(start_sec))) changes.push(`moved to ${start_sec}s`)
            else blocked = true
          }
          if (duration_sec !== undefined) {
            const c = findClip(d, clip_id)!.clip
            trimEnd(d, clip_id, c.start + US(duration_sec))
            changes.push(`${duration_sec}s long`)
          }
          if (position) {
            updateClip(d, clip_id, { transform: placeAt(position, d.canvas.width, d.canvas.height) })
            changes.push(`placed ${position}`)
          }
          if (scale !== undefined) {
            updateClip(d, clip_id, { transform: { scale } })
            changes.push(`${Math.round(scale * 100)}% size`)
          }
          if (position || scale !== undefined) {
            const c = findClip(d, clip_id)?.clip
            if (c && (c.type === 'text' || c.type === 'sticker')) fitOverlay(d, c)
          }
          if (text !== undefined) {
            updateClip(d, clip_id, { text })
            changes.push(`text "${text}"`)
          }
        })
        if (blocked && !changes.length) return fail(`Can't move ${clip_id} there: another clip is in the way`)
        return changes.length ? ok(`Updated the clip: ${changes.join(', ')}`) : fail('Nothing to change')
      }),
    ),
    deleteClipsDef.client(
      after(({ clip_ids }) => {
        const ids = clip_ids.filter((id) => findClip(ed.doc, id))
        if (!ids.length) return fail('None of those clips exist')
        apply('Delete clips', (d) => {
          deleteClips(d, ids, true)
          pruneTracks(d)
        })
        ed.select([])
        return ok(`Deleted ${plural(ids.length, 'clip')}`)
      }),
    ),
    addBrollDef.client(
      after(async ({ max = 4 }) => {
        const mock = (() => {
          try {
            return localStorage.getItem('frameloom:ai') === 'mock'
          } catch {
            return false
          }
        })()
        const r = await asAi(() => ed.addBroll(max, mock))
        if ('error' in r && r.error) return fail(r.error)
        return r.added
          ? ok(`Added ${plural(r.added, 'B-roll clip')} from the library`)
          : fail('No free spots for B-roll')
      }),
    ),
  )
}
