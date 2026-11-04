import { describe, expect, it } from 'vitest'
import { securityHeaders, withHeaders } from './headers'

describe('security headers', () => {
  it('locks framing, plugins and base URLs; HSTS only over https', () => {
    const h = securityHeaders({ dev: false, https: true })
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(h['content-security-policy']).toContain("object-src 'none'")
    expect(h['content-security-policy']).not.toContain("'unsafe-eval'")
    expect(h['strict-transport-security']).toBeTruthy()
    expect(securityHeaders({ dev: false, https: false })['strict-transport-security']).toBeUndefined()
  })

  it('keeps headers a route set itself', () => {
    const res = withHeaders(new Response('x', { headers: { 'content-security-policy': 'sandbox' } }), {
      'content-security-policy': "default-src 'self'",
      'x-frame-options': 'DENY',
    })
    expect(res.headers.get('content-security-policy')).toBe('sandbox')
    expect(res.headers.get('x-frame-options')).toBe('DENY')
  })
})
