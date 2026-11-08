import { emptyProject } from '@frameloom/schema'
import { describe, expect, it } from 'vitest'
import { GLYPH_EXAMPLES, keepNamedLogos, motionSize, parseMotionParams, resolveGlyph, searchGlyphs } from './index'
import { countUp, parseFigure } from './kit'

describe('icons for any topic', () => {
  it('resolves exact, former, loose and everyday names; nothing for nonsense', () => {
    expect(resolveGlyph('icon:users')).toBe('users')
    expect(resolveGlyph('smile')).toBeTruthy() // a former name
    expect(resolveGlyph('graduation')).toBe('graduation-cap')
    expect(resolveGlyph('money')).toBe('banknote')
    expect(resolveGlyph('Team')).toBe('users')
    expect(resolveGlyph('gym workout')).toBe('dumbbell')
    expect(resolveGlyph('qwxzz')).toBeNull()
    for (const n of GLYPH_EXAMPLES.split(', ')) expect(resolveGlyph(n)).not.toBeNull()
  })

  it('search finds icons by word', () => {
    expect(searchGlyphs('heart')).toContain('heart')
    expect(searchGlyphs('', 36)).toHaveLength(36)
  })

  it('general icons are never stripped as unnamed brands; unnamed brands still are', () => {
    const p = keepNamedLogos(
      'icon-list',
      {
        items: [
          { icon: 'icon:users', text: 'Team' },
          { icon: 'moon', text: 'Sleep' },
          { icon: 'tiktok', text: 'x' },
        ],
      },
      'a video about sleep',
    ) as { items: { icon: string }[] }
    expect(p.items.map((i) => i.icon)).toEqual(['icon:users', 'moon', ''])
  })
})

describe('figures count up', () => {
  it('keeps prefix, suffix, decimals and separators', () => {
    expect(parseFigure('$1.2M')).toMatchObject({ pre: '$', n: 1.2, post: 'M', dp: 1 })
    expect(countUp('92%', 0.5)).toBe('46%')
    expect(countUp('10,000+', 0.5)).toBe('5,000+')
    expect(countUp('$1.2M', 1)).toBe('$1.2M')
    expect(countUp('Free', 0.3)).toBe('Free')
  })
})

describe('custom card', () => {
  const p = emptyProject('p', 'x', '9:16')
  const size = (params: unknown) => motionSize(p, { template: 'card', params: parseMotionParams('card', params) })
  it('a row is wider than a stack and grows with the blocks', () => {
    const blocks = [
      { type: 'icon', icon: 'icon:clock' },
      { type: 'heading', text: 'Flexible hours' },
    ]
    const stack = size({ layout: 'stack', blocks })
    const more = size({
      layout: 'stack',
      blocks: [...blocks, { type: 'text', text: 'A longer line of supporting text here' }],
    })
    expect(more.h).toBeGreaterThan(stack.h)
    expect(size({ layout: 'row', blocks }).w).toBeGreaterThan(stack.w)
  })
  it('bad blocks fall back instead of failing', () => {
    const pr = parseMotionParams('card', { layout: 'zigzag', blocks: [{ type: 'hologram', text: 'Hi' }, 7] }) as {
      layout: string
      blocks: { type: string; text: string }[]
    }
    expect(pr.layout).toBe('stack')
    expect(pr.blocks).toEqual([{ type: 'text', text: 'Hi', icon: '' }])
  })
})

describe('figures must be stated', () => {
  it('reads numbers in digits and in words', async () => {
    const { statedNumbers } = await import('./figures')
    const n = statedNumbers(
      'Ninety-two percent stay. Just thirty-nine dollars, $1.2M saved, 10,000+ users, two hundred and fifty steps, 3 of 5 done',
    )
    for (const x of [92, 39, 1.2, 1_200_000, 10_000, 250, 3, 5]) expect(n.has(x)).toBe(true)
  })
  it('drops a big number, progress or chart whose figures nobody said', async () => {
    const { figuresGrounded } = await import('./index')
    const said = 'Ninety-two percent of new hires stay. Pre-orders are thirty-nine dollars. 3 of 5 courses done.'
    expect(figuresGrounded('stat', { value: '92%' }, said)).toBe(true)
    expect(figuresGrounded('stat', { value: '$39' }, said)).toBe(true)
    expect(figuresGrounded('stat', { value: '100%' }, said)).toBe(false)
    expect(figuresGrounded('progress', { value: 60 }, said)).toBe(true)
    expect(figuresGrounded('progress', { value: 80 }, said)).toBe(false)
    expect(
      figuresGrounded(
        'chart',
        {
          bars: [
            { label: 'a', value: 92 },
            { label: 'b', value: 7 },
          ],
        },
        said,
      ),
    ).toBe(true)
    expect(
      figuresGrounded(
        'chart',
        {
          bars: [
            { label: 'a', value: 11 },
            { label: 'b', value: 7 },
          ],
        },
        said,
      ),
    ).toBe(false)
    expect(figuresGrounded('checklist', { items: ['x'] }, said)).toBe(true)
  })
})
