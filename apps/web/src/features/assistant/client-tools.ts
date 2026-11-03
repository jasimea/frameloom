import {
  addText,
  clipEnd,
  projectDuration,
  setAspect,
  setSpeed,
  splitAt,
  timelineWords,
  updateClip,
} from '@frameloom/engine'
import type { CaptionStyle, Project } from '@frameloom/schema'
import { aspectOf } from '@frameloom/schema'
import { clientTools } from '@tanstack/ai-client'
import type { Draft } from 'immer'
import type { EditorController } from '@/features/editor/controller'
import {
  addCaptionsDef,
  addFadeDef,
  addTextDef,
  adjustColorDef,
  deleteRangeDef,
  getTimelineDef,
  removeFillersDef,
  removeSilencesDef,
  seekDef,
  setAspectDef,
  setSpeedDef,
  setVolumeDef,
  splitAtDef,
  styleCaptionsDef,
  trimToDurationDef,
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
        ]
          .filter(Boolean)
          .join(', ')
        return `[${c.id}] ${a?.kind ?? 'media'} "${a?.name ?? '?'}" ${span}${extra ? ` (${extra})` : ''}`
      }
      if (c.type === 'text') return `[${c.id}] text "${c.text.slice(0, 60)}" ${span}`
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

const ok = (summary: string) => ({ ok: true, summary })
const fail = (summary: string) => ({ ok: false, summary })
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
  const apply = <T>(l: string, fn: (d: Draft<Project>) => T) => ed.history.apply(label(l), fn, 'ai')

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
        const fontSize = Math.round(W * (i.kind === 'title' ? 0.085 : i.kind === 'subtitle' ? 0.055 : 0.04))
        const y = i.position === 'top' ? -H * 0.32 : i.position === 'middle' ? 0 : H * 0.22
        apply(`Add text "${i.text.slice(0, 24)}"`, (d) =>
          addText(d, {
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
          }),
        )
        return ok(`Added "${i.text}" at ${i.start_sec}s`)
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
  )
}
