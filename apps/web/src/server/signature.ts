/** HMAC-SHA256 signatures in the Stripe style: header "t=<unix>,v1=<hex of HMAC(secret, `${t}.${body}`)>". */
export async function hmacHex(secret: string, data: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function signPayload(secret: string, body: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${await hmacHex(secret, `${t}.${body}`)}`
}

/** Verify a signature header against the raw body with a 5-minute tolerance (constant-time compare). */
export async function verifySignature(body: string, header: string | null, secret: string, now = Date.now()) {
  if (!header) return false
  const parts = header.split(',').map((kv) => kv.trim())
  const t = Number(parts.find((p) => p.startsWith('t='))?.slice(2))
  if (!t || Math.abs(now / 1000 - t) > 300) return false
  const expected = await hmacHex(secret, `${t}.${body}`)
  return parts
    .filter((p) => p.startsWith('v1='))
    .map((p) => p.slice(3))
    .some(
      (g) =>
        g.length === expected.length &&
        [...g].reduce((d, c, i) => d | (c.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0,
    )
}
