import { reportError } from './errors.server'
import { HttpError } from './guard'

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status })
    reportError(e, { source: 'server' })
    return Response.json({ error: 'Internal error' }, { status: 500 })
  }
}

/** Parse a single "bytes=a-b" range header. */
export function parseRange(header: string | null, size: number): { offset: number; length: number } | null {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return null
  let start: number
  let end: number
  if (m[1] === '' && m[2] !== '') {
    const suffix = Number(m[2])
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  }
  if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) return null
  return { offset: start, length: end - start + 1 }
}
