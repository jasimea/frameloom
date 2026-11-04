import { env, waitUntil } from 'cloudflare:workers'
import { authHeader, buildEnvelope, type ErrorReport, parseDsn } from './sentry'

/**
 * Report an unexpected error: always to Workers Logs (structured, searchable), and to Sentry
 * when SENTRY_DSN is set. Never throws and never delays the response.
 */
export function reportError(err: unknown, ctx: Omit<ErrorReport, 'message' | 'name' | 'stack'>) {
  const e = err instanceof Error ? err : new Error(String(err))
  const report: ErrorReport = {
    ...ctx,
    message: e.message,
    name: e.name,
    stack: e.stack,
    environment: ctx.environment ?? (env.APP_URL?.includes('localhost') ? 'development' : 'production'),
  }
  console.error(JSON.stringify({ level: 'error', ...report }))
  const dsn = parseDsn(env.SENTRY_DSN)
  if (!dsn || !env.SENTRY_DSN) return
  const { body } = buildEnvelope(report, env.SENTRY_DSN)
  const send = fetch(dsn.url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-sentry-envelope', 'x-sentry-auth': authHeader(dsn) },
    body,
  }).catch(() => {})
  try {
    waitUntil(send)
  } catch {
    void send
  }
}
