// Regenerate the PWA icons in public/icons from the logo mark: node scripts/make-icons.mjs public/icons
import { chromium } from '@playwright/test'

const out = process.argv[2]
const mark = (stroke) =>
  `<path d="M8 7v12M13 7v12M18 7v12M5 10.5h16M5 15.5h16" stroke="${stroke}" stroke-width="2" stroke-linecap="round"/>`
const plain = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26"><rect x="1" y="1" width="24" height="24" rx="7" fill="#f97316"/>${mark('#0c0a09')}</svg>`
// Maskable: full-bleed background, mark inside the 80% safe zone.
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26"><rect width="26" height="26" fill="#f97316"/><g transform="translate(13 13) scale(0.62) translate(-13 -13)">${mark('#0c0a09')}</g></svg>`
// Apple: square, iOS rounds it; dark background matches the app.
const apple = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26"><rect width="26" height="26" fill="#09090b"/><g transform="translate(13 13) scale(0.8) translate(-13 -13)"><rect x="1" y="1" width="24" height="24" rx="7" fill="#f97316"/>${mark('#0c0a09')}</g></svg>`
const b = await chromium.launch()
const p = await b.newPage()
for (const [name, svg, size] of [
  ['icon-192.png', plain, 192],
  ['icon-512.png', plain, 512],
  ['maskable-512.png', maskable, 512],
  ['apple-touch-icon.png', apple, 180],
]) {
  await p.setViewportSize({ width: size, height: size })
  await p.setContent(
    `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
  )
  await p.screenshot({ path: `${out}/${name}`, omitBackground: true })
}
await b.close()
