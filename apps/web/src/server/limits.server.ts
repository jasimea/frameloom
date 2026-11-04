import { env } from 'cloudflare:workers'
import { HttpError } from './guard'

/**
 * Request limits backed by Cloudflare's Rate Limiting bindings (wrangler.jsonc → ratelimits).
 * Limits are per Cloudflare location and approximate by design: they stop floods and
 * brute force, they are not billing. Missing bindings (unit tests) mean "allow".
 */
export type LimitKind = 'auth' | 'signup' | 'ai' | 'upload' | 'guest'

const MESSAGES: Record<LimitKind, string> = {
  auth: 'Too many attempts. Wait a minute and try again.',
  signup: 'Too many new accounts from this network. Wait a minute and try again.',
  ai: 'You’re sending AI requests very quickly. Wait a minute and try again.',
  upload: 'Too many uploads at once. Wait a minute and try again.',
  guest: 'Too many comments from this network. Wait a minute and try again.',
}

function binding(kind: LimitKind): RateLimit | undefined {
  const e = env as Partial<Env>
  return {
    auth: e.AUTH_LIMITER,
    signup: e.SIGNUP_LIMITER,
    ai: e.AI_LIMITER,
    upload: e.UPLOAD_LIMITER,
    guest: e.GUEST_LIMITER,
  }[kind]
}

export async function allowed(kind: LimitKind, key: string) {
  const b = binding(kind)
  if (!b) return true
  try {
    return (await b.limit({ key: `${kind}:${key}` })).success
  } catch {
    return true // never lock people out because the limiter itself failed
  }
}

/** Throw a 429 when the key is over its limit. */
export async function rateLimit(kind: LimitKind, key: string) {
  if (!(await allowed(kind, key))) throw new HttpError(429, MESSAGES[kind])
}

export const limitMessage = (kind: LimitKind) => MESSAGES[kind]

export const clientIp = (request: Request) =>
  request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? 'local'
