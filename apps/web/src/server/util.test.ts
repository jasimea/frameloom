import { describe, expect, it } from 'vitest'
import { extractJson, slugify, uid } from './util'

describe('util', () => {
  it('makes url-safe slugs', () => {
    expect(slugify('Sam Lee’s Café!')).toBe('sam-lees-cafe')
    expect(slugify('   ')).toBe('studio')
  })
  it('creates unique ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => uid()))
    expect(ids.size).toBe(1000)
    expect(uid()).toHaveLength(21)
  })
})

describe('extractJson', () => {
  it('reads plain, fenced and chatty JSON replies', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 })
    expect(extractJson('Sure! ```json\n{"a":[1,2]}\n``` hope that helps')).toEqual({ a: [1, 2] })
    expect(extractJson('Here you go: {"lines":["x"]} — done')).toEqual({ lines: ['x'] })
    expect(extractJson('[{"x":1}]')).toEqual([{ x: 1 }])
    expect(() => extractJson('no json here')).toThrow()
  })
})
