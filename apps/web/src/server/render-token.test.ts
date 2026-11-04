import { describe, expect, it } from 'vitest'
import { RenderOptions, toPermille } from '../lib/render'
import { hashToken, newRenderToken, sameHex } from './render-token'

describe('render tokens', () => {
  it('are long, URL-safe and unique', () => {
    const a = newRenderToken()
    const b = newRenderToken()
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a).not.toBe(b)
  })

  it('hash to stable SHA-256 hex', async () => {
    const t = newRenderToken()
    const h = await hashToken(t)
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(await hashToken(t)).toBe(h)
    expect(await hashToken(`${t}x`)).not.toBe(h)
  })

  it('compare in constant time and reject different lengths', () => {
    expect(sameHex('ab12', 'ab12')).toBe(true)
    expect(sameHex('ab12', 'ab13')).toBe(false)
    expect(sameHex('ab12', 'ab1')).toBe(false)
  })
})

describe('render options', () => {
  it('accept the export dialog’s choices and nothing else', () => {
    expect(RenderOptions.safeParse({ height: 1080, fps: 30, format: 'mp4', burnCaptions: true }).success).toBe(true)
    expect(RenderOptions.safeParse({ height: 999, fps: 30, format: 'mp4', burnCaptions: true }).success).toBe(false)
    expect(RenderOptions.safeParse({ height: 1080, fps: 30, format: 'gif', burnCaptions: true }).success).toBe(false)
  })

  it('store progress as clamped per-mille', () => {
    expect(toPermille(0.4567)).toBe(457)
    expect(toPermille(-1)).toBe(0)
    expect(toPermille(2)).toBe(1000)
  })
})
