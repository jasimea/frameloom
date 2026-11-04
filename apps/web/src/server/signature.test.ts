import { describe, expect, it } from 'vitest'
import { signPayload, verifySignature } from './signature'

describe('webhook signatures', () => {
  const secret = 'whsec_test'
  const body = JSON.stringify({ type: 'customer.subscription.updated' })
  it('accepts a fresh, correct signature', async () => {
    const header = await signPayload(secret, body, 1_800_000_000)
    expect(await verifySignature(body, header, secret, 1_800_000_000_000 + 10_000)).toBe(true)
  })
  it('rejects tampering, wrong secrets, stale timestamps and missing headers', async () => {
    const header = await signPayload(secret, body, 1_800_000_000)
    const now = 1_800_000_000_000
    expect(await verifySignature(`${body} `, header, secret, now)).toBe(false)
    expect(await verifySignature(body, header, 'other', now)).toBe(false)
    expect(await verifySignature(body, header, secret, now + 10 * 60_000)).toBe(false)
    expect(await verifySignature(body, null, secret, now)).toBe(false)
    expect(await verifySignature(body, 't=1800000000,v1=deadbeef', secret, now)).toBe(false)
  })
})
