/**
 * Minimal Sentry envelope client (no SDK: keeps the Worker small). Builds one error event per
 * report; delivery is fire-and-forget by the caller.
 * https://develop.sentry.dev/sdk/data-model/envelopes/
 */
export type Dsn = { url: string; key: string }

/** https://<key>@<host>/<project>  →  envelope endpoint + public key. Null if malformed. */
export function parseDsn(dsn: string | undefined | null): Dsn | null {
  if (!dsn) return null
  try {
    const u = new URL(dsn)
    const project = u.pathname.replace(/^\/+|\/+$/g, '')
    if (!u.username || !project || !/^\d+$/.test(project.split('/').pop()!)) return null
    const prefix = project.split('/').slice(0, -1).join('/')
    const id = project.split('/').pop()
    return { url: `${u.protocol}//${u.host}/${prefix ? `${prefix}/` : ''}api/${id}/envelope/`, key: u.username }
  } catch {
    return null
  }
}

export type ErrorReport = {
  message: string
  name?: string
  stack?: string
  source: 'server' | 'client'
  url?: string
  release?: string
  environment?: string
  userId?: string
  tags?: Record<string, string>
}

/** Turn a JS stack string into Sentry frames (most recent call last, as Sentry expects). */
export function stackFrames(stack: string | undefined) {
  if (!stack) return undefined
  const frames = stack
    .split('\n')
    .map((l) => /at (?:(.+?) )?\(?(.+?):(\d+):(\d+)\)?$/.exec(l.trim()) ?? /^(.*)@(.+?):(\d+):(\d+)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ function: m[1] || '?', filename: m[2], lineno: Number(m[3]), colno: Number(m[4]) }))
  return frames.length ? { frames: frames.reverse() } : undefined
}

export function buildEnvelope(r: ErrorReport, dsn: string, now = new Date()) {
  const eventId = crypto.randomUUID().replace(/-/g, '')
  const event = {
    event_id: eventId,
    timestamp: now.getTime() / 1000,
    platform: 'javascript',
    level: 'error',
    logger: r.source,
    environment: r.environment ?? 'production',
    ...(r.release ? { release: r.release } : {}),
    ...(r.url ? { request: { url: r.url } } : {}),
    ...(r.userId ? { user: { id: r.userId } } : {}),
    tags: { source: r.source, ...r.tags },
    exception: {
      values: [{ type: r.name || 'Error', value: r.message.slice(0, 2000), stacktrace: stackFrames(r.stack) }],
    },
  }
  const body = [
    JSON.stringify({ event_id: eventId, sent_at: now.toISOString(), dsn }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(event),
  ].join('\n')
  return { eventId, body }
}

export function authHeader(d: Dsn) {
  return `Sentry sentry_version=7, sentry_key=${d.key}, sentry_client=frameloom/1.0`
}
