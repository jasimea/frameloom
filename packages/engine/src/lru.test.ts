import { describe, expect, it } from 'vitest'
import { LruBudget } from './lru'

function clock() {
  let t = 0
  return { now: () => t, tick: (ms: number) => (t += ms) }
}

describe('LruBudget', () => {
  it('evicts least recently used entries past the budget', () => {
    const c = clock()
    const evicted: string[] = []
    const lru = new LruBudget<string, number>(3, (_v, k) => evicted.push(k), 0, c.now)
    for (const k of ['a', 'b', 'c']) {
      lru.set(k, 1)
      c.tick(10)
    }
    lru.get('a') // a is now the most recent
    c.tick(10)
    lru.set('d', 1)
    expect(evicted).toEqual(['b'])
    expect([...lru.keys()]).toEqual(['c', 'a', 'd'])
  })

  it('budgets by cost, and resize re-checks', () => {
    const c = clock()
    const lru = new LruBudget<string, string>(100, () => {}, 0, c.now)
    lru.set('x', 'x', 60)
    c.tick(1)
    lru.set('y', 'y', 30)
    expect(lru.cost).toBe(90)
    c.tick(1)
    lru.resize('y', 50) // 110 > 100: x goes
    expect(lru.has('x')).toBe(false)
    expect(lru.cost).toBe(50)
  })

  it('never evicts what was used moments ago (soft cap instead of thrashing)', () => {
    const c = clock()
    const lru = new LruBudget<string, number>(2, () => {}, 2000, c.now)
    lru.set('a', 1)
    lru.set('b', 1)
    lru.set('c', 1)
    expect(lru.size).toBe(3)
    c.tick(2500)
    lru.get('c')
    lru.set('d', 1)
    expect([...lru.keys()].sort()).toEqual(['c', 'd'])
  })
})
