import handler from '@tanstack/react-start/server-entry'
import { securityHeaders, withHeaders } from './server/headers'
import { allowed, clientIp, limitMessage } from './server/limits.server'
import { runMaintenance } from './server/maintenance.server'

/**
 * Worker entry: TanStack Start handles routing; this wrapper adds security headers,
 * brute-force limits on the sign-in endpoints, and the daily maintenance cron.
 */

// Better Auth endpoints that take a password or a one-time code.
const GUARDED = new Set([
  '/api/auth/sign-in/email',
  '/api/auth/two-factor/verify-totp',
  '/api/auth/two-factor/verify-backup-code',
  '/api/auth/change-password',
  '/api/auth/two-factor/enable',
  '/api/auth/two-factor/disable',
])
const SIGN_UP = '/api/auth/sign-up/email'

async function emailOf(request: Request) {
  try {
    const body = (await request.clone().json()) as { email?: unknown }
    return typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  } catch {
    return ''
  }
}

const tooMany = (message: string) =>
  Response.json({ code: 'TOO_MANY_REQUESTS', message }, { status: 429, headers: { 'retry-after': '60' } })

async function authLimit(request: Request, path: string): Promise<Response | null> {
  if (request.method !== 'POST') return null
  const ip = clientIp(request)
  if (path === SIGN_UP) return (await allowed('signup', ip)) ? null : tooMany(limitMessage('signup'))
  if (!GUARDED.has(path)) return null
  // Per account (stops password guessing against one person) and per network.
  const email = await emailOf(request)
  const keys = email ? [`${ip}:${email}`, `acct:${email}`] : [`${ip}:${path}`]
  for (const k of keys) if (!(await allowed('auth', k))) return tooMany(limitMessage('auth'))
  return null
}

export default {
  async fetch(request: Request) {
    const url = new URL(request.url)
    const headers = securityHeaders({ dev: import.meta.env.DEV, https: url.protocol === 'https:' })
    const limited = await authLimit(request, url.pathname)
    if (limited) return withHeaders(limited, headers)
    const res = await handler.fetch(request)
    return withHeaders(res, headers)
  },

  async scheduled(_event: ScheduledController, _env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runMaintenance().then((r) => console.log('maintenance', JSON.stringify(r))))
  },
} satisfies ExportedHandler<Env>
