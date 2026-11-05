import type { TranscriptWord } from '@frameloom/schema'

/** ElevenLabs character alignment → word timings (µs). */
export function alignmentWords(a: {
  characters: string[]
  character_start_times_seconds: number[]
  character_end_times_seconds: number[]
}): TranscriptWord[] {
  const out: TranscriptWord[] = []
  let word = ''
  let start = 0
  let end = 0
  a.characters.forEach((ch, i) => {
    if (/\s/.test(ch)) {
      if (word) out.push([word, Math.round(start * 1e6), Math.round(end * 1e6)])
      word = ''
      return
    }
    if (!word) start = a.character_start_times_seconds[i] ?? end
    word += ch
    end = a.character_end_times_seconds[i] ?? start
  })
  if (word) out.push([word, Math.round(start * 1e6), Math.round(end * 1e6)])
  return out
}
