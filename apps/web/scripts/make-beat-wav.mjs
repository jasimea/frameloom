// Writes e2e/fixtures/beat.wav: 10 s of a 120 BPM kick + hi-hat loop (mono, 22.05 kHz, 16-bit).
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const rate = 22050
const seconds = 10
const n = rate * seconds
const pcm = new Float32Array(n)
const beat = 0.5
let seed = 7
const noise = () => {
  seed = (seed * 16807) % 2147483647
  return (seed / 2147483647) * 2 - 1
}
for (let b = 0.25; b < seconds; b += beat) {
  const start = Math.round(b * rate)
  // Kick: falling sine with a fast decay.
  for (let i = 0; i < rate * 0.25 && start + i < n; i++) {
    const t = i / rate
    pcm[start + i] += 0.9 * Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-t * 30)) * t) * Math.exp(-t * 14)
  }
  // Off-beat hi-hat.
  const hat = Math.round((b + beat / 2) * rate)
  for (let i = 0; i < rate * 0.04 && hat + i < n; i++) pcm[hat + i] += 0.18 * noise() * Math.exp(-(i / rate) * 90)
}
// Quiet pad underneath so it's never digital silence.
for (let i = 0; i < n; i++) pcm[i] += 0.04 * Math.sin((2 * Math.PI * 220 * i) / rate)

const data = Buffer.alloc(n * 2)
for (let i = 0; i < n; i++) data.writeInt16LE(Math.max(-1, Math.min(1, pcm[i])) * 32767, i * 2)
const header = Buffer.alloc(44)
header.write('RIFF', 0)
header.writeUInt32LE(36 + data.length, 4)
header.write('WAVEfmt ', 8)
header.writeUInt32LE(16, 16)
header.writeUInt16LE(1, 20)
header.writeUInt16LE(1, 22)
header.writeUInt32LE(rate, 24)
header.writeUInt32LE(rate * 2, 28)
header.writeUInt16LE(2, 32)
header.writeUInt16LE(16, 34)
header.write('data', 36)
header.writeUInt32LE(data.length, 40)
writeFileSync(join(import.meta.dirname, '..', 'e2e', 'fixtures', 'beat.wav'), Buffer.concat([header, data]))
console.log('wrote beat.wav')
