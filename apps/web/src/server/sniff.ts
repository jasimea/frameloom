/**
 * Identify an uploaded file from its first bytes instead of trusting the browser's MIME type.
 * Only real video/audio/image containers are accepted; anything else (HTML, SVG, scripts,
 * archives) is refused, so nothing executable can ever be served from our origin.
 */
export type MediaKind = 'video' | 'audio' | 'image'
export type Sniffed = { mime: string; kinds: MediaKind[] }

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len))
const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v)

export const SNIFF_BYTES = 64

export function sniff(b: Uint8Array): Sniffed | null {
  if (b.length < 12) return null
  // ISO base media (MP4, MOV, M4A, AVIF, HEIC): "ftyp" box at offset 4.
  if (ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4)
    if (brand === 'qt  ') return { mime: 'video/quicktime', kinds: ['video', 'audio'] }
    if (brand.startsWith('M4A') || brand.startsWith('M4B')) return { mime: 'audio/mp4', kinds: ['audio', 'video'] }
    if (brand === 'avif' || brand === 'avis') return { mime: 'image/avif', kinds: ['image'] }
    if (['heic', 'heix', 'mif1', 'msf1'].includes(brand)) return { mime: 'image/heic', kinds: ['image'] }
    return { mime: 'video/mp4', kinds: ['video', 'audio'] }
  }
  if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) return { mime: 'video/webm', kinds: ['video', 'audio'] }
  if (ascii(b, 0, 4) === 'RIFF') {
    const type = ascii(b, 8, 4)
    if (type === 'WAVE') return { mime: 'audio/wav', kinds: ['audio'] }
    if (type === 'WEBP') return { mime: 'image/webp', kinds: ['image'] }
    if (type === 'AVI ') return { mime: 'video/x-msvideo', kinds: ['video', 'audio'] }
    return null
  }
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png', kinds: ['image'] }
  if (starts(b, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', kinds: ['image'] }
  if (ascii(b, 0, 4) === 'GIF8') return { mime: 'image/gif', kinds: ['image', 'video'] }
  if (ascii(b, 0, 4) === 'OggS') return { mime: 'audio/ogg', kinds: ['audio', 'video'] }
  if (ascii(b, 0, 4) === 'fLaC') return { mime: 'audio/flac', kinds: ['audio'] }
  if (ascii(b, 0, 3) === 'ID3') return { mime: 'audio/mpeg', kinds: ['audio'] }
  // MPEG audio / ADTS AAC frame sync (11 set bits).
  if (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0) {
    const layer = ((b[1] ?? 0) >> 1) & 0x3
    return layer === 0 ? { mime: 'audio/aac', kinds: ['audio'] } : { mime: 'audio/mpeg', kinds: ['audio'] }
  }
  return null
}

/** True when the bytes are a media file of the kind the uploader declared. */
export function matchesKind(b: Uint8Array, kind: MediaKind) {
  const s = sniff(b)
  return s?.kinds.includes(kind) ? s : null
}

const SAFE_IMAGE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/heic'])

/** The Content-Type we are willing to serve for a stored asset. */
export function safeMediaType(mime: string | null | undefined) {
  const m = (mime ?? '').toLowerCase().split(';')[0]!.trim()
  if (/^(video|audio)\/[a-z0-9.+-]+$/.test(m)) return m
  if (SAFE_IMAGE.has(m)) return m
  return 'application/octet-stream'
}
