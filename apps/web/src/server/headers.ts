/**
 * Security headers for every response. The CSP lists exactly the third parties the browser
 * talks to: Hugging Face + jsDelivr (on-device Whisper models and the ONNX wasm runtime) and
 * Google storage (MediaPipe vision models). Everything else is same-origin, blob: or data:.
 *
 * Scripts still need 'unsafe-inline' for the SSR hydration payload and the theme bootstrap;
 * frame-ancestors/object-src/base-uri/form-action close the classic injection paths.
 */
export function securityHeaders(o: { dev: boolean; https: boolean }): Record<string, string> {
  const connect = [
    "'self'",
    'blob:',
    'data:',
    'https://huggingface.co',
    'https://*.huggingface.co',
    'https://*.hf.co',
    'https://cdn.jsdelivr.net',
    'https://storage.googleapis.com',
    ...(o.dev ? ['ws:', 'wss:'] : []),
  ]
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net${o.dev ? " 'unsafe-eval'" : ''}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(o.https ? ['upgrade-insecure-requests'] : []),
  ].join('; ')
  return {
    'content-security-policy': csp,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    'cross-origin-opener-policy': 'same-origin',
    ...(o.https ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
  }
}

/** Copy the headers onto a response (responses from fetch() can be immutable, so rebuild when needed). */
export function withHeaders(res: Response, headers: Record<string, string>): Response {
  // 101 (websocket) and opaque redirects must pass through untouched.
  if (res.status === 101 || res.type === 'opaqueredirect') return res
  let out = res
  try {
    for (const [k, v] of Object.entries(headers)) if (!out.headers.has(k)) out.headers.set(k, v)
  } catch {
    out = new Response(res.body, res)
    for (const [k, v] of Object.entries(headers)) if (!out.headers.has(k)) out.headers.set(k, v)
  }
  return out
}
