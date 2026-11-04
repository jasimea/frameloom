const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZabcdefghjkmnpqrstvwxyz'

export function uid(size = 21) {
  const bytes = crypto.getRandomValues(new Uint8Array(size))
  let out = ''
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return out
}

export function slugify(input: string) {
  return (
    input
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_-]+/g, '-')
      .slice(0, 40) || 'studio'
  )
}

/** Pull the first JSON object/array out of a model reply. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1]
  const src = (fenced ?? text).trim()
  try {
    return JSON.parse(src)
  } catch {
    const start = src.search(/[[{]/)
    if (start < 0) throw new Error('No JSON in the reply')
    const open = src[start]
    const close = open === '{' ? '}' : ']'
    const end = src.lastIndexOf(close)
    if (end <= start) throw new Error('No JSON in the reply')
    return JSON.parse(src.slice(start, end + 1))
  }
}
