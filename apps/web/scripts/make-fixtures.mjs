// Generates small media fixtures for E2E tests using Chromium + WebCodecs (no ffmpeg needed).
// Run: node scripts/make-fixtures.mjs            (all files)
//      node scripts/make-fixtures.mjs talk.mp4   (only the named files)
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const bundle = readFileSync(join(dirname(require.resolve('mediabunny')), 'mediabunny.min.mjs'), 'utf8')
const out = join(here, '../e2e/fixtures')

const browser = await chromium.launch()
const page = await browser.newPage()
await page.route('https://fixtures.local/**', (route) =>
  route.fulfill({
    status: 200,
    contentType: route.request().url().endsWith('.mjs') ? 'text/javascript' : 'text/html',
    body: route.request().url().endsWith('.mjs') ? bundle : '<!doctype html><title>fx</title>',
    headers: { 'access-control-allow-origin': '*' },
  }),
)
await page.goto('https://fixtures.local/')
await page.evaluate(async () => {
  window.MB = await import('https://fixtures.local/mb.mjs')
})

const files = await page.evaluate(async () => {
  const MB = window.MB
  const toB64 = (buf) => {
    let s = ''
    const b = new Uint8Array(buf)
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
    return btoa(s)
  }

  async function video({ seconds, w, h, fps, tone, hue, bitrate = 600_000 }) {
    const output = new MB.Output({
      format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new MB.BufferTarget(),
    })
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')
    const vs = new MB.CanvasSource(canvas, { codec: 'avc', bitrate })
    output.addVideoTrack(vs, { frameRate: fps })
    let as = null
    if (tone) {
      as = new MB.AudioBufferSource({ codec: 'aac', bitrate: 96_000 })
      output.addAudioTrack(as)
    }
    await output.start()
    if (as) {
      const rate = 48000
      const n = seconds * rate
      const ab = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: rate })
      for (let c = 0; c < 2; c++) {
        const d = ab.getChannelData(c)
        for (let i = 0; i < n; i++)
          d[i] = 0.25 * Math.sin((2 * Math.PI * tone * i) / rate) * (0.6 + 0.4 * Math.sin((2 * Math.PI * i) / rate))
      }
      await as.add(ab)
      as.close()
    }
    for (let i = 0; i < seconds * fps; i++) {
      const t = i / fps
      ctx.fillStyle = `hsl(${(hue + t * 40) % 360} 60% 35%)`
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = '#fff'
      ctx.fillRect(((t / seconds) * (w - 40)) | 0, h / 2 - 20, 40, 40)
      ctx.font = `bold ${h / 6}px sans-serif`
      ctx.fillText(`${t.toFixed(1)}s`, 16, h / 5)
      await vs.add(t, 1 / fps)
    }
    vs.close()
    await output.finalize()
    return toB64(output.target.buffer)
  }

  async function audio(seconds, tone) {
    const output = new MB.Output({
      format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new MB.BufferTarget(),
    })
    const as = new MB.AudioBufferSource({ codec: 'aac', bitrate: 96_000 })
    output.addAudioTrack(as)
    await output.start()
    const rate = 48000
    const ab = new AudioBuffer({ length: seconds * rate, numberOfChannels: 2, sampleRate: rate })
    for (let c = 0; c < 2; c++) {
      const d = ab.getChannelData(c)
      for (let i = 0; i < d.length; i++)
        d[i] = 0.2 * Math.sin((2 * Math.PI * tone * i) / rate) * (i % 24000 < 12000 ? 1 : 0.3)
    }
    await as.add(ab)
    as.close()
    await output.finalize()
    return toB64(output.target.buffer)
  }

  const img = new OffscreenCanvas(800, 600)
  const ic = img.getContext('2d')
  const g = ic.createLinearGradient(0, 0, 800, 600)
  g.addColorStop(0, '#f97316')
  g.addColorStop(1, '#1e3a5f')
  ic.fillStyle = g
  ic.fillRect(0, 0, 800, 600)
  const png = toB64(await (await img.convertToBlob({ type: 'image/png' })).arrayBuffer())

  return {
    'clip-a.mp4': await video({ seconds: 4, w: 640, h: 360, fps: 30, tone: 440, hue: 20 }),
    'clip-b.mp4': await video({ seconds: 3, w: 360, h: 640, fps: 30, tone: 0, hue: 200 }),
    'tone.m4a': await audio(5, 330),
    'still.png': png,
    // A longer "talk" for long-video-to-shorts tests.
    'talk.mp4': await video({ seconds: 30, w: 480, h: 270, fps: 15, tone: 220, hue: 120, bitrate: 150_000 }),
  }
})

const only = process.argv.slice(2)
for (const [name, b64] of Object.entries(files)) {
  if (only.length && !only.includes(name)) continue
  writeFileSync(join(out, name), Buffer.from(b64, 'base64'))
  console.log(name, Buffer.from(b64, 'base64').length, 'bytes')
}
await browser.close()
