/**
 * Least-recently-used cache with a cost budget (count, bytes…). Entries used within `keepMs`
 * are never evicted, so a frame that needs more than the budget (many overlapping clips)
 * goes over it briefly instead of thrashing; the next touch brings it back under.
 */
export class LruBudget<K, V> {
  private map = new Map<K, { value: V; cost: number; usedAt: number }>()
  private total = 0

  constructor(
    private budget: number,
    private onEvict: (value: V, key: K) => void = () => {},
    private keepMs = 2000,
    private now: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  ) {}

  get size() {
    return this.map.size
  }

  get cost() {
    return this.total
  }

  get(key: K): V | undefined {
    const e = this.map.get(key)
    if (!e) return undefined
    e.usedAt = this.now()
    this.map.delete(key)
    this.map.set(key, e)
    return e.value
  }

  has(key: K) {
    return this.map.has(key)
  }

  set(key: K, value: V, cost = 1) {
    const old = this.map.get(key)
    if (old) {
      this.total -= old.cost
      this.map.delete(key)
    }
    this.map.set(key, { value, cost, usedAt: this.now() })
    this.total += cost
    this.trim()
  }

  /** Change an entry's cost (e.g. once an async image has loaded and its size is known). */
  resize(key: K, cost: number) {
    const e = this.map.get(key)
    if (!e) return
    this.total += cost - e.cost
    e.cost = cost
    this.trim()
  }

  delete(key: K) {
    const e = this.map.get(key)
    if (!e) return false
    this.total -= e.cost
    this.map.delete(key)
    return true
  }

  keys() {
    return this.map.keys()
  }

  values() {
    return [...this.map.values()].map((e) => e.value)
  }

  clear() {
    this.map.clear()
    this.total = 0
  }

  private trim() {
    if (this.total <= this.budget) return
    const cutoff = this.now() - this.keepMs
    for (const [k, e] of this.map) {
      if (this.total <= this.budget) break
      if (e.usedAt > cutoff) continue
      this.map.delete(k)
      this.total -= e.cost
      this.onEvict(e.value, k)
    }
  }
}
