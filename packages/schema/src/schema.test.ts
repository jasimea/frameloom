import { describe, expect, it } from 'vitest'
import { ASPECTS, aspectOf, emptyProject, parseProject, sec, US } from './index'

describe('schema', () => {
  it('creates valid empty projects for every aspect', () => {
    for (const k of Object.keys(ASPECTS) as (keyof typeof ASPECTS)[]) {
      const p = emptyProject('id', 'Name', k)
      expect(parseProject(p)).toEqual(p)
      expect(aspectOf(p.canvas)).toBe(k)
    }
  })
  it('converts seconds to integer microseconds', () => {
    expect(sec(1.5)).toBe(1.5 * US)
    expect(Number.isInteger(sec(0.3333))).toBe(true)
  })
  it('rejects invalid documents', () => {
    expect(() => parseProject({ version: 1, id: 'x' })).toThrow()
    const p = emptyProject('id', 'Name')
    expect(() => parseProject({ ...p, canvas: { ...p.canvas, fps: 0 } })).toThrow()
  })
  it('detects custom aspect ratios', () => {
    expect(aspectOf({ width: 1000, height: 700 })).toBe('custom')
  })
})
