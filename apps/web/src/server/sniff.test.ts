import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesKind, safeMediaType, sniff } from './sniff'

const fixture = (n: string) => new Uint8Array(readFileSync(resolve(__dirname, '../../e2e/fixtures', n))).subarray(0, 64)
const text = (s: string) => new TextEncoder().encode(s.padEnd(64, ' '))

describe('sniff', () => {
  it('recognises the media we accept', () => {
    expect(sniff(fixture('clip-a.mp4'))?.mime).toBe('video/mp4')
    expect(sniff(fixture('tone.m4a'))?.kinds).toContain('audio')
    expect(sniff(fixture('beat.wav'))?.mime).toBe('audio/wav')
    expect(sniff(fixture('still.png'))?.mime).toBe('image/png')
    expect(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(60).fill(0)]))?.mime).toBe('image/jpeg')
    expect(sniff(text('ID3\u0004'))?.mime).toBe('audio/mpeg')
  })

  it('refuses anything that is not a media container', () => {
    expect(sniff(text('<!doctype html><script>alert(1)</script>'))).toBeNull()
    expect(sniff(text('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">'))).toBeNull()
    expect(sniff(text('GET / HTTP/1.1'))).toBeNull()
    expect(sniff(new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new Array(60).fill(0)]))).toBeNull() // zip
    expect(sniff(new Uint8Array(4))).toBeNull()
  })

  it('checks the declared kind', () => {
    expect(matchesKind(fixture('still.png'), 'video')).toBeNull()
    expect(matchesKind(fixture('beat.wav'), 'image')).toBeNull()
    expect(matchesKind(fixture('clip-a.mp4'), 'video')).not.toBeNull()
  })

  it('only serves safe content types', () => {
    expect(safeMediaType('video/mp4')).toBe('video/mp4')
    expect(safeMediaType('image/png')).toBe('image/png')
    expect(safeMediaType('text/html')).toBe('application/octet-stream')
    expect(safeMediaType('image/svg+xml')).toBe('application/octet-stream')
    expect(safeMediaType('video/mp4; codecs="x"<script>')).toBe('video/mp4')
    expect(safeMediaType(null)).toBe('application/octet-stream')
  })
})
