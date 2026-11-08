import { parseFigure } from './kit'

/**
 * Numbers a text actually states, in digits ("92%", "$1.2M", "10,000") or in words ("ninety-two
 * percent", "thirty-nine dollars", "two hundred", "1.5 million"). Used to keep figure graphics to
 * the facts in the script: a graphic may not show a number nobody said.
 */
const SMALL: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  half: 0.5,
  once: 1,
  twice: 2,
  thrice: 3,
  dozen: 12,
}
const SCALE: Record<string, number> = {
  hundred: 100,
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
  k: 1e3,
  m: 1e6,
  b: 1e9,
}

export function statedNumbers(text: string): Set<number> {
  const out = new Set<number>()
  const add = (n: number) => {
    if (!Number.isFinite(n)) return
    out.add(Math.round(n * 1e6) / 1e6)
  }
  const t = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1')
  // Digits, with a following scale word or letter ("1.2 million", "$3k", "10x").
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(hundred|thousand|million|billion|k|m|b)?\b/g)) {
    const n = Number(m[1])
    add(n)
    if (m[2]) add(n * SCALE[m[2]]!)
  }
  // Words: "ninety-two", "two hundred and fifty", "three thousand".
  const words = t.replace(/-/g, ' ').split(/[^a-z]+/)
  let cur = -1
  let total = 0
  const flush = () => {
    if (cur >= 0) add(total + cur)
    cur = -1
    total = 0
  }
  for (const w of words) {
    if (w in SMALL) {
      const v = SMALL[w]!
      // "ninety two" → 92, "two hundred fifty" → 250; otherwise a new number starts.
      const joins =
        cur >= 0 && ((cur >= 20 && cur % 10 === 0 && cur < 100 && v < 10) || (cur >= 100 && cur % 100 === 0 && v < 100))
      if (joins) cur += v
      else {
        if (cur >= 0) add(total + cur)
        if (cur >= 0) total = 0
        cur = v
      }
    } else if (w in SCALE && w.length > 1 && cur >= 0) {
      if (w === 'hundred') cur *= 100
      else {
        total += cur * SCALE[w]!
        cur = 0
      }
    } else if (w === 'and' && cur >= 0) {
      // "two hundred and fifty"
    } else flush()
  }
  flush()
  return out
}

/** Is the figure in `value` ("92%", "$1.2M", "150") stated in `numbers`? Text without a number passes. */
export function figureStated(value: string | number, numbers: Set<number>): boolean {
  const f = typeof value === 'number' ? { n: value, post: '' } : parseFigure(String(value))
  if (!f) return true
  const scale = /^\s*(k|thousand)/i.test(f.post)
    ? 1e3
    : /^\s*(m|million)/i.test(f.post)
      ? 1e6
      : /^\s*(b|bn|billion)/i.test(f.post)
        ? 1e9
        : 1
  const want = [f.n, f.n * scale].map((n) => Math.round(n * 1e6) / 1e6)
  return want.some((n) => numbers.has(n))
}
