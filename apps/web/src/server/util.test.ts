import { describe, expect, it } from 'vitest'
import { slugify, uid } from './util'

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
