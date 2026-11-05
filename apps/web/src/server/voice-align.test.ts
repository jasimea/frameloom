import { describe, expect, it } from 'vitest'
import { alignmentWords } from './voice-align'

describe('alignmentWords', () => {
  it('turns ElevenLabs character timings into word timings', () => {
    const text = 'Hi there,  you'
    const chars = [...text]
    const starts = chars.map((_, i) => i * 0.1)
    const ends = chars.map((_, i) => i * 0.1 + 0.08)
    expect(
      alignmentWords({ characters: chars, character_start_times_seconds: starts, character_end_times_seconds: ends }),
    ).toEqual([
      ['Hi', 0, 180_000],
      ['there,', 300_000, 880_000],
      ['you', 1_100_000, 1_380_000],
    ])
  })

  it('handles empty input', () => {
    expect(
      alignmentWords({ characters: [], character_start_times_seconds: [], character_end_times_seconds: [] }),
    ).toEqual([])
  })
})
